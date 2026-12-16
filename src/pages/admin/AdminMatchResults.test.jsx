import React from "react";
import { createRoot } from "react-dom/client";
import { act } from "react-dom/test-utils";
import AdminMatchResults from "./AdminMatchResults";
import { supabase } from "../../lib/supabase";
import { notifyMatchDataUpdated } from "../../lib/matchDataEvents";
import { matchEventChanges } from "./utils/matchProtocol";

jest.mock("../../lib/supabase", () => ({ supabase: { from: jest.fn(), rpc: jest.fn() } }));
jest.mock("../../lib/matchDataEvents", () => ({ notifyMatchDataUpdated: jest.fn() }));
jest.mock("./components/AdminMatchGalleryManager", () => () => null);

const p = id => ({ id, display_name: "Player " + id, position: "POM" });
const home = { event_type: "GOAL", team_id: "home", is_own_goal: false };
const match = {
  id: "m1", status: "completed", season_id: "s", league_id: "l", round: 1,
  home_team_id: "home", away_team_id: "away", home_team_name: "Alfa", away_team_name: "Beta",
  home_goals: 2, away_goals: 1, mvp_player_id: "b", video_url: null, referee_id: null,
};
const snapshot = {
  ...match, revision: "v1", lineups: [],
  events: [
    { ...home, id: "e1", player_id: "a", player: p("a"), minute: 12, is_penalty: true, notes: "ok" },
    { ...home, id: "e2", player_id: "b", player: p("b"), assist_player_id: "c", assist: p("c"), minute: 28 },
    { id: "e3", event_type: "YELLOW_CARD", team_id: "away", player_id: "x", player: p("x") },
  ],
};
let host, root, failRoster;
const button = text => [...host.querySelectorAll("button")].find(b => b.textContent.includes(text));
async function click(text) {
  expect(button(text)).toBeDefined();
  await act(async () => { button(text).click(); });
}

beforeEach(async () => {
  global.IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  failRoster = null;
  const data = {
    seasons: [{ id: "s", year: 2026, status: "active" }], leagues: [{ id: "l", name: "I" }],
    v_matches: [match, { ...match, id: "m2", home_team_name: "Gamma" }],
  };
  supabase.from.mockReset().mockImplementation(table => {
    const builder = {
      select: () => builder, order: () => builder, in: () => builder, is: () => builder,
      eq: (field, id) => {
        if (table === "team_players" && field === "team_id" && id === failRoster) builder.error = { message: "Błąd kadry" };
        return builder;
      },
      data: data[table] || [],
    };
    return builder;
  });
  supabase.rpc.mockReset().mockImplementation(async (name, args) => {
    if (name === "read_match_protocol") return { data: { ...snapshot, id: args.p_match_id, revision: args.p_match_id } };
    if (name === "save_match_protocol") return { error: null };
    throw new Error(name);
  });
  notifyMatchDataUpdated.mockClear();
  await act(async () => { root.render(<AdminMatchResults darkMode={false} />); });
});
afterEach(async () => {
  jest.restoreAllMocks();
  await act(async () => { root.unmount(); });
  host.remove();
  delete global.IS_REACT_ACT_ENVIRONMENT;
});

it.each([["scheduled", false], ["postponed", true]])("confirms removals before changing a completed match to %s", async (status, clearsLineups) => {
  const confirm = jest.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValueOnce(true);
  const row = { player_id: "a", team_id: "home", players: p("a") };
  supabase.rpc.mockResolvedValueOnce({data: { ...snapshot, lineups: [row] }});
  await click("Alfa");
  await act(async () => {
    const select = host.querySelector("select[name=status]");
    select.value = status;
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await click("Zapisz mecz");
  expect(confirm).toHaveBeenCalledTimes(1);
  const message = confirm.mock.calls[0][0];
  expect(message).toContain("zdarzenia (3)");
  expect(message).toContain("zawieszenia");
  expect(message.includes("wpisy na liście obecności (1)")).toBe(clearsLineups);
  expect(supabase.rpc).toHaveBeenCalledTimes(1);
  expect(notifyMatchDataUpdated).not.toHaveBeenCalled();
  await click("Zapisz mecz");
  expect(confirm).toHaveBeenCalledTimes(2);
  expect(supabase.rpc).toHaveBeenCalledWith("save_match_protocol", expect.objectContaining({
    p_events: {add: [], assists: [], remove: ["e1","e2","e3"]}, p_lineups: clearsLineups ? [] : null,
  }));
});

it("updates just the link without rewriting goals, assists, cards, MVP or inferred lineups", async () => {
  await click("Alfa");
  const input = host.querySelector("input[name=video_url]");
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, "https://example.org/replay");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await click("Zapisz mecz");
  expect(supabase.rpc).toHaveBeenCalledWith("save_match_protocol", {
    p_match_id: "m1", p_revision: "m1", p_patch: {video_url: "https://example.org/replay"}, p_lineups: null, p_events: null,
  });
  expect(notifyMatchDataUpdated).toHaveBeenCalledTimes(1);
});

it("preserves an imported MVP without a historical lineup on metadata-only save", async () => {
  supabase.rpc.mockResolvedValueOnce({data: { ...snapshot, events: [] }});
  await click("Alfa");
  await click("Zapisz mecz");
  expect(supabase.rpc).toHaveBeenCalledWith("save_match_protocol", expect.objectContaining({
    p_patch: {}, p_events: null, p_lineups: null,
  }));
});

it("keeps a historical MVP missing from the lineup when confirming other participants", async () => {
  supabase.rpc.mockResolvedValueOnce({data: { ...snapshot, events: [snapshot.events[0]] }});
  await click("Alfa");
  await click("Uczestnicy gospodarzy");
  await click("Gotowe");
  await click("Zapisz mecz");
  expect(supabase.rpc).toHaveBeenCalledWith("save_match_protocol", expect.objectContaining({
    p_patch: {}, p_events: null, p_lineups: null,
  }));
});

it.each(["home","away","snapshot","lineups","events"])("fails closed on missing %s and allows retry", async failure => {
  if (failure === "snapshot") supabase.rpc.mockResolvedValueOnce({ error: { message: "Błąd" } });
  if (["lineups","events"].includes(failure)) supabase.rpc.mockResolvedValueOnce({ data: { ...snapshot, [failure]: null } });
  failRoster = failure;
  await click("Alfa");
  expect(button("Zapisz mecz")).toBeUndefined();
  expect(supabase.rpc).toHaveBeenCalledTimes(1);
  failRoster = null;
  await click("Wczytaj ponownie");
  expect(button("Zapisz mecz")).toBeDefined();
});

it("discards a late reply from the previously selected match", async () => {
  let finish;
  supabase.rpc.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  await click("Alfa");
  await click("Gamma");
  await act(async () => { finish({data: { ...snapshot, video_url: "https://old.invalid/" }}); });
  await click("Zapisz mecz");
  expect(supabase.rpc).toHaveBeenCalledWith("save_match_protocol", expect.objectContaining({p_match_id: "m2",p_revision: "m2"}));
});

it("requires a fresh read on conflict and never falls back to individual writes", async () => {
  await click("Alfa");
  supabase.rpc.mockResolvedValueOnce({error:{code:"40001", message:"Zmiana protokołu"}});
  await click("Zapisz mecz");
  expect(button("Zapisz mecz")).toBeUndefined();
  expect(button("Wczytaj ponownie")).toBeDefined();
  expect(notifyMatchDataUpdated).not.toHaveBeenCalled();
});

it("preserves the original assister and goal details when changing a card", () => {
  const change = matchEventChanges(snapshot,match,{home:["a","b","c"],away:["x"]},
    {a:{goals:1},b:{goals:1},c:{assists:1},x:{red:1}},snapshot.events,"completed");
  expect(change).toEqual({add:[expect.objectContaining({event_type:"RED_CARD",player_id:"x"})],remove:["e3"],assists:[]});
});

it.each([[1,"e1"],[0,"e2"]])("retains the corresponding goal when reducing two goals to one with %i assists", (assists, removed) => {
  const events = [snapshot.events[0], {...snapshot.events[1], player_id:"a", player:p("a")}];
  const change = matchEventChanges({...snapshot,events},match,{home:["a","c"],away:[]},
    {a:{goals:1},c:{assists}},events,"completed");
  expect(change).toEqual({add: [],remove:[removed],assists:[]});
});

it("keeps assists on another scorer's unchanged goals when reducing the first player's total", () => {
  const events = [
    { ...home, id:"e1", player_id:"a", assist_player_id:"c" },
    { ...home, id:"e2", player_id:"a", assist_player_id:"d" },
    { ...home, id:"e3", player_id:"b", assist_player_id:"c" },
  ];
  const change = matchEventChanges({...snapshot,events},match,{home:["a","b","c","d"],away:[]},
    {a:{goals:1},b:{goals:1},c:{assists:1},d:{assists:1}},events,"completed");
  expect(change).toEqual({add: [],remove:["e1"],assists:[]});
});

it("reassigns an assist only when required to avoid assisting one's own goal", () => {
  const change = matchEventChanges(snapshot,match,{home:["a","b","c"],away:["x"]},
    {a:{goals:1,assists:1},b:{goals:1},c:{assists:1},x:{yellow:1}},snapshot.events,"completed");
  expect(change).toEqual({add:[],remove:[],assists:[{id:"e1",assist_player_id:"c"},{id:"e2",assist_player_id:"a"}]});
});
