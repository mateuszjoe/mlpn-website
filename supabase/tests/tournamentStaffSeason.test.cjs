const { test } = require('node:test');
const assert = require('node:assert/strict');
const { prepare, loadCup, organizer, scorer, PGlite } = require('./tournamentStaffFixture.cjs');

const match = (cup, id) => cup.matches.find(game => game.id === id);
const pair = game => [game.homeTeamId, game.awayTeamId];

test('league results staff can run all 66 Halinów fixtures from live scores to medals with public readback', async t => {
  const { halinowCup2026, getGroupStandings, getGroupTies, decideGroupTie, getMatchWinner,
    getTournamentStats, updateTournamentMatch, validateManagedTournament } = loadCup();
  const db = new PGlite();
  t.after(() => db.close());
  await prepare(db);
  let revision = 0;
  let cup;
  const setUser = async id => {
    await db.exec('SET ROLE authenticated');
    await db.query("SELECT set_config('app.uid', $1, false)", [id]);
  };
  const write = async doc => {
    const expected = validateManagedTournament(doc);
    const result = await db.query('SELECT * FROM public.save_tournament_document($1::jsonb, $2::integer)',
      [JSON.stringify(expected), revision]);
    assert.equal(result.rows.length, 1);
    assert.equal(result.rows[0].revision, ++revision);
    await db.exec("RESET ROLE; SET ROLE anon; SET app.uid=''");
    const { rows } = await db.query('SELECT revision, document FROM public.tournament_documents WHERE slug=$1', [doc.slug]);
    assert.equal(rows[0].revision, revision);
    assert.deepEqual(rows[0].document, expected);
    cup = validateManagedTournament(rows[0].document);
    await db.exec('RESET ROLE');
    await setUser(scorer);
  };
  // Only the organizer seeds the schedule and rosters.
  await setUser(organizer);
  await write({ ...halinowCup2026, matchMinutes: 10, teams: halinowCup2026.teams.map(team => ({
    ...team, players: [{ id: team.id + '-p', name: 'Test ' + team.id, number: 1 }],
  })) });
  assert.equal(cup.matches.length, 66);
  assert.equal(cup.teams.length, 22);
  assert.deepEqual((await db.query("SELECT public.is_admin() AS admin, public.has_permission('results.enter') AS enter_result, public.has_permission('results.edit') AS edit_result")).rows[0],
    { admin: false, enter_result: true, edit_result: true });

  // Include all result fields sent by TournamentMatchEditor, including empty
  // attempts and the null walkover, even on a simple 0:0 kickoff.
  async function score(id, status, homeScore, awayScore, extra = {}) {
    await write(updateTournamentMatch(cup, id, {
      status, homeScore, awayScore, events: [], homePenalties: null, awayPenalties: null,
      shootout: [], walkoverWinnerId: null, ...extra,
    }));
  }
  const goal = { id: 'g1', type: 'goal', teamId: 'A1', playerId: 'A1-p', minute: 2 };
  await score('A-1', 'live', 0, 0);
  assert.equal(getTournamentStats(cup).live, 1);
  await score('A-1', 'live', 1, 0, { events: [goal] });
  assert.equal(getGroupStandings(cup, 'A')[0].points, 3);
  assert.equal(getTournamentStats(cup).scorers[0].playerId, 'A1-p');
  assert.deepEqual(pair(match(cup, 'E-1')), [null, null]);
  await score('A-1', 'finished', 1, 0, { events: [goal] });
  assert.equal(getTournamentStats(cup).played, 1);
  await score('A-1', 'finished', 2, 0, { events: [goal] });
  assert.equal(getGroupStandings(cup, 'A')[0].goalsFor, 2);
  assert.equal(getGroupStandings(cup, 'A')[0].played, 1);

  for (const { id, stage } of cup.matches.slice(1)) {
    const [home, away] = pair(match(cup, id));
    assert.ok(home && away && home !== away, id + ' is missing a participant');
    await score(id, 'live', 0, 0);
    if (id === 'E-6') {
      // B2 and C1 finish level for the second qualifying spot, even after
      // the head-to-head and goal criteria. Only the decision unlocks SF-2.
      assert.deepEqual([home, away], ['B2', 'C1']);
      await score(id, 'finished', 0, 0);
      const [tie] = getGroupTies(cup, 'E');
      assert.equal(tie.position, 2);
      assert.equal(tie.decision, null);
      assert.equal(match(cup, 'SF-2').homeTeamId, null);
      const reason = 'Losowanie';
      await write(decideGroupTie(cup, 'E', [home, away], reason));
      assert.deepEqual(getGroupTies(cup, 'E')[0].decision, { teamIds: [home, away], reason });
      assert.equal(match(cup, 'SF-2').homeTeamId, home);
    } else if (id === 'SF-1') {
      const shootout = [{ teamId: home, playerId: home + '-p', scored: true },
        { teamId: away, playerId: away + '-p', scored: false }];
      await score(id, 'live', 0, 0, { shootout });
      assert.equal(match(cup, 'final').homeTeamId, null);
      await score(id, 'finished', 0, 0, { shootout, homePenalties: 1, awayPenalties: 0 });
    } else {
      await score(id, 'finished', home < away ? 1 : 0, home < away ? 0 : 1);
    }
    assert.equal(cup.status, stage === 'final' ? 'completed' : 'live');
    if (id === 'D-15') {
      assert.deepEqual(cup.groups.find(g => g.id === 'E').teamIds, ['A1', 'B2', 'C1', 'D2']);
      assert.deepEqual(cup.groups.find(g => g.id === 'F').teamIds, ['A2', 'B1', 'C2', 'D1']);
      for (const group of ['E', 'F']) assert.ok(getGroupStandings(cup, group).every(row => row.played === 0 && row.points === 0));
    }
    if (id === 'F-6') {
      assert.deepEqual(pair(match(cup, 'SF-1')), ['A1', 'B1']);
      assert.deepEqual(pair(match(cup, 'SF-2')), ['B2', 'A2']);
    }
    if (id === 'SF-2') {
      assert.deepEqual(pair(match(cup, 'third')), ['B1', 'B2']);
      assert.deepEqual(pair(match(cup, 'final')), ['A1', 'A2']);
    }
  }
  assert.equal(getTournamentStats(cup).played, 66);
  assert.equal(getMatchWinner(match(cup, 'third')), 'B1');
  assert.equal(getMatchWinner(match(cup, 'final')), 'A1');
  // The operator confirmed changing a semifinal winner after the medals
  // were decided. Both dependent scores must be cleared in the same revision.
  await score('SF-2', 'finished', 1, 0);
  assert.equal(cup.status, 'live');
  assert.deepEqual(cup.matches.filter(game => game.status !== 'finished').map(game => game.id), ['third', 'final']);
  assert.deepEqual(pair(match(cup, 'third')), ['B1', 'A2']);
  assert.deepEqual(pair(match(cup, 'final')), ['A1', 'B2']);
  for (const id of ['third', 'final']) {
    assert.equal(match(cup, id).homeScore, null);
    assert.equal(match(cup, id).awayScore, null);
    await score(id, 'finished', 0, 1);
  }
  assert.equal(cup.status, 'completed');
  assert.equal(getMatchWinner(match(cup, 'final')), 'B2');
  await db.exec('RESET ROLE');
  const history = await db.query('SELECT count(*)::int AS n FROM public.tournament_document_history WHERE slug=$1 AND saved_by=$2',
    [cup.slug, scorer]);
  assert.equal(history.rows[0].n, revision - 1);
});
