-- Use the league's current permissions for the tournament desk. No role changes,
-- no client write policy on tournament_documents, no access to imported archives.
CREATE SCHEMA IF NOT EXISTS mlpn_tournament_staff;
REVOKE ALL ON SCHEMA mlpn_tournament_staff FROM PUBLIC, anon, authenticated;
GRANT USAGE ON SCHEMA mlpn_tournament_staff TO authenticated;

-- Called by the private writer only. Reject the entire revision if any field
-- needs an additional grant. Identifiers, pairings and sources stay immutable.
CREATE FUNCTION mlpn_tournament_staff.check_changes(prev jsonb, doc jsonb)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  can_edit boolean := coalesce(public.has_permission('results.edit'), false);
  can_score boolean := can_edit OR coalesce(public.has_permission('results.enter'), false);
  can_plan boolean := coalesce(public.has_permission('schedule.edit'), false);
  can_config boolean := coalesce(public.has_permission('seasons.edit'), false);
  can_roster boolean := coalesce(public.has_permission('rosters.edit'), false);
  can_add boolean := can_roster OR coalesce(public.has_permission('players.create'), false);
  can_rename boolean := coalesce(public.has_permission('players.edit'), false);
  can_remove boolean := can_roster OR coalesce(public.has_permission('players.delete'), false);
  allowed text[] := ARRAY['teams','matches','groups','status'];
  score_keys text[] := ARRAY['status','homeScore','awayScore','homePenalties','awayPenalties',
                              'events','walkoverWinnerId','shootout','reportedWinnerId','outcomeNote'];
  timing text[] := ARRAY['court','kickoff'];
  prior jsonb; item jsonb; player jsonb; original jsonb; src jsonb;
  changed_result boolean := false; changed_tie boolean := false; moved boolean := false;
  current_status text; side text; i integer;
BEGIN
  IF auth.uid() IS NULL OR prev->'isManaged' IS DISTINCT FROM 'true'::jsonb
    OR coalesce(prev->>'status','') NOT IN ('upcoming','live','completed')
    OR EXISTS (SELECT 1 FROM unnest(ARRAY['isDemo','isTest','isImported','isPartialArchive','isLocalCopy']) flag
               WHERE prev->flag IS NOT NULL AND prev->flag <> 'false'::jsonb)
    OR jsonb_typeof(doc) IS DISTINCT FROM 'object'
    OR jsonb_typeof(doc->'matches') IS DISTINCT FROM 'array'
    OR jsonb_typeof(doc->'teams') IS DISTINCT FROM 'array'
    OR jsonb_typeof(doc->'groups') IS DISTINCT FROM 'array'
    OR jsonb_array_length(doc->'matches') IS DISTINCT FROM jsonb_array_length(prev->'matches')
    OR jsonb_array_length(doc->'groups') IS DISTINCT FROM jsonb_array_length(prev->'groups') THEN
    RAISE EXCEPTION 'Niedozwolony zakres zmian turnieju.' USING ERRCODE='42501';
  END IF;
  IF doc = prev THEN
    RAISE EXCEPTION 'Brak zmian do zapisania.' USING ERRCODE='22023';
  END IF;
  IF can_config THEN
    allowed := allowed || ARRAY['name','date','location','description','timezone','matchMinutes','registration'];
    IF NOT EXISTS (SELECT FROM jsonb_array_elements(prev->'matches') m WHERE m->>'status'<>'scheduled') THEN
      allowed := array_append(allowed,'rules');
    END IF;
  END IF;
  IF prev - allowed IS DISTINCT FROM doc - allowed THEN
    RAISE EXCEPTION 'Niedozwolona zmiana ustawień.' USING ERRCODE='42501';
  END IF;

  FOR i IN 0..jsonb_array_length(prev->'matches')-1 LOOP
    prior := prev->'matches'->i;
    item := doc->'matches'->i;
    CONTINUE WHEN prior = item;
    IF jsonb_typeof(item) IS DISTINCT FROM 'object'
      OR prior - score_keys - timing - 'homeTeamId' - 'awayTeamId' IS DISTINCT FROM
         item - score_keys - timing - 'homeTeamId' - 'awayTeamId'
      OR (NOT can_plan AND (prior->'kickoff' IS DISTINCT FROM item->'kickoff' OR prior->'court' IS DISTINCT FROM item->'court')) THEN
      RAISE EXCEPTION 'Niedozwolona zmiana terminarza.' USING ERRCODE='42501';
    END IF;
    IF prior - timing - 'homeTeamId' - 'awayTeamId' IS DISTINCT FROM item - timing - 'homeTeamId' - 'awayTeamId' THEN
      IF NOT can_score OR (prior->>'status'='finished' AND NOT can_edit)
        OR (item->>'reportedWinnerId' IS NOT NULL AND prior->'reportedWinnerId' IS DISTINCT FROM item->'reportedWinnerId')
        OR (item->>'outcomeNote' IS NOT NULL AND prior->'outcomeNote' IS DISTINCT FROM item->'outcomeNote') THEN
        RAISE EXCEPTION 'Brak prawa do tego wyniku.' USING ERRCODE='42501';
      END IF;
      changed_result := changed_result OR prior->'status' IS DISTINCT FROM item->'status'
        OR prior->'homeScore' IS DISTINCT FROM item->'homeScore' OR prior->'awayScore' IS DISTINCT FROM item->'awayScore'
        OR prior->'homePenalties' IS DISTINCT FROM item->'homePenalties' OR prior->'awayPenalties' IS DISTINCT FROM item->'awayPenalties';
    END IF;
    FOREACH side IN ARRAY ARRAY['home','away'] LOOP
      IF prior->(side || 'TeamId') IS DISTINCT FROM item->(side || 'TeamId') THEN
        src := prior->(side || 'Source');
        IF coalesce(src->>'type','') NOT IN ('group','winner','loser')
          OR item->>'status' IS DISTINCT FROM 'scheduled'
          OR (prior->>'status'='finished' AND NOT can_edit) THEN
          RAISE EXCEPTION 'Nie można zmieniać obsady meczu.' USING ERRCODE='42501';
        END IF;
        moved := true;
      END IF;
    END LOOP;
  END LOOP;
  FOR i IN 0..jsonb_array_length(prev->'groups')-1 LOOP
    prior := prev->'groups'->i;
    item := doc->'groups'->i;
    CONTINUE WHEN prior = item;
    IF prior - 'tieDecisions' - 'teamIds' IS DISTINCT FROM item - 'tieDecisions' - 'teamIds'
      OR (prior->'teamIds' IS DISTINCT FROM item->'teamIds' AND NOT (prior ? 'teamSources')) THEN
      RAISE EXCEPTION 'Nie można zmieniać grup.' USING ERRCODE='42501';
    END IF;
    IF prior->'tieDecisions' IS DISTINCT FROM item->'tieDecisions' THEN
      IF NOT (can_edit OR can_config) THEN RAISE EXCEPTION 'Brak prawa do rozstrzygnięcia remisu.' USING ERRCODE='42501'; END IF;
      changed_tie := true;
    END IF;
    moved := moved OR prior->'teamIds' IS DISTINCT FROM item->'teamIds';
  END LOOP;
  IF moved AND NOT (changed_result OR changed_tie) THEN
    RAISE EXCEPTION 'Obsada wynika z poprzednich meczów.' USING ERRCODE='42501';
  END IF;
  IF changed_result OR prev->'status' IS DISTINCT FROM doc->'status' THEN
    SELECT CASE WHEN NOT coalesce((doc->>'schedulePartial')::boolean,false)
                     AND count(*)>0 AND bool_and(m->>'status'='finished') THEN 'completed'
                WHEN bool_or(m->>'status' IN ('live','finished')) THEN 'live'
                ELSE 'upcoming' END
      INTO current_status FROM jsonb_array_elements(doc->'matches') m;
    IF NOT changed_result OR doc->>'status' IS DISTINCT FROM current_status THEN
      RAISE EXCEPTION 'Status musi wynikać z rozegranych meczów.' USING ERRCODE='42501';
    END IF;
  END IF;
  IF prev->'singleCourt' = 'true'::jsonb AND
     (SELECT count(*) FROM jsonb_array_elements(doc->'matches') m WHERE m->>'status'='live') > 1 THEN
    RAISE EXCEPTION 'Na boisku trwa już inny mecz.' USING ERRCODE='22023';
  END IF;

  IF prev->'teams' IS DISTINCT FROM doc->'teams' THEN
    -- IDs, not array offsets, identify people. A roster grant covers membership,
    -- but only players.edit changes an existing player's name or shirt number.
    IF NOT (can_add OR can_remove OR can_rename OR coalesce(public.has_permission('teams.create'), false)
      OR coalesce(public.has_permission('teams.edit'), false) OR coalesce(public.has_permission('teams.delete'), false)) THEN
      RAISE EXCEPTION 'Brak prawa do zmiany drużyn.' USING ERRCODE='42501';
    END IF;
    FOR prior, item IN
      SELECT a.t,b.t FROM jsonb_array_elements(prev->'teams') a(t)
      FULL JOIN jsonb_array_elements(doc->'teams') b(t) ON a.t->>'id'=b.t->>'id'
      WHERE a.t IS DISTINCT FROM b.t
    LOOP
      IF prior IS NULL THEN
        IF public.has_permission('teams.create') IS NOT TRUE OR item->'players' IS DISTINCT FROM '[]'::jsonb
          OR item - ARRAY['id','name','shortName','logo','players'] <> '{}'::jsonb THEN
          RAISE EXCEPTION 'Nie można dodać tej drużyny.' USING ERRCODE='42501';
        END IF;
        CONTINUE;
      ELSIF item IS NULL THEN
        IF public.has_permission('teams.delete') IS NOT TRUE OR prior->'players' IS DISTINCT FROM '[]'::jsonb
          OR EXISTS (SELECT FROM jsonb_array_elements(prev->'groups') g WHERE g->'teamIds' ? (prior->>'id'))
          OR EXISTS (SELECT FROM jsonb_array_elements(prev->'matches') m WHERE prior->>'id' IN (m->>'homeTeamId',m->>'awayTeamId'))
          OR EXISTS (SELECT FROM jsonb_array_elements(prev->'awards') a WHERE a->>'teamId'=prior->>'id') THEN
          RAISE EXCEPTION 'Nie można usunąć tej drużyny.' USING ERRCODE='42501';
        END IF;
        CONTINUE;
      END IF;
      IF prior - 'players' IS DISTINCT FROM item - 'players' AND
         (public.has_permission('teams.edit') IS NOT TRUE OR
          prior - ARRAY['name','shortName','logo','players'] IS DISTINCT FROM item - ARRAY['name','shortName','logo','players']) THEN
        RAISE EXCEPTION 'Nie można edytować drużyny.' USING ERRCODE='42501';
      END IF;
      CONTINUE WHEN prior->'players' = item->'players';
      FOR original, player IN
        SELECT a.p,b.p FROM jsonb_array_elements(prior->'players') a(p)
        FULL JOIN jsonb_array_elements(item->'players') b(p) ON a.p->>'id'=b.p->>'id'
        WHERE a.p IS DISTINCT FROM b.p
      LOOP
        IF original IS NULL THEN
          IF NOT can_add OR player - ARRAY['id','name','number'] <> '{}'::jsonb THEN
            RAISE EXCEPTION 'Nie można dodać zawodnika.' USING ERRCODE='42501';
          END IF;
        ELSIF EXISTS (SELECT FROM jsonb_array_elements(prev->'awards') a WHERE a->>'playerId'=original->>'id') THEN
          RAISE EXCEPTION 'Zawodnik ma wyróżnienie.' USING ERRCODE='42501';
        ELSIF player IS NULL THEN
          IF NOT can_remove OR EXISTS (
            SELECT FROM jsonb_array_elements(prev->'matches') m
            CROSS JOIN LATERAL jsonb_array_elements((m->'events') || coalesce(m->'shootout','[]'::jsonb)) e
            WHERE e->>'playerId'=original->>'id') THEN
            RAISE EXCEPTION 'Nie można usunąć zawodnika.' USING ERRCODE='42501';
          END IF;
        ELSIF NOT can_rename OR original - ARRAY['name','number'] IS DISTINCT FROM player - ARRAY['name','number'] THEN
          RAISE EXCEPTION 'Nie można zmienić danych zawodnika.' USING ERRCODE='42501';
        END IF;
      END LOOP;
    END LOOP;
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION mlpn_tournament_staff.check_changes(jsonb,jsonb) FROM PUBLIC, anon, authenticated;

-- This is the only non-admin write path. Leave table policies, public reads,
-- the admin path, the validation triggers and the revision number check intact.
CREATE FUNCTION mlpn_tournament_staff.save_revision(p_document jsonb, p_expected_revision integer)
RETURNS SETOF public.tournament_documents LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE prev jsonb;
BEGIN
  IF auth.uid() IS NULL OR coalesce(p_expected_revision,0) < 1 OR NOT EXISTS (
    SELECT FROM unnest(ARRAY['results.enter','results.edit','schedule.edit','seasons.edit','rosters.edit',
      'teams.create','teams.edit','teams.delete','players.create','players.edit','players.delete']) permission
      WHERE public.has_permission(permission)
  ) THEN RAISE EXCEPTION 'Brak uprawnień.' USING ERRCODE='42501'; END IF;
  SELECT d.document INTO prev FROM public.tournament_documents d
    WHERE d.slug=p_document->>'slug' AND d.revision=p_expected_revision FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Turniej został zmieniony. Wczytaj aktualne dane.' USING ERRCODE='40001'; END IF;
  PERFORM mlpn_tournament_staff.check_changes(prev,p_document);
  RETURN QUERY UPDATE public.tournament_documents SET document=p_document, revision=revision+1
    WHERE slug=p_document->>'slug' AND revision=p_expected_revision RETURNING *;
END;
$$;
REVOKE ALL ON FUNCTION mlpn_tournament_staff.save_revision(jsonb,integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION mlpn_tournament_staff.save_revision(jsonb,integer) TO authenticated;

-- The history trigger only logs accepted writes; the user ID is taken from
-- the session, never from a caller field. Direct history writes remain revoked.
CREATE OR REPLACE FUNCTION public.record_tournament_document_revision() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF TG_TABLE_SCHEMA <> 'public' OR TG_TABLE_NAME <> 'tournament_documents' THEN
    RAISE EXCEPTION 'Brak uprawnień.' USING ERRCODE='42501';
  END IF;
  INSERT INTO public.tournament_document_history(slug,revision,document,saved_at,saved_by)
    VALUES(NEW.slug,NEW.revision,NEW.document,NEW.updated_at,auth.uid());
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.record_tournament_document_revision() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.save_tournament_document(p_document jsonb, p_expected_revision integer)
RETURNS SETOF public.tournament_documents LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
  IF public.is_admin() IS NOT TRUE THEN
    RETURN QUERY SELECT * FROM mlpn_tournament_staff.save_revision(p_document, p_expected_revision);
  ELSIF p_expected_revision=0 THEN
    RETURN QUERY INSERT INTO public.tournament_documents(slug,document) VALUES(p_document->>'slug',p_document) RETURNING *;
  ELSIF p_expected_revision>0 THEN
    RETURN QUERY UPDATE public.tournament_documents SET document=p_document,revision=revision+1
      WHERE slug=p_document->>'slug' AND revision=p_expected_revision RETURNING *;
    IF NOT FOUND THEN RAISE EXCEPTION 'Turniej został zmieniony. Wczytaj aktualne dane.' USING ERRCODE='40001'; END IF;
  ELSE RAISE EXCEPTION 'Nieprawidłowa wersja turnieju.' USING ERRCODE='22023';
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.save_tournament_document(jsonb,integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_tournament_document(jsonb,integer) TO authenticated;
