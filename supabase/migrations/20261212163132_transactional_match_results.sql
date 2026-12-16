-- Single-snapshot reads prevent mixing a stale score with newer events/attendance.
-- Keep RLS in force for all reads and writes, including the match duty assignment.
CREATE OR REPLACE FUNCTION public.read_match_protocol(p_match_id uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public, pg_temp AS $$
  SELECT doc || jsonb_build_object('revision', md5(doc::text))
  FROM (
    SELECT jsonb_build_object(
      'id', m.id, 'season_id', m.season_id, 'league_id', m.league_id,
      'home_team_id', m.home_team_id, 'away_team_id', m.away_team_id,
      'status', m.status, 'home_goals', m.home_goals, 'away_goals', m.away_goals,
      'referee_id', m.referee_id, 'video_url', m.video_url, 'mvp_player_id', m.mvp_player_id,
      'updated_at', m.updated_at,
      'events', COALESCE((
        SELECT jsonb_agg(to_jsonb(e) || jsonb_build_object(
          'player', jsonb_build_object('id', p.id, 'display_name', p.display_name, 'position', p.position),
          'assist', jsonb_build_object('id', a.id, 'display_name', a.display_name, 'position', a.position))
          ORDER BY e.event_order, e.minute, e.id)
        FROM public.match_events e
        LEFT JOIN public.players p ON p.id = e.player_id
        LEFT JOIN public.players a ON a.id = e.assist_player_id
        WHERE e.match_id = m.id
      ), '[]'::jsonb),
      'lineups', COALESCE((
        SELECT jsonb_agg(to_jsonb(l) || jsonb_build_object(
          'players', jsonb_build_object('id', p.id, 'display_name', p.display_name, 'position', p.position))
          ORDER BY l.id)
        FROM public.match_lineups l LEFT JOIN public.players p ON p.id = l.player_id
        WHERE l.match_id = m.id
      ), '[]'::jsonb)
    ) AS doc
    FROM public.matches m
    WHERE m.id = p_match_id AND auth.uid() IS NOT NULL
      AND public.has_any_permission(ARRAY['results.enter', 'results.edit'])
  ) snapshot;
$$;

CREATE OR REPLACE FUNCTION public.save_match_protocol(
  p_match_id uuid, p_revision text, p_patch jsonb, p_lineups jsonb, p_events jsonb
)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $$
DECLARE
  previous public.matches;
  proposed public.matches;
  removed uuid[];
  old_assist uuid;
  entry record;
  affected integer;
  last_order integer;
BEGIN
  IF auth.uid() IS NULL OR NOT COALESCE(public.has_any_permission(ARRAY['results.enter','results.edit']), false) THEN
    RAISE EXCEPTION 'Brak uprawnień do zapisania wyniku';
  END IF;
  SELECT * INTO previous FROM public.matches WHERE id = p_match_id FOR UPDATE;
  IF NOT FOUND OR NOT COALESCE(public.can_edit_match_lineup(p_match_id), false)
     OR NOT EXISTS (SELECT 1 FROM public.seasons WHERE id = previous.season_id AND status = 'active') THEN
    RAISE EXCEPTION 'Mecz nie jest dostępny do edycji';
  END IF;
  -- The live editor can also update a child row directly. Serialize those
  -- writes before comparing revisions, not after reading the previous state.
  PERFORM 1 FROM public.match_events WHERE match_id=p_match_id ORDER BY id FOR UPDATE;
  PERFORM 1 FROM public.match_lineups WHERE match_id=p_match_id ORDER BY id FOR UPDATE;
  IF p_revision IS NULL OR p_revision IS DISTINCT FROM (public.read_match_protocol(p_match_id)->>'revision') THEN
    RAISE EXCEPTION 'Ktoś zmienił protokół. Wczytaj mecz ponownie.' USING ERRCODE = '40001';
  END IF;
  IF jsonb_typeof(p_patch) IS DISTINCT FROM 'object'
    OR (p_patch - ARRAY['home_goals','away_goals','status','video_url','referee_id','mvp_player_id']) <> '{}'::jsonb THEN
    RAISE EXCEPTION 'Nieprawidłowe dane meczu';
  END IF;
  proposed := jsonb_populate_record(previous, p_patch);
  IF p_patch ?| ARRAY['home_goals','away_goals','status'] AND
     (proposed.home_goals < 0 OR proposed.away_goals < 0 OR
     (proposed.status = 'completed' AND (proposed.home_goals IS NULL OR proposed.away_goals IS NULL))) THEN
    RAISE EXCEPTION 'Nieprawidłowy wynik meczu';
  END IF;
  IF p_lineups IS NOT NULL AND jsonb_typeof(p_lineups) <> 'array' THEN
    RAISE EXCEPTION 'Nieprawidłowa lista obecności';
  END IF;
  IF p_events IS NOT NULL AND (
       jsonb_typeof(p_events->'add') IS DISTINCT FROM 'array'
       OR jsonb_typeof(p_events->'remove') IS DISTINCT FROM 'array'
       OR jsonb_typeof(p_events->'assists') IS DISTINCT FROM 'array') THEN
    RAISE EXCEPTION 'Nieprawidłowe zmiany zdarzeń';
  END IF;
  -- Validate before applying any changes. Some historical protocols have
  -- scorers/assistants but no lineup, and players may have since transferred.
  IF EXISTS (
    WITH recorded AS (
      SELECT team_id, player_id FROM public.match_lineups WHERE match_id = p_match_id
      UNION ALL
      SELECT team_id, player_id FROM public.match_events WHERE match_id = p_match_id
      UNION ALL
      SELECT team_id, assist_player_id FROM public.match_events WHERE match_id = p_match_id
    ), requested AS (
      SELECT team_id, player_id FROM jsonb_to_recordset(p_lineups) l(team_id uuid, player_id uuid)
      UNION ALL
      SELECT e.team_id, p.player_id
      FROM jsonb_to_recordset(p_events->'add') e(team_id uuid, player_id uuid, assist_player_id uuid)
      CROSS JOIN LATERAL (VALUES (e.player_id), (e.assist_player_id)) p(player_id)
      UNION ALL
      SELECT e.team_id, x.assist_player_id
      FROM jsonb_to_recordset(p_events->'assists') x(id uuid, assist_player_id uuid)
      JOIN public.match_events e ON e.id = x.id AND e.match_id = p_match_id
      UNION ALL
      SELECT NULL::uuid, proposed.mvp_player_id
      WHERE proposed.mvp_player_id IS DISTINCT FROM previous.mvp_player_id
    )
    SELECT 1 FROM requested r
    WHERE r.player_id IS NOT NULL
      AND NOT EXISTS (
        SELECT 1 FROM recorded x WHERE x.player_id = r.player_id AND (r.team_id IS NULL OR x.team_id = r.team_id)
      )
      AND NOT EXISTS (
        SELECT 1 FROM public.team_players tp
        WHERE tp.season_id = previous.season_id AND tp.league_id = previous.league_id
          AND tp.player_id = r.player_id AND tp.left_date IS NULL
          AND tp.team_id IN (previous.home_team_id, previous.away_team_id)
          AND (r.team_id IS NULL OR tp.team_id = r.team_id)
      )
  ) THEN
    RAISE EXCEPTION 'Zawodnik nie należy do kadry tej drużyny w wybranej lidze i sezonie. Wczytaj mecz ponownie.';
  END IF;
  IF p_patch <> '{}'::jsonb THEN
    UPDATE public.matches SET
      status = proposed.status, home_goals = proposed.home_goals, away_goals = proposed.away_goals,
      video_url = proposed.video_url, mvp_player_id = proposed.mvp_player_id,
      referee_id = proposed.referee_id,
      referee = CASE WHEN p_patch ? 'referee_id'
        THEN (SELECT full_name FROM public.referees WHERE id = proposed.referee_id)
        ELSE previous.referee END
    WHERE id = p_match_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'Brak uprawnień do zmiany meczu'; END IF;
  END IF;

  -- NULL means unchanged, [] means explicitly clear the attendance.
  -- Keep shirt numbers, IDs and starter flags on unchanged rows.
  IF p_lineups IS NOT NULL THEN
    IF EXISTS (
      SELECT 1 FROM jsonb_to_recordset(p_lineups) l(match_id uuid, team_id uuid, player_id uuid)
      WHERE l.match_id IS DISTINCT FROM p_match_id OR l.player_id IS NULL OR l.team_id IS NULL
        OR l.team_id NOT IN (previous.home_team_id,previous.away_team_id)
    ) THEN RAISE EXCEPTION 'Nieprawidłowa lista obecności'; END IF;
    DELETE FROM public.match_lineups ml WHERE ml.match_id = p_match_id AND NOT EXISTS (
      SELECT 1 FROM jsonb_to_recordset(p_lineups) l(team_id uuid,player_id uuid)
      WHERE l.player_id = ml.player_id AND l.team_id = ml.team_id
    );
    INSERT INTO public.match_lineups (match_id,team_id,player_id,is_starter,shirt_number,position_played)
    SELECT p_match_id,l.team_id,l.player_id,true,l.shirt_number,l.position_played
    FROM jsonb_to_recordset(p_lineups) l(team_id uuid,player_id uuid,shirt_number integer,position_played text)
    WHERE NOT EXISTS (SELECT 1 FROM public.match_lineups ml WHERE ml.match_id=p_match_id
      AND ml.player_id=l.player_id AND ml.team_id=l.team_id);
    IF (SELECT count(*) FROM public.match_lineups WHERE match_id=p_match_id) <> jsonb_array_length(p_lineups) THEN
      RAISE EXCEPTION 'Nie udało się zapisać całej listy obecności';
    END IF;
  END IF;

  IF p_events IS NOT NULL THEN
    removed := ARRAY(SELECT value::uuid FROM jsonb_array_elements_text(p_events->'remove'));
    IF cardinality(removed) > 0 THEN
      DELETE FROM public.suspensions s USING public.match_events e
      WHERE e.match_id=p_match_id AND s.triggering_event_id=e.id AND e.id=ANY(removed);
      DELETE FROM public.match_events WHERE match_id=p_match_id AND id=ANY(removed);
      GET DIAGNOSTICS affected = ROW_COUNT;
      IF affected <> cardinality(removed) THEN RAISE EXCEPTION 'Nie udało się usunąć zdarzenia'; END IF;
    END IF;
    FOR entry IN SELECT * FROM jsonb_to_recordset(p_events->'assists') x(id uuid,assist_player_id uuid)
    LOOP
      SELECT assist_player_id INTO old_assist FROM public.match_events WHERE match_id=p_match_id AND id=entry.id;
      UPDATE public.match_events SET assist_player_id=entry.assist_player_id
      WHERE match_id=p_match_id AND id=entry.id AND event_type='GOAL' AND NOT is_own_goal
        AND player_id IS DISTINCT FROM entry.assist_player_id;
      IF NOT FOUND THEN RAISE EXCEPTION 'Nie można przypisać asysty'; END IF;
      -- Existing UPDATE trigger recalculates the new assistant only.
      IF old_assist IS NOT NULL THEN
        PERFORM public.recalculate_single_player_stats(p_match_id, old_assist);
      END IF;
    END LOOP;
    SELECT COALESCE(max(event_order),0) INTO last_order FROM public.match_events WHERE match_id=p_match_id;
    -- Insert individually so card accumulation triggers see only the cards so far.
    FOR entry IN SELECT * FROM jsonb_to_recordset(p_events->'add')
      x(team_id uuid, player_id uuid, event_type text, is_own_goal boolean, assist_player_id uuid)
    LOOP
      IF entry.team_id NOT IN (previous.home_team_id,previous.away_team_id)
         OR entry.player_id = entry.assist_player_id
         OR (entry.assist_player_id IS NOT NULL AND (entry.event_type <> 'GOAL' OR entry.is_own_goal))
         OR (entry.is_own_goal AND entry.event_type <> 'GOAL') THEN
        RAISE EXCEPTION 'Nieprawidłowe zdarzenie';
      END IF;
      last_order := last_order + 1;
      INSERT INTO public.match_events (match_id,team_id,player_id,event_type,is_own_goal,assist_player_id,event_order)
      VALUES (p_match_id,entry.team_id,entry.player_id,entry.event_type,entry.is_own_goal,entry.assist_player_id,last_order);
    END LOOP;
  END IF;
  PERFORM public.touch_match_result_edit(p_match_id);
END;
$$;

REVOKE ALL ON FUNCTION public.read_match_protocol(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.save_match_protocol(uuid, text, jsonb, jsonb, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.read_match_protocol(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.save_match_protocol(uuid, text, jsonb, jsonb, jsonb) TO authenticated;
