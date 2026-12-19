import { tournamentCatalog } from "../data/tournamentDemo";
import { demoTournament } from "./__fixtures__/tournamentDemo";
import { getGroupStandings, resolveTournamentMatches, getTournamentStats, updateTournamentMatch, getMatchWinner, getShootoutScore } from "./tournamentEngine";
import { loadTournamentDraft, saveTournamentDraft, resetTournamentDraft } from "./tournamentStorage";
import archives from "../data/tournamentArchives.json";

const copy = value => JSON.parse(JSON.stringify(value));
const demo = () => copy(demoTournament);
const player = team => ({ id: `${team}-player`, name: `Zawodnik ${team}` });
const team = id => ({ id, name: id, players: [player(id)] });
const match = (id, homeTeamId, awayTeamId, homeScore, awayScore, extra = {}) => ({
  id, homeTeamId, awayTeamId, homeScore, awayScore, stage: "group", groupId: "A", status: "finished",
  homePenalties: null, awayPenalties: null, kickoff: "2025-12-14T09:00:00+01:00", court: "1", events: [], ...extra,
});
const groupFixture = matches => ({ id: "small-demo", isDemo: true, rules: { pointsWin: 3, pointsDraw: 1, advancing: 2 },
  groups: [{ id: "A", teamIds: ["A", "B", "C", "D"] }], teams: ["A", "B", "C", "D"].map(team), matches });

describe("tournament fixtures and group tables", () => {
  test("lists the full printed draw without assuming scoring rules or playing time", () => {
    const tournament = tournamentCatalog.find(item => item.slug === "halinow-2026");
    expect(tournament.date).toBe("2026-12-20");
    expect(tournament.location).toBe("Halinów");
    expect(tournament.isDemo).toBe(false);
    expect(tournament.groups.map(group => group.teamIds.length)).toEqual([5, 5, 6, 6, 0, 0]);
    expect(tournament.teams).toHaveLength(22);
    expect(tournament.matches).toHaveLength(66);
    expect(tournament.schedulePartial).toBe(false);
    expect(tournament.matchMinutes).toBeUndefined();
    expect(tournament.rulesConfirmed).toBe(false);
    expect(tournament.rules).toEqual({});
  });

  test("the demo has all single round-robin pairings and internally consistent player events", () => {
    const tournament = demo();
    expect(tournament.teams).toHaveLength(16);
    expect(tournament.groups).toHaveLength(4);
    expect(tournament.matches.filter(item => item.stage === "group")).toHaveLength(24);
    expect(tournament.matches).toHaveLength(32);
    for (const group of tournament.groups) {
      const groupMatches = tournament.matches.filter(item => item.groupId === group.id);
      expect(new Set(groupMatches.map(item => [item.homeTeamId, item.awayTeamId].sort().join("|"))).size).toBe(6);
      expect(getGroupStandings(tournament, group.id).map(row => row.played)).toEqual([3, 3, 3, 3]);
    }
    for (const item of tournament.matches.filter(item => ["finished", "live"].includes(item.status))) {
      expect(item.events.filter(event => event.type === "goal" && event.teamId === item.homeTeamId)).toHaveLength(item.homeScore);
      expect(item.events.filter(event => event.type === "goal" && event.teamId === item.awayTeamId)).toHaveLength(item.awayScore);
      expect(() => updateTournamentMatch(tournament, item.id, { events: item.events })).not.toThrow();
    }
  });

  test("direct games decide equal points before overall goal difference", () => {
    const tournament = groupFixture([
      match("ab", "A", "B", 1, 0), match("ac", "A", "C", 1, 0), match("ad", "A", "D", 0, 1),
      match("bc", "B", "C", 10, 0), match("bd", "B", "D", 10, 0), match("cd", "C", "D", 0, 0),
    ]);
    const table = getGroupStandings(tournament, "A");
    expect(table.map(row => row.teamId)).toEqual(["A", "B", "D", "C"]);
    expect(table[1].goalDifference).toBeGreaterThan(table[0].goalDifference);
  });

  test("all clubs tied on points share a transitive mini-table", () => {
    const tournament = groupFixture([
      match("ab", "A", "B", 4, 0), match("bc", "B", "C", 2, 0), match("ca", "C", "A", 1, 0),
      match("ad", "A", "D", 1, 0), match("bd", "B", "D", 20, 0), match("cd", "C", "D", 30, 0),
    ]);
    expect(getGroupStandings(tournament, "A").map(row => row.teamId)).toEqual(["A", "C", "B", "D"]);
    tournament.matches.reverse();
    tournament.groups[0].teamIds.reverse();
    expect(getGroupStandings(tournament, "A").map(row => row.teamId)).toEqual(["A", "C", "B", "D"]);
  });

  test("respects an archive's overall goal difference before head-to-head rule", () => {
    const tournament = groupFixture([
      match("ab", "A", "B", 1, 0), match("ac", "A", "C", 1, 0), match("ad", "A", "D", 0, 1),
      match("bc", "B", "C", 10, 0), match("bd", "B", "D", 10, 0), match("cd", "C", "D", 0, 0),
    ]);
    tournament.rules.tiebreakers = [{ id: "points" }, { id: "goalDifference" }, { id: "headToHead" }, { id: "goalsScored" }];
    expect(getGroupStandings(tournament, "A").map(row => row.teamId)).toEqual(["B", "A", "D", "C"]);
  });

  test("recursively reapplies head-to-head to a smaller tied subset only when configured", () => {
    const tournament = groupFixture([
      match("ab", "A", "B", 2, 1), match("bc", "B", "C", 1, 0), match("ca", "C", "A", 1, 0),
      match("ad", "A", "D", 1, 0), match("bd", "B", "D", 10, 0), match("cd", "C", "D", 1, 0),
    ]);
    expect(getGroupStandings(tournament, "A").map(row => row.teamId)).toEqual(["B", "A", "C", "D"]);
    tournament.rules.tiebreakers = [{ id: "points" }, { id: "headToHead", applyRecursively: true }, { id: "goalDifference" }, { id: "goalsScored" }];
    expect(getGroupStandings(tournament, "A").map(row => row.teamId)).toEqual(["A", "B", "C", "D"]);
  });

  test("scheduled, malformed or outside-group games do not produce standings; live scores are marked", () => {
    const tournament = groupFixture([
      match("ab", "A", "B", 3, 0, { status: "live" }),
      match("cd", "C", "D", 9, 0, { status: "scheduled" }),
      match("ac", "A", "C", null, 0), match("outside", "A", "other", 100, 0),
    ]);
    expect(getGroupStandings(tournament, "A")[0]).toMatchObject({ teamId: "A", played: 1, points: 3, live: true });
    expect(getGroupStandings(tournament, "A", { includeLive: false }).every(row => row.played === 0)).toBe(true);
    expect(getGroupStandings(tournament, "missing")).toEqual([]);
  });
});

describe("qualification and knockout progression", () => {
  test("a live group is not seeded before it has a final result", () => {
    const tournament = demo();
    const groupMatch = tournament.matches.find(item => item.groupId === "A");
    groupMatch.status = "live";
    const qf = resolveTournamentMatches(tournament).find(item => item.id === "demo-qf1");
    expect(qf.homeTeamId).toBeNull();
    expect(qf.awayTeamId).toBe("demo-detox");
  });

  test("a missing group pairing does not silently award qualification", () => {
    const tournament = demo();
    tournament.matches = tournament.matches.filter(item => item.id !== "demo-A-1");
    expect(resolveTournamentMatches(tournament).find(item => item.id === "demo-qf1").homeTeamId).toBeNull();
  });

  test("alphabetical display order cannot resolve a sporting tie for advancement", () => {
    const tournament = demo();
    tournament.matches = tournament.matches.map(item => item.groupId === "A" ? { ...item, homeScore: 0, awayScore: 0, events: [] } : item);
    expect(getGroupStandings(tournament, "A").every(row => row.tied)).toBe(true);
    expect(resolveTournamentMatches(tournament).find(item => item.id === "demo-qf1").homeTeamId).toBeNull();
  });

  test("penalty winners and loser references resolve in any input order", () => {
    const tournament = demo();
    tournament.matches.reverse();
    const resolved = resolveTournamentMatches(tournament);
    const shootout = resolved.find(item => item.id === "demo-qf2");
    expect(getMatchWinner(shootout)).toBe("demo-faludza");
    expect(resolved.find(item => item.id === "demo-sf1")).toMatchObject({ homeTeamId: "demo-almar", awayTeamId: "demo-faludza" });
    expect(resolved.find(item => item.id === "demo-final").homeTeamId).toBeNull();
    expect(getMatchWinner({ ...shootout, status: "live" })).toBeNull();
    expect(getMatchWinner({ ...shootout, homePenalties: 2 })).toBeNull();
  });

  test("cyclic or missing upstream references stay unresolved", () => {
    const tournament = groupFixture([
      match("a", "A", "B", 1, 0, { stage: "final", homeSource: { type: "winner", matchId: "b" } }),
      match("b", "C", "D", 1, 0, { stage: "semifinal", homeSource: { type: "winner", matchId: "a" }, awaySource: { type: "winner", matchId: "missing" } }),
    ]);
    expect(resolveTournamentMatches(tournament).every(item => item.homeTeamId == null)).toBe(true);
  });

  test("changing a qualified team clears downstream results and their player events", () => {
    let tournament = demo();
    tournament = updateTournamentMatch(tournament, "demo-sf1", { status: "finished", homeScore: 1, awayScore: 0 });
    expect(resolveTournamentMatches(tournament).find(item => item.id === "demo-final").homeTeamId).toBe("demo-almar");
    const before = JSON.stringify(tournament);
    const updated = updateTournamentMatch(tournament, "demo-A-1", { homeScore: 0, awayScore: 4, events: [] });
    const qf = updated.matches.find(item => item.id === "demo-qf1");
    expect(qf).toMatchObject({ homeTeamId: "demo-rebelianci", status: "scheduled", homeScore: null, awayScore: null, events: [] });
    expect(updated.matches.find(item => item.id === "demo-sf1")).toMatchObject({ status: "scheduled", homeTeamId: null, homeScore: null, events: [] });
    expect(updated.matches.find(item => item.id === "demo-final").homeTeamId).toBeNull();
    expect(JSON.stringify(tournament)).toBe(before);
  });

  test("changing a score without changing its winner preserves valid later results", () => {
    let tournament = demo();
    tournament = updateTournamentMatch(tournament, "demo-sf1", { status: "finished", homeScore: 1, awayScore: 0 });
    const updated = updateTournamentMatch(tournament, "demo-qf1", { homeScore: 4 });
    expect(updated.matches.find(item => item.id === "demo-sf1")).toMatchObject({ status: "finished", homeScore: 1 });
  });
});

describe("results and individual statistics", () => {
  test.each([-1, 0.5, "abc", Infinity, true])("rejects invalid score %s without altering data", score => {
    const tournament = demo();
    const before = JSON.stringify(tournament);
    expect(() => updateTournamentMatch(tournament, "demo-qf3", { homeScore: score })).toThrow(/liczbą/);
    expect(JSON.stringify(tournament)).toBe(before);
  });

  test("does not finish an unresolved fixture or accept an undecided knockout tie", () => {
    const tournament = demo();
    expect(() => updateTournamentMatch(tournament, "demo-final", { status: "finished", homeScore: 1, awayScore: 0 })).toThrow(/uczestnicy/);
    expect(() => updateTournamentMatch(tournament, "demo-qf3", { status: "finished", homeScore: 1, awayScore: 1 })).toThrow(/karnych/);
    expect(() => updateTournamentMatch(tournament, "demo-qf3", { status: "finished", homeScore: 1, awayScore: 1, homePenalties: 2, awayPenalties: 2 })).toThrow(/karnych/);
    expect(() => updateTournamentMatch(tournament, "demo-A-1", { homePenalties: 2, awayPenalties: 1 })).toThrow(/Karne/);
  });

  test("rejects impossible event totals and players belonging to another team", () => {
    const tournament = demo();
    const current = tournament.matches.find(item => item.id === "demo-qf3");
    expect(() => updateTournamentMatch(tournament, current.id, { homeScore: 0 })).toThrow(/strzelców/);
    expect(() => updateTournamentMatch(tournament, current.id, { events: [{ id: "bad", type: "goal", teamId: current.homeTeamId, playerId: "other" }] })).toThrow(/składu/);
    expect(() => updateTournamentMatch(tournament, current.id, { events: [current.events[0], current.events[0]] })).toThrow(/identyfikator/);
    expect(() => updateTournamentMatch(tournament, current.id, { homeTeamId: "other" })).toThrow(/pola/);
  });

  test("unassigned goals are explicit and penalties never become scorer statistics", () => {
    const tournament = demo();
    const stats = getTournamentStats(tournament);
    expect(stats.played).toBe(26);
    expect(stats.live).toBe(1);
    expect(stats.goals).toBe(64);
    expect(stats.recordedGoals).toBe(64);
    expect(stats.unassignedGoals).toBe(0);
    expect(stats.scorers.reduce((sum, entry) => sum + entry.goals, 0)).toBe(64);
    const updated = updateTournamentMatch(tournament, "demo-qf3", { homeScore: 3 });
    expect(getTournamentStats(updated)).toMatchObject({ goals: 66, recordedGoals: 64, unassignedGoals: 2 });
    expect(getTournamentStats(updated).scorers).toEqual(stats.scorers);
  });

  test("resetting a match to scheduled removes result and events from totals", () => {
    const updated = updateTournamentMatch(demo(), "demo-qf3", { status: "scheduled" });
    expect(updated.matches.find(item => item.id === "demo-qf3")).toMatchObject({ homeScore: null, awayScore: null, events: [] });
    expect(getTournamentStats(updated)).toMatchObject({ goals: 63, live: 0 });
  });

  test("historical shootout winner is kept without invented penalties, but cleared when correcting the result", () => {
    const tournament = groupFixture([match("final", "A", "B", 1, 1, { stage: "final", reportedWinnerId: "B", outcomeNote: "Archiwum" })]);
    expect(getMatchWinner(tournament.matches[0])).toBe("B");
    expect(updateTournamentMatch(tournament, "final", { court: "Hala" }).matches[0].reportedWinnerId).toBe("B");
    expect(() => updateTournamentMatch(tournament, "final", { homeScore: 2, awayScore: 2 })).toThrow(/karnych/);
    const changed = updateTournamentMatch(tournament, "final", { homeScore: 2 });
    expect(changed.matches[0].reportedWinnerId).toBeNull();
    expect(getMatchWinner(changed.matches[0])).toBe("A");
  });
});

describe("live scoring, walkovers and shootouts", () => {
  const kick = (teamId, scored) => ({ teamId, playerId: player(teamId).id, scored });
  const shots = [kick("A", true), kick("B", false)];
  const game = (tournament, id) => tournament.matches.find(item => item.id === id);
  const reset = {
    status: "scheduled", homeScore: null, awayScore: null, homePenalties: null, awayPenalties: null,
    events: [],
  };
  const bracket = () => groupFixture([
    match("sf1", "A", "B", 1, 1, { stage: "semifinal", status: "live" }),
    match("sf2", "C", "D", 1, 0, { stage: "semifinal" }),
    match("final", null, "C", null, null, { stage: "final", status: "scheduled",
      homeSource: { type: "winner", matchId: "sf1" }, awaySource: { type: "winner", matchId: "sf2" } }),
    match("third", null, "D", null, null, { stage: "third", status: "scheduled",
      homeSource: { type: "loser", matchId: "sf1" }, awaySource: { type: "loser", matchId: "sf2" } }),
  ]);

  test("live attempts are separate from regular goals and only a finished decision seeds medal matches", () => {
    const events = [{ id: "goal", type: "goal", teamId: "A", playerId: player("A").id, minute: 5 }];
    const live = updateTournamentMatch(bracket(), "sf1", { shootout: shots, events });
    const semifinal = game(live, "sf1");
    expect(semifinal).toMatchObject({ shootout: shots, events, homePenalties: null, awayPenalties: null });
    expect(semifinal.shootout[0]).not.toBe(shots[0]);
    expect(getShootoutScore(semifinal)).toEqual({ home: 1, away: 0 });
    expect(getMatchWinner(semifinal)).toBeNull();
    expect(game(live, "final").homeTeamId).toBeNull();
    expect(game(live, "third").homeTeamId).toBeNull();
    const finished = updateTournamentMatch(live, "sf1", { status: "finished", homePenalties: 1, awayPenalties: 0 });
    expect(getMatchWinner(game(finished, "sf1"))).toBe("A");
    expect(game(finished, "final").homeTeamId).toBe("A");
    expect(game(finished, "third").homeTeamId).toBe("B");
    expect(getTournamentStats(finished)).toMatchObject({
      played: 2, live: 0, goals: 3, recordedGoals: 1, unassignedGoals: 2, averageGoals: 1.5,
      scorers: [{ playerId: player("A").id, goals: 1 }],
    });
    expect(getShootoutScore({ homePenalties: 3, awayPenalties: 4 })).toEqual({ home: 3, away: 4 });
    expect(getShootoutScore({ shootout: [] })).toEqual({ home: 0, away: 0 });
    expect(getShootoutScore({ shootout: [], homePenalties: '', awayPenalties: '' })).toEqual({ home: 0, away: 0 });
  });

  test("reversing a shootout clears both the final shootout and the third-place walkover", () => {
    let tournament = updateTournamentMatch(bracket(), "sf1", {
      status: "finished", shootout: shots, homePenalties: 1, awayPenalties: 0,
    });
    tournament = updateTournamentMatch(tournament, "final", {
      status: "finished", homeScore: 0, awayScore: 0, homePenalties: 0, awayPenalties: 1,
      shootout: [kick("A", false), kick("C", true)],
    });
    tournament = updateTournamentMatch(tournament, "third", {
      status: "finished", homeScore: 0, awayScore: 3, walkoverWinnerId: "D",
    });
    expect(tournament.status).toBe("completed");
    const corrected = updateTournamentMatch(tournament, "sf1", {
      shootout: [kick("A", false), kick("B", true)], homePenalties: 0, awayPenalties: 1,
    });
    expect(game(corrected, "final")).toMatchObject({ ...reset, shootout: [], homeTeamId: "B", awayTeamId: "C" });
    expect(game(corrected, "third")).toMatchObject({ ...reset, walkoverWinnerId: null, homeTeamId: "A", awayTeamId: "D" });
    expect(corrected.status).toBe("live");
    expect(game(tournament, "third").walkoverWinnerId).toBe("D");
    expect(game(tournament, "final").shootout).toHaveLength(2);
    expect(game(updateTournamentMatch(tournament, "final", { status: "scheduled" }), "final")).toMatchObject({ ...reset, shootout: [] });
    expect(game(updateTournamentMatch(tournament, "third", { status: "scheduled" }), "third")).toMatchObject({ ...reset, walkoverWinnerId: null });
  });

  test("local preview restores the attempt log and a walkover with both medal pairings", () => {
    const base = bracket();
    const live = updateTournamentMatch(base, "sf1", { shootout: shots });
    expect(saveTournamentDraft(live)).toBe(true);
    expect(game(loadTournamentDraft(base), "sf1")).toMatchObject({ status: "live", shootout: shots, homePenalties: null, awayPenalties: null });
    const finished = updateTournamentMatch(live, "sf1", { status: "finished", homePenalties: 1, awayPenalties: 0 });
    const awarded = updateTournamentMatch(finished, "sf2", { walkoverWinnerId: "D", homeScore: 0, awayScore: 3 });
    expect(saveTournamentDraft(awarded)).toBe(true);
    const restored = loadTournamentDraft(base);
    expect(game(restored, "sf1")).toMatchObject({ shootout: shots, homePenalties: 1, awayPenalties: 0 });
    expect(game(restored, "sf2")).toMatchObject({ walkoverWinnerId: "D", homeScore: 0, awayScore: 3 });
    expect(game(restored, "final")).toMatchObject({ homeTeamId: "A", awayTeamId: "D" });
    expect(game(restored, "third")).toMatchObject({ homeTeamId: "B", awayTeamId: "C" });
    resetTournamentDraft(base);
  });

  test("a walkover gives points and qualification but no player goals or inflated goal average", () => {
    const fixture = groupFixture([
      match("group", "A", "B", null, null, { status: "scheduled" }),
      match("final", null, "C", null, null, { stage: "final", status: "scheduled", groupId: null,
        homeSource: { type: "group", groupId: "A", position: 1 } }),
    ]);
    fixture.groups[0].teamIds = ["A", "B"];
    const awarded = updateTournamentMatch(fixture, "group", {
      status: "finished", walkoverWinnerId: "B", homeScore: 0, awayScore: 5,
    });
    expect(getGroupStandings(awarded, "A")[0]).toMatchObject({ teamId: "B", points: 3, goalsFor: 5, played: 1 });
    expect(game(awarded, "final").homeTeamId).toBe("B");
    expect(getTournamentStats(awarded)).toMatchObject({
      played: 1, goals: 0, averageGoals: 0, unassignedGoals: 0, scorers: [],
    });
    const completed = updateTournamentMatch(awarded, "final", { status: "finished", homeScore: 2, awayScore: 1 });
    expect(getTournamentStats(completed)).toMatchObject({ played: 2, goals: 3, averageGoals: 3, unassignedGoals: 3 });
  });

  test.each([
    ["wrong winner", { walkoverWinnerId: "B" }],
    ["draw", { awayScore: 3 }],
    ["unfinished", { status: "live" }],
    ["player events", { events: [{ id: "g", type: "goal", teamId: "A", playerId: player("A").id }] }],
    ["attempts", { shootout: shots }],
    ["totals", { homePenalties: 3, awayPenalties: 2 }],
  ])("rejects a walkover with %s", (_, patch) => {
    expect(() => updateTournamentMatch(bracket(), "sf1", {
      status: "finished", walkoverWinnerId: "A", homeScore: 3, awayScore: 0, ...patch,
    })).toThrow(/walkower/i);
  });

  test.each([
    ["non-list attempts", { shootout: {} }],
    ["over 500 attempts", { shootout: Array(501).fill(kick("A", true)) }],
    ["an outside club", { shootout: [kick("C", true)] }],
    ["another club's player", { shootout: [{ ...kick("B", false), teamId: "A" }] }],
    ["no taker", { shootout: [{ teamId: "A", scored: true }] }],
    ["non-boolean outcome", { shootout: [kick("A", 1)] }],
    ["no draw", { homeScore: 2 }],
    ["totals while live", { homePenalties: 1, awayPenalties: 0 }],
    ["no final totals", { status: "finished" }],
    ["inconsistent totals", { status: "finished", homePenalties: 0, awayPenalties: 1 }],
    ["tied attempts", { status: "finished", homePenalties: 1, awayPenalties: 1, shootout: [kick("A", true), kick("B", true)] }],
  ])("rejects a shootout with %s", (_, patch) => {
    expect(() => updateTournamentMatch(bracket(), "sf1", { shootout: shots, ...patch })).toThrow(/karn/i);
  });

  test("group draws cannot include attempts", () => {
    const group = groupFixture([match("ab", "A", "B", 0, 0, { status: "live" })]);
    expect(() => updateTournamentMatch(group, "ab", { shootout: shots })).toThrow(/pucharowym/);
  });

  test("accepts 500 attempts and three-digit manual totals, but rejects a fourth digit", () => {
    const shootout = Array.from({ length: 500 }, (_, i) => shots[i % 2]);
    expect(game(updateTournamentMatch(bracket(), "sf1", { shootout }), "sf1").shootout).toHaveLength(500);
    const totals = { status: "finished", homePenalties: 999, awayPenalties: 998 };
    expect(game(updateTournamentMatch(bracket(), "sf1", totals), "sf1")).toMatchObject(totals);
    expect(() => updateTournamentMatch(bracket(), "sf1", { ...totals, homePenalties: 1000 })).toThrow(/liczbą/);
  });

  test("a single court allows editing the live match but blocks another start until it finishes", () => {
    const initial = groupFixture([
      match("ab", "A", "B", null, null, { status: "scheduled" }),
      match("cd", "C", "D", null, null, { status: "scheduled", kickoff: "2025-12-14T09:12:00+01:00" }),
    ]);
    const start = { status: "live", homeScore: 0, awayScore: 0 };
    const live = updateTournamentMatch({ ...initial, singleCourt: true }, "ab", start);
    const scored = updateTournamentMatch(live, "ab", { homeScore: 1 });
    expect(() => updateTournamentMatch(scored, "cd", start)).toThrow(/trwa już mecz/);
    expect(game(scored, "cd").status).toBe("scheduled");
    const finished = updateTournamentMatch(scored, "ab", { status: "finished" });
    expect(game(updateTournamentMatch(finished, "cd", start), "cd")).toMatchObject(start);
    const parallel = updateTournamentMatch({ ...scored, singleCourt: false }, "cd", start);
    expect(getTournamentStats(parallel).live).toBe(2);
  });
});

describe("local preview drafts", () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => jest.restoreAllMocks());

  test("restores validated scores after reload and reset restores the original fixture", () => {
    const base = demo();
    const changed = updateTournamentMatch(base, "demo-qf3", { homeScore: 3, status: "finished" });
    expect(saveTournamentDraft(changed)).toBe(true);
    expect(loadTournamentDraft(base).matches.find(item => item.id === "demo-qf3")).toMatchObject({ homeScore: 3, status: "finished" });
    expect(resetTournamentDraft(base)).toEqual(base);
    expect(loadTournamentDraft(base)).toEqual(base);
  });

  test("does not persist the real upcoming tournament", () => {
    const upcoming = tournamentCatalog.find(item => !item.isDemo);
    expect(saveTournamentDraft(upcoming)).toBe(false);
    expect(loadTournamentDraft(upcoming)).toEqual(upcoming);
    expect(localStorage.length).toBe(0);
  });

  test("an imported archive can have an explicit local copy without modifying its source", () => {
    const archive = { ...demo(), isDemo: false, isImported: true };
    expect(saveTournamentDraft(archive)).toBe(false);
    const changed = updateTournamentMatch({ ...archive, isLocalCopy: true }, "demo-qf3", { homeScore: 3 });
    expect(saveTournamentDraft(changed)).toBe(true);
    const loaded = loadTournamentDraft(archive);
    expect(loaded.isLocalCopy).toBe(true);
    expect(loaded.matches.find(item => item.id === "demo-qf3").homeScore).toBe(3);
    expect(archive.matches.find(item => item.id === "demo-qf3").homeScore).toBe(1);
    expect(resetTournamentDraft(archive)).toEqual(archive);
    expect(loadTournamentDraft(archive)).toEqual(archive);
  });

  test.each(archives.map(archive => [archive.slug, archive]))("restores every result and event from an unchanged complete archive copy: %s", (slug, archive) => {
    const local = { ...copy(archive), isLocalCopy: true };
    expect(saveTournamentDraft(local)).toBe(true);
    const restored = loadTournamentDraft(archive);
    expect(restored.isLocalCopy).toBe(true);
    const sportingValues = tournament => tournament.matches.map(({ id, homeTeamId, awayTeamId, homeScore, awayScore, homePenalties, awayPenalties, status, events, reportedWinnerId }) =>
      ({ id, homeTeamId, awayTeamId, homeScore, awayScore, homePenalties, awayPenalties, status, events, reportedWinnerId }));
    expect(sportingValues(restored)).toEqual(sportingValues(local));
  });

  test.each(archives.map(archive => [archive.slug, archive]))("restores changed archive knockout winner and downstream invalidation: %s", (slug, archive) => {
    const fixture = archive.matches.find(item => item.stage !== "group" && item.status === "finished" &&
      archive.matches.some(next => next.homeSource?.matchId === item.id || next.awaySource?.matchId === item.id));
    const oldWinner = getMatchWinner(fixture);
    const homeWins = oldWinner !== fixture.homeTeamId;
    const changed = updateTournamentMatch({ ...copy(archive), isLocalCopy: true }, fixture.id,
      { homeScore: homeWins ? 2 : 0, awayScore: homeWins ? 0 : 2, homePenalties: null, awayPenalties: null, events: [] });
    expect(getMatchWinner(changed.matches.find(item => item.id === fixture.id))).not.toBe(oldWinner);
    const downstream = changed.matches.find(item => item.homeSource?.matchId === fixture.id || item.awaySource?.matchId === fixture.id);
    expect(downstream.status).toBe("scheduled");
    expect(downstream.events).toEqual([]);
    expect(saveTournamentDraft(changed)).toBe(true);
    const restored = loadTournamentDraft(archive);
    expect(restored.isLocalCopy).toBe(true);
    expect(restored.matches).toEqual(changed.matches);
  });

  test("replays saved corrections before downstream scores even when imported fixtures are reversed", () => {
    const base = demo();
    base.matches.reverse();
    let changed = updateTournamentMatch(base, "demo-A-1", { homeScore: 0, awayScore: 4, events: [] });
    changed = updateTournamentMatch(changed, "demo-qf1", { status: "finished", homeScore: 5, awayScore: 0 });
    changed = updateTournamentMatch(changed, "demo-qf2", { status: "finished", homeScore: 1, awayScore: 0 });
    changed = updateTournamentMatch(changed, "demo-sf1", { status: "finished", homeScore: 2, awayScore: 0 });
    expect(saveTournamentDraft(changed)).toBe(true);
    const restored = loadTournamentDraft(base);
    expect(restored.matches.find(item => item.id === "demo-qf1")).toMatchObject({ homeTeamId: "demo-rebelianci", homeScore: 5, status: "finished" });
    expect(restored.matches.find(item => item.id === "demo-sf1")).toMatchObject({ homeTeamId: "demo-rebelianci", homeScore: 2, status: "finished" });
    expect(restored.matches.find(item => item.id === "demo-final").homeTeamId).toBe("demo-rebelianci");
  });

  test("corrupted, unknown and inconsistent saved data falls back safely", () => {
    const base = demo();
    const key = `mlpn:tournament-preview:v1:${base.id}`;
    localStorage.setItem(key, "not-json");
    expect(loadTournamentDraft(base)).toEqual(base);
    saveTournamentDraft(base);
    const saved = JSON.parse(localStorage.getItem(key));
    saved.matches[0].homeScore = -10;
    localStorage.setItem(key, JSON.stringify(saved));
    expect(loadTournamentDraft(base)).toEqual(base);
    saved.matches[0].id = "unknown";
    localStorage.setItem(key, JSON.stringify(saved));
    expect(loadTournamentDraft(base)).toEqual(base);
  });

  test("storage-denied mode still provides an editable in-memory copy", () => {
    const base = demo();
    jest.spyOn(Storage.prototype, "getItem").mockImplementation(() => { throw new Error("Denied"); });
    jest.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("Denied"); });
    jest.spyOn(Storage.prototype, "removeItem").mockImplementation(() => { throw new Error("Denied"); });
    expect(loadTournamentDraft(base)).toEqual(base);
    expect(saveTournamentDraft(base)).toBe(false);
    expect(resetTournamentDraft(base)).toEqual(base);
  });
});
