const { test } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { PGlite } = require('@electric-sql/pglite');

const migrationDir = path.resolve(__dirname, '../migrations');
const migration = '20261219122815_tournament_protocol_awards.sql';
const fixture = {
  id: 'protocol', slug: 'protocol', name: 'Test', date: '2026-12-20', status: 'live', rules: {},
  teams: ['a', 'b', 'c'].map(id => ({ id, name: id, players: [{ id: id + '1', name: 'Gracz ' + id }] })),
  groups: [{ id: 'g', teamIds: ['a', 'b', 'c'] }],
  matches: [{ id: 'final', stage: 'final', status: 'finished', homeTeamId: 'a', awayTeamId: 'b',
    homeScore: 2, awayScore: 2, homePenalties: 2, awayPenalties: 1, events: [] }],
};
const kick = (teamId, scored) => ({ teamId, playerId: teamId + '1', scored });
const shots = [kick('b', true), kick('a', true), kick('a', true), kick('b', false)];
const award = { id: 'award-1', type: 'scorer', label: 'Król strzelców', teamId: 'a',
  playerId: 'a1', playerName: 'Gracz a', value: 3, unit: 'gole' };

test('tournament protocol, awards and operational changes pass through the production save RPC', async t => {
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
  const apply = file => db.exec(fs.readFileSync(path.join(migrationDir, file), 'utf8'));
  for (const file of fs.readdirSync(migrationDir).filter(name => /^20261125.+tournament.*\.sql$/.test(name)).sort()) {
    await apply(file);
  }
  await apply('20261216180000_tournament_group_qualifiers.sql');
  const save = async (doc, rev) => (await db.query(
    'SELECT * FROM public.save_tournament_document($1::jsonb,$2::integer)', [JSON.stringify(doc), rev])).rows[0];
  await db.exec("SET ROLE authenticated; SET app.admin='yes'");
  await save(fixture, 0);
  await db.exec('RESET ROLE');
  await apply(migration);
  for (const role of ['anon', 'authenticated']) {
    const result = await db.query(
      "SELECT has_function_privilege($1, 'public.validate_tournament_protocol_awards()', 'EXECUTE') AS callable", [role]);
    assert.equal(result.rows[0].callable, false);
  }
  await db.exec("SET ROLE authenticated; SET app.admin='no'");
  await assert.rejects(save(fixture, 1), { code: '42501' });
  await db.exec("SET app.admin='yes'");
  let revision = 1;
  const record = (match, extra) => ({ ...fixture, matches: [{ ...fixture.matches[0], ...match }], ...extra });
  const accept = async (match, extra) => {
    const doc = record(match, extra);
    const result = await save(doc, revision);
    assert.deepEqual(result.document, doc);
    assert.equal(result.revision, ++revision);
  };
  const reject = (match, extra) => assert.rejects(save(record(match, extra), revision), { code: '22023' },
    'Invalid protocol or award accepted: ' + JSON.stringify([match, extra]).slice(0, 130));

  await t.test('legacy penalty totals are still accepted and walkovers require a matching score', async () => {
    await accept({});
    await accept({ shootout: [], walkoverWinnerId: null });
    const walkover = { walkoverWinnerId: 'a', homeScore: 10, awayScore: 2, homePenalties: null, awayPenalties: null };
    await accept(walkover);
    await accept({ ...walkover, stage: 'group', groupId: 'g', walkoverWinnerId: 'b', homeScore: 0, awayScore: 3 });
    for (const invalid of [
      { walkoverWinnerId: 'b' }, { walkoverWinnerId: 'c' }, { walkoverWinnerId: 1 }, { status: 'live' },
      { homeScore: 2 }, { homePenalties: 0, awayPenalties: 1 }, { shootout: shots },
      { events: [{ id: 'card', type: 'yellow', teamId: 'a', playerId: 'a1' }] },
      { status: 'scheduled', homeScore: null, awayScore: null },
    ]) await reject({ ...walkover, ...invalid });
  });

  await t.test('live kicks preserve order, final totals are checked and each taker must belong to a participant', async () => {
    const live = { status: 'live', homePenalties: null, awayPenalties: null, shootout: shots };
    await accept(live);
    await accept({ ...live, shootout: Array(500).fill(kick('a', false)) });
    await accept({ shootout: shots });
    for (const bad of [null, {}, Array(501).fill(kick('a', false)), [null], [kick('c', false)],
      [kick('a', 1)], [kick('a', 'false')], [{ ...kick('a', true), playerId: 'b1' }], [{ teamId: 'a', scored: true }]]) {
      await reject({ ...live, shootout: bad });
    }
    await reject({ ...live, homePenalties: 2, awayPenalties: 1 });
    await reject({ ...live, status: 'scheduled', homeScore: null, awayScore: null });
    await reject({ ...live, stage: 'group', groupId: 'g' });
    await reject({ ...live, homeScore: 3 });
    await reject({ shootout: shots, homePenalties: 1, awayPenalties: 2 });
    await reject({ shootout: shots, awayPenalties: 0 });
    await reject({ shootout: shots.slice(0, 2), homePenalties: 1, awayPenalties: 1, reportedWinnerId: 'a' });
    await reject({ ...live, status: 'finished', reportedWinnerId: 'a' });
  });

  await t.test('awards check category, names, references, numeric values and units', async () => {
    const legacy = { id: award.id, type: award.type, label: award.label, teamId: award.teamId, playerName: award.playerName };
    const { playerId, unit } = award;
    await accept({}, { awards: [] });
    await accept({}, { awards: [legacy], isPartialArchive: true });
    await accept({}, { awards: [legacy], isImported: true });
    await accept({}, { awards: ['mvp', 'scorer', 'goalkeeper', 'final-mvp', 'custom'].map(type =>
      ({ ...legacy, playerId, id: type, type })) });
    await accept({}, { awards: Array.from({ length: 128 }, (_, i) =>
      ({ ...award, id: 'prize-' + i, value: i ? 0 : 9999 })) });
    for (const awards of [null, {}, [null], [award, award], [legacy], [{ ...legacy, playerId, unit }],
      Array.from({ length: 129 }, (_, i) => ({ ...award, id: 'award-' + i }))]) await reject({}, { awards });
    for (const bad of [
      { id: 'invalid id' }, { id: null }, { type: 'other' }, { label: '  ' }, { label: 'x'.repeat(121) },
      { playerName: 'Gracz b' }, { playerName: '' }, { playerId: 'b1' }, { teamId: 'c' }, { teamId: 'missing' },
      { value: '2' }, { value: -1 }, { value: 10000 }, { value: 2.5 }, { value: null },
      { unit: 'x'.repeat(41) }, { unit: '' }, { unit: 5 },
    ]) await reject({}, { awards: [{ ...award, ...bad }] });
    await reject({}, { isImported: true, awards: [{ ...award, playerId: 'b1' }] });
    await reject({}, { isImported: true, awards: [{ ...legacy, teamId: 'missing' }] });
    await accept({}, { awards: [award] });
  });

  await t.test('existing archives and 66 Halinów fixtures remain writable after the new checks', async () => {
    const sql = execFileSync(process.execPath, [path.join(__dirname, '../../scripts/exportTournamentSeed.cjs')],
      { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
    await db.exec(sql);
    const records = (await db.query("SELECT * FROM public.tournament_documents WHERE slug <> 'protocol'")).rows;
    assert.ok(records.some(row => row.slug === 'mlpntest' && row.document.awards.some(item => !item.playerId)));
    for (const row of records) await save(row.document, row.revision);
    const cup = records.find(row => row.slug === 'halinow-2026').document;
    assert.equal(cup.matches.length, 66);
    const group = cup.groups.find(item => item.id === 'A');
    cup.teams.push({ id: 'extra', name: 'Dodatkowa drużyna', players: [] });
    cup.matches.push(...group.teamIds.map(id => ({ ...cup.matches[0], id: 'extra-' + id,
      kickoff: null, homeTeamId: 'extra', awayTeamId: id })));
    group.teamIds.push('extra');
    assert.equal((await save(cup, 2)).document.matches.length, 71);
    const original = group.teamIds[0];
    cup.teams = cup.teams.filter(team => team.id !== original);
    cup.teams.push({ id: 'sub', name: 'Zastępstwo', players: [{ id: 's1', name: 'Gracz' }] });
    group.teamIds[0] = 'sub';
    for (const game of cup.matches) {
      if (game.homeTeamId === original) game.homeTeamId = 'sub';
      if (game.awayTeamId === original) game.awayTeamId = 'sub';
    }
    await save(cup, 3);
    const game = cup.matches.find(item => item.homeTeamId === 'sub');
    Object.assign(game, { status: 'finished', homeScore: 999, awayScore: 0,
      events: [{ id: 'goal-1', type: 'goal', teamId: 'sub', playerId: 's1' }] });
    await save(cup, 4);
    game.homeScore = 1000;
    await assert.rejects(save(cup, 5), { code: '22023' });
    game.homeScore = 0;
    await assert.rejects(save(cup, 5), { code: '22023' });
    game.homeScore = 1;
    cup.matches = cup.matches.filter(item => item.homeTeamId !== 'extra');
    group.teamIds = group.teamIds.filter(id => id !== 'extra');
    cup.teams = cup.teams.filter(team => team.id !== 'extra');
    // The replacement team still plays and cannot be removed.
    await assert.rejects(save({ ...cup, teams: cup.teams.filter(team => team.id !== 'sub') }, 5), { code: '22023' });
    assert.equal((await save(cup, 5)).document.matches.length, 66);
    await assert.rejects(save(cup, 5), { code: '40001' });
  });
});
