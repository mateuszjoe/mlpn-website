const { test } = require('node:test');
const assert = require('node:assert/strict');
const { PGlite } = require('@electric-sql/pglite');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const migration = name => readFileSync(join(__dirname, '../migrations', name + '.sql'), 'utf8');
const uuid = n => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');

test('Ankiety • zapis, zmiana, prywatność i ograniczenia głosu', async t => {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(`
    CREATE ROLE anon; CREATE ROLE authenticated;
    CREATE SCHEMA auth; GRANT USAGE ON SCHEMA auth TO authenticated;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$ SELECT current_setting('app.member')::uuid $$;
    CREATE TABLE polls(id uuid PRIMARY KEY,status text,is_published boolean,end_date timestamptz);
    CREATE TABLE poll_options(id uuid PRIMARY KEY,poll_id uuid REFERENCES polls,vote_count int default 0,vote_percentage numeric);
    CREATE TABLE poll_votes(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),poll_id uuid REFERENCES polls NOT NULL,
      option_id uuid REFERENCES poll_options NOT NULL,voter_id text NOT NULL,UNIQUE(poll_id,voter_id));
    GRANT SELECT ON polls,poll_options TO authenticated;
    INSERT INTO polls VALUES ('${uuid(1)}','active',true,now()+interval '1 hour'),('${uuid(2)}','active',true,now()-interval '1 hour');
    INSERT INTO poll_options(id,poll_id) VALUES ('${uuid(3)}','${uuid(1)}'),('${uuid(4)}','${uuid(1)}'),('${uuid(5)}','${uuid(2)}');
  `);
  await db.exec(migration('20261212163135_league_poll_votes'));
  await db.exec(`CREATE TRIGGER totals AFTER INSERT OR UPDATE OR DELETE ON poll_votes
    FOR EACH ROW EXECUTE FUNCTION update_poll_aggregates(); SET ROLE anon;`);
  const cast = (opt, poll = 1) => db.query('SELECT * FROM mlpn_vote($1, $2) ORDER BY id',[uuid(poll),uuid(opt)]);
  await assert.rejects(cast(3), /permission denied/);
  await db.exec(`RESET ROLE; SET ROLE authenticated; SET app.member = '${uuid(100)}';`);
  assert.deepEqual((await cast(3)).rows.map(x => x.vote_count), [1,0]);
  assert.deepEqual((await cast(4)).rows.map(x => x.vote_count), [0,1]);
  assert.deepEqual((await cast(4)).rows.map(x => x.vote_count), [0,1]);
  assert.equal((await db.query('select * from mlpn_my_votes()')).rows[0].option_id, uuid(4));
  await assert.rejects(cast(5), /row-level security/);
  await assert.rejects(cast(5,2), /row-level security/);
  await db.exec(`SET app.member = '${uuid(101)}';`);
  assert.equal((await db.query('select * from mlpn_my_votes()')).rows.length,0);
  assert.deepEqual((await cast(3)).rows.map(x => x.vote_count), [1,1]);
  await assert.rejects(db.exec(`UPDATE public.poll_votes SET voter_id='${uuid(103)}'`), /permission denied/);
  await db.exec("RESET ROLE; UPDATE polls SET is_published=false; SET ROLE authenticated;");
  await assert.rejects(cast(4), /row-level security/);
});

test('Serie • zaległa kolejka, walkower, brak spotkań, przeliczenie w wyzwalaczu', async t => {
  const db = new PGlite();
  t.after(() => db.close());
  const a=uuid(10), b=uuid(11), c=uuid(12), season=uuid(1), league=uuid(2);
  await db.exec(`
    CREATE ROLE anon; CREATE ROLE authenticated;
    CREATE TABLE seasons(id uuid PRIMARY KEY,year int,status text);
    CREATE TABLE season_leagues(season_id uuid,league_id uuid,points_win int,points_draw int,points_loss int,walkover_goals_winner int,walkover_goals_loser int);
    CREATE TABLE season_teams(season_id uuid,league_id uuid,team_id uuid,left_round integer);
    CREATE TABLE teams(id uuid PRIMARY KEY,name text);
    CREATE TABLE matches(id uuid DEFAULT gen_random_uuid(),season_id uuid default '${season}',league_id uuid default '${league}',home_team_id uuid DEFAULT '${a}',away_team_id uuid DEFAULT '${b}',round int,match_date date,match_time time,status text,home_goals int,away_goals int);
    CREATE TABLE standings(season_id uuid,league_id uuid,team_id uuid,played int,won int,drawn int,lost int,goals_for int,goals_against int,points int,position int,form_last5 jsonb,streak_wins int,streak_unbeaten int,streak_winless int);
    INSERT INTO seasons VALUES ('${season}',2026,'active');
    INSERT INTO teams VALUES ('${a}','A'),('${b}','B'),('${c}','C');
    INSERT INTO season_teams SELECT '${season}','${league}',id FROM teams;
    INSERT INTO matches(round,match_date,match_time,status,home_goals,away_goals) VALUES
      (3,'2026-11-12','10:00','completed',1,0),(2,'2026-11-12','11:00','walkover_home',3,0);
    INSERT INTO standings(season_id,league_id,team_id,points,position) VALUES ('${season}','${league}','${a}',42,7);
  `);
  await db.exec(migration('20261108164825_head_to_head_standings').split('COMMENT ON FUNCTION')[0]);
  await db.exec(migration('20261212163136_chronological_standings'));
  const rows = async () => (await db.query('select * from standings order by team_id')).rows;
  const before = (await rows())[0];
  assert.deepEqual([before.points,before.position,before.streak_unbeaten,before.streak_wins],[42,7,2,2]);
  assert.equal(before.form_last5[0].score,'3:0');
  await db.exec(`CREATE TRIGGER recalc AFTER INSERT OR UPDATE OR DELETE ON matches FOR EACH ROW EXECUTE FUNCTION recalculate_standings();
    INSERT INTO matches(round,match_date,match_time,status,home_goals,away_goals) VALUES
      (1,'2026-11-17','20:00','completed',4,5),(4,'2026-11-20','20:00','cancelled',null,null);`);
  const result = await rows();
  assert.deepEqual(result.map(r => [r.streak_wins,r.streak_unbeaten,r.streak_winless]), [[0,0,1],[1,1,0],[0,0,0]]);
  assert.deepEqual(result.map(r => r.points),[6,3,0]);
  assert.equal(result[1].form_last5[0].score,'5:4');
  await db.exec("UPDATE seasons SET status='planned'; INSERT INTO matches(status) VALUES('scheduled'); DELETE FROM matches WHERE status='scheduled';");
  assert.deepEqual(await rows(),result);
  // Exercise the post-deployment checks without contacting an external database.
  await db.exec(`
    ALTER TABLE seasons ADD is_current boolean DEFAULT true;
    CREATE TABLE poll_votes(id uuid);
    CREATE FUNCTION update_poll_aggregates() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NULL; END $$;
    CREATE TRIGGER totals AFTER INSERT OR UPDATE OR DELETE ON poll_votes FOR EACH ROW EXECUTE FUNCTION update_poll_aggregates();
    CREATE TABLE tournament_documents(document jsonb);
    ${['read_match_protocol(uuid)', 'save_match_protocol(uuid,text,jsonb,jsonb,jsonb)',
        'save_mlpn_season(jsonb,jsonb)', 'delete_mlpn_season(uuid,timestamptz)',
        'save_tournament_document(jsonb,integer)', 'mlpn_vote(uuid,uuid)', 'mlpn_my_votes()'].map(signature =>
        'CREATE FUNCTION ' + signature + ' RETURNS int LANGUAGE sql AS $$ SELECT 1 $$;').join('\n')}
  `);
  const check = readFileSync(join(__dirname, 'verify-release.sql'), 'utf8');
  await db.exec(migration('20261125081027_tournament_validation_aliases'));
  await db.exec('CREATE TRIGGER validate_results BEFORE INSERT OR UPDATE ON tournament_documents FOR EACH ROW EXECUTE FUNCTION validate_tournament_document_results()');
  await assert.rejects(db.exec(check), /Brak obsługi awansów/);
  await db.exec('ROLLBACK');
  await db.exec(migration('20261216180000_tournament_group_qualifiers'));
  await db.exec(check);
  await db.exec('UPDATE standings SET streak_wins = 99 WHERE played > 0');
  await assert.rejects(db.exec(check), /rozbieżności/);
  await db.exec('ROLLBACK');
});
