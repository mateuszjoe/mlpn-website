-- Additional checks on future writes only. The existing document and results
-- triggers validate teams, scores, events and qualification before this trigger.
CREATE FUNCTION public.validate_tournament_protocol_awards() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  d jsonb := NEW.document;
  m jsonb;
  kick jsonb;
  award jsonb;
  home_goals integer;
  away_goals integer;
  archive boolean := d @> '{"isImported":true}' OR d @> '{"isPartialArchive":true}';
BEGIN
  FOR m IN SELECT value FROM jsonb_array_elements(d->'matches')
           WHERE value ? 'shootout' OR value->>'walkoverWinnerId' IS NOT NULL LOOP
    IF m ? 'shootout' AND jsonb_typeof(m->'shootout') IS DISTINCT FROM 'array' THEN
      RAISE EXCEPTION 'Nieprawidłowa lista rzutów karnych.' USING ERRCODE='22023';
    END IF;
    IF m->>'walkoverWinnerId' IS NOT NULL THEN
      IF m->>'status' <> 'finished' OR m->'homeScore' = m->'awayScore'
         OR jsonb_typeof(m->'walkoverWinnerId') <> 'string'
         OR m->'walkoverWinnerId' IS DISTINCT FROM
            (CASE WHEN (m->>'homeScore')::integer > (m->>'awayScore')::integer
                  THEN m->'homeTeamId' ELSE m->'awayTeamId' END)
         OR jsonb_array_length(m->'events') > 0 OR jsonb_array_length(m->'shootout') > 0
         OR m->>'homePenalties' IS NOT NULL OR m->>'awayPenalties' IS NOT NULL THEN
        RAISE EXCEPTION 'Nieprawidłowy walkower. Sprawdź zwycięzcę, wynik i pusty protokół.' USING ERRCODE='22023';
      END IF;
    END IF;

    -- Older records may have only the final penalty totals, without individual kicks.
    IF coalesce(jsonb_array_length(m->'shootout'), 0) = 0 THEN CONTINUE; END IF;
    IF jsonb_array_length(m->'shootout') > 500 OR m->>'stage' = 'group'
       OR m->>'status' NOT IN ('live','finished') OR m->'homeScore' <> m->'awayScore'
       OR (m->>'status' = 'live' AND (m->>'homePenalties' IS NOT NULL OR m->>'awayPenalties' IS NOT NULL)) THEN
      RAISE EXCEPTION 'Nieprawidłowa seria rzutów karnych.' USING ERRCODE='22023';
    END IF;
    home_goals := 0;
    away_goals := 0;
    FOR kick IN SELECT value FROM jsonb_array_elements(m->'shootout') LOOP
      IF jsonb_typeof(kick->'scored') IS DISTINCT FROM 'boolean'
         OR jsonb_typeof(kick->'teamId') IS DISTINCT FROM 'string'
         OR jsonb_typeof(kick->'playerId') IS DISTINCT FROM 'string'
         OR kick->'teamId' NOT IN (m->'homeTeamId',m->'awayTeamId')
         OR NOT EXISTS (
           SELECT 1 FROM jsonb_array_elements(d->'teams') team
           CROSS JOIN LATERAL jsonb_array_elements(team->'players') player
           WHERE team->'id' = kick->'teamId' AND player->'id' = kick->'playerId'
         ) THEN
        RAISE EXCEPTION 'Nieprawidłowy wykonawca lub wynik rzutu karnego.' USING ERRCODE='22023';
      END IF;
      IF kick->'scored' = 'true'::jsonb THEN
        IF kick->'teamId' = m->'homeTeamId' THEN home_goals := home_goals + 1;
        ELSE away_goals := away_goals + 1;
        END IF;
      END IF;
    END LOOP;
    IF m->>'status' = 'finished' AND (
       home_goals = away_goals OR (m->>'homePenalties')::integer IS DISTINCT FROM home_goals
       OR (m->>'awayPenalties')::integer IS DISTINCT FROM away_goals
    ) THEN
      RAISE EXCEPTION 'Wynik musi zgadzać się z serią karnych i wyłonić zwycięzcę.' USING ERRCODE='22023';
    END IF;
  END LOOP;

  IF NOT (d ? 'awards') THEN RETURN NEW; END IF;
  IF jsonb_typeof(d->'awards') IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'Nieprawidłowa lista wyróżnień.' USING ERRCODE='22023';
  END IF;
  IF jsonb_array_length(d->'awards') > 128 THEN
    RAISE EXCEPTION 'Przekroczono limit 128 wyróżnień.' USING ERRCODE='22023';
  END IF;
  IF (SELECT count(*) <> count(DISTINCT value->>'id') FROM jsonb_array_elements(d->'awards')) THEN
    RAISE EXCEPTION 'Powtórzony lub brakujący identyfikator wyróżnienia.' USING ERRCODE='22023';
  END IF;
  FOR award IN SELECT value FROM jsonb_array_elements(d->'awards') LOOP
    IF jsonb_typeof(award->'id') IS DISTINCT FROM 'string'
       OR award->>'id' !~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,119}$'
       OR coalesce(award->>'type','') NOT IN ('mvp','goalkeeper','scorer','final-mvp','custom')
       OR jsonb_typeof(award->'label') IS DISTINCT FROM 'string'
       OR length(award->>'label') > 120 OR award->>'label' !~ '[^[:space:]]'
       OR jsonb_typeof(award->'playerName') IS DISTINCT FROM 'string'
       OR length(award->>'playerName') > 150 OR award->>'playerName' !~ '[^[:space:]]'
       OR (award ? 'value' AND (jsonb_typeof(award->'value') <> 'number' OR award->>'value' !~ '^[0-9]{1,4}$'))
       OR (award ? 'unit' AND (NOT (award ? 'value') OR jsonb_typeof(award->'unit') <> 'string'
           OR length(award->>'unit') > 40 OR award->>'unit' !~ '[^[:space:]]')) THEN
      RAISE EXCEPTION 'Nieprawidłowe dane wyróżnienia.' USING ERRCODE='22023';
    END IF;
    -- Some imported historical awards identify a player by name only.
    IF jsonb_typeof(award->'teamId') IS DISTINCT FROM 'string' OR NOT EXISTS (
      SELECT 1 FROM jsonb_array_elements(d->'teams') team
      WHERE team->'id' = award->'teamId' AND (
        (archive AND award->>'playerId' IS NULL) OR
        (jsonb_typeof(award->'playerId') = 'string' AND EXISTS (
          SELECT 1 FROM jsonb_array_elements(team->'players') player
          WHERE player->'id' = award->'playerId' AND player->'name' = award->'playerName'
        ))
      )
    ) THEN
      RAISE EXCEPTION 'Nieprawidłowy zawodnik lub drużyna wyróżnienia.' USING ERRCODE='22023';
    END IF;
  END LOOP;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.validate_tournament_protocol_awards() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER validate_tournament_protocol_awards BEFORE INSERT OR UPDATE ON public.tournament_documents
FOR EACH ROW EXECUTE FUNCTION public.validate_tournament_protocol_awards();
