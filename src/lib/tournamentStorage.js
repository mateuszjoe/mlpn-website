import { updateTournamentMatch } from "./tournamentEngine";
import { decideGroupTie } from "./tournamentManagement";
import { checkTournamentSchedule } from "./tournamentSchedule";

const VERSION = 1;
const keyFor = tournament => `mlpn:tournament-preview:v${VERSION}:${tournament.id}`;
const clone = value => JSON.parse(JSON.stringify(value));

function dependencyOrder(tournament, drafts) {
  const definitions = new Map(tournament.matches.map(match => [match.id, match]));
  const byId = new Map(drafts.map(match => [match.id, match]));
  const finished = new Set();
  const visiting = new Set();
  const ordered = [];
  function visit(id) {
    if (finished.has(id)) return;
    if (visiting.has(id)) throw new Error("Cyclic tournament bracket");
    const match = definitions.get(id);
    if (!match) throw new Error("Unknown tournament match");
    visiting.add(id);
    for (const source of [match.homeSource, match.awaySource]) {
      if (source?.matchId) visit(source.matchId);
      if (source?.type === "group") tournament.matches.filter(item => item.stage === "group" && item.groupId === source.groupId).forEach(item => visit(item.id));
    }
    visiting.delete(id);
    finished.add(id);
    ordered.push(byId.get(id));
  }
  drafts.forEach(match => visit(match.id));
  return ordered;
}

export function loadTournamentDraft(tournament) {
  if (!tournament.isDemo && !tournament.isImported && !tournament.isLocalCopy) return clone(tournament);
  try {
    const saved = JSON.parse(localStorage.getItem(keyFor(tournament)) || "null");
    if (!saved || saved.version !== VERSION || saved.tournamentId !== tournament.id || !Array.isArray(saved.matches) ||
      (!tournament.isDemo && !saved.isLocalCopy)) return clone(tournament);
    const known = new Set(tournament.matches.map(match => match.id));
    if (saved.matches.length !== known.size || new Set(saved.matches.map(match => match.id)).size !== known.size || saved.matches.some(match => !known.has(match.id))) return clone(tournament);
    // Store editable values only. Never restore arbitrary team data, source
    // references or executable-looking metadata from an untrusted draft.
    let restored = { ...clone(tournament), ...(saved.isLocalCopy ? { isLocalCopy: true } : {}) };
    const savedById = new Map(saved.matches.map(match => [match.id, match]));
    const changedTimes = new Set();
    // Apply the whole set of time changes before checking overlapping slots.
    for (const match of restored.matches) {
      const { kickoff, court } = savedById.get(match.id);
      if (kickoff !== match.kickoff || court !== match.court) {
        if (typeof kickoff !== 'string' || !Number.isFinite(Date.parse(kickoff)) || typeof court !== 'string') return clone(tournament);
        changedTimes.add(match.id);
        Object.assign(match, { kickoff, court });
      }
    }
    const ordered = dependencyOrder(tournament, saved.matches);
    const groupIds = new Set(tournament.matches.filter(match => match.stage === 'group').map(match => match.id));
    const replay = match => {
      const { status, homeScore, awayScore, homePenalties, awayPenalties, events, kickoff, court } = match;
      restored = updateTournamentMatch(restored, match.id, { status, homeScore, awayScore, homePenalties, awayPenalties, events, kickoff, court,
        ...("shootout" in match && { shootout: match.shootout }),
        ...("walkoverWinnerId" in match && { walkoverWinnerId: match.walkoverWinnerId }) });
    };
    ordered.filter(match => groupIds.has(match.id)).forEach(replay);
    for (const { groupId, teamIds, reason } of saved.tieDecisions ?? []) {
      restored = decideGroupTie(restored, groupId, teamIds, reason);
    }
    ordered.filter(match => !groupIds.has(match.id)).forEach(replay);
    if (changedTimes.size) checkTournamentSchedule(restored, changedTimes);
    return restored;
  } catch {
    return clone(tournament);
  }
}

export function saveTournamentDraft(tournament) {
  if (!tournament.isDemo && !tournament.isLocalCopy) return false;
  try {
    localStorage.setItem(keyFor(tournament), JSON.stringify({ version: VERSION, tournamentId: tournament.id, isLocalCopy: !!tournament.isLocalCopy,
      tieDecisions: tournament.groups.flatMap(group => (group.tieDecisions || []).map(({ teamIds, reason }) => ({ groupId: group.id, teamIds, reason }))),
      matches: tournament.matches.map(({ id, status, homeScore, awayScore, homePenalties, awayPenalties, events, kickoff, court, shootout, walkoverWinnerId }) =>
        ({ id, status, homeScore, awayScore, homePenalties, awayPenalties, events, kickoff, court, shootout, walkoverWinnerId })) }));
    return true;
  } catch { return false; }
}

export function resetTournamentDraft(tournament) {
  if (tournament.isDemo || tournament.isImported || tournament.isLocalCopy) {
    try { localStorage.removeItem(keyFor(tournament)); } catch { /* The in-memory reset still works. */ }
  }
  return clone(tournament);
}
