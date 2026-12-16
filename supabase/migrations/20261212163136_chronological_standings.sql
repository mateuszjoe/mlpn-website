-- Match order follows the actual kick-off. A postponed round may finish last.
CREATE OR REPLACE FUNCTION public.mlpn_team_form(p_season uuid, p_league uuid)
RETURNS TABLE(team_id uuid, form_last5 jsonb, wins integer, unbeaten integer, winless integer)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
  WITH results AS (
    SELECT x.team_id, t.name AS opponent, x.gf, x.ga,
           CASE WHEN m.status = 'walkover_home' THEN CASE WHEN x.home THEN 'W' ELSE 'L' END
                WHEN m.status = 'walkover_away' THEN CASE WHEN x.home THEN 'L' ELSE 'W' END
                WHEN x.gf > x.ga THEN 'W' WHEN x.gf = x.ga THEN 'D' ELSE 'L' END AS result,
           row_number() OVER (PARTITION BY x.team_id ORDER BY m.match_date DESC NULLS LAST,
             m.match_time DESC NULLS LAST, m.round DESC, m.id ASC) AS n
    FROM public.matches m
    CROSS JOIN LATERAL (VALUES
      (m.home_team_id, m.away_team_id, m.home_goals, m.away_goals, true),
      (m.away_team_id, m.home_team_id, m.away_goals, m.home_goals, false)
    ) x(team_id, opponent_id, gf, ga, home)
    JOIN public.teams t ON t.id = x.opponent_id
    WHERE m.season_id = p_season AND m.league_id = p_league
      AND m.status IN ('completed','walkover_home','walkover_away')
  )
  SELECT r.team_id,
    jsonb_agg(jsonb_build_object('result', result, 'opponent', opponent, 'score', gf || ':' || ga)
              ORDER BY n) FILTER (WHERE n <= 5),
    coalesce(min(n) FILTER (WHERE result <> 'W') - 1, count(*))::integer,
    coalesce(min(n) FILTER (WHERE result = 'L') - 1, count(*))::integer,
    coalesce(min(n) FILTER (WHERE result = 'W') - 1, count(*))::integer
  FROM results r GROUP BY r.team_id;
$$;
REVOKE ALL ON FUNCTION public.mlpn_team_form(uuid, uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.recalculate_standings()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
    v_season_id UUID;
    v_league_id UUID;
    v_points_win INTEGER;
    v_points_draw INTEGER;
    v_points_loss INTEGER;
    v_wo_goals_winner INTEGER;
    v_wo_goals_loser INTEGER;
BEGIN
    -- Okresl ktory sezon/liga
    IF TG_OP = 'DELETE' THEN
        v_season_id := OLD.season_id;
        v_league_id := OLD.league_id;
    ELSE
        v_season_id := NEW.season_id;
        v_league_id := NEW.league_id;
    END IF;

    -- The draft wizard initializes standings once after saving all fixtures.
    IF (TG_OP = 'INSERT' AND NEW.status = 'scheduled' OR TG_OP = 'DELETE' AND OLD.status = 'scheduled')
        AND EXISTS (SELECT 1 FROM public.seasons WHERE id = v_season_id AND status = 'planned') THEN
        RETURN NULL;
    END IF;

    -- Pobierz konfiguracje punktacji
    SELECT
        COALESCE(points_win, 3),
        COALESCE(points_draw, 1),
        COALESCE(points_loss, 0),
        COALESCE(walkover_goals_winner, 3),
        COALESCE(walkover_goals_loser, 0)
    INTO v_points_win, v_points_draw, v_points_loss, v_wo_goals_winner, v_wo_goals_loser
    FROM public.season_leagues
    WHERE season_id = v_season_id AND league_id = v_league_id;

    -- Domyslne wartosci jesli brak konfiguracji
    v_points_win := COALESCE(v_points_win, 3);
    v_points_draw := COALESCE(v_points_draw, 1);
    v_points_loss := COALESCE(v_points_loss, 0);
    v_wo_goals_winner := COALESCE(v_wo_goals_winner, 3);
    v_wo_goals_loser := COALESCE(v_wo_goals_loser, 0);

    -- Usun stare standings dla tej ligi w tym sezonie
    DELETE FROM public.standings
    WHERE season_id = v_season_id AND league_id = v_league_id;

    -- Przelicz i wstaw nowe standings
    INSERT INTO public.standings (
        season_id, league_id, team_id,
        played, won, drawn, lost,
        goals_for, goals_against, points, position,
        form_last5, streak_wins, streak_unbeaten, streak_winless
    )
    WITH match_results AS (
        -- Perspektywa gospodarza
        SELECT
            home_team_id AS team_id,
            round,
            CASE
                WHEN status IN ('walkover_home') THEN v_wo_goals_winner
                WHEN status IN ('walkover_away') THEN v_wo_goals_loser
                ELSE COALESCE(home_goals, 0)
            END AS gf,
            CASE
                WHEN status IN ('walkover_home') THEN v_wo_goals_loser
                WHEN status IN ('walkover_away') THEN v_wo_goals_winner
                ELSE COALESCE(away_goals, 0)
            END AS ga,
            CASE
                WHEN status = 'walkover_home' THEN 'W'
                WHEN status = 'walkover_away' THEN 'L'
                WHEN home_goals > away_goals THEN 'W'
                WHEN home_goals = away_goals THEN 'D'
                ELSE 'L'
            END AS result
        FROM public.matches
        WHERE season_id = v_season_id
          AND league_id = v_league_id
          AND status IN ('completed', 'walkover_home', 'walkover_away')

        UNION ALL

        -- Perspektywa goscia
        SELECT
            away_team_id AS team_id,
            round,
            CASE
                WHEN status IN ('walkover_away') THEN v_wo_goals_winner
                WHEN status IN ('walkover_home') THEN v_wo_goals_loser
                ELSE COALESCE(away_goals, 0)
            END AS gf,
            CASE
                WHEN status IN ('walkover_away') THEN v_wo_goals_loser
                WHEN status IN ('walkover_home') THEN v_wo_goals_winner
                ELSE COALESCE(home_goals, 0)
            END AS ga,
            CASE
                WHEN status = 'walkover_away' THEN 'W'
                WHEN status = 'walkover_home' THEN 'L'
                WHEN away_goals > home_goals THEN 'W'
                WHEN home_goals = away_goals THEN 'D'
                ELSE 'L'
            END AS result
        FROM public.matches
        WHERE season_id = v_season_id
          AND league_id = v_league_id
          AND status IN ('completed', 'walkover_home', 'walkover_away')
    ),
    -- Agregacja punktow i bramek
    aggregated AS (
        SELECT
            team_id,
            COUNT(*) AS played,
            SUM(CASE WHEN result = 'W' THEN 1 ELSE 0 END) AS won,
            SUM(CASE WHEN result = 'D' THEN 1 ELSE 0 END) AS drawn,
            SUM(CASE WHEN result = 'L' THEN 1 ELSE 0 END) AS lost,
            SUM(gf) AS goals_for,
            SUM(ga) AS goals_against,
            SUM(CASE
                WHEN result = 'W' THEN v_points_win
                WHEN result = 'D' THEN v_points_draw
                ELSE v_points_loss
            END) AS points
        FROM match_results
        GROUP BY team_id
    ),
    form_data AS (
        SELECT * FROM public.mlpn_team_form(v_season_id, v_league_id)
    ),
    -- Wszystkie druzyny w lidze (w tym te bez meczow)
    all_teams AS (
        SELECT st.team_id
        FROM public.season_teams st
        WHERE st.season_id = v_season_id AND st.league_id = v_league_id
    ),
    -- Ranking
    ranked AS (
        SELECT
            at.team_id,
            COALESCE(a.played, 0) AS played,
            COALESCE(a.won, 0) AS won,
            COALESCE(a.drawn, 0) AS drawn,
            COALESCE(a.lost, 0) AS lost,
            COALESCE(a.goals_for, 0) AS goals_for,
            COALESCE(a.goals_against, 0) AS goals_against,
            COALESCE(a.points, 0) AS points,
            COALESCE(fd.form_last5, '[]'::jsonb) AS form_last5,
            COALESCE(fd.wins, 0) AS streak_wins,
            COALESCE(fd.unbeaten, 0) AS streak_unbeaten,
            COALESCE(fd.winless, 0) AS streak_winless,
            ROW_NUMBER() OVER (
                ORDER BY
                    COALESCE(a.points, 0) DESC,
                    (COALESCE(a.goals_for, 0) - COALESCE(a.goals_against, 0)) DESC,
                    COALESCE(a.goals_for, 0) DESC,
                    t.name ASC
            ) AS position
        FROM all_teams at
        LEFT JOIN aggregated a ON a.team_id = at.team_id
        LEFT JOIN form_data fd ON fd.team_id = at.team_id
        JOIN public.teams t ON t.id = at.team_id
    )
    SELECT
        v_season_id, v_league_id, team_id,
        played, won, drawn, lost,
        goals_for, goals_against, points,
        position::INTEGER,
        form_last5,
        streak_wins,
        streak_unbeaten,
        streak_winless
    FROM ranked;

    -- Reorder only after totals/form have been calculated by the existing logic.
    UPDATE public.standings AS s
    SET position = ranked.position
    FROM public.rank_existing_standings(v_season_id, v_league_id) AS ranked
    WHERE s.season_id = v_season_id AND s.league_id = v_league_id
      AND s.team_id = ranked.team_id AND s.position IS DISTINCT FROM ranked.position;

    RETURN NULL;
END;
$function$;
REVOKE ALL ON FUNCTION public.recalculate_standings() FROM PUBLIC, anon, authenticated;

-- Only repair derived form for the verified season. Preserve positions, points and archive imports.
WITH leagues AS (
    SELECT DISTINCT s.season_id, s.league_id
    FROM public.standings s JOIN public.seasons se ON se.id = s.season_id
    WHERE se.year = 2026
), updated AS (
    SELECT l.*, f.* FROM leagues l
    CROSS JOIN LATERAL public.mlpn_team_form(l.season_id, l.league_id) f
)
UPDATE public.standings AS s
SET form_last5 = u.form_last5, streak_wins = u.wins, streak_unbeaten = u.unbeaten, streak_winless = u.winless
FROM updated u WHERE s.season_id = u.season_id AND s.league_id = u.league_id AND s.team_id = u.team_id
  AND (s.form_last5, s.streak_wins, s.streak_unbeaten, s.streak_winless)
      IS DISTINCT FROM (u.form_last5, u.wins, u.unbeaten, u.winless);
