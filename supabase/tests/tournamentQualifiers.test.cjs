const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { PGlite } = require('@electric-sql/pglite');
const cup = require('../../src/data/halinowCup2026Fixtures');

test('a single tournament document can hold a second group stage before and after qualification', async t => {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(`
    CREATE ROLE anon;
    CREATE ROLE authenticated;
    CREATE SCHEMA auth;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS
      $$ SELECT '10000000-0000-0000-0000-000000000001'::uuid $$;
    CREATE FUNCTION public.is_admin() RETURNS boolean LANGUAGE sql AS
      $$ SELECT current_setting('app.admin', true) = 'yes' $$;
  `);
  const dir = path.join(__dirname, '../migrations');
  for (const file of fs.readdirSync(dir).filter(name => /^20261125.+tournament.*\.sql$/.test(name)).sort()) {
    await db.exec(fs.readFileSync(path.join(dir, file), 'utf8'));
  }
  const save = async (doc, rev) => (await db.query(
    'SELECT * FROM public.save_tournament_document($1::jsonb,$2::integer)', [JSON.stringify(doc), rev])).rows[0];
  const initial = {
    id: cup.slug, slug: cup.slug, date: cup.date, name: 'Turniej halowy MLPN', status: 'upcoming',
    location: 'Halinów', timezone: 'Europe/Warsaw', isManaged: true, description: '',
    rules: {}, teams: [], groups: [], matches: [],
  };
  const draw = { ...initial, ...cup, name: 'Halinów Cup 2026', singleCourt: true };
  await db.exec("SET ROLE authenticated; SET app.admin='yes'");
  await save(initial, 0);
  await assert.rejects(save(draw, 1), { code: '22023' });
  await db.exec('RESET ROLE');
  await db.exec(fs.readFileSync(path.join(dir, '20261216180000_tournament_group_qualifiers.sql'), 'utf8'));
  await db.exec("SET ROLE authenticated; SET app.admin='no'");
  await assert.rejects(save(draw, 1), { code: '42501' });
  await db.exec("SET app.admin='yes'");
  const group = (doc, id) => doc.groups.find(item => item.id === id);
  const match = (doc, id) => doc.matches.find(item => item.id === id);
  for (const corrupt of [
    d => { group(d, 'E').teamSources[0].groupId = 'F'; },
    d => { group(d, 'F').teamSources[0].position = 1; },
    d => { match(d, 'E-1').homeSource = match(d, 'E-1').awaySource; },
    d => { delete match(d, 'E-1').homeSource; },
    d => { match(d, 'SF-1').awaySource.position = 5; },
    d => { match(d, 'A-1').homeTeamId = null; },
    d => { Object.assign(match(d, 'E-1'), { status: 'live', homeScore: 0, awayScore: 0 }); },
    d => { group(d, 'E').teamIds = ['B2']; match(d, 'E-1').homeTeamId = 'B2'; },
  ]) {
    const invalid = JSON.parse(JSON.stringify(draw));
    corrupt(invalid);
    await assert.rejects(save(invalid, 1), { code: '22023' });
  }
  const { document, revision } = await save(draw, 1);
  assert.equal(document.matches.length, 66);
  assert.equal(revision, 2);
  await assert.rejects(save(draw, 1), { code: '40001' });
  document.status = 'live';
  for (const game of document.matches.slice(0, 50)) {
    const home = game.homeTeamId < game.awayTeamId;
    Object.assign(game, { status: 'finished', homeScore: +home, awayScore: +!home });
  }
  for (const pool of document.groups.filter(item => item.teamSources)) {
    const id = source => source.groupId + source.position;
    pool.teamIds = pool.teamSources.map(id);
    for (const game of document.matches.filter(item => item.groupId === pool.id)) {
      game.homeTeamId = id(game.homeSource);
      game.awayTeamId = id(game.awaySource);
    }
  }
  Object.assign(match(document, 'E-1'), { status: 'live', homeScore: 1, awayScore: 0 });
  const next = await save(document, revision);
  assert.equal(next.revision, 3);
  assert.equal(match(next.document, 'E-1').homeScore, 1);
});
