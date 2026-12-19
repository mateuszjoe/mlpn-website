const { test } = require('node:test');
const assert = require('node:assert/strict');
const { prepare, loadCup, organizer, scorer, PGlite } = require('./tournamentStaffFixture.cjs');

test('league permissions are checked again for every tournament operation', async t => {
  const { halinowCup2026, validateManagedTournament, updateTournamentMatch } = loadCup();
  const db = new PGlite();
  t.after(() => db.close());
  await prepare(db);
  let cup = validateManagedTournament(halinowCup2026);
  let revision = 0;
  const save = async (doc, expected = revision) => (await db.query(
    'SELECT * FROM public.save_tournament_document($1::jsonb, $2::integer)', [JSON.stringify(doc), expected])).rows[0];
  const commit = async doc => {
    const row = await save(doc);
    assert.deepEqual(row.document, doc);
    assert.equal(row.revision, ++revision);
    cup = row.document;
  };
  const denied = (doc, code = '42501', expected = revision) => assert.rejects(save(doc, expected), { code });
  const actor = async (permissions, status = 'active', role = 'viewer') => {
    await db.exec('RESET ROLE');
    await db.query('UPDATE profiles SET permissions=$1, account_status=$2, role=$3 WHERE id=$4',
      [JSON.stringify(permissions), status, role, scorer]);
    await db.exec("SET ROLE authenticated; SET app.uid='" + scorer + "'");
  };
  const change = fn => {
    const copy = structuredClone(cup);
    fn(copy);
    return copy;
  };
  const score = (status, homeScore = 0) => updateTournamentMatch(cup, 'A-1', { status, homeScore, awayScore: 0 });
  const enter = { results: { enter: true } };
  const edit = { results: { edit: true } };
  await db.exec("SET ROLE authenticated; SET app.uid='" + organizer + "'");
  await commit(cup);
  const archive = { ...cup, slug: 'archived', status: 'archived' };
  await save(archive, 0);
  await db.exec("RESET ROLE; SET ROLE anon; SET app.uid=''");
  await denied(score('live'));
  await actor({});
  await denied(score('live'));
  for (const status of ['suspended', 'banned']) {
    await actor(enter, status);
    await denied(score('live'));
  }
  await actor({ rosters: { edit: true } });
  await denied(score('live'));
  await actor(enter);
  await denied({ ...archive, status: 'live' });
  await denied({ ...cup, slug: 'new-cup' }, '42501', 0);
  await denied({ ...cup, name: 'Zmiana' });
  await denied(change(d => d.teams[0].players.push({ id: 'p', name: 'Test' })));
  await denied(change(d => d.groups[0].teamIds.reverse()));
  await denied(change(d => { d.matches[0].court = '2'; }));
  await denied(change(d => { d.matches[0].kickoff = d.matches[1].kickoff; }));
  await denied({ ...score('live'), name: 'Zmiana przy zapisie' });
  await denied({ ...score('live'), status: 'upcoming' });
  assert.equal((await db.query('UPDATE public.tournament_documents SET revision=revision+1 RETURNING slug')).rows.length, 0);
  assert.equal((await db.query('SELECT * FROM public.tournament_document_history')).rows.length, 0);

  await actor({ teams: { create: true } });
  await commit(change(d => d.teams.push({ id: 'reserve', name: 'Rezerwa', players: [] })));
  await denied(change(d => d.teams.pop()));
  await actor({ teams: { delete: true } });
  await denied(change(d => d.teams.shift()));
  await commit(change(d => d.teams.pop()));
  await actor({ teams: { edit: true } });
  await commit(change(d => { d.teams[0].shortName = 'A'; }));
  await denied(change(d => d.teams[0].players.push({ id: 'p', name: 'Test' })));
  await actor({ schedule: { edit: true } });
  await commit(change(d => { d.matches[0].court = 'Hala'; }));
  await denied(score('live'));
  await actor({ seasons: { edit: true } });
  await commit(change(d => { d.matchMinutes = 10; }));
  await denied(score('live'));

  await actor(enter);
  await commit(score('live'));
  await denied(cup, '22023');
  await denied(score('live', 1), '40001', revision - 1);
  await denied(change(d => Object.assign(d.matches[1], { status: 'live', homeScore: 0, awayScore: 0 })), '22023');
  await commit(score('live', 1));
  await actor({ players: { create: true } });
  await commit(change(d => d.teams[0].players.push({ id: 'p', name: 'Test', number: null })));
  await denied(change(d => d.teams[0].players.pop()));
  await actor({ rosters: { edit: true } });
  await commit(change(d => d.teams[0].players.push({ id: 'q', name: 'Drugi', number: 2 })));
  await denied(change(d => { d.teams[0].players[0].number = 1; }));
  await commit(change(d => d.teams[0].players.pop()));
  await actor({ players: { edit: true } });
  await commit(change(d => { d.teams[0].players[0].number = 1; }));
  await actor(enter);
  await commit(change(d => d.matches[0].events.push({ id: 'goal', teamId: 'A1', playerId: 'p', type: 'goal', minute: 1 })));
  await actor({ players: { delete: true } });
  await denied(change(d => d.teams[0].players.pop()));
  await actor(enter);
  await commit(score('finished', 1));
  await denied(score('finished', 2));
  await actor(edit);
  await commit(score('finished', 2));
  await actor({});
  await denied(score('finished', 3));
  await actor({}, 'active', 'editor');
  await commit(score('finished', 3));
  await db.exec('RESET ROLE');
  const history = (await db.query('SELECT saved_by FROM public.tournament_document_history WHERE slug=$1 ORDER BY revision', [cup.slug])).rows;
  assert.equal(history.length, revision);
  assert.equal(history[0].saved_by, organizer);
  assert.ok(history.slice(1).every(row => row.saved_by === scorer));
});
