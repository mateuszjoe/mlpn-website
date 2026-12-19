import { checkTournamentSchedule } from './tournamentSchedule';

const scoreIsValid = value => typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 999;
const scored = match => scoreIsValid(match.homeScore) && scoreIsValid(match.awayScore);
const counts = match => ["finished", "live"].includes(match.status) && scored(match);
const teamName = (tournament, id) => tournament.teams?.find(team => team.id === id)?.name || id || "";

function addResult(row, own, other, rules) {
  row.played += 1;
  row.goalsFor += own;
  row.goalsAgainst += other;
  row.goalDifference = row.goalsFor - row.goalsAgainst;
  if (own > other) { row.won += 1; row.points += rules.pointsWin ?? 3; }
  else if (own === other) { row.drawn += 1; row.points += rules.pointsDraw ?? 1; }
  else { row.lost += 1; row.points += rules.pointsLoss ?? 0; }
}

const emptyRow = teamId => ({ teamId, played: 0, won: 0, drawn: 0, lost: 0, goalsFor: 0, goalsAgainst: 0, goalDifference: 0, points: 0, live: false });

function groupSections(tournament, groupId, includeLive) {
  const group = tournament.groups?.find(item => item.id === groupId);
  if (!group) return [];
  const rules = tournament.rules || {};
  const rows = new Map(group.teamIds.map(id => [id, emptyRow(id)]));
  const matches = (tournament.matches || []).filter(match => match.stage === "group" && match.groupId === groupId &&
    counts(match) && (includeLive || match.status === "finished") && rows.has(match.homeTeamId) && rows.has(match.awayTeamId) && match.homeTeamId !== match.awayTeamId);
  matches.forEach(match => {
    addResult(rows.get(match.homeTeamId), match.homeScore, match.awayScore, rules);
    addResult(rows.get(match.awayTeamId), match.awayScore, match.homeScore, rules);
    if (match.status === "live") { rows.get(match.homeTeamId).live = true; rows.get(match.awayTeamId).live = true; }
  });
  const criteria = rules.tiebreakers?.length ? rules.tiebreakers : [
    { id: "points" }, { id: "headToHead", subCriteria: [{ id: "points" }, { id: "goalDifference" }, { id: "goalsScored" }] },
    { id: "goalDifference" }, { id: "goalsScored" },
  ];
  const value = (row, id) => id === "points" ? row.points : id === "goalDifference" ? row.goalDifference : id === "goalsScored" ? row.goalsFor : 0;
  function partition(entries, compare) {
    const ordered = [...entries].sort(compare);
    const sections = [];
    ordered.forEach(row => {
      if (!sections.length || compare(sections[sections.length - 1][0], row)) sections.push([]);
      sections[sections.length - 1].push(row);
    });
    return sections;
  }
  function rank(entries, index) {
    if (entries.length < 2 || index >= criteria.length) return [entries];
    const criterion = criteria[index];
    let sections;
    if (criterion.id === "headToHead") {
      const mini = new Map(entries.map(row => [row.teamId, emptyRow(row.teamId)]));
      matches.filter(match => mini.has(match.homeTeamId) && mini.has(match.awayTeamId)).forEach(match => {
        addResult(mini.get(match.homeTeamId), match.homeScore, match.awayScore, rules);
        addResult(mini.get(match.awayTeamId), match.awayScore, match.homeScore, rules);
      });
      const subCriteria = criterion.subCriteria || [{ id: "points" }, { id: "goalDifference" }, { id: "goalsScored" }];
      sections = partition(entries, (a, b) => {
        for (const sub of subCriteria) {
          const difference = value(mini.get(b.teamId), sub.id) - value(mini.get(a.teamId), sub.id);
          if (difference) return difference;
        }
        return 0;
      });
    } else sections = partition(entries, (a, b) => value(b, criterion.id) - value(a, criterion.id));
    return sections.flatMap(section => rank(section,
      criterion.id === "headToHead" && criterion.applyRecursively && sections.length > 1 ? index : index + 1));
  }
  return rank([...rows.values()], 0).map(section => section.sort((a, b) =>
    teamName(tournament, a.teamId).localeCompare(teamName(tournament, b.teamId), "pl") || a.teamId.localeCompare(b.teamId)));
}

function tieDecision(group, section) {
  if (!Array.isArray(group?.tieDecisions) || section.length < 2) return null;
  return group.tieDecisions.find(item => Array.isArray(item?.teamIds) && item.teamIds.length === section.length &&
    section.every(row => item.teamIds.includes(row.teamId)) && typeof item.reason === 'string' && item.reason.trim() &&
    item.reason.length <= 200) || null;
}

/** Only ties still present after every sporting criterion can be resolved manually. */
export function getGroupTies(tournament, groupId) {
  if (!groupIsComplete(tournament, groupId)) return [];
  const group = tournament.groups.find(item => item.id === groupId);
  const ties = [];
  let position = 1;
  for (const section of groupSections(tournament, groupId, false)) {
    if (section.length > 1) ties.push({ position, teamIds: section.map(row => row.teamId), decision: tieDecision(group, section) });
    position += section.length;
  }
  return ties;
}

/** LIVE results affect the table, but never decide qualification before all games finish. */
export function getGroupStandings(tournament, groupId, { includeLive = true } = {}) {
  const group = tournament.groups?.find(item => item.id === groupId);
  const decided = group?.tieDecisions?.length && groupIsComplete(tournament, groupId);
  let position = 0;
  return groupSections(tournament, groupId, includeLive).flatMap(section => {
    const decision = decided && tieDecision(group, section);
    if (decision) section.sort((a, b) => decision.teamIds.indexOf(a.teamId) - decision.teamIds.indexOf(b.teamId));
    return section.map(row => ({ ...row, position: ++position, tied: section.length > 1 && !decision }));
  });
}

function groupIsComplete(tournament, groupId) {
  const group = tournament.groups?.find(item => item.id === groupId);
  if (!group || group.teamIds.length < 2 || (group.teamSources && group.teamIds.length !== group.teamSources.length)) return false;
  const matches = (tournament.matches || []).filter(match => match.stage === "group" && match.groupId === groupId);
  if (!matches.length || matches.some(match => match.status !== "finished" || !scored(match))) return false;
  const pairs = new Map();
  matches.filter(match => group.teamIds.includes(match.homeTeamId) && group.teamIds.includes(match.awayTeamId) && match.homeTeamId !== match.awayTeamId)
    .forEach(match => { const pair = [match.homeTeamId, match.awayTeamId].sort().join("|"); pairs.set(pair, (pairs.get(pair) || 0) + 1); });
  const encounters = Number(group.numEncounters) || 1;
  return pairs.size === group.teamIds.length * (group.teamIds.length - 1) / 2 && [...pairs.values()].every(count => count === encounters);
}

export function getMatchWinner(match) {
  if (!match || match.status !== "finished" || !scored(match) || !match.homeTeamId || !match.awayTeamId || match.homeTeamId === match.awayTeamId) return null;
  if (match.homeScore !== match.awayScore) return match.homeScore > match.awayScore ? match.homeTeamId : match.awayTeamId;
  if (match.stage === "group") return null;
  if (!scoreIsValid(match.homePenalties) || !scoreIsValid(match.awayPenalties) || match.homePenalties === match.awayPenalties) {
    return [match.homeTeamId, match.awayTeamId].includes(match.reportedWinnerId) ? match.reportedWinnerId : null;
  }
  return match.homePenalties > match.awayPenalties ? match.homeTeamId : match.awayTeamId;
}

export function resolveGroupSource(tournament, source, cache = new Map()) {
  if (source?.type !== 'group') return null;
  if (!cache.has(source.groupId)) {
    cache.set(source.groupId, groupIsComplete(tournament, source.groupId)
      ? getGroupStandings(tournament, source.groupId, { includeLive: false }) : []);
  }
  const row = cache.get(source.groupId).find(item => item.position === source.position);
  return row && !row.tied ? row.teamId : null;
}

// Keep only qualified clubs in standings. A1/B2 on the poster are places, not club IDs.
export function syncQualifiedGroups(tournament) {
  const standings = new Map();
  return tournament.groups.map(group => {
    if (!group.teamSources) return group;
    const teamIds = group.teamSources.map(source => resolveGroupSource(tournament, source, standings)).filter(Boolean);
    if (teamIds.length === group.teamIds.length && teamIds.every((id, i) => id === group.teamIds[i])) return group;
    const next = { ...group, teamIds };
    delete next.tieDecisions;
    return next;
  });
}

/** Resolves references recursively rather than relying on stored array order. */
export function resolveTournamentMatches(tournament) {
  const input = new Map((tournament.matches || []).map(match => [match.id, match]));
  const output = new Map();
  const visiting = new Set();
  const standings = new Map();
  function sourceTeam(source, explicit) {
    if (!source) return explicit || null;
    if (source.type === "group") return resolveGroupSource(tournament, source, standings);
    if (!["winner", "loser"].includes(source.type)) return null;
    const match = resolve(source.matchId);
    const winner = getMatchWinner(match);
    if (!winner) return null;
    return source.type === "winner" ? winner : (winner === match.homeTeamId ? match.awayTeamId : match.homeTeamId);
  }
  function resolve(id) {
    if (output.has(id)) return output.get(id);
    const match = input.get(id);
    if (!match || visiting.has(id)) return null;
    visiting.add(id);
    const result = { ...match, homeTeamId: sourceTeam(match.homeSource, match.homeTeamId), awayTeamId: sourceTeam(match.awaySource, match.awayTeamId) };
    visiting.delete(id);
    output.set(id, result);
    return result;
  }
  return (tournament.matches || []).map(match => resolve(match.id));
}

function rankedPlayers(entries, field) {
  const sorted = entries.filter(row => row[field] > 0).sort((a, b) => b[field] - a[field] || a.name.localeCompare(b.name, "pl") || a.playerId.localeCompare(b.playerId));
  let rank = 0;
  return sorted.map((row, index) => {
    if (!index || row[field] !== sorted[index - 1][field]) rank = index + 1;
    return { ...row, rank };
  });
}

export function getTournamentStats(tournament) {
  const matches = resolveTournamentMatches(tournament).filter(match => counts(match) && match.homeTeamId && match.awayTeamId);
  const playedOnCourt = matches.filter(match => !match.walkoverWinnerId);
  const players = new Map();
  const teams = new Map((tournament.teams || []).map(team => [team.id, team]));
  let recordedGoals = 0;
  for (const match of playedOnCourt) {
    for (const event of match.events || []) {
      if (![match.homeTeamId, match.awayTeamId].includes(event.teamId)) continue;
      const player = teams.get(event.teamId)?.players?.find(item => item.id === event.playerId);
      if (!player) continue;
      const key = `${event.teamId}|${player.id}`;
      if (!players.has(key)) players.set(key, { playerId: player.id, name: player.name, teamId: event.teamId, goals: 0, assists: 0, yellow: 0, red: 0, cards: 0 });
      const row = players.get(key);
      if (event.type === "goal") { row.goals += 1; recordedGoals += 1; }
      if (event.type === "assist") row.assists += 1;
      if (event.type === "yellow") { row.yellow += 1; row.cards += 1; }
      if (event.type === "red") { row.red += 1; row.cards += 1; }
    }
  }
  const goals = playedOnCourt.reduce((sum, match) => sum + match.homeScore + match.awayScore, 0);
  const rows = [...players.values()];
  return { played: matches.filter(match => match.status === "finished").length, live: matches.filter(match => match.status === "live").length,
    goals, averageGoals: playedOnCourt.length ? Number((goals / playedOnCourt.length).toFixed(2)) : 0,
    recordedGoals, unassignedGoals: Math.max(0, goals - recordedGoals), scorers: rankedPlayers(rows, "goals"), assists: rankedPlayers(rows, "assists"), cards: rankedPlayers(rows, "cards") };
}

function normalizeScore(value) {
  if (value == null || (typeof value === "string" && value.trim() === "")) return null;
  if (!["number", "string"].includes(typeof value) || !scoreIsValid(Number(value))) throw new Error("Wynik musi być nieujemną liczbą całkowitą.");
  return Number(value);
}

export function getShootoutScore(match) {
  if (!match.shootout?.length) return { home: Number(match.homePenalties || 0), away: Number(match.awayPenalties || 0) };
  const totals = { home: 0, away: 0 };
  for (const kick of match.shootout) {
    if (kick.scored && kick.teamId === match.homeTeamId) totals.home += 1;
    if (kick.scored && kick.teamId === match.awayTeamId) totals.away += 1;
  }
  return totals;
}

function validateDecision(tournament, match) {
  const { shootout = [], walkoverWinnerId, homeTeamId, awayTeamId } = match;
  if (!Array.isArray(shootout) || shootout.length > 500) throw new Error("Nieprawidłowa lista rzutów karnych.");
  if (walkoverWinnerId != null) {
    const winner = match.homeScore > match.awayScore ? homeTeamId : awayTeamId;
    if (match.status !== "finished" || match.homeScore === match.awayScore || walkoverWinnerId !== winner) {
      throw new Error("Wynik walkowera musi wskazywać wybranego zwycięzcę zakończonego meczu.");
    }
    if (match.events?.length || shootout.length || match.homePenalties != null || match.awayPenalties != null) {
      throw new Error("Walkower nie może zawierać zdarzeń ani karnych.");
    }
  }
  if (!shootout.length) return;
  if (match.status === "scheduled" || match.stage === "group" || match.homeScore !== match.awayScore) {
    throw new Error("Seria karnych wymaga remisu w rozpoczętym meczu pucharowym.");
  }
  const participants = new Map(tournament.teams.filter(team => [homeTeamId, awayTeamId].includes(team.id))
    .map(team => [team.id, new Set(team.players?.map(player => player.id))]));
  for (const kick of shootout) {
    if (!kick?.playerId || !participants.get(kick.teamId)?.has(kick.playerId) || typeof kick.scored !== "boolean") {
      throw new Error("Wybierz wykonawcę karnego ze składu właściwej drużyny i podaj wynik próby.");
    }
  }
  if (match.status === "finished") {
    const { home, away } = getShootoutScore(match);
    if (home === away || home !== match.homePenalties || away !== match.awayPenalties) {
      throw new Error("Wynik karnych musi zgadzać się z próbami i wyłonić zwycięzcę.");
    }
  }
}

export function validateMatch(tournament, match) {
  if (!["scheduled", "live", "finished"].includes(match.status)) throw new Error("Nieprawidłowy status meczu.");
  validateDecision(tournament, match);
  if (match.status === "scheduled") return;
  if (!match.homeTeamId || !match.awayTeamId || match.homeTeamId === match.awayTeamId) throw new Error("Najpierw muszą zostać wyłonieni obaj uczestnicy meczu.");
  if (!scored(match)) throw new Error("Podaj wynik obu drużyn.");
  const hasPenalties = match.homePenalties != null || match.awayPenalties != null;
  if (hasPenalties && (match.stage === "group" || match.homeScore !== match.awayScore || match.status !== "finished")) throw new Error("Karne można zapisać tylko przy remisie w zakończonym meczu pucharowym.");
  if (match.stage !== "group" && match.status === "finished" && match.homeScore === match.awayScore &&
      (!scoreIsValid(match.homePenalties) || !scoreIsValid(match.awayPenalties) || match.homePenalties === match.awayPenalties) &&
      ![match.homeTeamId, match.awayTeamId].includes(match.reportedWinnerId)) throw new Error("Remis w fazie pucharowej wymaga rozstrzygnięcia w rzutach karnych.");
  const eventIds = new Set();
  const goalCounts = new Map([[match.homeTeamId, 0], [match.awayTeamId, 0]]);
  const assists = new Map([[match.homeTeamId, 0], [match.awayTeamId, 0]]);
  for (const event of match.events || []) {
    if (!event.id || eventIds.has(event.id)) throw new Error("Każde zdarzenie musi mieć odrębny identyfikator.");
    eventIds.add(event.id);
    if (!["goal", "assist", "yellow", "red"].includes(event.type)) throw new Error("Nieprawidłowy typ zdarzenia.");
    if (!goalCounts.has(event.teamId)) throw new Error("Zdarzenie dotyczy drużyny, która nie gra w tym meczu.");
    if (!tournament.teams?.find(team => team.id === event.teamId)?.players?.some(player => player.id === event.playerId)) throw new Error("Wybierz zawodnika ze składu właściwej drużyny.");
    if (event.minute != null && (!Number.isInteger(event.minute) || event.minute < 0)) throw new Error("Minuta zdarzenia musi być nieujemną liczbą całkowitą.");
    if (event.type === "goal") goalCounts.set(event.teamId, goalCounts.get(event.teamId) + 1);
    if (event.type === "assist") assists.set(event.teamId, assists.get(event.teamId) + 1);
  }
  for (const [id, total] of [[match.homeTeamId, match.homeScore], [match.awayTeamId, match.awayScore]]) {
    if (goalCounts.get(id) > total) throw new Error("Zapisanych strzelców jest więcej niż bramek. Skoryguj zdarzenia razem z wynikiem.");
    if (assists.get(id) > total) throw new Error("Liczba asyst nie może przekraczać liczby bramek drużyny.");
  }
}

const PATCH_FIELDS = new Set(["status", "homeScore", "awayScore", "homePenalties", "awayPenalties", "events", "kickoff", "court", "walkoverWinnerId", "shootout"]);
const clearResult = match => ({ ...match, status: "scheduled", homeScore: null, awayScore: null,
  homePenalties: null, awayPenalties: null, events: [],
  ...("reportedWinnerId" in match && { reportedWinnerId: null }),
  ...("outcomeNote" in match && { outcomeNote: null }),
  ...("walkoverWinnerId" in match && { walkoverWinnerId: null }),
  ...("shootout" in match && { shootout: [] }) });

/** Immutable local scoring operation. A changed qualifier invalidates dependent
 * results and events, preventing an old score from being assigned to a new team. */
export function updateTournamentMatch(tournament, matchId, patch) {
  if (!patch || typeof patch !== "object" || Object.keys(patch).some(key => !PATCH_FIELDS.has(key))) throw new Error("Nieprawidłowe pola edycji meczu.");
  const matches = resolveTournamentMatches(tournament).map(match => ({ ...match, events: (match.events || []).map(event => ({ ...event })) }));
  const index = matches.findIndex(match => match.id === matchId);
  if (index < 0) throw new Error("Nie znaleziono meczu.");
  const updated = { ...matches[index], ...patch };
  // An archive may identify a shootout winner without its penalty score. It is
  // historical evidence only; changing the result cannot carry that decision on.
  if (updated.walkoverWinnerId || updated.shootout?.length || ["homeScore", "awayScore", "homePenalties", "awayPenalties", "status"].some(key =>
    Object.prototype.hasOwnProperty.call(patch, key) && String(patch[key]) !== String(matches[index][key]))) {
    updated.reportedWinnerId = null;
    updated.outcomeNote = null;
  }
  if (!Array.isArray(updated.events)) throw new Error("Zdarzenia meczu muszą być listą.");
  updated.events = updated.events.map(event => ({ ...event }));
  if (Array.isArray(updated.shootout)) updated.shootout = updated.shootout.map(kick => ({ ...kick }));
  for (const key of ["homeScore", "awayScore", "homePenalties", "awayPenalties"]) updated[key] = normalizeScore(updated[key]);
  if (updated.status === "scheduled") Object.assign(updated, clearResult(updated));
  if (updated.status === "live" && tournament.singleCourt && matches.some(match => match.id !== matchId && match.status === "live")) {
    throw new Error("Na tym boisku trwa już mecz. Najpierw go zakończ.");
  }
  if (updated.kickoff && Number.isNaN(Date.parse(updated.kickoff))) throw new Error("Podaj prawidłową datę i godzinę meczu.");
  validateMatch(tournament, updated);
  const previous = matches[index];
  matches[index] = updated;
  const next = { ...tournament, matches };
  if (updated.stage === 'group' && ['status', 'homeScore', 'awayScore'].some(key => updated[key] !== previous[key])) {
    next.groups = tournament.groups.map(group => {
      if (group.id !== updated.groupId || !group.tieDecisions) return group;
      const { tieDecisions, ...rest } = group;
      return rest;
    });
  }
  for (let pass = 0; pass < matches.length; pass += 1) {
    next.groups = syncQualifiedGroups(next);
    const resolved = resolveTournamentMatches(next);
    let changed = false;
    resolved.forEach((match, position) => {
      const previous = next.matches[position];
      if (match.homeTeamId !== previous.homeTeamId || match.awayTeamId !== previous.awayTeamId) {
        next.matches[position] = clearResult(match);
        changed = true;
      }
    });
    if (!changed) break;
  }
  if (updated.kickoff !== previous.kickoff || updated.court !== previous.court) {
    checkTournamentSchedule(next, new Set([matchId]));
  }
  next.status = !next.schedulePartial && next.matches.length && next.matches.every(match => match.status === "finished") ? "completed"
    : next.matches.some(match => ["live", "finished"].includes(match.status)) ? "live" : "upcoming";
  return next;
}
