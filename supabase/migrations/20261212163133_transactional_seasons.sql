-- Save the form or a complete fixture draft with one PostgREST transaction.
-- Keep RLS in force. A failed validation, FK, permission or trigger rolls back
-- the switch of is_current and every child's write together.
create or replace function public.save_mlpn_season(p_season jsonb, p_schedule jsonb default null)
returns uuid language plpgsql security invoker set search_path = '' as $$
declare
  target uuid := (p_season->>'id')::uuid;
  creating boolean := target is null;
  make_current boolean := (p_season->>'is_current')::boolean;
  requested_status text := p_season->>'status';
  prior public.seasons%rowtype;
  start_day date := (p_season->>'start_date')::date;
  end_day date := (p_season->>'end_date')::date;
  season_year integer := (p_season->>'year')::integer;
  season_name text := nullif(btrim(p_season->>'name'), '');
  league record;
begin
  if auth.uid() is null
     or ((creating or p_schedule is not null) and public.has_permission('seasons.generate') is not true)
     or ((not creating or make_current) and public.has_permission('seasons.edit') is not true)
     or (not creating and p_schedule is not null and public.has_permission('seasons.delete') is not true)
  then raise exception 'Brak uprawnień do zapisu sezonu.' using errcode = '42501'; end if;

  if make_current is null or season_year is null or season_name is null or requested_status is null
     or end_day < start_day then raise exception 'Nieprawidłowe dane sezonu.'; end if;
  if p_schedule is not null and (
    (make_current and requested_status <> 'active') or (not make_current and requested_status <> 'planned')
    or jsonb_typeof(p_schedule->'players') is distinct from 'array'
    or coalesce(jsonb_array_length(p_schedule->'teams'),0) < 2
    or coalesce(jsonb_array_length(p_schedule->'leagues'),0) = 0
    or coalesce(jsonb_array_length(p_schedule->'matches'),0) = 0
  ) then raise exception 'Niekompletny projekt sezonu.'; end if;

  -- Serialize switches from both the wizard and the standalone season form.
  perform pg_advisory_xact_lock(hashtext('mlpn.seasons'));
  if not creating then
    select * into prior from public.seasons where id = target for update;
    if not found or prior.updated_at is distinct from (p_season->>'updated_at')::timestamptz then
      raise exception 'Sezon został zmieniony lub usunięty. Wczytaj dane ponownie.';
    end if;
    if prior.is_current and not make_current then
      raise exception 'Wybierz inny sezon jako bieżący przed odznaczeniem tego sezonu.';
    end if;
    if p_schedule is not null then
      if prior.status <> 'planned' or prior.is_current then
        raise exception 'Można zastąpić wyłącznie terminarz sezonu planowanego.';
      end if;
      -- Lock fixtures before checking attendance, results and linked records.
      perform 1 from public.matches where season_id = target order by id for update;
      if exists (
        select 1 from public.matches m where m.season_id = target and (
          m.status <> 'scheduled' or m.home_goals is not null or m.away_goals is not null
          or m.mvp_player_id is not null or m.referee_id is not null or m.referee is not null
          or m.gallery_url is not null or m.video_url is not null or m.notes is not null
          or exists (select 1 from public.match_events e where e.match_id = m.id)
          or exists (select 1 from public.match_lineups l where l.match_id = m.id)
          or exists (select 1 from public.active_match_assignments a where a.match_id = m.id)
          or exists (select 1 from public.typer_predictions p where p.match_id = m.id)
          or exists (select 1 from public.typer_round_config_matches c where c.match_id = m.id)
          or exists (select 1 from public.news n where n.related_match_id = m.id)
          or exists (select 1 from public.gallery_albums g where g.match_id = m.id)
        )
      ) or exists (select 1 from public.team_players where season_id = target and left_date is not null)
        or exists (select 1 from public.season_teams where season_id = target and left_round is not null)
      then raise exception 'Terminarz zawiera już dane meczowe, powiązania lub historię zmian. Nie można go zastąpić.'; end if;

      delete from public.matches where season_id = target;
      delete from public.standings where season_id = target;
      delete from public.team_players where season_id = target;
      delete from public.season_teams where season_id = target;
      delete from public.season_leagues where season_id = target;
      if exists (select 1 from public.matches where season_id = target)
        or exists (select 1 from public.standings where season_id = target)
        or exists (select 1 from public.team_players where season_id = target)
        or exists (select 1 from public.season_teams where season_id = target)
        or exists (select 1 from public.season_leagues where season_id = target)
      then raise exception 'Nie udało się zastąpić projektu w całości.'; end if;
    end if;
  end if;

  -- New wizard seasons remain planned during bulk scheduling. No other session
  -- can see this intermediate state. Standings are initialized once per league.
  if creating then
    insert into public.seasons(year, name, start_date, end_date, status, is_current)
      values (season_year, season_name, start_day, end_day,
        case when p_schedule is not null then 'planned' else requested_status end, false)
      returning id into target;
    if target is null then raise exception 'Nie udało się utworzyć sezonu.'; end if;
  end if;

  if p_schedule is null and creating then
    insert into public.season_leagues (season_id, league_id, promotion_spots, relegation_spots)
      select target, id, case when code = '1st' then 0 else 2 end,
        case when code = '3rd' then 0 else 2 end from public.leagues;
    if not found then raise exception 'Brak lig dla nowego sezonu.'; end if;
  elsif p_schedule is not null then
    insert into public.season_leagues(
      season_id, league_id, points_win, points_draw, points_loss, walkover_points_winner,
      walkover_goals_winner, walkover_goals_loser, promotion_spots, relegation_spots,
      yellow_card_suspension_threshold, total_rounds)
      select target, x.league_id, x.points_win, x.points_draw, x.points_loss, x.walkover_points_winner,
        x.walkover_goals_winner, x.walkover_goals_loser, x.promotion_spots, x.relegation_spots,
        x.yellow_card_suspension_threshold, x.total_rounds
      from jsonb_populate_recordset(null::public.season_leagues, p_schedule->'leagues') x;

    insert into public.season_teams (season_id, league_id, team_id)
      select target, x.league_id, x.team_id
      from jsonb_populate_recordset(null::public.season_teams, p_schedule->'teams') x
      join public.season_leagues sl on sl.season_id = target and sl.league_id = x.league_id;
    if (select count(*) from public.season_teams where season_id = target) <> jsonb_array_length(p_schedule->'teams')
      then raise exception 'Drużyna bez przypisanej ligi.'; end if;

    insert into public.team_players (season_id, league_id, team_id, player_id, joined_date, shirt_number, is_captain)
      select target, x.league_id, x.team_id, x.player_id, coalesce(x.joined_date, start_day,
        (select min(match_date) from jsonb_populate_recordset(null::public.matches, p_schedule->'matches'))),
        x.shirt_number, x.is_captain
      from jsonb_populate_recordset(null::public.team_players, p_schedule->'players') x
      join public.season_teams st on st.season_id = target and st.league_id = x.league_id and st.team_id = x.team_id;
    if (select count(*) from public.team_players where season_id = target) <> jsonb_array_length(p_schedule->'players')
      then raise exception 'Nie udało się zapisać wszystkich zawodników.'; end if;

    insert into public.matches (season_id, league_id, round, home_team_id, away_team_id, match_date, match_time)
      select target, x.league_id, x.round, x.home_team_id, x.away_team_id, x.match_date, x.match_time
      from jsonb_populate_recordset(null::public.matches, p_schedule->'matches') x
      join public.season_leagues sl on sl.season_id = target and sl.league_id = x.league_id
      join public.season_teams h on h.season_id = target and h.league_id = x.league_id and h.team_id = x.home_team_id
      join public.season_teams a on a.season_id = target and a.league_id = x.league_id and a.team_id = x.away_team_id
      where x.round between 1 and sl.total_rounds and x.match_date is not null and x.match_time is not null;
    if (select count(*) from public.matches where season_id = target) <> jsonb_array_length(p_schedule->'matches')
      or exists (select 1 from public.matches where season_id = target group by match_date, match_time having count(*) > 1)
      or exists (select 1 from public.matches m cross join lateral (values(m.home_team_id),(m.away_team_id)) t(team)
        where m.season_id = target group by m.round, t.team having count(*) > 1)
    then raise exception 'Brak terminu, nieprawidłowa para lub kolizja meczów.'; end if;

    for league in
      select sl.league_id, sl.total_rounds, count(st.team_id)::integer as n from public.season_leagues sl
        left join public.season_teams st on st.season_id = sl.season_id and st.league_id = sl.league_id
        where sl.season_id = target group by sl.league_id, sl.total_rounds
    loop
      if league.n < 2 or league.total_rounds is distinct from 2 * (league.n - 1 + league.n % 2)
        or (select count(distinct (home_team_id,away_team_id)) from public.matches
          where season_id = target and league_id = league.league_id) <> league.n * (league.n - 1)
      then raise exception 'Niepełny terminarz ligi.'; end if;
      perform public.initialize_standings(target, league.league_id);
      if (select count(*) from public.standings where season_id = target and league_id = league.league_id) <> league.n
        then raise exception 'Nie udało się utworzyć tabeli ligi.'; end if;
    end loop;
  end if;

  if make_current then
    update public.seasons set is_current = false, updated_at = clock_timestamp() where is_current and id <> target;
  end if;
  if not creating or make_current then
    update public.seasons set year = season_year, name = season_name, status = requested_status,
      start_date = start_day, end_date = end_day, is_current = make_current, updated_at = clock_timestamp()
      where id = target;
    if not found then raise exception 'Brak potwierdzenia zapisu sezonu.'; end if;
  end if;
  return target;
end;
$$;

revoke all on function public.save_mlpn_season(jsonb,jsonb) from public, anon;
grant execute on function public.save_mlpn_season(jsonb,jsonb) to authenticated;

-- The dependencies removed by the explicit delete confirmation must also
-- roll back if a concurrent edit or a rejected deletion blocks the last step.
create or replace function public.delete_mlpn_season(p_id uuid, p_updated_at timestamptz)
returns uuid language plpgsql security invoker set search_path = '' as $$
begin
  if auth.uid() is null or public.has_permission('seasons.delete') is not true then
    raise exception 'Brak uprawnień do usunięcia sezonu.' using errcode = '42501';
  end if;
  perform pg_advisory_xact_lock(hashtext('mlpn.seasons'));
  perform 1 from public.seasons where id = p_id and not is_current and updated_at = p_updated_at for update;
  if not found then raise exception 'Sezon jest bieżący, został zmieniony albo już nie istnieje.'; end if;
  delete from public.news where season_id = p_id;
  delete from public.polls where season_id = p_id;
  delete from public.gallery_albums where season_id = p_id;
  delete from public.tournaments where season_id = p_id;
  delete from public.seasons where id = p_id and not is_current;
  if not found then raise exception 'Nie udało się usunąć sezonu.'; end if;
  return p_id;
end;
$$;

revoke all on function public.delete_mlpn_season(uuid,timestamptz) from public, anon;
grant execute on function public.delete_mlpn_season(uuid,timestamptz) to authenticated;
