import { enrichStandings, getTeamRecentMatches, teamForm } from './teamResults';

const game = (round, date, homeGoals, awayGoals, extra = {}) => ({
  id: 'm' + round, league: '3rd', home: 'FC Restart', away: 'Sami Swoi FC',
  date, time: '19:00', round, homeGoals, awayGoals, status: 'completed', ...extra,
});
const results = [game(26, '2026-11-12', 3, 0), game(25, '2026-11-17', 4, 5), game(24, '2026-11-10', 2, 1)];
const now = new Date('2026-12-12T13:00:00Z');

test('zaległy mecz ma pierwszeństwo na profilu i w tabeli', () => {
  const games = getTeamRecentMatches('FC Restart', results);
  expect(games.map(m => m.round)).toEqual([25, 26, 24]);
  const form = teamForm('FC Restart', games);
  expect(form.form5.map(m => m.result)).toEqual(['W', 'W', 'P']);
  expect(form).toMatchObject({ streakUnbeaten: 0, streakWins: 0, streakWinless: 1 });
  expect(teamForm('Sami Swoi FC', games)).toMatchObject({ streakUnbeaten: 1, streakWins: 1, streakWinless: 0 });
  expect(results[0].round).toBe(26);
});

test('wszystkie zwycięstwa, remis, walkower i pusta lista', () => {
  const team = 'FC Restart';
  const matches = Array.from({ length: 12 }, (_, i) => game(i, '2026-10-10', 2, 1));
  expect(teamForm(team, matches)).toMatchObject({streakWins:12, streakUnbeaten:12, streakWinless:0});
  expect(teamForm(team, [game(1, '2026-11-30', 0, 0), ...matches])).toMatchObject({streakWins:0, streakUnbeaten:13, streakWinless:1});
  expect(teamForm(team, [game(1, '2026-11-30', null, null, {status:'walkover_away'})]).streakWinless).toBe(1);
  expect(teamForm(team, [])).toMatchObject({streakWins:0, streakUnbeaten:0, streakWinless:0});
});

test('pomija odwołane, trwające, ukryte i przeszłe mecze, porządkuje po godzinie w Warszawie', () => {
  const row = { team: 'FC Restart' };
  const standings = { tableByLeague: { '3rd': [row] } };
  const future = (i, extras) => game(i,'2026-12-12',null,null,{status:'scheduled',away:'Ekipa '+i,...extras});
  const skip = [future(1,{status:'cancelled'}), future(2,{status:'live'}), future(3,{date:null}),
    future(4,{scheduleHidden:true}), future(5,{time:'13:59'}), future(6,{status:'postponed'})];
  enrichStandings(standings,skip,results,now);
  expect(row.nextOpponent).toBeNull();
  enrichStandings(standings,[...skip, future(7,{time:'20:00'}), future(8,{time:'18:00'})],results,now);
  expect(row.nextOpponent).toBe('Ekipa 8');
});

test('archiwum z częściowymi protokołami zachowuje zaimportowane serie', () => {
  const row = { team: 'FC Restart', played: 18, streakUnbeaten: 6 };
  enrichStandings({tableByLeague:{'3rd':[row]}}, [], results, now);
  expect(row.streakUnbeaten).toBe(6);
});
