import { halinowCup2026 as cup, withHalinowDraw } from './halinowCup2026';
import { decideGroupTie, validateManagedTournament } from '../lib/tournamentManagement';
import { getMatchWinner, updateTournamentMatch, getGroupStandings } from '../lib/tournamentEngine';

import { checkTournamentSchedule } from '../lib/tournamentSchedule';

test('only the pristine shared announcement receives the draw and keeps its revision', () => {
  const initial = validateManagedTournament({
    id: cup.id, slug: cup.slug, date: cup.date, name: 'Turniej halowy MLPN', status: 'upcoming', _revision: 1,
    description: 'Gramy 20 grudnia w Halinowie. Uczestników, format, dokładne miejsce i godziny opublikujemy po potwierdzeniu.',
    teams: [], matches: [], groups: [], rules: {}, location: 'Halinów',
  });
  expect(withHalinowDraw(initial)).toMatchObject({ _revision: 1, teams: cup.teams, matches: cup.matches, rules: initial.rules });
  expect(initial.matches).toHaveLength(0);
  for (const fields of [{ _revision: 2 }, { name: 'Inny' }, { description: 'Nowy opis' }, { teams: [cup.teams[0]] },
    { matches: cup.matches }, { groups: cup.groups }, { date: '2026-12-19' }]) {
    const changed = { ...initial, ...fields };
    expect(withHalinowDraw(changed)).toBe(changed);
  }
});

const game = (tournament, id) => tournament.matches.find(match => match.id === id);
const play = (tournament, id, homeScore, awayScore, extra = {}) =>
  updateTournamentMatch(tournament, id, { status: 'finished', homeScore, awayScore, ...extra });
const playGroups = (initial, ids) => initial.matches.filter(match => ids.includes(match.groupId)).reduce((tournament, match) => {
  const { homeTeamId, awayTeamId } = game(tournament, match.id);
  return homeTeamId < awayTeamId ? play(tournament, match.id, 2, 0) : play(tournament, match.id, 0, 2);
}, initial);
const places = match => [match.homeTeamId, match.awayTeamId];

test('the printed timetable uses one court, all 66 kickoffs, the corrected draw and no duplicate pairs', () => {
  const tournament = validateManagedTournament(cup);
  checkTournamentSchedule(tournament);
  const names = Object.fromEntries(cup.teams.map(team => [team.id, team.name]));
  expect(names).toMatchObject({ A2: 'Zefir Rżyska', B5: 'RKS Mitoman', C2: 'Pioruny' });
  expect(new Set(Object.values(names)).size).toBe(22);
  expect(cup.matches).toHaveLength(66);
  expect(cup.matches.every((match, index) => Date.parse(match.kickoff) === Date.parse('2026-12-20T08:00:00+01:00') + index * 720000)).toBe(true);
  for (const group of cup.groups) {
    const n = group.teamSources?.length || group.teamIds.length;
    const games = cup.matches.filter(match => match.groupId === group.id);
    const pairs = games.map(match => group.teamSources
      ? [match.homeSource, match.awaySource].map(source => source.groupId + source.position)
      : places(match));
    expect(pairs).toHaveLength(n * (n - 1) / 2);
    expect(new Set(pairs.map(pair => [...pair].sort().join('-'))).size).toBe(pairs.length);
    // Games from E and F alternate in pairs. Check consecutive slots on the actual court.
    pairs.slice(1).forEach((pair, index) => {
      if (Date.parse(games[index+1].kickoff) - Date.parse(games[index].kickoff) === 720000) {
        expect(pair.every(id => !pairs[index].includes(id))).toBe(true);
      }
    });
  }
  expect(cup.matches.slice(50,62).map(m => m.groupId).join('')).toBe('EEFFEEFFEEFF');
  expect(cup.matches.slice(-4).map(m => m.id)).toEqual(['SF-1', 'SF-2', 'third', 'final']);
});

test('qualifying places use results, not the team codes on the draw, and the final alone closes the tournament', () => {
  const afterA = playGroups(cup, ['A']);
  expect(places(game(afterA, 'E-1'))).toEqual(['A1', null]);
  expect(() => play(afterA, 'E-1', 1, 0)).toThrow(/uczestnicy/);
  const first = playGroups(afterA, ['B', 'C', 'D']);
  expect(first.status).toBe('live');
  expect(first.groups.slice(4).map(group => group.teamIds)).toEqual([['A1','B2','C1','D2'], ['A2','B1','C2','D1']]);
  expect(places(game(first, 'SF-1'))).toEqual([null, null]);
  const second = playGroups(validateManagedTournament(first), ['E','F']);
  expect(places(game(second, 'SF-1'))).toEqual(['A1','B1']);
  expect(places(game(second, 'SF-2'))).toEqual(['B2','A2']);
  const semis = play(play(second, 'SF-1', 1, 1, { homePenalties: 2, awayPenalties: 4 }), 'SF-2', 1, 0);
  expect(places(game(semis, 'third'))).toEqual(['A1','A2']);
  expect(places(game(semis, 'final'))).toEqual(['B1','B2']);
  const third = play(semis, 'third', 2, 1);
  expect(third.status).toBe('live');
  const end = validateManagedTournament(play(third, 'final', 0, 1));
  expect(end.status).toBe('completed');
  expect(getMatchWinner(game(end, 'final'))).toBe('B2');
  const correction = validateManagedTournament(play(end, 'A-1', 0, 3));
  expect(places(game(correction, 'E-1'))).toEqual(['A2', 'B2']);
  expect(game(correction, 'E-1').status).toBe('scheduled');
  expect(game(correction, 'E-2').status).toBe('finished');
  expect(game(correction, 'final').status).toBe('scheduled');
  expect(correction.status).toBe('live');
});

test('an unresolved tie cannot fill a slot until an organizer decides it', () => {
  const tied = cup.matches.filter(m => m.groupId === 'A').reduce((t,m) => play(t, m.id, 0, 0), cup);
  expect(getGroupStandings(tied, 'A').every(row => row.tied)).toBe(true);
  expect(game(tied, 'E-1').homeTeamId).toBeNull();
  const decided = decideGroupTie(tied, 'A', ['A4','A3','A2','A5','A1'], 'Losowanie');
  expect(game(decided, 'E-1').homeTeamId).toBe('A4');
  expect(game(decided, 'F-1').homeTeamId).toBe('A3');
  expect(decided.groups[4].teamIds).toEqual(['A4']);
});

test('rejects duplicate seeds, unearned qualifiers, collisions and times outside the printed group window', () => {
  const corrupt = JSON.parse(JSON.stringify(cup));
  corrupt.groups[4].teamSources[0] = corrupt.groups[5].teamSources[0];
  expect(() => validateManagedTournament(corrupt)).toThrow(/Powtórzone/);
  const premature = JSON.parse(JSON.stringify(cup));
  premature.groups[4].teamIds.push('A1');
  expect(() => validateManagedTournament(premature)).toThrow(/Skład kolejnej/);
  expect(() => updateTournamentMatch(cup, 'A-2', { kickoff: '2026-12-20T08:36:00+01:00' })).toThrow(/koliduje/);
  expect(() => updateTournamentMatch(cup, 'A-2', { kickoff: '2026-12-20T21:12:00+01:00' })).toThrow(/godziny grupy/);
});
