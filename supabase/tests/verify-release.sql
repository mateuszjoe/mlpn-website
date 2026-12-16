-- Run after all five release migrations on a copy of the MLPN database.
-- Read-only. Expect no missing functions/triggers and no mismatched teams.
BEGIN READ ONLY;
DO $$
DECLARE
  signature text;
  mismatches integer;
BEGIN
  FOREACH signature IN ARRAY ARRAY[
    'public.read_match_protocol(uuid)',
    'public.save_match_protocol(uuid,text,jsonb,jsonb,jsonb)',
    'public.save_mlpn_season(jsonb,jsonb)',
    'public.delete_mlpn_season(uuid,timestamp with time zone)',
    'public.mlpn_vote(uuid,uuid)',
    'public.mlpn_my_votes()',
    'public.mlpn_team_form(uuid,uuid)',
    'public.rank_existing_standings(uuid,uuid)',
    'public.save_tournament_document(jsonb,integer)',
    'public.validate_tournament_document_results()'
  ] LOOP
    IF to_regprocedure(signature) IS NULL THEN
      RAISE EXCEPTION 'Brak funkcji %', signature;
    END IF;
  END LOOP;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = 'public.tournament_documents'::regclass
        AND tgfoid = 'public.validate_tournament_document_results()'::regprocedure AND tgenabled IN ('O','A'))
     OR position('teamSources' IN pg_get_functiondef('public.validate_tournament_document_results()'::regprocedure)) = 0 THEN
    RAISE EXCEPTION 'Brak obsługi awansów do drugiej fazy grupowej';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = 'public.matches'::regclass
        AND tgfoid = 'public.recalculate_standings()'::regprocedure AND tgenabled IN ('O','A'))
      OR NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = 'public.poll_votes'::regclass
        AND tgfoid = 'public.update_poll_aggregates()'::regprocedure AND tgenabled IN ('O','A')) THEN
    RAISE EXCEPTION 'Brak aktywnego przeliczania tabel lub ankiet';
  END IF;
  IF (SELECT count(*) FROM public.seasons WHERE is_current) <> 1 THEN
    RAISE EXCEPTION 'Oczekiwano jednego bieżącego sezonu';
  END IF;
  WITH leagues AS (
    SELECT DISTINCT m.season_id, m.league_id FROM public.matches m
    JOIN public.seasons s ON s.id = m.season_id WHERE s.year = 2026
  ), checked AS (
    SELECT f.team_id, s.team_id IS NULL OR
      (s.form_last5,s.streak_wins,s.streak_unbeaten,s.streak_winless)
      IS DISTINCT FROM (f.form_last5,f.wins,f.unbeaten,f.winless) AS differs
    FROM leagues l CROSS JOIN LATERAL public.mlpn_team_form(l.season_id,l.league_id) f
    LEFT JOIN public.standings s ON s.season_id=l.season_id AND s.league_id=l.league_id AND s.team_id=f.team_id
  )
  SELECT CASE WHEN count(*) = 0 THEN -1 ELSE count(*) FILTER (WHERE differs) END INTO mismatches FROM checked;
  IF mismatches = -1 THEN RAISE EXCEPTION 'Brak wyników 2026 do porównania'; END IF;
  IF mismatches > 0 THEN RAISE EXCEPTION 'Liczba rozbieżności w tabelach 2026 – %', mismatches; END IF;
END $$;
COMMIT;
