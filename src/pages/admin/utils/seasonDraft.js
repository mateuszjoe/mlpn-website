import { roundsPerRunda } from "./scheduleRegeneration";
import { assignMatchesToAllowedSlots } from "./scheduleAssignment";
import { buildEffectiveDayRuleMap, getGuidelineRounds, scoreGuidelineSlotPreference } from "./scheduleGuidelines";

// Mirrored circle method used by generate_round_robin. Null is a bye, never a team.
function pairings(leagueId, teams) {
  const ring = teams.map(team => team.id);
  if (ring.length % 2) ring.push(null);
  const half = ring.length - 1;
  const matches = [];
  for (let round = 1; round <= half; round++) {
    for (let i = 0; i < ring.length / 2; i++) {
      const first = ring[i];
      const last = ring[ring.length - 1 - i];
      if (!first || !last) continue;
      for (const leg of [0, 1]) {
        const normal = (round + leg) % 2 === 0;
        matches.push({
          id: leagueId + ":" + (round + half * leg) + ":" + i,
          league_id: leagueId, round: round + half * leg, status: "scheduled",
          home_team_id: normal ? first : last, away_team_id: normal ? last : first,
        });
      }
    }
    ring.splice(1, 0, ring.pop());
  }
  return matches;
}

export function changePairings(matches, updates) {
  const byId = new Map(updates.map(update => [update.matchId, update.payload]));
  return matches.map(match => {
    const pairing = byId.get(match.id);
    return pairing ? { ...match, home_team_id: pairing.home_team_id, away_team_id: pairing.away_team_id } : match;
  });
}

export function swapDraftSlots(matches, firstId, secondId) {
  const a = matches.find(match => match.id === firstId);
  const b = matches.find(match => match.id === secondId);
  if (!a || !b || a.league_id !== b.league_id) throw new Error("Wybierz mecze z tej samej ligi.");
  const swapped = matches.map(match => {
    const other = match === a ? b : match === b ? a : null;
    return other ? { ...match, round: other.round, match_date: other.match_date, match_time: other.match_time } : match;
  });
  const seen = new Set();
  for (const match of swapped) {
    for (const id of [match.home_team_id, match.away_team_id]) {
      const key = match.round + ":" + id;
      if (seen.has(key)) throw new Error("Po zamianie drużyna zagrałaby dwa razy w jednej kolejce.");
      seen.add(key);
    }
  }
  return swapped;
}

export function buildSeasonDraft({
  leagues, weekends, days, teamDayRules, teamNames, getGuidelines, planPairings,
}) {
  if (!leagues.length || leagues.some(league => league.teams.length < 2)) {
    throw new Error("Każda liga wymaga co najmniej dwóch drużyn.");
  }
  const maxRounds = Math.max(...leagues.map(league => roundsPerRunda(league.teams.length)));
  if (weekends.length < 2 * maxRounds) throw new Error("Brakuje terminów dla wszystkich kolejek.");

  return leagues.flatMap(league => {
    const count = league.teams.length;
    const half = roundsPerRunda(count);
    const guidelines = getGuidelines(league.id);
    const invalid = getGuidelineRounds(guidelines).find(round => round > half * 2);
    if (invalid) throw new Error(league.name + " ma tylko " + half * 2 + " kolejek. Sprawdź wytyczną dla kolejki " + invalid + ".");
    let matches = pairings(league.id, league.teams);
    if (guidelines.blockedMatchups.length) {
      matches = changePairings(matches, planPairings(matches, count, guidelines).updates);
    }
    const slots = days.flatMap((day, dayOffset) => day.filter(s => s.league === league.id)
      .map(s => ({ dayOffset, time: s.start })));
    return Array.from({ length: 2 * half }, (_, i) => {
      const round = i + 1;
      const saturday = weekends[i < half ? i : maxRounds + i - half];
      const dayRules = buildEffectiveDayRuleMap(teamDayRules, guidelines, round);
      const assigned = assignMatchesToAllowedSlots(
        matches.filter(match => match.round === round), slots, dayRules, teamNames,
        league.name + ", kolejka " + round,
        { scoreMatchSlot: (match, slot) => scoreGuidelineSlotPreference(match, slot, guidelines, round) }
      );
      return assigned.map(({ match, slot }) => {
        const date = new Date(saturday + "T00:00:00Z");
        date.setUTCDate(date.getUTCDate() + slot.dayOffset);
        return { ...match, match_date: date.toISOString().slice(0, 10), match_time: slot.time };
      });
    }).flat();
  });
}

export function createSeasonSchedule({ leagues, leagueRules, rules, teamAssignments, rosterDraft, matches }) {
  const teams = Object.entries(teamAssignments).map(([team_id, league_id]) => ({ team_id, league_id }));
  if (!matches.length || teams.some(team => !rosterDraft[team.team_id])) {
    throw new Error("Sprawdź terminarz i wczytaj kadry wszystkich drużyn.");
  }
  return {
    leagues: leagues.map(league => ({
      league_id: league.id,
      ...rules,
      walkover_points_winner: rules.points_win,
      promotion_spots: leagueRules[league.id]?.promotion_spots ?? 0,
      relegation_spots: leagueRules[league.id]?.relegation_spots ?? 0,
      total_rounds: roundsPerRunda(teams.filter(team => team.league_id === league.id).length) * 2,
    })),
    teams,
    players: teams.flatMap(team => {
      const draft = rosterDraft[team.team_id];
      return [...draft.kept, ...draft.added].map(player => ({
        ...team, player_id: player.player_id, shirt_number: player.shirt_number ?? null,
        joined_date: player.joined_date || null, is_captain: !!player.is_captain,
      }));
    }),
    matches: matches.map(({ league_id, round, home_team_id, away_team_id, match_date, match_time }) =>
      ({ league_id, round, home_team_id, away_team_id, match_date, match_time })),
  };
}

// A single request for both the standalone form and the wizard. Never retry
// this as a series of independent table writes on a missing or failed RPC.
export async function saveSeason(client, season, schedule = null) {
  const { data: id, error } = await client.rpc("save_mlpn_season", { p_season: season, p_schedule: schedule });
  if (error) {
    if (error.code === "23505" && /seasons_year_key/.test(error.message)) {
      throw new Error("Sezon o tym roku już istnieje. Otwórz go w panelu Sezony.");
    }
    throw error;
  }
  if (!id || (season.id && id !== season.id)) throw new Error("Brak potwierdzenia zapisu sezonu.");
  window.dispatchEvent(new CustomEvent("mlpn:seasons-changed", {
    detail: { year: season.year, isCurrent: season.is_current },
  }));
  return id;
}
