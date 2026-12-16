import React, { useState, useEffect, useCallback, useMemo, useRef } from "react";
import { supabase } from "../../lib/supabase";
import { buildSeasonDraft, createSeasonSchedule, changePairings, swapDraftSlots, saveSeason } from "./utils/seasonDraft";
import { logoByTeam } from "../../data/mockData";
import AdminFormField from "./components/AdminFormField";
import {
  Check, ChevronRight, ChevronLeft, Loader2, Sparkles, Copy,
  ArrowRight, Calendar, Clock, Rocket, Eye, Settings2, X, RefreshCw,
  Users, Search, UserPlus, UserMinus, Undo2,
} from "lucide-react";
import {
  buildRegenerationPlan,
  formatLockedRounds,
} from "./utils/scheduleRegeneration";
import {
  buildEffectiveDayRuleMap,
  filterScheduleGuidelinesForTeams,
  getGuidelineRounds,
  parseScheduleGuidelines,
  ruleToLabel,
  scoreGuidelineSlotPreference,
  validatePlanAgainstGuidelines,
} from "./utils/scheduleGuidelines";
import {
  assignMatchesToAllowedSlots,
  getDayKeyFromDate,
} from "./utils/scheduleAssignment";

async function readRows(query) {
  const { data, error } = await query;
  if (error) throw error;
  if (!data) throw new Error("Brak danych sezonu.");
  return data;
}

async function readPages(createQuery) {
  const rows = [];
  const pageSize = 500;
  while (true) {
    const page = await readRows(createQuery().range(rows.length, rows.length + pageSize - 1));
    rows.push(...page);
    if (page.length < pageSize) return rows;
  }
}

// ── Helpers ──
const pad2 = (n) => String(n).padStart(2, "0");
const fmtDate = (d) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
const dayLabels = ["Pon", "Wt", "Śr", "Czw", "Pt", "Sob", "Nie"];
const monthLabels = ["Styczeń","Luty","Marzec","Kwiecień","Maj","Czerwiec","Lipiec","Sierpień","Wrzesień","Październik","Listopad","Grudzień"];
const roundsPerRunda = (c) => {
  if (c < 2) return 0;
  return c % 2 === 0 ? c - 1 : c;
};
const roundsForTeams = (c) => roundsPerRunda(c) * 2;
const TEAM_DAY_RULE_OPTIONS = [
  { value: "any", label: "Dowolny termin" },
  { value: "only_sat", label: "Tylko sobota" },
  { value: "only_sun", label: "Tylko niedziela" },
  { value: "only_mon", label: "Tylko poniedzialek" },
  { value: "no_sat", label: "Bez soboty" },
  { value: "no_sun", label: "Bez niedzieli" },
  { value: "no_mon", label: "Bez poniedzialku" },
];
const TEAM_DAY_RULE_LABELS = Object.fromEntries(
  TEAM_DAY_RULE_OPTIONS.map((option) => [option.value, option.label])
);

function normalizeTeamName(name) {
  return String(name || "")
    .replace(/\s*\[MERGED[^\]]*\]\s*/gi, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

const localTeamLogoFallbacks = new Map(
  Object.entries(logoByTeam || {}).map(([name, url]) => [normalizeTeamName(name), url])
);

function resolveTeamLogoUrl(raw) {
  const value = String(raw || "").trim();
  if (!value) return "";

  const fixedValue = value.replace(
    /^https?:\/\/mlpn\.plhttps?:\/\/mlpn\.pl/i,
    "http://mlpn.pl"
  );

  if (/^(https?:|data:|blob:)/i.test(fixedValue)) return fixedValue;
  return supabase.storage.from("team-logos").getPublicUrl(fixedValue).data?.publicUrl || fixedValue;
}

function buildTeamLogoFallbackMap(rows) {
  const map = new Map();
  const sorted = [...(rows || [])].sort((a, b) => Number(Boolean(b?.is_active)) - Number(Boolean(a?.is_active)));

  for (const row of sorted) {
    const resolvedLogo = resolveTeamLogoUrl(row?.logo_url);
    if (!resolvedLogo) continue;

    const keys = [
      normalizeTeamName(row?.name),
      row?.abbreviation ? `abbr:${String(row.abbreviation).trim().toLowerCase()}` : "",
    ].filter(Boolean);

    for (const key of keys) {
      if (!map.has(key)) {
        map.set(key, resolvedLogo);
      }
    }
  }

  return map;
}

function resolveBestTeamLogo(team, fallbackMap) {
  const ownLogo = resolveTeamLogoUrl(team?.logo_url);
  if (ownLogo) return ownLogo;

  const normalizedName = normalizeTeamName(team?.name);
  const abbreviationKey = team?.abbreviation ? `abbr:${String(team.abbreviation).trim().toLowerCase()}` : "";
  const localFallback = localTeamLogoFallbacks.get(normalizedName);

  if (localFallback) return localFallback;

  return fallbackMap.get(normalizedName) || fallbackMap.get(abbreviationKey) || "";
}

function TeamAvatar({ team, size = 28, darkMode, hideFallback = false }) {
  const [imgFailed, setImgFailed] = useState(false);
  const initials = String(team?.abbreviation || "?").slice(0, 2).toUpperCase();
  const hasLogo = Boolean(team?.logo_url) && !imgFailed;

  if (!hasLogo && hideFallback) return null;

  return hasLogo ? (
    <img
      src={encodeURI(team.logo_url)}
      alt=""
      className="object-contain rounded"
      style={{ width: size, height: size }}
      onError={() => setImgFailed(true)}
    />
  ) : (
    <div
      className={`rounded flex items-center justify-center text-xs font-bold ${
        darkMode ? "bg-gray-700 text-gray-100" : "bg-gray-200 text-gray-700"
      }`}
      style={{ width: size, height: size }}
    >
      {initials}
    </div>
  );
}

function genMonthDays(y, m) {
  const first = new Date(y, m, 1);
  const last = new Date(y, m + 1, 0);
  const pad = (first.getDay() + 6) % 7;
  const days = [];
  for (let i = 0; i < pad; i++) days.push(null);
  for (let d = 1; d <= last.getDate(); d++) days.push(new Date(y, m, d));
  return days;
}

function addDaysToDateStr(dateStr, days) {
  const d = new Date(`${dateStr}T12:00:00`);
  d.setDate(d.getDate() + days);
  return fmtDate(d);
}

function getWeekendSat(date) {
  const d = date.getDay();
  if (d === 6) return fmtDate(date);
  if (d === 0) { const s = new Date(date); s.setDate(s.getDate() - 1); return fmtDate(s); }
  if (d === 1) { const s = new Date(date); s.setDate(s.getDate() - 2); return fmtDate(s); }
  return null;
}

// Generuj sloty czasowe od startTime co (dur+brk) min
function genSlots(startTime, dur, brk, count) {
  const [h, m] = startTime.split(":").map(Number);
  let totalMin = h * 60 + m;
  const slots = [];
  for (let i = 0; i < count; i++) {
    const sh = Math.floor(totalMin / 60), sm = totalMin % 60;
    const eh = Math.floor((totalMin + dur) / 60), em = (totalMin + dur) % 60;
    slots.push({ start: `${pad2(sh)}:${pad2(sm)}`, end: `${pad2(eh)}:${pad2(em)}`, league: null });
    totalMin += dur + brk;
  }
  return slots;
}

// Opcje priorytetów rozstrzygania (alfabetycznie)
const TIEBREAKER_OPTIONS = [
  { value: "goal_diff", label: "Bilans bramkowy" },
  { value: "away_goals", label: "Bramki na wyjazdach" },
  { value: "goals_conceded", label: "Bramki stracone" },
  { value: "goals_scored", label: "Bramki strzelone" },
  { value: "fair_play", label: "Fair play (mniej kartek)" },
  { value: "alphabetical", label: "Kolejność alfabetyczna" },
  { value: "draws", label: "Liczba remisów" },
  { value: "wins", label: "Liczba wygranych" },
  { value: "head_to_head", label: "Mecze bezpośrednie" },
  { value: "points", label: "Punkty" },
];

// ══════════════════════════════════════
export default function AdminSeasonWizard({ darkMode }) {
  const [step, setStep] = useState(1);

  // ── Toast system ──
  const [toasts, setToasts] = useState([]);
  const toastIdRef = useRef(0);
  const addToast = useCallback((type, message) => {
    const id = ++toastIdRef.current;
    setToasts(prev => [...prev, { id, type, message, fading: false }]);
    setTimeout(() => setToasts(prev => prev.map(t => t.id === id ? { ...t, fading: true } : t)), 4000);
    setTimeout(() => setToasts(prev => prev.filter(t => t.id !== id)), 5000);
  }, []);

  // ── Krok 1: Sezon (LOCAL) ──
  const [seasonForm, setSeasonForm] = useState({
    year: new Date().getFullYear() + 1, name: "", start_date: "",
  });

  // ── Krok 2: Zasady (LOCAL) ──
  const [matchDuration, setMatchDuration] = useState(60);
  const [breakBetween, setBreakBetween] = useState(10);
  const [rules, setRules] = useState({
    points_win: 3, points_draw: 1, points_loss: 0,
    walkover_goals_winner: 3, walkover_goals_loser: 0,
    yellow_card_suspension_threshold: 3,
  });
  const [leagueRules, setLeagueRules] = useState({}); // { leagueId: { promotion_spots, relegation_spots } }
  const [tiebreakers, setTiebreakers] = useState([
    "points", "head_to_head", "goal_diff", "goals_scored", "fair_play",
  ]);

  // ── Krok 3: Drużyny (LOCAL) ──
  const [allTeams, setAllTeams] = useState([]);
  const [leagues, setLeagues] = useState([]);
  const [teamAssignments, setTeamAssignments] = useState({});
  const [teamDayRules, setTeamDayRules] = useState({});
  const [scheduleGuidelinesNotes, setScheduleGuidelinesNotes] = useState("");
  const [activeLeagueIdx, setActiveLeagueIdx] = useState(0);
  const [leagueTeamSearch, setLeagueTeamSearch] = useState("");

  // ── Krok 4: Składy (LOCAL) ──
  const [rosterDraft, setRosterDraft] = useState({}); // { teamId: { kept: [...], released: [...], added: [...] } }
  const [activeRosterTeamIdx, setActiveRosterTeamIdx] = useState(0);
  const [showCallUpModal, setShowCallUpModal] = useState(false);
  const [rosterLoading, setRosterLoading] = useState(false);
  const [callUpSearch, setCallUpSearch] = useState("");
  const [allPlayersForCallUp, setAllPlayersForCallUp] = useState([]);

  // ── Krok 5: Kalendarz (LOCAL) ──
  const [matchWeekends, setMatchWeekends] = useState([]);
  const [calMonth, setCalMonth] = useState(null);

  // ── Krok 6: Timeline (LOCAL) ──
  const [satStart, setSatStart] = useState("14:00");
  const [sunStart, setSunStart] = useState("14:00");
  const [monStart, setMonStart] = useState("14:00");
  const [satSlots, setSatSlots] = useState([]);
  const [sunSlots, setSunSlots] = useState([]);
  const [monSlots, setMonSlots] = useState([]);
  const [activeTile, setActiveTile] = useState(null); // leagueId aktualnie wybranego kafelka

  // ── Krok 7-9: Generowanie ──
  const [generating, setGenerating] = useState(false);
  const [genLog, setGenLog] = useState([]);
  const [rosterError, setRosterError] = useState("");
  const [previewMatches, setPreviewMatches] = useState([]);
  const [previewLeague, setPreviewLeague] = useState("");
  const [selectedSwapMatch, setSelectedSwapMatch] = useState(null);
  const [regeneratingPreviewLeague, setRegeneratingPreviewLeague] = useState(false);
  const [publishing, setPublishing] = useState(false);

  // ── Tryb edycji istniejącego sezonu ──
  const [editSeason, setEditSeason] = useState(null);
  const editSeasonId = editSeason?.id || null;
  const [existingSeasons, setExistingSeasons] = useState([]);
  const [loadingSeason, setLoadingSeason] = useState(false);

  // ── Style ──
  const card = darkMode ? "bg-white/5 border-white/10" : "bg-white border-gray-200";
  const muted = darkMode ? "text-gray-400" : "text-gray-500";
  const btnP = "px-6 py-2.5 rounded-xl bg-yellow-500 text-black font-semibold hover:bg-yellow-400 transition-colors disabled:opacity-40 disabled:cursor-not-allowed";
  const btnS = `px-4 py-2 rounded-xl border font-medium transition-colors ${darkMode ? "border-white/10 text-gray-300 hover:bg-white/5" : "border-gray-200 text-gray-700 hover:bg-gray-50"}`;

  // ── Load teams + leagues ──
  const loadBase = useCallback(async () => {
    let t, l, es;
    try {
      [t, l, es] = await Promise.all([
        readRows(supabase.from("teams").select("id, name, abbreviation, is_active, logo_url").order("name")),
        readRows(supabase.from("leagues").select("*").order("display_order")),
        readRows(supabase.from("seasons").select("*").order("year", { ascending: false })),
      ]);
    } catch (error) {
      addToast("error", error.message);
      return;
    }
    const allTeamRows = t || [];
    const logoFallbackMap = buildTeamLogoFallbackMap(allTeamRows);
    const activeTeams = allTeamRows
      .filter((team) => team.is_active)
      .map((team) => ({
        ...team,
        logo_url: resolveBestTeamLogo(team, logoFallbackMap),
      }));

    setAllTeams(activeTeams);
    setExistingSeasons(es || []);
    const lgs = l || [];
    setLeagues(lgs);
    // Domyślne zasady per liga
    const lr = {};
    for (const lg of lgs) {
      lr[lg.id] = {
        promotion_spots: lg.code === "1st" ? 0 : 2,
        relegation_spots: lg.code === "3rd" ? 0 : 2,
      };
    }
    setLeagueRules(lr);
  }, [addToast]);

  useEffect(() => { loadBase(); }, [loadBase]);

  const loadExistingSeason = async (seasonId) => {
    setLoadingSeason(true);
    let season, sl, st, matches;
    try {
      [season, sl, st, matches] = await Promise.all([
        readRows(supabase.from("seasons").select("*").eq("id", seasonId).single()),
        readRows(supabase.from("season_leagues").select("*").eq("season_id", seasonId)),
        readRows(supabase.from("season_teams").select("team_id, league_id").eq("season_id", seasonId)),
        readRows(supabase.from("matches").select("match_date, match_time, status")
          .eq("season_id", seasonId).order("match_date")),
      ]);
      if (season.status !== "planned" || season.is_current || matches.some(m => m.status !== "scheduled")) {
        throw new Error("Edytować można tylko planowany sezon bez rozpoczętych meczów.");
      }
    } catch (error) {
      addToast("error", error.message);
      return;
    } finally {
      setLoadingSeason(false);
    }
    resetWizard();
    setEditSeason(season);
    setSeasonForm({ year: season.year, name: season.name, start_date: season.start_date || "" });
    if (sl?.length) {
      const first = sl[0];
      setRules({
        points_win: first.points_win ?? 3, points_draw: first.points_draw ?? 1, points_loss: first.points_loss ?? 0,
        walkover_goals_winner: first.walkover_goals_winner ?? 3, walkover_goals_loser: first.walkover_goals_loser ?? 0,
        yellow_card_suspension_threshold: first.yellow_card_suspension_threshold ?? 3,
      });
      const lr = {};
      for (const s of sl) lr[s.league_id] = { promotion_spots: s.promotion_spots ?? 0, relegation_spots: s.relegation_spots ?? 0 };
      setLeagueRules(lr);
    }

    if (st?.length) {
      const ta = {};
      for (const s of st) ta[s.team_id] = s.league_id;
      setTeamAssignments(ta);
    }

    if (matches?.length) {
      const saturdays = new Set();
      for (const m of matches) {
        const d = new Date(m.match_date + "T12:00:00");
        const dow = d.getDay();
        if (dow === 0) d.setDate(d.getDate() - 1);
        else if (dow === 1) d.setDate(d.getDate() - 2);
        else if (dow !== 6) continue;
        saturdays.add(fmtDate(d));
      }
      setMatchWeekends([...saturdays].sort());
      let eSat = "23:59", eSun = "23:59", eMon = "23:59";
      for (const m of matches) {
        if (!m.match_date || !m.match_time) continue;
        const dow = new Date(m.match_date + "T12:00:00").getDay();
        const tm = m.match_time.slice(0, 5);
        if (dow === 6 && tm < eSat) eSat = tm;
        if (dow === 0 && tm < eSun) eSun = tm;
        if (dow === 1 && tm < eMon) eMon = tm;
      }
      if (eSat !== "23:59") setSatStart(eSat);
      if (eSun !== "23:59") setSunStart(eSun);
      if (eMon !== "23:59") setMonStart(eMon);
    }

    const sd = season.start_date || matches?.[0]?.match_date;
    if (sd) { const d = new Date(sd); setCalMonth({ year: d.getFullYear(), month: d.getMonth() }); }

    addToast("success", `Załadowano: ${season.name}`);
  };

  const resetWizard = () => {
    setEditSeason(null); setRosterError("");
    setSeasonForm({ year: new Date().getFullYear() + 1, name: "", start_date: "" });
    setTeamAssignments({}); setMatchWeekends([]); setStep(1);
    setTeamDayRules({});
    setScheduleGuidelinesNotes("");
    setRosterDraft({}); setActiveRosterTeamIdx(0);
    setGenLog([]); setPreviewMatches([]); setSelectedSwapMatch(null);
    setSatSlots([]); setSunSlots([]); setMonSlots([]);
  };

  const steps = [
    { num: 1, label: "Sezon" }, { num: 2, label: "Zasady" },
    { num: 3, label: "Drużyny" }, { num: 4, label: "Składy" },
    { num: 5, label: "Kalendarz" }, { num: 6, label: "Timeline" },
    { num: 7, label: "Generuj" }, { num: 8, label: "Podgląd" },
    { num: 9, label: "Publikuj" },
  ];

  const tpl = (lid) => Object.values(teamAssignments).filter(v => v === lid).length;
  // Max kolejek w jednej rundzie (po wszystkich ligach) — wyznacza granicę R1/R2
  const maxRPR = useMemo(() => Math.max(...leagues.map(l => roundsPerRunda(tpl(l.id))), 0), [leagues, teamAssignments]);
  const totalRoundsNeeded = maxRPR * 2;
  // Etykieta terminu: R1K1, R1K2... R2K1, R2K2...
  const rundaLabel = (wkIdx) => wkIdx < maxRPR ? `R1K${wkIdx + 1}` : `R2K${wkIdx - maxRPR + 1}`;
  const leaguesWithBye = useMemo(
    () => leagues
      .map((league) => ({
        id: league.id,
        name: league.name,
        teamCount: tpl(league.id),
      }))
      .filter((league) => league.teamCount >= 3 && league.teamCount % 2 === 1),
    [leagues, teamAssignments]
  );

  const getLeagueRoundMeta = (roundNumber, leagueId) => {
    const roundsInFirstRound = roundsPerRunda(tpl(leagueId));
    if (roundNumber <= roundsInFirstRound) {
      return { stage: "R1", stageRound: roundNumber };
    }

    return {
      stage: "R2",
      stageRound: roundNumber - roundsInFirstRound,
    };
  };

  // Ile meczów per kolejkę per liga
  const matchesPerRound = (lid) => Math.floor(tpl(lid) / 2);
  const totalMatchesPerRound = leagues.reduce((s, l) => s + matchesPerRound(l.id), 0);

  // ═══ KROK 3: Drużyny ═══
  const curLeague = leagues[activeLeagueIdx] || null;
  const availTeams = allTeams.filter(t => { const a = teamAssignments[t.id]; return !a || (curLeague && a === curLeague.id); });
  const inCurLeague = curLeague ? allTeams.filter(t => teamAssignments[t.id] === curLeague.id) : [];
  const availableTeamsOutsideCurrentLeague = availTeams.filter(t => teamAssignments[t.id] !== curLeague?.id);
  const filteredAvailableTeams = useMemo(() => {
    const query = leagueTeamSearch.trim().toLowerCase();
    if (!query) return availableTeamsOutsideCurrentLeague;

    return availableTeamsOutsideCurrentLeague.filter((team) => {
      const haystack = [team.name, team.abbreviation].filter(Boolean).join(" ").toLowerCase();
      return haystack.includes(query);
    });
  }, [availableTeamsOutsideCurrentLeague, leagueTeamSearch]);
  const teamNames = useMemo(
    () => new Map(allTeams.map((team) => [team.id, team.name])),
    [allTeams]
  );
  const assignedTeamsByLeague = useMemo(
    () => leagues.map((league) => ({
      ...league,
      teams: allTeams
        .filter((team) => teamAssignments[team.id] === league.id)
        .sort((a, b) => a.name.localeCompare(b.name, "pl")),
    })).filter((league) => league.teams.length > 0),
    [leagues, allTeams, teamAssignments]
  );
  const activeTeamRuleCount = useMemo(
    () => Object.values(teamDayRules).filter((rule) => rule && rule !== "any").length,
    [teamDayRules]
  );
  const assignedTeamsFlat = useMemo(
    () => assignedTeamsByLeague.flatMap((league) => league.teams),
    [assignedTeamsByLeague]
  );
  const parsedScheduleGuidelines = useMemo(
    () => parseScheduleGuidelines(scheduleGuidelinesNotes, assignedTeamsFlat),
    [scheduleGuidelinesNotes, assignedTeamsFlat]
  );
  const parsedScheduleGuidelineLabels = useMemo(
    () => parsedScheduleGuidelines.rules.map((rule) => ruleToLabel(rule, teamNames)),
    [parsedScheduleGuidelines, teamNames]
  );
  const parsedScheduleGuidelineRounds = useMemo(
    () => getGuidelineRounds(parsedScheduleGuidelines),
    [parsedScheduleGuidelines]
  );

  const toggleTeam = (id) => {
    if (!curLeague) return;
    setTeamAssignments(p => { const c = { ...p }; c[id] === curLeague.id ? delete c[id] : c[id] = curLeague.id; return c; });
  };
  const updateTeamDayRule = (teamId, rule) => {
    setTeamDayRules((prev) => {
      if (!rule || rule === "any") {
        const next = { ...prev };
        delete next[teamId];
        return next;
      }
      return { ...prev, [teamId]: rule };
    });
  };

  const getLeagueGuidelines = useCallback((leagueId) => {
    const teamIds = assignedTeamsByLeague
      .find((league) => league.id === leagueId)
      ?.teams.map((team) => team.id) || [];
    return filterScheduleGuidelinesForTeams(parsedScheduleGuidelines, teamIds);
  }, [assignedTeamsByLeague, parsedScheduleGuidelines]);

  const buildGuidelineAwarePlan = useCallback((leagueMatches, teamCount, leagueGuidelines) => {
    const maxAttempts = 500;

    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      const candidate = buildRegenerationPlan(leagueMatches, teamCount);
      if (validatePlanAgainstGuidelines(candidate, leagueGuidelines)) {
        return candidate;
      }
    }

    if (leagueGuidelines?.blockedMatchups?.length) {
      throw new Error("Nie udalo sie znalezc ukladu kolejek spelniajacego wskazane wytyczne.");
    }

    return buildRegenerationPlan(leagueMatches, teamCount);
  }, []);

  const importTeams = async () => {
    try {
      const [previous] = await readRows(supabase.from("seasons").select("id, year")
        .lt("year", Number(seasonForm.year)).order("year", { ascending: false }).limit(1));
      if (!previous) throw new Error("Brak poprzedniego sezonu");
      const teams = await readRows(supabase.from("season_teams").select("team_id, league_id")
        .eq("season_id", previous.id).is("left_round", null));
      if (!teams.length) throw new Error("Brak drużyn");
      setTeamAssignments(Object.fromEntries(teams.map(team => [team.team_id, team.league_id])));
      addToast("success", `Import ${teams.length} drużyn`);
    } catch (error) {
      addToast("error", error.message);
    }
  };

  // ═══ KROK 4: Składy ═══
  const assignedTeamIds = useMemo(() => Object.keys(teamAssignments), [teamAssignments]);
  const rosterTeams = useMemo(() => {
    // Pogrupuj po ligach
    const byLeague = {};
    for (const lg of leagues) byLeague[lg.id] = [];
    for (const [tid, lid] of Object.entries(teamAssignments)) {
      const team = allTeams.find(t => t.id === tid);
      if (team && byLeague[lid]) byLeague[lid].push(team);
    }
    const result = [];
    for (const lg of leagues) {
      for (const t of (byLeague[lg.id] || []).sort((a, b) => a.name.localeCompare(b.name, "pl"))) {
        result.push({ ...t, leagueId: lg.id, leagueName: lg.name });
      }
    }
    return result;
  }, [teamAssignments, allTeams, leagues]);

  const loadRosterDraft = useCallback(async () => {
    const missing = assignedTeamIds.filter(id => !rosterDraft[id]);
    if (!missing.length) return;
    setRosterLoading(true);
    setRosterError("");
    try {
      const sourceSeasonId = editSeasonId || (await readRows(supabase.from("seasons")
        .select("id, year").lt("year", Number(seasonForm.year))
        .order("year", { ascending: false }).limit(1)))[0]?.id;
      const [players, entries] = await Promise.all([
        readPages(() => supabase.from("players").select("id, first_name, last_name").order("last_name").order("id")),
        sourceSeasonId ? readPages(() => supabase.from("team_players")
          .select("id, team_id, player_id, joined_date, shirt_number, is_captain, players(id, first_name, last_name, position)")
          .eq("season_id", sourceSeasonId).in("team_id", missing).is("left_date", null).order("id")) : [],
      ]);
      const draft = {};
      for (const id of missing) {
        const kept = entries.filter(row => row.team_id === id).map(row => ({
          player_id: row.player_id,
          display_name: `${row.players?.first_name || ""} ${row.players?.last_name || ""}`.trim(),
          position: row.players?.position,
          joined_date: editSeasonId ? row.joined_date : null,
          shirt_number: row.shirt_number, is_captain: row.is_captain, source_tp_id: row.id,
        }));
        draft[id] = { kept, released: [], added: [] };
      }
      setRosterDraft(prev => ({ ...prev, ...draft }));
      setAllPlayersForCallUp(players);
    } catch (error) {
      setRosterError("Nie udało się wczytać kadr. " + error.message);
    } finally {
      setRosterLoading(false);
    }
  }, [rosterDraft, assignedTeamIds, seasonForm.year, editSeasonId]);

  useEffect(() => { if (step === 4) loadRosterDraft(); }, [step, loadRosterDraft]);

  const activeRosterTeam = rosterTeams[activeRosterTeamIdx] || null;
  const activeRosterData = activeRosterTeam ? rosterDraft[activeRosterTeam.id] : null;

  const releasePlayer = (teamId, playerId) => {
    setRosterDraft(prev => {
      const t = { ...prev[teamId] };
      const fromKept = t.kept.find(p => p.player_id === playerId);
      const fromAdded = t.added.find(p => p.player_id === playerId);
      if (fromKept) {
        t.kept = t.kept.filter(p => p.player_id !== playerId);
        t.released = [...t.released, fromKept];
      } else if (fromAdded) {
        // Usuwamy dodanego — cofamy transfer
        t.added = t.added.filter(p => p.player_id !== playerId);
        // Przywróć w źródłowej drużynie jeśli był transfer
        if (fromAdded.from_team_id) {
          const src = { ...prev[fromAdded.from_team_id] };
          src.kept = [...src.kept, { ...fromAdded, from_team_id: undefined }];
          return { ...prev, [teamId]: t, [fromAdded.from_team_id]: src };
        }
      }
      return { ...prev, [teamId]: t };
    });
  };

  const restorePlayer = (teamId, playerId) => {
    setRosterDraft(prev => {
      const t = { ...prev[teamId] };
      const p = t.released.find(p => p.player_id === playerId);
      if (!p) return prev;
      t.released = t.released.filter(p => p.player_id !== playerId);
      t.kept = [...t.kept, p];
      return { ...prev, [teamId]: t };
    });
  };

  const callUpPlayer = (targetTeamId, player) => {
    setRosterDraft(prev => {
      const updated = { ...prev };
      // Sprawdź czy gracz jest w innej drużynie (transfer)
      let fromTeamId = null;
      for (const [tid, data] of Object.entries(updated)) {
        if (tid === targetTeamId) continue;
        const inKept = data.kept.find(p => p.player_id === player.id);
        const inAdded = data.added.find(p => p.player_id === player.id);
        if (inKept || inAdded) {
          fromTeamId = tid;
          const t = { ...data };
          if (inKept) {
            t.kept = t.kept.filter(p => p.player_id !== player.id);
            t.released = [...t.released, inKept];
          } else {
            t.added = t.added.filter(p => p.player_id !== player.id);
          }
          updated[tid] = t;
          break;
        }
      }

      const target = { ...updated[targetTeamId] };
      target.added = [...target.added, {
        player_id: player.id,
        display_name: `${player.first_name || ""} ${player.last_name || ""}`.trim(),
        position: null, shirt_number: null, is_captain: false,
        from_team_id: fromTeamId,
      }];
      updated[targetTeamId] = target;
      return updated;
    });
    setShowCallUpModal(false);
    setCallUpSearch("");
  };

  // Filtrowanie graczy w modalu powołań
  const callUpCandidates = useMemo(() => {
    if (!callUpSearch || callUpSearch.length < 2) return [];
    const q = callUpSearch.toLowerCase();
    // Już w bieżącej drużynie?
    const currentIds = new Set([
      ...(activeRosterData?.kept || []).map(p => p.player_id),
      ...(activeRosterData?.added || []).map(p => p.player_id),
    ]);
    return allPlayersForCallUp
      .filter(p => !currentIds.has(p.id))
      .filter(p => {
        const full = `${p.first_name} ${p.last_name}`.toLowerCase();
        return full.includes(q);
      })
      .slice(0, 20);
  }, [callUpSearch, allPlayersForCallUp, activeRosterData]);

  // Znajdź drużynę gracza w draft
  const findPlayerTeamInDraft = (playerId) => {
    for (const [tid, data] of Object.entries(rosterDraft)) {
      if (data.kept.some(p => p.player_id === playerId) || data.added.some(p => p.player_id === playerId)) {
        const team = allTeams.find(t => t.id === tid);
        return team?.name || null;
      }
    }
    return null;
  };

  // ═══ KROK 5: Kalendarz ═══
  const toggleWknd = (sat) => setMatchWeekends(p => p.includes(sat) ? p.filter(d => d !== sat) : [...p, sat].sort());
  const calDays = useMemo(() => calMonth ? genMonthDays(calMonth.year, calMonth.month) : [], [calMonth]);

  // ═══ KROK 6: Timeline ═══
  const calcSlotCount = (startTime) => {
    const latestEndMin = 22 * 60;
    const [sh, sm] = startTime.split(":").map(Number);
    const startMin = sh * 60 + sm;
    const slotLen = matchDuration + breakBetween;

    if (startMin + matchDuration > latestEndMin) return 0;

    // Przerwa liczona jest tylko miedzy meczami, nie po ostatnim.
    return Math.max(1, Math.floor((latestEndMin - startMin + breakBetween) / slotLen));
  };
  const satSlotsCount = useMemo(() => calcSlotCount(satStart), [satStart, matchDuration, breakBetween]);
  const sunSlotsCount = useMemo(() => calcSlotCount(sunStart), [sunStart, matchDuration, breakBetween]);
  const monSlotsCount = useMemo(() => calcSlotCount(monStart), [monStart, matchDuration, breakBetween]);

  // Regeneruj sloty gdy zmienią się parametry
  useEffect(() => {
    if (step === 6) {
      setSatSlots(genSlots(satStart, matchDuration, breakBetween, satSlotsCount));
      setSunSlots(genSlots(sunStart, matchDuration, breakBetween, sunSlotsCount));
      setMonSlots(genSlots(monStart, matchDuration, breakBetween, monSlotsCount));
      setActiveTile(null);
    }
  }, [step, satStart, sunStart, monStart, matchDuration, breakBetween, satSlotsCount, sunSlotsCount, monSlotsCount]);

  // Ile użyć kafelka per liga
  const tilesUsed = (lid) => {
    return satSlots.filter(s => s.league === lid).length
      + sunSlots.filter(s => s.league === lid).length
      + monSlots.filter(s => s.league === lid).length;
  };
  const tilesNeeded = (lid) => matchesPerRound(lid);

  const getDaySetter = (day) => {
    if (day === "sat") return setSatSlots;
    if (day === "sun") return setSunSlots;
    return setMonSlots;
  };

  const assignSlot = (day, idx) => {
    if (!activeTile) return;
    const lid = activeTile;
    const needed = tilesNeeded(lid);
    const used = tilesUsed(lid);
    const setter = getDaySetter(day);
    setter(prev => prev.map((s, i) => {
      if (i !== idx) return s;
      if (s.league === lid) return { ...s, league: null }; // odznacz
      if (s.league !== null) return s; // zajęty przez inną ligę
      if (used >= needed) return s; // limit wyczerpany
      return { ...s, league: lid };
    }));
  };

  const clearSlot = (day, idx) => {
    const setter = getDaySetter(day);
    setter(prev => prev.map((s, i) => i === idx ? { ...s, league: null } : s));
  };

  const allTilesAssigned = leagues.every(l => tilesUsed(l.id) >= tilesNeeded(l.id));

  // ═══ KROK 7: Generowanie ═══
  const generateSeason = () => {
    setGenerating(true);
    try {
      if (assignedTeamsByLeague.length !== leagues.length || assignedTeamsFlat.length !== assignedTeamIds.length) {
        throw new Error("Sprawdź przypisanie drużyn do lig.");
      }
      const draft = buildSeasonDraft({
        leagues: assignedTeamsByLeague, weekends: matchWeekends, days: [satSlots, sunSlots, monSlots],
        teamDayRules, teamNames, getGuidelines: getLeagueGuidelines, planPairings: buildGuidelineAwarePlan,
      });
      setPreviewMatches(draft);
      setPreviewLeague(leagues[0].id);
      setSelectedSwapMatch(null);
      setGenLog([]);
      setStep(8);
    } catch (err) {
      setGenLog(["BŁĄD: " + err.message]);
      addToast("error", err.message);
    } finally {
      setGenerating(false);
    }
  };

  // ═══ KROK 8: Podgląd ═══
  const filtered = useMemo(() => previewMatches.filter(m => m.league_id === previewLeague)
    .sort((a, b) => a.round - b.round || a.match_date.localeCompare(b.match_date) || a.match_time.localeCompare(b.match_time)),
    [previewMatches, previewLeague]);
  const grouped = useMemo(() => {
    const g = {};
    for (const m of filtered) { if (!g[m.round]) g[m.round] = []; g[m.round].push(m); }
    return g;
  }, [filtered]);

  // Swap: zamień dwa mecze (daty, godziny, runda)
  const handleMatchClick = (matchId) => {
    if (!selectedSwapMatch) {
      setSelectedSwapMatch(matchId);
      addToast("info", "Mecz zaznaczony — kliknij inny aby zamienić pozycję");
      return;
    }
    if (selectedSwapMatch === matchId) {
      setSelectedSwapMatch(null);
      return;
    }

    try {
      setPreviewMatches(swapDraftSlots(previewMatches, selectedSwapMatch, matchId));
      addToast("success", "Mecze zamienione");
    } catch (err) {
      addToast("error", err.message);
    }
    setSelectedSwapMatch(null);
  };

  const regeneratePreviewLeagueSchedule = () => {
    if (!previewLeague) return;

    const leagueMatches = previewMatches.filter((match) => match.league_id === previewLeague);
    const teamCount = tpl(previewLeague);

    if (leagueMatches.length === 0 || teamCount < 2) {
      addToast("error", "Brak meczów tej ligi do regeneracji.");
      return;
    }

    const leagueGuidelines = getLeagueGuidelines(previewLeague);
    let basePlan;
    try {
      basePlan = buildRegenerationPlan(leagueMatches, teamCount);
    } catch (err) {
      addToast("error", err.message);
      return;
    }

    const invalidRound = getGuidelineRounds(leagueGuidelines).find((roundNumber) => roundNumber > basePlan.totalRounds);
    if (invalidRound) {
      addToast("error", `Ta liga ma tylko ${basePlan.totalRounds} kolejek, a wytyczna dotyczy kolejki ${invalidRound}.`);
      return;
    }

    const lockedGuidelineRounds = getGuidelineRounds(leagueGuidelines).filter((roundNumber) =>
      basePlan.lockedRounds.includes(roundNumber)
    );
    if (lockedGuidelineRounds.length > 0) {
      addToast(
        "error",
        `Nie moge zastosowac wytycznych dla zablokowanych kolejek: ${formatLockedRounds(lockedGuidelineRounds, basePlan.roundsInHalf)}.`
      );
      return;
    }

    let plan;
    try {
      plan = buildGuidelineAwarePlan(leagueMatches, teamCount, leagueGuidelines);
    } catch (err) {
      addToast("error", err.message);
      return;
    }

    if (plan.updates.length === 0) {
      const lockedLabel = plan.lockedRounds.length
        ? ` Zablokowane: ${formatLockedRounds(plan.lockedRounds, plan.roundsInHalf)}.`
        : "";
      addToast("info", `Nie ma kolejek do przetasowania dla tej ligi.${lockedLabel}`);
      return;
    }

    setRegeneratingPreviewLeague(true);
    try {
      let updatesToApply = plan.updates;
      if (activeTeamRuleCount > 0 || leagueGuidelines.hasRules) {
        const matchById = new Map(leagueMatches.map((match) => [match.id, match]));
        const constrainedUpdates = [];

        for (const round of plan.editableRounds) {
          const roundUpdates = plan.updates.filter((update) => matchById.get(update.matchId)?.round === round);
          if (!roundUpdates.length) continue;

          const pairings = roundUpdates.map((update) => ({
            home_team_id: update.payload.home_team_id,
            away_team_id: update.payload.away_team_id,
            payload: update.payload,
          }));
          const targetRows = roundUpdates.map((update) => {
            const targetMatch = matchById.get(update.matchId);
            return {
              matchId: update.matchId,
              dayKey: getDayKeyFromDate(targetMatch?.match_date),
              time: targetMatch?.match_time,
              match_time: targetMatch?.match_time,
            };
          });
          const roundMeta = getLeagueRoundMeta(round, previewLeague);
          const effectiveDayRules = buildEffectiveDayRuleMap(teamDayRules, leagueGuidelines, round);
          const assignments = assignMatchesToAllowedSlots(
            pairings,
            targetRows,
            effectiveDayRules,
            teamNames,
            `${leagues.find((league) => league.id === previewLeague)?.name || "Liga"}, ${roundMeta.stage} kolejka ${roundMeta.stageRound}`,
            {
              scoreMatchSlot: (match, slot) =>
                scoreGuidelineSlotPreference(match, slot, leagueGuidelines, round),
            }
          );

          for (const { match, slot } of assignments) {
            constrainedUpdates.push({
              matchId: slot.matchId,
              targetRound: round,
              payload: match.payload,
            });
          }
        }

        if (constrainedUpdates.length) {
          updatesToApply = constrainedUpdates;
        }
      }

      setPreviewMatches(changePairings(previewMatches, updatesToApply));
      setSelectedSwapMatch(null);
      addToast(
        "success",
        `Przetasowano ${leagues.find((league) => league.id === previewLeague)?.name || "ligę"} w ${plan.editableRounds.length} kolejkach.`
      );
    } catch (err) {
      addToast("error", `Nie udało się przetasować ligi: ${err.message}`);
    } finally {
      setRegeneratingPreviewLeague(false);
    }
  };

  // ═══ KROK 9: Publikacja ═══
  const publish = async (makeCurrent) => {
    if (publishing) return;
    setPublishing(true);
    try {
      const schedule = createSeasonSchedule({ leagues, leagueRules, rules, teamAssignments, rosterDraft, matches: previewMatches });
      await saveSeason(supabase, {
        id: editSeasonId,
        updated_at: editSeason?.updated_at,
        year: Number(seasonForm.year),
        name: seasonForm.name || `Sezon ${seasonForm.year}`,
        start_date: seasonForm.start_date || null,
        end_date: editSeason?.end_date || null,
        status: makeCurrent ? "active" : "planned",
        is_current: makeCurrent,
      }, schedule);
      addToast("success", makeCurrent ? "Sezon opublikowany!" : "Zapisano sezon planowany.");
      resetWizard();
      await loadBase();
    } catch (err) {
      addToast("error", err.message);
    } finally {
      setPublishing(false);
    }
  };

  // ═══ RENDER ═══
  const leagueColors = ["bg-blue-500", "bg-green-500", "bg-orange-500"];
  const leagueTextColors = ["text-blue-400", "text-green-400", "text-orange-400"];

  return (
    <div className="space-y-6">

      {/* Pasek kroków */}
      <div className="flex flex-wrap items-center gap-1.5">
        {steps.map((s, i) => (
          <React.Fragment key={s.num}>
            <button onClick={() => s.num < step && setStep(s.num)} disabled={s.num > step || publishing || loadingSeason || rosterLoading}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                s.num === step ? "bg-yellow-500 text-black"
                  : s.num < step ? darkMode ? "bg-green-500/20 text-green-400" : "bg-green-100 text-green-700"
                    : darkMode ? "bg-white/5 text-gray-500" : "bg-gray-100 text-gray-400"
              }`}>
              {s.num < step ? <Check size={12} /> : <span className="w-4 text-center">{s.num}</span>}
              <span className="hidden md:inline">{s.label}</span>
            </button>
            {i < steps.length - 1 && <ChevronRight size={12} className={darkMode ? "text-gray-600" : "text-gray-300"} />}
          </React.Fragment>
        ))}
      </div>

      {/* ═══ KROK 1: SEZON ═══ */}
      {step === 1 && (
        <div className={`rounded-2xl border p-6 ${card}`}>
          {/* Edycja istniejącego sezonu */}
          {existingSeasons.length > 0 && !editSeasonId && (
            <div className={`mb-6 pb-6 border-b ${darkMode ? "border-white/10" : "border-gray-200"}`}>
              <h3 className="font-semibold mb-3">Edytuj istniejący sezon</h3>
              <div className="space-y-1 max-h-48 overflow-y-auto">
                {existingSeasons.map(s => (
                  <button key={s.id} onClick={() => loadExistingSeason(s.id)} disabled={loadingSeason || s.status !== "planned" || s.is_current}
                    className={`flex items-center justify-between w-full px-3 py-2 rounded-lg text-sm text-left transition-colors ${darkMode ? "hover:bg-white/5" : "hover:bg-gray-50"}`}>
                    <span>
                      <span className="font-medium">{s.name}</span>
                      <span className={`ml-2 text-xs ${muted}`}>{s.year}</span>
                    </span>
                    <span className={`text-xs px-2 py-0.5 rounded-full ${
                      s.status === "active" ? "bg-green-500/20 text-green-400" :
                      s.status === "completed" ? "bg-blue-500/20 text-blue-400" :
                      darkMode ? "bg-white/10 text-gray-400" : "bg-gray-100 text-gray-500"
                    }`}>{s.status === "active" ? "Aktywny" : s.status === "completed" ? "Zakończony" : s.status === "planned" ? "Planowany" : s.status}</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {editSeasonId && (
            <div className={`mb-4 flex items-center justify-between px-3 py-2 rounded-xl text-sm ${darkMode ? "bg-blue-500/10 text-blue-300 border border-blue-500/30" : "bg-blue-50 text-blue-800 border border-blue-200"}`}>
              <span>Po zapisaniu zastąpisz terminarz i kadry tego sezonu planowanego.</span>
              <button onClick={resetWizard} className="ml-3 underline hover:no-underline text-xs">Anuluj</button>
            </div>
          )}

          <h2 className="text-xl font-bold mb-4">{editSeasonId ? "Edytuj sezon" : "Nowy sezon"}</h2>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 max-w-2xl">
            <AdminFormField label="Rok" name="year" type="number" value={seasonForm.year}
              onChange={e => setSeasonForm(f => ({ ...f, year: e.target.value, name: `Sezon ${e.target.value}` }))} darkMode={darkMode} required />
            <AdminFormField label="Nazwa" name="name" value={seasonForm.name || `Sezon ${seasonForm.year}`}
              onChange={e => setSeasonForm(f => ({ ...f, name: e.target.value }))} darkMode={darkMode} />
            <AdminFormField label="Data startu" name="start_date" type="date" value={seasonForm.start_date}
              onChange={e => setSeasonForm(f => ({ ...f, start_date: e.target.value }))} darkMode={darkMode} />
          </div>
          <p className={`text-xs mt-2 ${muted}`}>Do kroku 9 pracujesz na lokalnym podglądzie. Zamknięcie kreatora przed zapisem usunie niezapisane zmiany.</p>
          <div className="mt-6">
            <button onClick={() => {
              if (seasonForm.start_date) {
                const d = new Date(seasonForm.start_date);
                setCalMonth({ year: d.getFullYear(), month: d.getMonth() });
              } else setCalMonth({ year: new Date().getFullYear(), month: new Date().getMonth() });
              setStep(2);
            }} className={btnP} disabled={!seasonForm.year || loadingSeason || !leagues.length}>Dalej: Zasady</button>
          </div>
        </div>
      )}

      {/* ═══ KROK 2: ZASADY ═══ */}
      {step === 2 && (
        <div className={`rounded-2xl border p-6 ${card}`}>
          <h2 className="text-xl font-bold mb-4">Zasady rozgrywek</h2>
          <div className="space-y-6">

            <div>
              <h3 className="font-semibold mb-3">Czas gry</h3>
              <div className="grid grid-cols-2 gap-3 max-w-sm">
                <AdminFormField label="Czas meczu (min)" name="dur" type="number" darkMode={darkMode}
                  value={matchDuration} onChange={e => setMatchDuration(parseInt(e.target.value) || 60)} min={30} max={120} />
                <AdminFormField label="Przerwa między meczami (min)" name="brk" type="number" darkMode={darkMode}
                  value={breakBetween} onChange={e => setBreakBetween(parseInt(e.target.value) || 10)} min={0} max={60} />
              </div>
            </div>

            <div>
              <h3 className="font-semibold mb-3">Punktacja</h3>
              <div className="grid grid-cols-3 gap-3 max-w-md">
                <AdminFormField label="Wygrana" name="pw" type="number" darkMode={darkMode} value={rules.points_win}
                  onChange={e => setRules(r => ({ ...r, points_win: parseInt(e.target.value) || 0 }))} />
                <AdminFormField label="Remis" name="pd" type="number" darkMode={darkMode} value={rules.points_draw}
                  onChange={e => setRules(r => ({ ...r, points_draw: parseInt(e.target.value) || 0 }))} />
                <AdminFormField label="Przegrana" name="pl" type="number" darkMode={darkMode} value={rules.points_loss}
                  onChange={e => setRules(r => ({ ...r, points_loss: parseInt(e.target.value) || 0 }))} />
              </div>
            </div>

            <div>
              <h3 className="font-semibold mb-3">Walkower</h3>
              <div className="grid grid-cols-2 gap-3 max-w-xs">
                <AdminFormField label="Bramki zwycięzcy" name="ww" type="number" darkMode={darkMode} value={rules.walkover_goals_winner}
                  onChange={e => setRules(r => ({ ...r, walkover_goals_winner: parseInt(e.target.value) || 0 }))} />
                <AdminFormField label="Bramki przegranego" name="wl" type="number" darkMode={darkMode} value={rules.walkover_goals_loser}
                  onChange={e => setRules(r => ({ ...r, walkover_goals_loser: parseInt(e.target.value) || 0 }))} />
              </div>
            </div>

            <div>
              <h3 className="font-semibold mb-3">Karty</h3>
              <div className="max-w-xs">
                <AdminFormField label="Żółte karty do pauzy" name="yc" type="number" darkMode={darkMode} value={rules.yellow_card_suspension_threshold}
                  onChange={e => setRules(r => ({ ...r, yellow_card_suspension_threshold: parseInt(e.target.value) || 3 }))} />
              </div>
            </div>

            {/* Kolejność rozstrzygania */}
            <div>
              <h3 className="font-semibold mb-3">Kolejność rozstrzygania pozycji w tabeli</h3>
              <div className="space-y-2 max-w-md">
                {tiebreakers.map((tb, idx) => (
                  <div key={idx} className="flex items-center gap-3">
                    <span className={`text-sm font-bold w-6 text-center ${muted}`}>{idx + 1}.</span>
                    <select value={tb}
                      onChange={e => {
                        const newVal = e.target.value;
                        setTiebreakers(prev => {
                          const copy = [...prev];
                          copy[idx] = newVal;
                          return copy;
                        });
                      }}
                      className={`flex-1 px-3 py-2 rounded-xl border outline-none text-sm ${
                        darkMode ? "bg-white/5 border-white/10 text-white" : "bg-white border-gray-300 text-gray-900"
                      }`}
                    >
                      {TIEBREAKER_OPTIONS.map(opt => (
                        <option key={opt.value} value={opt.value}
                          style={darkMode ? { backgroundColor: "#1a1f2e", color: "#fff" } : {}}
                        >{opt.label}</option>
                      ))}
                    </select>
                  </div>
                ))}
              </div>
            </div>

            {/* Awanse i spadki */}
            <div>
              <h3 className="font-semibold mb-3">Awanse i spadki</h3>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                {leagues.map(lg => (
                  <div key={lg.id} className={`rounded-xl border p-3 ${darkMode ? "border-white/10" : "border-gray-200"}`}>
                    <div className="font-semibold text-sm mb-2">{lg.name}</div>
                    <div className="grid grid-cols-2 gap-2">
                      <AdminFormField label="Awanse" name="pr" type="number" darkMode={darkMode}
                        value={leagueRules[lg.id]?.promotion_spots ?? 0}
                        onChange={e => setLeagueRules(p => ({ ...p, [lg.id]: { ...p[lg.id], promotion_spots: parseInt(e.target.value) || 0 } }))} />
                      <AdminFormField label="Spadki" name="re" type="number" darkMode={darkMode}
                        value={leagueRules[lg.id]?.relegation_spots ?? 0}
                        onChange={e => setLeagueRules(p => ({ ...p, [lg.id]: { ...p[lg.id], relegation_spots: parseInt(e.target.value) || 0 } }))} />
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>

          <div className="mt-6 flex gap-3">
            <button onClick={() => setStep(1)} className={btnS}><span className="flex items-center gap-1"><ChevronLeft size={16} /> Wstecz</span></button>
            <button onClick={() => { setStep(3); setActiveLeagueIdx(0); }} className={btnP}>Dalej: Drużyny</button>
          </div>
        </div>
      )}

      {/* ═══ KROK 3: DRUŻYNY ═══ */}
      {step === 3 && (
        <div className={`rounded-2xl border p-6 ${card}`}>
          <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
            <h2 className="text-xl font-bold">Przypisz drużyny</h2>
            <button onClick={importTeams} className={btnS}><span className="flex items-center gap-2"><Copy size={16} /> Import</span></button>
          </div>

          <div className="flex gap-2 mb-4">
            {leagues.map((lg, idx) => {
              const c = tpl(lg.id);
              return (
                <button key={lg.id} onClick={() => { setActiveLeagueIdx(idx); setLeagueTeamSearch(""); }}
                  className={`flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-semibold transition-colors ${
                    idx === activeLeagueIdx ? "bg-yellow-500 text-black"
                      : c >= 2 ? darkMode ? "bg-green-500/20 text-green-400" : "bg-green-100 text-green-700"
                        : darkMode ? "bg-white/5 text-gray-400" : "bg-gray-100 text-gray-500"
                  }`}>
                  {c >= 2 && idx !== activeLeagueIdx && <Check size={14} />} {lg.name}
                  <span className={`text-xs px-1.5 py-0.5 rounded-full ${idx === activeLeagueIdx ? "bg-black/20" : darkMode ? "bg-white/10" : "bg-gray-200"}`}>{c}</span>
                </button>
              );
            })}
          </div>

          {curLeague && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className={`rounded-xl border p-4 [&>h3:first-child]:hidden ${darkMode ? "border-white/10" : "border-gray-200"}`}>
                <h3 className={`text-sm font-semibold mb-3 ${muted}`}>Dostępne ({availTeams.filter(t => teamAssignments[t.id] !== curLeague.id).length})</h3>
                <div className="flex items-center justify-between gap-3 mb-3">
                  <h3 className={`text-sm font-semibold ${muted}`}>Dostepne ({filteredAvailableTeams.length})</h3>
                  <span className={`text-[11px] ${muted}`}>wszystkich: {availableTeamsOutsideCurrentLeague.length}</span>
                </div>
                <div className="relative mb-3">
                  <Search size={16} className={`absolute left-3 top-1/2 -translate-y-1/2 ${muted}`} />
                  <input
                    type="text"
                    value={leagueTeamSearch}
                    onChange={e => setLeagueTeamSearch(e.target.value)}
                    placeholder="Szukaj druzyny..."
                    className={`w-full pl-9 pr-4 py-2.5 rounded-xl border text-sm outline-none ${
                      darkMode ? "bg-white/5 border-white/10 text-white placeholder-gray-500" : "bg-gray-50 border-gray-300 text-gray-900 placeholder-gray-400"
                    }`}
                  />
                </div>
                <div className="space-y-1 max-h-96 overflow-y-auto">
                  {filteredAvailableTeams.map(t => (
                    <button key={t.id} onClick={() => toggleTeam(t.id)}
                      className={`flex items-center gap-3 w-full px-3 py-2 rounded-lg text-left ${darkMode ? "hover:bg-white/10" : "hover:bg-gray-100"}`}>
                      <TeamAvatar team={t} size={28} darkMode={darkMode} />
                      <span className="text-sm font-medium flex-1">{t.name}</span>
                      <ArrowRight size={14} className={muted} />
                    </button>
                  ))}
                  {filteredAvailableTeams.length === 0 && (
                    <div className={`px-3 py-6 text-center text-sm ${muted}`}>
                      {leagueTeamSearch.trim() ? "Brak druzyn pasujacych do wyszukiwania." : "Brak dostepnych druzyn."}
                    </div>
                  )}
                </div>
              </div>
              <div className={`rounded-xl border p-4 ${darkMode ? "border-yellow-500/30 bg-yellow-500/5" : "border-yellow-300 bg-yellow-50"}`}>
                <h3 className="text-sm font-semibold mb-1">{curLeague.name}</h3>
                <p className={`text-xs mb-3 ${muted}`}>{inCurLeague.length} drużyn = {roundsPerRunda(inCurLeague.length)} kol/runda × 2 = {roundsForTeams(inCurLeague.length)} kolejek</p>
                <div className="space-y-1 max-h-96 overflow-y-auto">
                  {inCurLeague.map((t, i) => (
                    <button key={t.id} onClick={() => toggleTeam(t.id)}
                      className={`flex items-center gap-3 w-full px-3 py-2 rounded-lg text-left ${darkMode ? "hover:bg-white/10 bg-white/5" : "hover:bg-yellow-100 bg-white"}`}>
                      <span className={`text-xs font-bold w-5 text-center ${muted}`}>{i+1}</span>
                      <TeamAvatar team={t} size={28} darkMode={darkMode} />
                      <span className="text-sm font-medium flex-1">{t.name}</span>
                      <span className="text-red-400 text-xs">✕</span>
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}

          <div className="grid grid-cols-3 gap-3 mt-4">
            {leagues.map(l => <div key={l.id} className={`rounded-lg p-2 text-center text-xs ${tpl(l.id)>=2 ? darkMode?"bg-green-500/10 text-green-400":"bg-green-50 text-green-700" : darkMode?"bg-red-500/10 text-red-400":"bg-red-50 text-red-700"}`}>{l.name}: {tpl(l.id)} = {roundsPerRunda(tpl(l.id))} × 2 = {roundsForTeams(tpl(l.id))} kol.</div>)}
          </div>

          <div className="mt-6 flex gap-3">
            <button onClick={() => setStep(2)} className={btnS}><span className="flex items-center gap-1"><ChevronLeft size={16} /> Wstecz</span></button>
            <button onClick={() => setStep(4)} className={btnP} disabled={leagues.some(l => tpl(l.id) < 2)}>Dalej: Składy</button>
          </div>
        </div>
      )}

      {/* ═══ KROK 4: SKŁADY ═══ */}
      {step === 4 && (
        <div className={`rounded-2xl border p-6 ${card}`}>
          <div className={`rounded-2xl border p-4 mb-6 ${darkMode ? "border-white/10 bg-white/[0.03]" : "border-gray-200 bg-gray-50/70"}`}>
            <div className="flex flex-wrap items-start justify-between gap-3 mb-4">
              <div>
                <h3 className="text-base font-bold">Ograniczenia terminow druzyn</h3>
                <p className={`text-sm mt-1 ${muted}`}>
                  Ustaw tu konkretne zasady pod generator, np. tylko sobota albo bez poniedzialku.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <span className={`text-xs px-2 py-1 rounded-full ${activeTeamRuleCount > 0 ? darkMode ? "bg-yellow-500/15 text-yellow-300" : "bg-yellow-100 text-yellow-800" : darkMode ? "bg-white/5 text-gray-400" : "bg-white text-gray-500 border border-gray-200"}`}>
                  Aktywnych ograniczen: {activeTeamRuleCount}
                </span>
                {activeTeamRuleCount > 0 && (
                  <button type="button" onClick={() => setTeamDayRules({})} className={btnS}>
                    Wyczysc wszystko
                  </button>
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
              {assignedTeamsByLeague.map((league) => (
                <div key={league.id} className={`rounded-xl border p-3 ${darkMode ? "border-white/10 bg-white/[0.03]" : "border-gray-200 bg-white"}`}>
                  <div className="flex items-center justify-between gap-3 mb-3">
                    <div className="font-semibold">{league.name}</div>
                    <div className={`text-xs ${muted}`}>{league.teams.length} druzyn</div>
                  </div>
                  <div className="space-y-2">
                    {league.teams.map((team) => {
                      const currentRule = teamDayRules[team.id] || "any";
                      return (
                        <div key={team.id} className={`rounded-xl border px-3 py-2.5 ${darkMode ? "border-white/10 bg-white/[0.02]" : "border-gray-200 bg-gray-50/60"}`}>
                          <div className="flex flex-col md:flex-row md:items-center gap-2 md:gap-3">
                            <div className="flex items-center gap-3 min-w-0 flex-1">
                              <TeamAvatar team={team} size={26} darkMode={darkMode} />
                              <div className="min-w-0">
                                <div className="text-sm font-semibold truncate">{team.name}</div>
                                {currentRule !== "any" && (
                                  <div className={`text-xs mt-0.5 ${muted}`}>Aktywne: {TEAM_DAY_RULE_LABELS[currentRule]}</div>
                                )}
                              </div>
                            </div>
                            <select
                              value={currentRule}
                              onChange={(e) => updateTeamDayRule(team.id, e.target.value)}
                              className={`md:w-56 px-3 py-2 rounded-xl border text-sm outline-none ${
                                darkMode ? "bg-white/5 border-white/10 text-white" : "bg-white border-gray-300 text-gray-900"
                              }`}
                            >
                              {TEAM_DAY_RULE_OPTIONS.map((option) => (
                                <option key={option.value} value={option.value}>{option.label}</option>
                              ))}
                            </select>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="flex items-center justify-between mb-4">
            <h2 className="text-xl font-bold flex items-center gap-2"><Users size={22} /> Składy drużyn</h2>
            <span className={`text-sm ${muted}`}>{rosterTeams.length} drużyn</span>
          </div>

          {rosterError ? (
            <div role="alert">
              <p>{rosterError}</p>
              <button onClick={loadRosterDraft} className={btnS}>Spróbuj ponownie</button>
            </div>
          ) : rosterLoading ? (
            <div className="flex items-center justify-center py-12 gap-3">
              <Loader2 size={24} className="animate-spin text-yellow-500" />
              <span className={muted}>Ładowanie kadr...</span>
            </div>
          ) : (
            <>
              {/* Zakładki drużyn */}
              <div className="flex flex-wrap gap-1.5 mb-4">
                {rosterTeams.map((t, idx) => {
                  const data = rosterDraft[t.id];
                  const total = (data?.kept?.length || 0) + (data?.added?.length || 0);
                  const hasReleased = (data?.released?.length || 0) > 0;
                  const hasAdded = (data?.added?.length || 0) > 0;
                  const isActive = idx === activeRosterTeamIdx;
                  return (
                    <button key={t.id} onClick={() => setActiveRosterTeamIdx(idx)}
                      className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                        isActive ? "bg-yellow-500 text-black"
                          : total > 0 ? darkMode ? "bg-green-500/20 text-green-400" : "bg-green-100 text-green-700"
                            : darkMode ? "bg-white/5 text-gray-500" : "bg-gray-100 text-gray-400"
                      }`}>
                      <TeamAvatar team={t} size={20} darkMode={darkMode} hideFallback />
                      <span className="hidden md:inline">{t.name}</span>
                      <span className="md:hidden">{(t.abbreviation || t.name).slice(0, 3)}</span>
                      <span className={`text-[10px] px-1 rounded-full ${isActive ? "bg-black/20" : darkMode ? "bg-white/10" : "bg-gray-200"}`}>{total}</span>
                      {hasReleased && <span className="w-1.5 h-1.5 rounded-full bg-red-400" title="Zwolnieni" />}
                      {hasAdded && <span className="w-1.5 h-1.5 rounded-full bg-blue-400" title="Nowi" />}
                    </button>
                  );
                })}
              </div>

              {/* Liga aktualnej drużyny */}
              {activeRosterTeam && (
                <p className={`text-xs mb-3 ${muted}`}>{activeRosterTeam.leagueName} — {activeRosterTeam.name}</p>
              )}

              {/* Lista zawodników */}
              {activeRosterData && (
                <div className={`rounded-xl border ${darkMode ? "border-white/10" : "border-gray-200"}`}>
                  {/* Aktywni (kept + added) */}
                  {[...activeRosterData.kept, ...activeRosterData.added].length === 0 && activeRosterData.released.length === 0 && (
                    <p className={`text-center py-6 text-sm ${muted}`}>Brak zawodników w kadrze</p>
                  )}

                  {[...activeRosterData.kept.map(p => ({ ...p, _type: "kept" })),
                    ...activeRosterData.added.map(p => ({ ...p, _type: "added" }))
                  ].map((p, i) => (
                    <div key={p.player_id} className={`flex items-center gap-3 px-4 py-2.5 border-b last:border-b-0 ${darkMode ? "border-white/5" : "border-gray-100"} ${
                      p._type === "added" ? darkMode ? "bg-blue-500/5" : "bg-blue-50/50" : ""
                    }`}>
                      <span className={`text-xs font-bold w-5 text-center ${muted}`}>{i + 1}</span>
                      <span className="flex-1 text-sm font-medium">
                        {p.display_name}
                        {p.is_captain && <span className="ml-1 text-yellow-500 text-xs font-bold">C</span>}
                      </span>
                      {p.shirt_number && <span className={`text-xs ${muted}`}>#{p.shirt_number}</span>}
                      {p.position && <span className={`text-xs px-1.5 py-0.5 rounded ${darkMode ? "bg-white/5" : "bg-gray-100"} ${muted}`}>{p.position}</span>}
                      {p._type === "added" && (
                        <span className={`text-[10px] px-1.5 py-0.5 rounded-full font-semibold ${darkMode ? "bg-blue-500/20 text-blue-400" : "bg-blue-100 text-blue-700"}`}>
                          {p.from_team_id ? "TRANSFER" : "NOWY"}
                        </span>
                      )}
                      <button onClick={() => releasePlayer(activeRosterTeam.id, p.player_id)}
                        className="p-1.5 rounded-lg hover:bg-red-500/20 text-red-400 text-xs flex items-center gap-1" title="Zwolnij">
                        <UserMinus size={14} />
                        <span className="hidden sm:inline">Zwolnij</span>
                      </button>
                    </div>
                  ))}

                  {/* Zwolnieni */}
                  {activeRosterData.released.length > 0 && (
                    <>
                      <div className={`px-4 py-2 text-xs font-semibold ${darkMode ? "bg-red-500/10 text-red-400" : "bg-red-50 text-red-700"}`}>
                        Zwolnieni ({activeRosterData.released.length})
                      </div>
                      {activeRosterData.released.map(p => (
                        <div key={p.player_id} className={`flex items-center gap-3 px-4 py-2 border-b last:border-b-0 opacity-50 ${darkMode ? "border-white/5" : "border-gray-100"}`}>
                          <span className="flex-1 text-sm line-through">{p.display_name}</span>
                          {p.shirt_number && <span className={`text-xs ${muted}`}>#{p.shirt_number}</span>}
                          <button onClick={() => restorePlayer(activeRosterTeam.id, p.player_id)}
                            className="p-1.5 rounded-lg hover:bg-green-500/20 text-green-400 text-xs flex items-center gap-1" title="Przywróć">
                            <Undo2 size={14} />
                            <span className="hidden sm:inline">Przywróć</span>
                          </button>
                        </div>
                      ))}
                    </>
                  )}
                </div>
              )}

              {/* Przycisk powołaj */}
              {activeRosterTeam && (
                <button onClick={() => { setShowCallUpModal(true); setCallUpSearch(""); }}
                  className={`mt-4 w-full px-4 py-3 rounded-xl border-2 border-dashed text-sm font-semibold flex items-center justify-center gap-2 transition-colors ${
                    darkMode ? "border-white/10 text-gray-400 hover:border-blue-500/50 hover:text-blue-400 hover:bg-blue-500/5"
                      : "border-gray-200 text-gray-500 hover:border-blue-300 hover:text-blue-600 hover:bg-blue-50"
                  }`}>
                  <UserPlus size={18} /> Powołaj zawodnika
                </button>
              )}

              {/* Modal powołania */}
              {showCallUpModal && activeRosterTeam && (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm" onClick={() => setShowCallUpModal(false)}>
                  <div className={`w-full max-w-md mx-4 rounded-2xl border p-6 shadow-2xl ${darkMode ? "bg-gray-900 border-white/10" : "bg-white border-gray-200"}`}
                    onClick={e => e.stopPropagation()}>
                    <div className="flex items-center justify-between mb-4">
                      <h3 className="text-lg font-bold flex items-center gap-2"><UserPlus size={20} /> Powołaj do: {activeRosterTeam.name}</h3>
                      <button onClick={() => setShowCallUpModal(false)} className="p-1 rounded-lg hover:bg-white/10"><X size={18} /></button>
                    </div>

                    {/* Wyszukiwarka */}
                    <div className="relative mb-4">
                      <Search size={16} className={`absolute left-3 top-1/2 -translate-y-1/2 ${muted}`} />
                      <input type="text" placeholder="Szukaj zawodnika..." value={callUpSearch}
                        onChange={e => setCallUpSearch(e.target.value)} autoFocus
                        className={`w-full pl-9 pr-4 py-2.5 rounded-xl border text-sm outline-none ${
                          darkMode ? "bg-white/5 border-white/10 text-white placeholder-gray-500" : "bg-gray-50 border-gray-300 text-gray-900"
                        }`} />
                    </div>

                    {/* Wyniki */}
                    <div className="max-h-64 overflow-y-auto space-y-1">
                      {callUpSearch.length < 2 && (
                        <p className={`text-center py-4 text-sm ${muted}`}>Wpisz min. 2 znaki aby wyszukać</p>
                      )}
                      {callUpSearch.length >= 2 && callUpCandidates.length === 0 && (
                        <p className={`text-center py-4 text-sm ${muted}`}>Nie znaleziono zawodników</p>
                      )}
                      {callUpCandidates.map(p => {
                        const currentTeam = findPlayerTeamInDraft(p.id);
                        return (
                          <button key={p.id} onClick={() => callUpPlayer(activeRosterTeam.id, p)}
                            className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-left transition-colors ${
                              darkMode ? "hover:bg-white/10" : "hover:bg-gray-100"
                            }`}>
                            <span className="flex-1 text-sm font-medium">{p.first_name} {p.last_name}</span>
                            {currentTeam && (
                              <span className={`text-[10px] px-1.5 py-0.5 rounded-full font-semibold ${
                                darkMode ? "bg-orange-500/20 text-orange-400" : "bg-orange-100 text-orange-700"
                              }`}>
                                {currentTeam} → Transfer
                              </span>
                            )}
                            {!currentTeam && (
                              <span className={`text-[10px] px-1.5 py-0.5 rounded-full ${darkMode ? "bg-green-500/20 text-green-400" : "bg-green-100 text-green-700"}`}>
                                Wolny
                              </span>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
              )}
            </>
          )}

          <div className="mt-6 flex gap-3">
            <button onClick={() => setStep(3)} disabled={rosterLoading} className={btnS}><span className="flex items-center gap-1"><ChevronLeft size={16} /> Wstecz</span></button>
            <button onClick={() => {
              if (seasonForm.start_date) {
                const d = new Date(seasonForm.start_date);
                setCalMonth({ year: d.getFullYear(), month: d.getMonth() });
              } else if (!calMonth) setCalMonth({ year: new Date().getFullYear(), month: new Date().getMonth() });
              setStep(5);
            }} disabled={rosterLoading || !!rosterError || assignedTeamIds.some(id => !rosterDraft[id])} className={btnP}>Dalej: Kalendarz</button>
          </div>
        </div>
      )}

      {/* ═══ KROK 5: KALENDARZ ═══ */}
      {step === 5 && calMonth && (
        <div className={`rounded-2xl border p-6 ${card}`}>
          <h2 className="text-xl font-bold mb-2">Wybierz terminy kolejek</h2>
          <p className={`text-sm mb-4 ${muted}`}>
            Kliknij w blok kolejki (sob+nie+pon), aby oznaczyć go jako termin.
            Potrzebujesz <strong>{totalRoundsNeeded}</strong> terminów kolejki ({maxRPR} kol. × 2 rundy).
            Wybrano: <strong className={matchWeekends.length >= totalRoundsNeeded ? "text-green-400" : "text-orange-400"}>{matchWeekends.length}</strong>.
            {maxRPR > 0 && <><br/>Runda 1: K1–K{maxRPR} • Runda 2: K1–K{maxRPR}</>}
            {leaguesWithBye.length > 0 && (
              <>
                <br />
                W ligach z nieparzystą liczbą drużyn w każdej kolejce jedna drużyna pauzuje:
                {" "}
                <strong>
                  {leaguesWithBye.map((league) => `${league.name} (${league.teamCount})`).join(", ")}
                </strong>.
              </>
            )}
          </p>

          <div className="flex items-center justify-between mb-4">
            <button onClick={() => setCalMonth(p => { const m=p.month-1; return m<0 ? {year:p.year-1,month:11} : {...p,month:m}; })} className={btnS}><ChevronLeft size={16} /></button>
            <span className="text-lg font-bold">{monthLabels[calMonth.month]} {calMonth.year}</span>
            <button onClick={() => setCalMonth(p => { const m=p.month+1; return m>11 ? {year:p.year+1,month:0} : {...p,month:m}; })} className={btnS}><ChevronRight size={16} /></button>
          </div>

          <div className="grid grid-cols-7 gap-1">
            {dayLabels.map(d => <div key={d} className={`text-center text-xs font-semibold py-2 ${d==="Sob"||d==="Nie"||d==="Pon" ? "text-yellow-500" : muted}`}>{d}</div>)}
            {calDays.map((day, i) => {
              if (!day) return <div key={`p${i}`} />;
              const ds = fmtDate(day);
              const sat = getWeekendSat(day);
              const isWknd = sat !== null;
              const sel = isWknd && matchWeekends.includes(sat);
              const wkIdx = sel ? matchWeekends.indexOf(sat) : -1;
              const past = ds < fmtDate(new Date());
              const isSat = day.getDay() === 6;
              return (
                <button key={ds} onClick={() => !past && isWknd && toggleWknd(sat)} disabled={past || !isWknd}
                  className={`relative p-2 rounded-lg text-sm font-medium min-h-[48px] transition-all ${
                    sel ? "bg-yellow-500 text-black ring-2 ring-yellow-400/50"
                      : isWknd ? darkMode ? "bg-yellow-500/10 text-yellow-300 hover:bg-yellow-500/20" : "bg-yellow-50 text-yellow-700 hover:bg-yellow-100"
                        : darkMode ? "bg-white/[0.02] text-gray-600" : "bg-gray-50/50 text-gray-400"
                  } ${(past||!isWknd) ? "opacity-30 cursor-not-allowed" : "cursor-pointer"}`}>
                  <span>{day.getDate()}</span>
                  {sel && isSat && wkIdx >= 0 && <span className={`absolute bottom-0.5 right-1 text-[10px] font-bold ${wkIdx >= maxRPR ? "text-cyan-300" : ""}`}>{rundaLabel(wkIdx)}</span>}
                </button>
              );
            })}
          </div>

          {matchWeekends.length > 0 && (
            <div className="mt-4 flex flex-wrap gap-2 items-center">
              {matchWeekends.map((sat, i) => {
                const d = new Date(`${sat}T12:00:00`);
                const s = new Date(`${sat}T12:00:00`); s.setDate(s.getDate()+1);
                const m = new Date(`${sat}T12:00:00`); m.setDate(m.getDate()+2);
                const isR2 = i >= maxRPR;
                return <React.Fragment key={sat}>
                  {i === maxRPR && maxRPR > 0 && (
                    <span className={`px-2 py-0.5 text-[10px] font-bold rounded ${darkMode ? "bg-cyan-500/20 text-cyan-400" : "bg-cyan-100 text-cyan-700"}`}>RUNDA 2 →</span>
                  )}
                  <button onClick={() => toggleWknd(sat)}
                    className={`px-2.5 py-1 rounded-lg text-xs font-medium ${
                      isR2
                        ? darkMode ? "bg-cyan-500/20 text-cyan-400 hover:bg-red-500/20 hover:text-red-400" : "bg-cyan-100 text-cyan-800 hover:bg-red-100 hover:text-red-700"
                        : darkMode ? "bg-yellow-500/20 text-yellow-400 hover:bg-red-500/20 hover:text-red-400" : "bg-yellow-100 text-yellow-800 hover:bg-red-100 hover:text-red-700"
                    }`}>
                    {rundaLabel(i)}: {d.getDate()}.{pad2(d.getMonth()+1)}-{s.getDate()}.{pad2(s.getMonth()+1)}-{m.getDate()}.{pad2(m.getMonth()+1)} ✕
                  </button>
                </React.Fragment>;
              })}
            </div>
          )}

          <div className="mt-6 flex gap-3">
            <button onClick={() => setStep(4)} className={btnS}><span className="flex items-center gap-1"><ChevronLeft size={16} /> Wstecz</span></button>
            <button onClick={() => setStep(6)} className={btnP} disabled={matchWeekends.length < totalRoundsNeeded}>Dalej: Timeline</button>
          </div>
        </div>
      )}

      {/* ═══ KROK 6: TIMELINE ═══ */}
      {step === 6 && (
        <div className={`rounded-2xl border p-6 ${card}`}>
          <h2 className="text-xl font-bold mb-2">Rozkład kolejki meczowej</h2>
          <p className={`text-sm mb-4 ${muted}`}>
            Ustaw godziny startowe dla soboty, niedzieli i poniedziałku, potem kliknij kafelek ligi i przypisz go do slotu na osi czasu.
            Każdy mecz = {matchDuration} min + {breakBetween} min przerwy.
          </p>

          {/* Godziny startu */}
          <div className="flex flex-wrap gap-6 mb-6">
            <div className="flex items-center gap-2">
              <span className="text-sm font-medium">Sobota od:</span>
              <input type="time" value={satStart} onChange={e => setSatStart(e.target.value)}
                className={`px-2 py-1 rounded-lg border text-sm ${darkMode ? "bg-white/5 border-white/10 text-white" : "bg-white border-gray-300 text-gray-900"}`} />
            </div>
            <div className="flex items-center gap-2">
              <span className="text-sm font-medium">Niedziela od:</span>
              <input type="time" value={sunStart} onChange={e => setSunStart(e.target.value)}
                className={`px-2 py-1 rounded-lg border text-sm ${darkMode ? "bg-white/5 border-white/10 text-white" : "bg-white border-gray-300 text-gray-900"}`} />
            </div>
            <div className="flex items-center gap-2">
              <span className="text-sm font-medium">Poniedziałek od:</span>
              <input type="time" value={monStart} onChange={e => setMonStart(e.target.value)}
                className={`px-2 py-1 rounded-lg border text-sm ${darkMode ? "bg-white/5 border-white/10 text-white" : "bg-white border-gray-300 text-gray-900"}`} />
            </div>
          </div>

          {/* Kafelki lig */}
          <div className="flex gap-3 mb-6">
            {leagues.map((lg, idx) => {
              const needed = tilesNeeded(lg.id);
              const used = tilesUsed(lg.id);
              const isActive = activeTile === lg.id;
              return (
                <button key={lg.id}
                  onClick={() => setActiveTile(isActive ? null : lg.id)}
                  className={`flex items-center gap-2 px-4 py-2.5 rounded-xl font-semibold text-sm transition-all ${
                    isActive ? `${leagueColors[idx]} text-white ring-2 ring-white/50 scale-105`
                      : used >= needed ? darkMode ? "bg-green-500/20 text-green-400" : "bg-green-100 text-green-700"
                        : darkMode ? "bg-white/5 text-gray-300 hover:bg-white/10" : "bg-gray-100 text-gray-700 hover:bg-gray-200"
                  }`}>
                  <span className={`w-3 h-3 rounded-full ${leagueColors[idx]}`} />
                  {lg.name}
                  <span className={`text-xs px-1.5 py-0.5 rounded-full ${
                    used >= needed ? "bg-green-500/30" : isActive ? "bg-white/20" : darkMode ? "bg-white/10" : "bg-gray-200"
                  }`}>{used}/{needed}</span>
                </button>
              );
            })}
          </div>

          {activeTile && <p className={`text-xs mb-4 ${muted}`}>Kliknij w pusty slot aby przypisać ligę. Kliknij zajęty slot tej ligi aby usunąć.</p>}

          {/* Timeline sobota */}
          <div className="space-y-4">
            {[{ label: "SOBOTA", slots: satSlots, day: "sat" }, { label: "NIEDZIELA", slots: sunSlots, day: "sun" }, { label: "PONIEDZIAŁEK", slots: monSlots, day: "mon" }].map(({ label, slots, day }) => (
              <div key={day}>
                <h3 className="font-semibold text-sm mb-2">{label}</h3>
                <div className="flex flex-wrap gap-2">
                  {slots.map((slot, idx) => {
                    const lgIdx = slot.league ? leagues.findIndex(l => l.id === slot.league) : -1;
                    const lgName = lgIdx >= 0 ? leagues[lgIdx].name : null;
                    const isEmpty = slot.league === null;
                    const isActiveLg = slot.league === activeTile;

                    return (
                      <button key={idx}
                        onClick={() => {
                          if (isActiveLg) clearSlot(day, idx);
                          else if (isEmpty && activeTile) assignSlot(day, idx);
                        }}
                        className={`flex flex-col items-center px-3 py-2 rounded-xl border min-w-[80px] transition-all ${
                          isEmpty
                            ? activeTile
                              ? darkMode ? "border-dashed border-yellow-500/50 bg-yellow-500/5 hover:bg-yellow-500/15 cursor-pointer" : "border-dashed border-yellow-400 bg-yellow-50 hover:bg-yellow-100 cursor-pointer"
                              : darkMode ? "border-white/10 bg-white/[0.02]" : "border-gray-200 bg-gray-50"
                            : isActiveLg
                              ? `${leagueColors[lgIdx]} text-white border-transparent cursor-pointer hover:opacity-80`
                              : `${leagueColors[lgIdx]}/20 ${leagueTextColors[lgIdx]} border-transparent`
                        }`}
                      >
                        <span className="text-[10px] font-medium">{slot.start}</span>
                        <span className="text-xs font-bold mt-0.5">
                          {lgName || (activeTile ? "+" : "—")}
                        </span>
                        <span className="text-[10px]">{slot.end}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>

          <div className="mt-6 flex gap-3">
            <button onClick={() => setStep(5)} className={btnS}><span className="flex items-center gap-1"><ChevronLeft size={16} /> Wstecz</span></button>
            <button onClick={() => setStep(7)} className={btnP} disabled={!allTilesAssigned}>Dalej: Generuj</button>
          </div>
        </div>
      )}

      {/* ═══ KROK 7: GENERUJ ═══ */}
      {step === 7 && (
        <div className={`rounded-2xl border p-6 ${card}`}>
          <h2 className="text-xl font-bold mb-4">Generuj sezon</h2>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 mb-6">
            {leagues.map((lg, idx) => {
              const c = tpl(lg.id);
              return (
                <div key={lg.id} className={`rounded-xl border p-4 text-center ${darkMode ? "border-white/10" : "border-gray-200"}`}>
                  <div className="font-bold">{lg.name}</div>
                  <div className={`text-2xl font-black mt-1 ${leagueTextColors[idx]}`}>{c} drużyn</div>
                  <div className={`text-sm ${muted}`}>{roundsPerRunda(c)} kol/runda × 2 = {roundsForTeams(c)} kol. • {roundsForTeams(c) * matchesPerRound(lg.id)} meczów</div>
                </div>
              );
            })}
          </div>

          <div className={`rounded-xl border p-4 mb-6 text-sm ${darkMode ? "border-white/10" : "border-gray-200"}`}>
            <div className="grid grid-cols-2 gap-2">
              <div><span className={muted}>Terminów kolejki:</span> <strong>{matchWeekends.length}</strong></div>
              <div><span className={muted}>Mecz:</span> <strong>{matchDuration} min + {breakBetween} min</strong></div>
            </div>
            {activeTeamRuleCount > 0 && (
              <div className={`mt-3 pt-3 border-t ${darkMode ? "border-white/10" : "border-gray-200"}`}>
                <div className="font-semibold mb-2">Aktywne ograniczenia druzyn</div>
                <div className="flex flex-wrap gap-2">
                  {assignedTeamsByLeague.flatMap((league) =>
                    league.teams
                      .filter((team) => (teamDayRules[team.id] || "any") !== "any")
                      .map((team) => (
                        <span
                          key={team.id}
                          className={`px-2.5 py-1 rounded-lg text-xs ${
                            darkMode ? "bg-yellow-500/10 text-yellow-300" : "bg-yellow-100 text-yellow-800"
                          }`}
                        >
                          {team.name}: {TEAM_DAY_RULE_LABELS[teamDayRules[team.id]]}
                        </span>
                      ))
                  )}
                </div>
              </div>
            )}
          </div>

          <div className={`rounded-xl border p-4 mb-6 ${darkMode ? "border-cyan-500/20 bg-cyan-500/5" : "border-cyan-200 bg-cyan-50/70"}`}>
            <div className="flex items-start justify-between gap-3 mb-3">
              <div>
                <h3 className="font-semibold">Dodatkowe wytyczne do terminarza</h3>
                <p className={`text-sm mt-1 ${muted}`}>
                  Wpisuj uwagi po ludzku. Kazda linia to osobna wskazowka dla generatora.
                </p>
              </div>
              <span className={`text-xs px-2 py-1 rounded-full ${parsedScheduleGuidelines.rules.length > 0 ? darkMode ? "bg-cyan-500/15 text-cyan-300" : "bg-cyan-100 text-cyan-800" : darkMode ? "bg-white/5 text-gray-400" : "bg-white text-gray-500 border border-gray-200"}`}>
                Rozpoznane: {parsedScheduleGuidelines.rules.length}
              </span>
            </div>

            <textarea
              value={scheduleGuidelinesNotes}
              onChange={(e) => setScheduleGuidelinesNotes(e.target.value)}
              rows={5}
              placeholder={"Przyklady:\nFC Faworyt w pierwszej kolejce moze grac tylko w niedziele\nStarszaki nie moga grac z Rebeliantami w drugiej kolejce\nChaos Team jesli ma grac w niedziele to jak najpozniejsza godzina"}
              className={`w-full px-4 py-3 rounded-2xl border text-sm outline-none resize-y ${
                darkMode ? "bg-white/5 border-white/10 text-white placeholder:text-gray-500" : "bg-white border-gray-300 text-gray-900 placeholder:text-gray-400"
              }`}
            />

            {parsedScheduleGuidelineLabels.length > 0 && (
              <div className="mt-3 flex flex-wrap gap-2">
                {parsedScheduleGuidelineLabels.map((label, index) => (
                  <span
                    key={`${label}-${index}`}
                    className={`px-2.5 py-1 rounded-lg text-xs ${
                      darkMode ? "bg-cyan-500/10 text-cyan-300" : "bg-cyan-100 text-cyan-800"
                    }`}
                  >
                    {label}
                  </span>
                ))}
              </div>
            )}

            {parsedScheduleGuidelineRounds.length > 0 && (
              <div className={`mt-3 text-xs ${muted}`}>
                Dotyczy kolejek: {parsedScheduleGuidelineRounds.join(", ")}
              </div>
            )}

            {parsedScheduleGuidelines.warnings.length > 0 && (
              <div className={`mt-3 rounded-xl border p-3 text-xs ${darkMode ? "border-yellow-500/20 bg-yellow-500/10 text-yellow-200" : "border-yellow-200 bg-yellow-50 text-yellow-900"}`}>
                <div className="font-semibold mb-2">Tego jeszcze nie rozpoznalem:</div>
                <div className="space-y-1">
                  {parsedScheduleGuidelines.warnings.map((warning, index) => (
                    <div key={`${warning}-${index}`}>{warning}</div>
                  ))}
                </div>
              </div>
            )}
          </div>

          {genLog.length > 0 && (
            <div className={`rounded-xl border p-3 mb-4 font-mono text-xs max-h-40 overflow-y-auto ${darkMode ? "border-white/10 bg-black/30" : "border-gray-200 bg-gray-50"}`}>
              {genLog.map((l, i) => <div key={i} className={l.startsWith("BŁĄD") ? "text-red-400" : muted}>{l}</div>)}
            </div>
          )}

          <p className={`text-sm mb-3 ${muted}`}>Generowanie tworzy podgląd. Zapiszesz go w ostatnim kroku.</p>
          <button onClick={generateSeason} disabled={generating}
            className="px-8 py-4 rounded-2xl bg-gradient-to-r from-yellow-500 to-orange-500 text-black font-black text-lg hover:from-yellow-400 hover:to-orange-400 transition-all disabled:opacity-40 flex items-center gap-3">
            {generating ? <><Loader2 size={24} className="animate-spin" /> Generowanie...</> : <><Sparkles size={24} /> {editSeasonId ? "REGENERUJ SEZON" : "GENERUJ SEZON"}</>}
          </button>

          <div className="mt-4">
            <button onClick={() => setStep(6)} className={btnS}><span className="flex items-center gap-1"><ChevronLeft size={16} /> Wstecz</span></button>
          </div>
        </div>
      )}

      {/* ═══ KROK 8: PODGLĄD ═══ */}
      {step === 8 && (
        <div className={`rounded-2xl border p-6 ${card}`}>
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-xl font-bold">Podgląd terminarza</h2>
            <div className="flex flex-wrap gap-2">
              {leagues.map(lg => (
                <button key={lg.id} onClick={() => { setPreviewLeague(lg.id); setSelectedSwapMatch(null); }}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold ${previewLeague===lg.id ? "bg-yellow-500 text-black" : darkMode ? "bg-white/5 text-gray-400" : "bg-gray-100 text-gray-600"}`}>{lg.name}</button>
              ))}
              <button onClick={regeneratePreviewLeagueSchedule} disabled={regeneratingPreviewLeague || !previewLeague}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 ${
                  darkMode ? "bg-cyan-500/15 text-cyan-300 hover:bg-cyan-500/25 disabled:opacity-40" : "bg-cyan-100 text-cyan-800 hover:bg-cyan-200 disabled:opacity-40"
                }`}>
                {regeneratingPreviewLeague ? <Loader2 size={13} className="animate-spin" /> : <RefreshCw size={13} />}
                Generuj ponownie tę ligę
              </button>
            </div>
          </div>

          <p className={`text-xs mb-4 ${muted}`}>
            Możesz przetasować tylko wybraną ligę. Daty i godziny kolejek zostają na swoich miejscach, zmieniają się wyłącznie pary meczowe tej ligi.
          </p>

          {Object.keys(grouped).length === 0 ? <p className={muted}>Brak meczów.</p> : (
            <div className="space-y-4 max-h-[600px] overflow-y-auto">
              {Object.entries(grouped).map(([round, matches]) => {
                const roundNumber = parseInt(round, 10);
                const roundMeta = getLeagueRoundMeta(roundNumber, previewLeague);

                return (
                <div key={round} className={`rounded-xl border ${darkMode ? "border-white/10" : "border-gray-200"}`}>
                  <div className={`px-4 py-2 font-semibold text-sm ${darkMode ? "bg-white/5" : "bg-gray-50"} rounded-t-xl flex justify-between`}>
                    <span>{roundMeta.stage} Kolejka {roundMeta.stageRound}</span>
                    <span className={muted}>{matches[0]?.match_date || "—"}</span>
                  </div>
                  <div className={`divide-y ${darkMode ? "divide-white/5" : "divide-gray-100"}`}>
                    {matches.map(m => {
                      const isSelected = selectedSwapMatch === m.id;
                      return (
                        <button key={m.id} onClick={() => handleMatchClick(m.id)}
                          className={`w-full px-4 py-2.5 flex items-center gap-2 text-sm text-left transition-all ${
                            isSelected
                              ? darkMode ? "bg-blue-500/20 ring-1 ring-blue-500/50" : "bg-blue-100 ring-1 ring-blue-300"
                              : selectedSwapMatch
                                ? darkMode ? "hover:bg-yellow-500/10 cursor-pointer" : "hover:bg-yellow-50 cursor-pointer"
                                : darkMode ? "hover:bg-white/5 cursor-pointer" : "hover:bg-gray-50 cursor-pointer"
                          }`}>
                          <div className="flex-1 flex items-center gap-2 min-w-0">
                            <span className="font-medium text-right w-28 truncate">{teamNames.get(m.home_team_id)}</span>
                            <span className={`text-xs ${muted}`}>vs</span>
                            <span className="font-medium w-28 truncate">{teamNames.get(m.away_team_id)}</span>
                          </div>
                          <span className={`text-xs ${muted}`}>{m.match_date || "—"}</span>
                          <span className={`text-xs ${muted}`}>{(m.match_time || "—").slice(0, 5)}</span>
                          {isSelected && <span className="text-xs font-bold text-blue-400">Wybrany</span>}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )})}
            </div>
          )}

          <div className="mt-6 flex gap-3">
            <button onClick={() => setStep(9)} className={btnP}>Dalej: Zapisz lub opublikuj</button>
          </div>
        </div>
      )}

      {/* ═══ KROK 9: PUBLIKACJA ═══ */}
      {step === 9 && (
        <div className={`rounded-2xl border p-6 ${card}`}>
          <h2 className="text-xl font-bold mb-4">Zapisz lub opublikuj sezon</h2>
          <div className={`rounded-xl border p-6 text-center mb-6 ${darkMode ? "border-white/10" : "border-gray-200"}`}>
            <div className="text-4xl mb-3">🏆</div>
            <h3 className="text-lg font-bold mb-2">{seasonForm.name || `Sezon ${seasonForm.year}`}</h3>
            <div className={`text-sm space-y-1 ${muted}`}>
              {leagues.map(l => <p key={l.id}>{l.name}: {tpl(l.id)} drużyn, {roundsPerRunda(tpl(l.id))} kol/runda × 2 = {roundsForTeams(tpl(l.id))} kol.</p>)}
              <p className="mt-2">{matchWeekends[0] || "—"} → {matchWeekends.length ? addDaysToDateStr(matchWeekends[matchWeekends.length-1], 2) : "—"}</p>
            </div>
          </div>
          <div className={`rounded-xl border p-4 mb-6 ${darkMode ? "border-yellow-500/20 bg-yellow-500/5" : "border-yellow-200 bg-yellow-50"}`}>
            <p className={`text-sm ${darkMode ? "text-yellow-300" : "text-yellow-800"}`}>
              {editSeasonId && "Zapis lub publikacja zastąpi dotychczasowe kadry i terminarz. "}
              Publikacja ustawi sezon jako <strong>aktywny i bieżący</strong>. Zapis jako planowany pozostawi bieżący sezon bez zmian.
            </p>
          </div>
          <div className="flex flex-wrap gap-3">
            <button onClick={() => setStep(8)} disabled={publishing} className={btnS}><span className="flex items-center gap-1"><ChevronLeft size={16} /> Podgląd</span></button>
            <button onClick={() => publish(false)} disabled={publishing} className={btnS}>Zapisz jako planowany</button>
            <button onClick={() => publish(true)} disabled={publishing}
              className="px-8 py-4 rounded-2xl bg-gradient-to-r from-green-500 to-emerald-500 text-white font-black text-lg hover:from-green-400 hover:to-emerald-400 disabled:opacity-40 flex items-center gap-3">
              {publishing ? <><Loader2 size={24} className="animate-spin" /> Zapisywanie...</> : <><Rocket size={24} /> PUBLIKUJ SEZON</>}
            </button>
          </div>
        </div>
      )}

      {/* ═══ FLOATING TOASTS ═══ */}
      {toasts.length > 0 && (
        <div className="fixed bottom-6 right-6 z-50 space-y-2 pointer-events-none" style={{ maxWidth: 360 }}>
          {toasts.map(t => (
            <div key={t.id}
              className={`pointer-events-auto flex items-center gap-2 px-4 py-3 rounded-xl shadow-lg text-sm font-medium transition-all duration-500 ${
                t.fading ? "opacity-0 translate-x-8" : "opacity-100 translate-x-0"
              } ${
                t.type === "success" ? "bg-green-500 text-white"
                  : t.type === "error" ? "bg-red-500 text-white"
                    : "bg-blue-500 text-white"
              }`}
            >
              <span className="flex-1">{t.message}</span>
              <button onClick={() => setToasts(prev => prev.filter(x => x.id !== t.id))} className="opacity-60 hover:opacity-100">
                <X size={14} />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
