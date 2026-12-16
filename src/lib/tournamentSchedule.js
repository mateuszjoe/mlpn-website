// Keep bracket seed order intact. Only the public schedule and previews use chronological order.
const timestamp = match => Date.parse(match.kickoff);
export function byKickoff(matches) {
  const start = match => Number.isFinite(timestamp(match)) ? timestamp(match) : Infinity;
  return [...matches].sort((a, b) => start(a) - start(b));
}

export function tournamentPreviewMatches(tournament, matches) {
  const live = byKickoff(matches.filter(match => match.status === 'live'));
  const upcoming = tournament.isImported && !tournament.isLocalCopy ? [] : byKickoff(matches.filter(match =>
    match.status === 'scheduled' && match.homeTeamId && match.awayTeamId && Number.isFinite(timestamp(match))));
  const completed = matches.filter(match => match.status === 'finished').reverse();
  const dated = byKickoff(completed.filter(match => Number.isFinite(timestamp(match)))).reverse();
  return [...live, ...upcoming, ...dated, ...completed.filter(match => !Number.isFinite(timestamp(match)))];
}

export const tournamentMatchEnd = (match, defaultMinutes) =>
  timestamp(match) + (match.durationMinutes ?? defaultMinutes ?? 12) * 60000;

const courtKey = match => String(match.court || '').trim().replace(/\s+/g, ' ').toLocaleLowerCase('pl');

/** Check both sides of a changed dependency. Leave unrelated archive fixtures alone. */
export function checkTournamentSchedule(tournament, changedIds) {
  const timed = byKickoff(tournament.matches.filter(match => Number.isFinite(timestamp(match))));
  const matches = new Map(timed.map(match => [match.id, match]));
  const groupGames = new Map();
  const changed = match => !changedIds || changedIds.has(match.id);
  const end = match => tournamentMatchEnd(match, tournament.matchMinutes);
  for (const match of timed) {
    if (match.stage !== 'group') continue;
    if (!groupGames.has(match.groupId)) groupGames.set(match.groupId, []);
    groupGames.get(match.groupId).push(match);
  }
  for (const group of tournament.groups || []) {
    if (!group.timeWindow || !tournament.singleCourt) continue;
    const [start, finish] = group.timeWindow.split('–');
    if (!start || !finish) continue;
    const localClock = new Intl.DateTimeFormat('sv-SE', {
      timeZone: tournament.timezone || 'Europe/Warsaw', year: 'numeric', month: '2-digit',
      day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    });
    for (const game of groupGames.get(group.id) || []) {
      if (!changed(game)) continue;
      if (localClock.format(timestamp(game)) < tournament.date + ' ' + start ||
          localClock.format(end(game)) > tournament.date + ' ' + finish) {
        throw new Error('Termin meczu wykracza poza godziny grupy ' + group.id + ' (' + group.timeWindow + ').');
      }
    }
  }
  for (const [index, match] of timed.entries()) {
    for (const source of [match.homeSource, match.awaySource].filter(Boolean)) {
      const previous = source.type === 'group' ? groupGames.get(source.groupId) || [] : [matches.get(source.matchId)];
      if (previous.some(other => other && (changed(match) || changed(other)) && timestamp(match) < end(other))) {
        throw new Error(source.type === 'group'
          ? 'Mecz pucharowy musi rozpocząć się po zakończeniu spotkań jego grup.'
          : 'Mecz musi rozpocząć się po zakończeniu spotkań, które wyłonią jego uczestników.');
      }
    }
    for (let otherIndex = index + 1; otherIndex < timed.length; otherIndex += 1) {
      const other = timed[otherIndex];
      if (timestamp(other) >= end(match)) break;
      if (!changed(match) && !changed(other)) continue;
      if (tournament.singleCourt || (courtKey(match) && courtKey(match) === courtKey(other))) {
        throw new Error('Termin koliduje z innym meczem na tym samym boisku.');
      }
      if ([match.homeTeamId, match.awayTeamId].some(id => id && (id === other.homeTeamId || id === other.awayTeamId))) {
        throw new Error('Termin koliduje z innym meczem tej samej drużyny.');
      }
    }
  }
}
