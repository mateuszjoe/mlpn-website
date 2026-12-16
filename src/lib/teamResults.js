import { compareMatchesNewestFirst } from './fixtureChronology';
import { getMatchTimeline } from './matchTimeline';

export function getTeamRecentMatches(team, matches, league) {
  return matches.filter(m => (!league || m.league === league) && (m.home === team || m.away === team))
    .sort(compareMatchesNewestFirst);
}

export function teamForm(team, games) {
  const recent = games.map(m => {
    const home = m.home === team;
    const gf = home ? m.homeGoals : m.awayGoals;
    const ga = home ? m.awayGoals : m.homeGoals;
    const result = m.status === 'walkover_home' ? (home ? 'W' : 'P')
      : m.status === 'walkover_away' ? (home ? 'P' : 'W')
      : gf > ga ? 'W' : gf === ga ? 'R' : 'P';
    return { result, opponent: home ? m.away : m.home, score: `${gf}:${ga}` };
  });
  const until = predicate => {
    const i = recent.findIndex(item => predicate(item.result));
    return i < 0 ? recent.length : i;
  };
  const form5 = recent.slice(0, 5).reverse();
  return {
    form5, lastResults: form5, streakWins: until(r => r !== 'W'),
    streakUnbeaten: until(r => r === 'P'), streakWinless: until(r => r === 'W'),
  };
}

export function enrichStandings(standings, fixtures, matches, now) {
  const played = new Set(matches.map(m => m.id));
  const { upcoming } = getMatchTimeline(fixtures, { now });
  for (const [league, rows] of Object.entries(standings.tableByLeague)) {
    const future = upcoming.filter(m => m.league === league && !played.has(m.id));
    for (const row of rows) {
      const next = future.find(m => m.home === row.team || m.away === row.team);
      row.nextOpponent = next ? (row.team === next.home ? next.away : next.home) : null;
      const games = getTeamRecentMatches(row.team, matches, league);
      // Preserve imported aggregate records when the archive has incomplete match sheets.
      if (row.played == null || Number(row.played) === games.length) {
        Object.assign(row, teamForm(row.team, games));
      }
    }
  }
}
