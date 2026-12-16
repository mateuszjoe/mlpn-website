const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { PGlite } = require('@electric-sql/pglite');

const migration = name => fs.readFileSync(path.join(__dirname, '../migrations', name + '.sql'), 'utf8');
const uuid = n => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
const match = uuid(1), home = uuid(2), away = uuid(3), a = uuid(4), b = uuid(5), c = uuid(6);
const card = uuid(7), goal = uuid(8);
const former = uuid(12), opponent = uuid(13), anotherLeague = uuid(14), anotherSeason = uuid(15), transfer = uuid(16);

test('transactional match protocol, local PostgreSQL only', async t => {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(`
    CREATE ROLE authenticated;
    CREATE ROLE anon;
    CREATE SCHEMA auth;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$ SELECT '${uuid(9)}'::uuid $$;
    CREATE FUNCTION has_any_permission(text[]) RETURNS boolean LANGUAGE sql AS $$ SELECT true $$;
    CREATE FUNCTION can_edit_match_lineup(uuid) RETURNS boolean LANGUAGE sql AS $$
      SELECT current_setting('mlpn.allowed',true) IS DISTINCT FROM 'no'
    $$;
    CREATE FUNCTION touch_match_result_edit(uuid) RETURNS void LANGUAGE sql AS $$ SELECT $$;
    CREATE FUNCTION recalculate_single_player_stats(uuid,uuid) RETURNS void LANGUAGE sql AS $$ SELECT $$;
    CREATE TABLE seasons(id uuid PRIMARY KEY,status text);
    CREATE TABLE leagues(id uuid PRIMARY KEY);
    CREATE TABLE teams(id uuid PRIMARY KEY);
    CREATE TABLE players(id uuid PRIMARY KEY,display_name text,position text);
    CREATE TABLE team_players(team_id uuid, player_id uuid REFERENCES players, season_id uuid, league_id uuid, left_date date);
    CREATE TABLE referees(id uuid PRIMARY KEY,full_name text);
    ${migration('003_matches_tables')}
    ALTER TABLE matches ADD COLUMN referee_id uuid;
    CREATE TABLE suspensions(triggering_event_id uuid REFERENCES match_events);
    INSERT INTO seasons VALUES ('${uuid(10)}','active');
    INSERT INTO leagues VALUES ('${uuid(11)}');
    INSERT INTO teams VALUES ('${home}'),('${away}');
    INSERT INTO players VALUES ('${a}','A','POM'),('${b}','B','NAP'),('${c}','C','BR'),
      ('${former}','D','BR'), ('${opponent}','E','POM'), ('${anotherLeague}','F','POM'),
      ('${anotherSeason}','G','POM'), ('${transfer}','H','POM');
    INSERT INTO team_players VALUES
      ('${home}', '${a}', '${uuid(10)}', '${uuid(11)}', '2026-03-01'),
      ('${home}', '${c}', '${uuid(10)}', '${uuid(11)}', null),
      ('${home}', '${former}', '${uuid(10)}', '${uuid(11)}', '2026-11-01'),
      ('${away}', '${opponent}', '${uuid(10)}', '${uuid(11)}', null),
      ('${home}', '${anotherLeague}', '${uuid(10)}', '${uuid(90)}', null),
      ('${home}', '${anotherSeason}', '${uuid(91)}', '${uuid(11)}', null),
      ('${home}', '${transfer}', '${uuid(10)}', '${uuid(11)}', null);
    INSERT INTO matches(id,season_id,league_id,round,home_team_id,away_team_id,status,home_goals,away_goals,mvp_player_id)
    VALUES ('${match}','${uuid(10)}','${uuid(11)}',1,'${home}','${away}','completed',2,1,'${b}');
    INSERT INTO match_lineups(match_id,team_id,player_id,is_starter) VALUES ('${match}','${home}','${a}',false);
    INSERT INTO match_events(id,match_id,team_id,event_type,player_id,assist_player_id,minute,is_penalty,notes,event_order)
    VALUES ('${goal}','${match}','${home}','GOAL','${b}','${a}',12,true,'test',1),
           ('${card}','${match}','${home}','RED_CARD','${a}',NULL,25,false,'test',2);
    INSERT INTO suspensions VALUES ('${card}');
    ${migration('20261212163132_transactional_match_results')}
    GRANT USAGE ON SCHEMA auth TO authenticated;
    GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO authenticated;
    SET ROLE authenticated;
  `);
  const read = async () => (await db.query('SELECT public.read_match_protocol($1) doc', [match])).rows[0].doc;
  const save = (rev, patch, lineup = null, events = null) =>
    db.query('SELECT public.save_match_protocol($1,$2,$3,$4,$5)', [match, rev, patch, lineup, events]);
  const roster = player_id => ({match_id:match, team_id:home, player_id});
  const suspended = async () => (await db.query('SELECT * FROM suspensions')).rows;

  await t.test('metadata only preserves event IDs, details, suspensions, MVP and roster', async () => {
    const initial = await read();
    await save(initial.revision, {video_url:'https://example.org/replay'});
    const next = await read();
    assert.equal(next.video_url,'https://example.org/replay');
    assert.equal(next.mvp_player_id,b);
    assert.deepEqual(next.events,initial.events);
    assert.deepEqual(next.lineups,initial.lineups);
    assert.deepEqual(await suspended(),[{triggering_event_id:card}]);
    assert.notEqual(next.revision,initial.revision);
  });
  await t.test('changing attendance in another tab blocks stale edits, even when the score is unchanged', async () => {
    const initial = await read();
    await save(initial.revision, {}, [roster(a),roster(c)]);
    const next = await read();
    assert.equal(next.lineups.length,2);
    assert.deepEqual(next.lineups.find(l => l.player_id === a),initial.lineups[0]);
    await assert.rejects(save(initial.revision,{home_goals:7}), {code:'40001'});
    assert.deepEqual(await read(),next);
  });
  await t.test('failure inserting a new lineup rolls back the score and previous attendance', async () => {
    const initial = await read();
    await assert.rejects(save(initial.revision,{home_goals:7},[roster(b), roster(b)]), {code:'23505'});
    assert.deepEqual(await read(),initial);
  });
  await t.test('failure after deleting a card restores the score, lineup, event and suspension', async () => {
    const initial = await read();
    await assert.rejects(save(initial.revision,{home_goals:8},[],{
      remove:[card], assists:[], add:[{team_id:home,player_id:a,event_type:'INVALID',is_own_goal:false}],
    }),{code:'23514'});
    assert.deepEqual(await read(),initial);
    assert.deepEqual(await suspended(),[{triggering_event_id:card}]);
  });
  await t.test('event changes only touch intended records', async () => {
    const initial = await read();
    await save(initial.revision,{home_goals:3},null,{
      remove:[],assists:[{id:goal,assist_player_id:c}],
      add:[{team_id:home,player_id:a,event_type:'GOAL',is_own_goal:false}],
    });
    const next = await read();
    assert.equal(next.events[0].assist_player_id,c);
    assert.equal(next.events[0].minute,12);
    assert.equal(next.events[0].id,goal);
    assert.equal(next.events[0].is_penalty,true);
    assert.deepEqual(next.events[1],initial.events[1]);
    assert.equal(next.events[2].event_order,3);
  });
  await t.test('new players must belong to this team, league and season at save time', async () => {
    const initial = await read();
    await db.query("UPDATE team_players SET left_date='2026-12-01' WHERE player_id=$1", [transfer]);
    for (const id of [former, opponent, anotherLeague, anotherSeason, transfer]) {
      await assert.rejects(save(initial.revision,{home_goals:9},[roster(id)]), /nie należy do kadry/);
    }
    const changes = patch => ({remove:[], assists:[], add:[], ...patch});
    const event = {team_id:home, player_id:b, event_type:'GOAL', is_own_goal:false};
    for (const events of [
      changes({add:[{...event, player_id:opponent}]}),
      changes({add:[{...event, assist_player_id:opponent}]}),
      changes({assists:[{id:goal, assist_player_id:opponent}]}),
      changes({add:[{...event, team_id:away}]}),
    ]) await assert.rejects(save(initial.revision,{},null,events), /nie należy do kadry/);
    await assert.rejects(save(initial.revision,{mvp_player_id:former}), /nie należy do kadry/);
    assert.deepEqual(await read(), initial);
  });
  await t.test('former players already in the protocol retain their team, even without a lineup', async () => {
    const initial = await read();
    await save(initial.revision, {mvp_player_id:a}, [roster(a), roster(b), roster(c), {...roster(opponent), team_id:away}]);
    const next = await read();
    assert.equal(next.lineups.length, 4);
    assert.equal(next.mvp_player_id,a);
    assert.deepEqual(next.events,initial.events);
  });
  await t.test('a transferred duty blocks a write and anonymous users have no RPC access', async () => {
    const initial = await read();
    await db.exec("SET mlpn.allowed='no'");
    await assert.rejects(save(initial.revision,{home_goals:7}),/niedostępny|dostępny/);
    assert.deepEqual(await read(),initial);
    await db.exec('RESET ROLE; SET ROLE anon');
    await assert.rejects(read(),{code:'42501'});
    await assert.rejects(save(initial.revision,{home_goals:7}),{code:'42501'});
  });
});
