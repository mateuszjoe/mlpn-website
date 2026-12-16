import React from "react";
import { createRoot } from "react-dom/client";
import { act } from "react-dom/test-utils";
import AdminSeasonWizard from "./AdminSeasonWizard";
import AdminSeasons from "./AdminSeasons";
import { supabase } from "../../lib/supabase";
import { buildSeasonDraft, swapDraftSlots, changePairings } from "./utils/seasonDraft";

jest.mock("../../lib/supabase", () => ({ supabase: { from: jest.fn(), rpc: jest.fn() } }));

const teams = ["A", "B", "C", "D"].map(id => ({
  id, name: "Team " + id, abbreviation: id, is_active: true, logo_url: "https://example.test/" + id,
}));

test.each([2, 3, 4])("draft with %i teams contains every directed pairing once", n => {
  const league = { id: "L", name: "Liga", teams: teams.slice(0, n) };
  const draft = buildSeasonDraft({
    leagues: [league],
    days: [[{ league: "L", start: "14:00" }, { league: "L", start: "15:00" }], [], []],
    weekends: ["2027-03-20", "2027-03-27", "2027-04-03", "2027-09-04", "2027-09-11", "2027-09-18"],
    teamDayRules: {}, teamNames: new Map(), getGuidelines: () => ({ blockedMatchups: [] }),
  });
  const fixtures = new Set(draft.map(m => m.home_team_id + m.away_team_id));
  expect(draft.length).toBe(n * (n - 1));
  expect(fixtures.size).toBe(draft.length);
  for (const match of draft) {
    expect(match.home_team_id).not.toEqual(match.away_team_id);
    expect(fixtures.has(match.away_team_id + match.home_team_id)).toBe(true);
  }
  expect(changePairings(draft, [])).toEqual(draft);
  expect(swapDraftSlots(draft, draft[0].id, draft[1].id)[0].match_time).toBe(draft[1].match_time);
  if (n === 4) expect(() => swapDraftSlots(draft, draft[0].id, draft[2].id)).toThrow(/dwa razy/);
});

describe("season administration", () => {
  let root, host, failedRead;
  const changed = jest.fn();
  const data = {
    leagues: [{ id: "L", name: "Liga", code: "1st" }],
    teams: teams.slice(0, 2),
    seasons: [{ id: "prev", status: "completed", is_current: true, name: "Sezon 2026", year: 2026 }],
    season_teams: [{ team_id: "A", league_id: "L" }, { team_id: "B", league_id: "L" }],
    team_players: [{ team_id: "A", player_id: "GK", joined_date: "2026-01-10", players: { position: "BR" } }],
    players: [],
  };
  beforeEach(() => {
    global.IS_REACT_ACT_ENVIRONMENT = true;
    jest.useFakeTimers();
    jest.setSystemTime(new Date(2026, 3, 1, 10));
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    failedRead = null;
    changed.mockReset();
    window.addEventListener("mlpn:seasons-changed", changed);
    supabase.rpc.mockReset();
    supabase.from.mockReset().mockImplementation(table => {
      const q = { then: resolve => resolve(failedRead === table ? { error: { message: "błąd odczytu" } } : { data: data[table] }) };
      for (const name of ["order","select","lt","limit","is","eq","in","range"]) q[name] = () => q;
      return q;
    });
  });
  afterEach(() => {
    window.removeEventListener("mlpn:seasons-changed", changed);
    act(() => root.unmount());
    host.remove();
    jest.useRealTimers();
    delete global.IS_REACT_ACT_ENVIRONMENT;
  });
  function button(label) {
    const found = [...document.querySelectorAll("button")].find(b => label.test(b.textContent.trim()));
    if (!found) throw new Error("Missing button " + label);
    return found;
  }
  async function click(label) {
    const btn = button(label);
    expect(btn.disabled).toBe(false);
    await act(async () => { btn.click(); });
  }
  async function start() {
    await act(async () => { root.render(<AdminSeasonWizard />); });
    await click(/^Dalej: Zasady$/);
    await click(/^Dalej: Drużyny$/);
    await click(/^Import$/);
    await click(/^Dalej: Składy$/);
  }
  async function preview() {
    await start();
    await click(/^Dalej: Kalendarz$/);
    await click(/^4$/);
    await click(/^11$/);
    await click(/^Dalej: Timeline$/);
    await click(/^Liga\s*0\/1$/);
    await click(/^14:00\+/);
    await click(/^Dalej: Generuj$/);
    await click(/^GENERUJ SEZON$/);
  }
  test("regenerating from step 8 is local, failed publish keeps preview, retry can save draft", async () => {
    await preview();
    expect(host.textContent).toContain("Podgląd terminarza");
    await click(/^Generuj$/);
    await click(/^GENERUJ SEZON$/);
    await click(/^Generuj ponownie tę ligę$/);
    await click(/^Dalej: Zapisz lub opublikuj$/);
    expect(supabase.rpc).not.toHaveBeenCalled();
    supabase.rpc.mockResolvedValueOnce({ error: { message: "odrzucono zapis" } });
    await click(/^PUBLIKUJ SEZON$/);
    expect(host.textContent).toContain("odrzucono zapis");
    expect(host.textContent).not.toContain("Sezon opublikowany!");
    expect(changed).not.toHaveBeenCalled();
    expect(supabase.rpc.mock.calls[0][1].p_season).toMatchObject({ status: "active", is_current: true });
    supabase.rpc.mockResolvedValueOnce({ data: "new" });
    await click(/^Zapisz jako planowany$/);
    expect(changed.mock.calls[0][0].detail).toEqual({ year: 2027, isCurrent: false });
    expect(supabase.rpc.mock.calls[1][0]).toBe("save_mlpn_season");
    const { p_schedule, p_season } = supabase.rpc.mock.calls[1][1];
    expect(p_season).toMatchObject({ status: "planned", is_current: false });
    expect(p_schedule.matches).toHaveLength(2);
    expect(p_schedule.players).toEqual([expect.objectContaining({player_id: "GK", joined_date: null})]);
    expect(p_schedule.players[0]).not.toHaveProperty("position");
  });
  test("cannot proceed after a roster read fails", async () => {
    failedRead = "team_players";
    await start();
    expect(host.textContent).toContain("błąd odczytu");
    expect(button(/^Dalej: Kalendarz$/).disabled).toBe(true);
    failedRead = null;
    await click(/^Spróbuj ponownie$/);
    expect(button(/^Dalej: Kalendarz$/).disabled).toBe(false);
  });
  test("standalone form also requires a confirmed RPC response", async () => {
    await act(async () => { root.render(<AdminSeasons />); });
    await click(/^Nowy sezon$/);
    supabase.rpc.mockResolvedValueOnce({data:null});
    await click(/^Utworz sezon$/);
    expect(document.body.textContent).toContain("Brak potwierdzenia zapisu");
    expect(changed).not.toHaveBeenCalled();
    expect(supabase.rpc.mock.calls[0][0]).toBe("save_mlpn_season");
    expect(supabase.rpc.mock.calls[0][1].p_schedule).toBeNull();
  });
});
