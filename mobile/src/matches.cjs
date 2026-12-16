const finished = new Set(['completed', 'walkover_home', 'walkover_away']);
const placeholders = new Set(['przerwa', '-przerwa-', 'xxx', 'wolne miejsce', 'wolne miejsce ii']);

function publicFixtures(rows, teamId, season) {
  return rows.flatMap(row => {
    if (!row.id || (teamId && ![row.home_team_id, row.away_team_id].includes(teamId))) return [];
    if ([row.home_team_name, row.away_team_name].some(name => !name || placeholders.has(name.trim().toLowerCase()))) return [];
    const played = finished.has(row.status);
    if (!played && (season.status === 'completed' || !['live','scheduled'].includes(row.status))) return [];
    const hidden = !played && String(row.notes || '').includes('[MLPN_SCHEDULE_HIDDEN]');
    if (row.status === 'scheduled' && (hidden || !row.match_date)) return [];
    const league = { '1st': 'I liga', '2nd': 'II liga', '3rd': 'III liga' }[row.league_code];
    return [{
      id: row.id, home: row.home_team_name, away: row.away_team_name,
      status: row.status, played, league, round: row.round, season: season.year,
      date: hidden ? null : row.match_date, time: hidden ? '' : (row.match_time || '').slice(0,5),
      venue: hidden ? '' : row.venue,
      score: row.status !== 'scheduled' && row.home_goals != null && row.away_goals != null
        ? row.home_goals + ' – ' + row.away_goals : null,
    }];
  });
}

function latestResult(fixtures) {
  const key = item => (item.date || '') + ' ' + (item.time || '');
  return fixtures.filter(item => item.played)
    .sort((a,b) => key(b).localeCompare(key(a)) || b.round - a.round)[0] || null;
}

function detailsLink(match) {
  return 'https://mlpn.pl/mecz/' + encodeURIComponent(match.id) + '?sezon=' + encodeURIComponent(match.season);
}

module.exports = { publicFixtures, latestResult, detailsLink };
