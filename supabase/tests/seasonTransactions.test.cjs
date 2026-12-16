const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { PGlite } = require('@electric-sql/pglite');

const migration = name => fs.readFileSync(path.join(__dirname, '../migrations', name + '.sql'), 'utf8');
const uuid = n => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
const previous = uuid(1), league = uuid(2), a = uuid(3), b = uuid(4), player = uuid(5);
const season = { year: 2027, name: 'Sezon 2027', status: 'planned', is_current: false };
const schedule = {
  leagues: [{
    league_id: league, points_win: 3, points_draw: 1, points_loss: 0, walkover_points_winner: 3,
    walkover_goals_winner: 3, walkover_goals_loser: 0, promotion_spots: 0, relegation_spots: 2,
    yellow_card_suspension_threshold: 3, total_rounds: 2,
  }],
  teams: [a, b].map(team_id => ({ league_id: league, team_id })),
  players: [{ league_id: league, team_id: a, player_id: player, shirt_number: 1, is_captain: true }],
  matches: [a, b].map((home_team_id, i) => ({
    league_id: league, home_team_id, away_team_id: i ? a : b, round: i + 1,
    match_date: i ? '2027-04-10' : '2027-04-03', match_time: '13:00',
  })),
};

test('season drafts and publication in an isolated PostgreSQL instance', async t => {
  const db = new PGlite();
  t.after(() => db.close());
  const initialize = migration('20261027113141_secure_admin_rpc_and_contact_inbox')
    .split('CREATE OR REPLACE FUNCTION public.initialize_standings(')[1].split('REVOKE ALL ON FUNCTION')[0];
  await db.exec(`
    CREATE ROLE anon;
    CREATE ROLE authenticated;
    CREATE ROLE service_role;
    CREATE SCHEMA auth;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$ SELECT '${uuid(9)}'::uuid $$;
    CREATE FUNCTION public.has_permission(text) RETURNS boolean LANGUAGE sql AS $$
      SELECT current_setting('mlpn.deny',true) IS DISTINCT FROM $1
    $$;
    CREATE FUNCTION public.has_any_permission(text[]) RETURNS boolean LANGUAGE sql AS $$ SELECT true $$;
    ${migration('001_core_tables')}
    ${migration('002_players_tables')}
    ${migration('003_matches_tables')}
    ALTER TABLE matches ADD COLUMN referee_id uuid;
    ${migration('004_statistics_tables').split('-- PLAYER_SEASON_STATS')[0]}
    CREATE TABLE active_match_assignments(match_id uuid);
    CREATE TABLE typer_predictions(match_id uuid);
    CREATE TABLE typer_round_config_matches(match_id uuid);
    CREATE TABLE gallery_albums(match_id uuid,season_id uuid);
    CREATE TABLE news(related_match_id uuid,season_id uuid);
    CREATE TABLE polls(season_id uuid);
    CREATE TABLE tournaments(season_id uuid);
    CREATE OR REPLACE FUNCTION public.initialize_standings(${initialize}
    INSERT INTO seasons (id,year,name,status,is_current) VALUES ('${previous}',2026,'Sezon 2026','completed',true);
    INSERT INTO leagues (id,name,code) VALUES ('${league}','I Liga','1st');
    INSERT INTO teams(id,name,abbreviation) VALUES ('${a}','Team A','A'),('${b}','Team B','B');
    INSERT INTO players(id,first_name,last_name,position) VALUES ('${player}','Test','Player','BR');
    ${migration('20261212163133_transactional_seasons')}
    ${migration('20261108164825_head_to_head_standings')}
    ${migration('20261212163136_chronological_standings')}
    CREATE TRIGGER trg_recalculate_standings AFTER INSERT OR UPDATE OR DELETE ON public.matches
      FOR EACH ROW EXECUTE FUNCTION public.recalculate_standings();
    GRANT USAGE ON SCHEMA auth TO authenticated;
    GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO authenticated;
    ALTER TABLE seasons ENABLE ROW LEVEL SECURITY;
    CREATE POLICY view_seasons ON seasons FOR SELECT USING (true);
    CREATE POLICY insert_seasons ON seasons FOR INSERT WITH CHECK (has_permission('seasons.generate'));
    CREATE POLICY change_seasons ON seasons FOR UPDATE USING (has_permission('seasons.edit'));
    CREATE POLICY delete_seasons ON seasons FOR DELETE USING (has_permission('seasons.delete'));
    SET ROLE authenticated;
  `);
  const query = async (q, args) => (await db.query(q, args)).rows;
  const save = async (s, draft = null) =>
    (await query('select public.save_mlpn_season($1,$2) id', [s,draft]))[0].id;
  const remove = s => query('select public.delete_mlpn_season($1,$2)', [s.id,s.updated_at]);
  const read = async year => (await query('select row_to_json(s) season from seasons s where year = $1', [year]))[0]?.season;
  const state = () => query(`
    select id,year,is_current,status,
      (select array_agg(id order by id) from matches where season_id = s.id) matches,
      (select array_agg(id order by id) from team_players where season_id = s.id) roster,
      (select array_agg(id order by id) from standings where season_id = s.id) standings
    from seasons s order by year`);
  await t.test('rejects anonymous calls and missing granular permission', async () => {
    await db.exec('set role anon');
    await assert.rejects(save(season, schedule), {code:'42501'});
    await db.exec("set role authenticated; set mlpn.deny='seasons.generate'");
    await assert.rejects(save(season, schedule), {code:'42501'});
    await db.exec("set mlpn.deny='seasons.edit'");
    await assert.rejects(save({...season,is_current:true,status:'active'}, schedule), {code:'42501'});
    await db.exec('reset mlpn.deny');
  });
  await t.test('saves the entire plan and does not change the current season', async () => {
    const id = await save(season,schedule);
    const [old, next] = await state();
    assert.equal(old.is_current,true);
    assert.equal(next.id,id);
    assert.equal(next.status,'planned');
    assert.equal(next.is_current,false);
    assert.equal(next.matches.length,2);
    assert.equal(next.roster.length,1);
    assert.equal(next.standings.length,2);
    assert.deepEqual(await query("select joined_date::text from team_players"), [{joined_date:'2027-04-03'}]);
  });
  await t.test('retry of same year preserves every stored ID', async () => {
    const initial = await state();
    await assert.rejects(save(season,schedule), {code:'23505'});
    assert.deepEqual(await state(),initial);
  });
  await t.test('rolls back a replacement if a roster insert fails or fixtures are incomplete', async () => {
    const planned = await read(2027);
    const initial = await state();
    await assert.rejects(save(planned,{...schedule,players:[{...schedule.players[0],player_id:uuid(999)}]}), {code:'23503'});
    await assert.rejects(save(planned,{...schedule,matches:[schedule.matches[0]]}), /Niepełny/);
    assert.deepEqual(await state(),initial);
  });
  await t.test('refuses to overwrite a draft with attendance or an existing result', async () => {
    const planned = await read(2027);
    const initial = await state();
    await db.exec(`insert into match_lineups(match_id,team_id,player_id) select id,'${a}','${player}' from matches limit 1`);
    await assert.rejects(save(planned,schedule), /dane meczowe/);
    assert.deepEqual(await state(),initial);
    await db.exec("delete from match_lineups; update matches set status='completed',home_goals=2,away_goals=1");
    await assert.rejects(save(planned,schedule), /dane meczowe/);
    await db.exec("update matches set status='scheduled',home_goals=null,away_goals=null");
  });
  await t.test('refuses to clear/delete the current season and rolls back a failed switch', async () => {
    const current = await read(2026);
    await assert.rejects(save({...current,is_current:false}), /bieżący/);
    await assert.rejects(remove(current), /bieżący/);
    const planned = await read(2027);
    const initial = await state();
    await assert.rejects(save({...planned,is_current:true,status:'invalid'}), {code:'23514'});
    assert.deepEqual(await state(),initial);
  });
  await t.test('publishes the draft with one switch, prevents stale edits and protects the active season', async () => {
    const planned = await read(2027);
    await save({...planned,status:'active',is_current:true},schedule);
    assert.deepEqual((await state()).map(s => s.is_current),[false,true]);
    await assert.rejects(save(planned,schedule), /zmieniony/);
    await assert.rejects(save(await read(2027),schedule), /planowanego/);
  });
  await t.test('standalone form saves defaults and explicit delete respects permissions', async () => {
    const id = await save({...season,year:2028,name:'Test 2028'});
    assert.deepEqual(await query('select promotion_spots from season_leagues where season_id=$1',[id]),[{promotion_spots:0}]);
    const created = await read(2028);
    await db.exec("set mlpn.deny='seasons.delete'");
    await assert.rejects(remove(created), {code:'42501'});
    await db.exec("reset mlpn.deny");
    await remove(created);
    assert.equal(await read(2028),undefined);
  });
});
