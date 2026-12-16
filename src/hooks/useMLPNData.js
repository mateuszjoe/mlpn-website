import { enrichStandings } from '../lib/teamResults';
import { useState, useEffect, useRef, useCallback } from 'react';
import { MATCH_DATA_UPDATED_EVENT, MATCH_DATA_UPDATED_STORAGE_KEY } from '../lib/matchDataEvents';
import {
  fetchSeasons,
  fetchSeasonConfig,
  fetchStandings,
  fetchAllMatches,
  fetchLiveMatches,
  fetchTeamsForSeason,
  fetchTopScorers,
  fetchTopAssists,
  fetchTopYellow,
  fetchTopRed,
  fetchNews,
  fetchPolls,
  fetchSponsors,
  fetchActiveTyperConfig,
  fetchFreeAgents,
  fetchSeasonSummary,
  fetchSeasonMatchGalleries,
} from '../services/supabaseQueries';

const LIVE_MATCH_REFRESH_INTERVAL_MS = 12000;
const IDLE_MATCH_REFRESH_INTERVAL_MS = 5 * 60 * 1000;

export function useMLPNData() {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [refreshError, setRefreshError] = useState(null);
  // Sezony
  const [availableSeasons, setAvailableSeasons] = useState([]);
  const [currentSeason, setCurrentSeason] = useState(null);
  const [loadedSeason, setLoadedSeason] = useState(null);
  const [seasonStatus, setSeasonStatus] = useState(null); // 'completed' | 'active' | 'planned' (legacy: 'in_progress')

  // Konfiguracja sezonu
  const [currentRound, setCurrentRound] = useState(1);
  const [playedRounds, setPlayedRounds] = useState(0);
  const [totalRounds, setTotalRounds] = useState(18);
  const [totalRoundsByLeague, setTotalRoundsByLeague] = useState({});
  const [playedRoundsByLeague, setPlayedRoundsByLeague] = useState({});

  // Dane sezonu
  const [standings, setStandings] = useState({ tableByLeague: {}, teamStats: {} });
  const [fixtures, setFixtures] = useState([]);
  const [matches, setMatches] = useState([]);
  const [currentLeagues, setCurrentLeagues] = useState([]);
  const [seasonSummary, setSeasonSummary] = useState(null);
  const [matchGalleries, setMatchGalleries] = useState([]);

  // Statystyki zawodników
  const [topScorers, setTopScorers] = useState([]);
  const [topAssists, setTopAssists] = useState([]);
  const [topYellow, setTopYellow] = useState([]);
  const [topRed, setTopRed] = useState([]);

  // Treści
  const [news, setNews] = useState([]);
  const [polls, setPolls] = useState([]);
  const [freeAgents, setFreeAgents] = useState([]);
  const [sponsors, setSponsors] = useState([]);
  const [typerConfig, setTyperConfig] = useState(null);

  // Cache sezonów
  const cache = useRef({});
  const seasonsRef = useRef([]); // pełne dane sezonów (z polem status)
  const selectedSeasonRef = useRef(null);
  const requestGeneration = useRef(0);
  const readySeasonRef = useRef(null);
  const completedMatchesRef = useRef('');
  const lastMatchData = useRef(null);
  const retryFullSync = useRef(false);
  const matchRefreshRef = useRef(null);
  const [defaultSeason, setDefaultSeason] = useState(null); // sezon z is_current=true
  const [seasonsRefreshTrigger, setSeasonsRefreshTrigger] = useState(0);
  const [refreshTrigger, setRefreshTrigger] = useState(0);
  const [contentRefreshTrigger, setContentRefreshTrigger] = useState(0);

  // Fikcyjni gracze (puste - brak w bazie na razie)
  const [players, setPlayers] = useState([]);
  const [playersByTeam, setPlayersByTeam] = useState({});

  useEffect(() => {
    const reloadSeasons = () => {
      cache.current = {};
      readySeasonRef.current = null;
      requestGeneration.current += 1;
      setSeasonsRefreshTrigger(value => value + 1);
    };
    window.addEventListener('mlpn:seasons-changed', reloadSeasons);
    return () => window.removeEventListener('mlpn:seasons-changed', reloadSeasons);
  }, []);

  // 1. Załaduj listę sezonów przy starcie
  useEffect(() => {
    let cancelled = false;

    async function init() {
      setLoading(true);
      setError(null);
      try {
        const seasons = await fetchSeasons();
        if (cancelled) return;

        const years = seasons.map(s => s.year);
        setAvailableSeasons(years);
        seasonsRef.current = seasons;

        // Znajdź aktualny sezon (is_current=true) lub najnowszy
        const current = seasons.find(s => s.is_current) || seasons[seasons.length - 1];
        if (current) {
          if (current.year === selectedSeasonRef.current) setRefreshTrigger(value => value + 1);
          selectedSeasonRef.current = current.year;
          setCurrentSeason(current.year);
          setSeasonStatus(current.status);
          setDefaultSeason(current.year);
        } else {
          setLoading(false);
        }
      } catch (err) {
        if (!cancelled) {
          console.error('Błąd ładowania sezonów:', err);
          setError('Nie udało się połączyć z bazą danych. Sprawdź połączenie internetowe.');
          setLoading(false);
        }
      }
    }

    init();
    return () => { cancelled = true; };
  }, [seasonsRefreshTrigger]);

  useEffect(() => {
    if (!currentSeason || !currentRound) {
      setTyperConfig(null);
      return;
    }

    let cancelled = false;

    async function loadTyperConfig() {
      try {
        const cfg = await fetchActiveTyperConfig(currentSeason, currentRound);
        if (!cancelled && selectedSeasonRef.current === currentSeason) setTyperConfig(cfg || null);
      } catch (err) {
        if (!cancelled && selectedSeasonRef.current === currentSeason) setTyperConfig(null);
      }
    }

    loadTyperConfig();
    return () => { cancelled = true; };
  }, [currentSeason, currentRound, refreshTrigger]);

  useEffect(() => {
    if (!currentSeason) return undefined;

    let cancelled = false;

    async function refreshMatchGalleries() {
      const generation = requestGeneration.current;
      const isCurrent = () => !cancelled && selectedSeasonRef.current === currentSeason
        && requestGeneration.current === generation;
      try {
        const galleries = await fetchSeasonMatchGalleries(currentSeason);
        if (!isCurrent()) return;
        setMatchGalleries(galleries);
        if (cache.current[currentSeason]) {
          cache.current[currentSeason] = {
            ...cache.current[currentSeason],
            matchGalleries: galleries,
          };
        }
      } catch (err) {
        if (isCurrent()) {
          console.warn('Błąd odświeżania galerii meczowych:', err);
        }
      }
    }

    function handleGalleryRefresh() {
      refreshMatchGalleries();
    }

    window.addEventListener('mlpn:match-galleries-updated', handleGalleryRefresh);
    return () => {
      cancelled = true;
      window.removeEventListener('mlpn:match-galleries-updated', handleGalleryRefresh);
    };
  }, [currentSeason]);

  // 2. Załaduj dane sezonu gdy zmieni się currentSeason
  useEffect(() => {
    if (!currentSeason) return;

    let cancelled = false;
    const generation = ++requestGeneration.current;
    readySeasonRef.current = null;
    const isCurrent = () => !cancelled && requestGeneration.current === generation
      && selectedSeasonRef.current === currentSeason;

    async function loadSeason(year) {
      setLoading(true);
      setError(null);
      setRefreshError(null);

      // Nie keszuj sezonu in_progress — zawsze świeże dane
      const seasonObj = seasonsRef.current.find(s => s.year === year);
      const isInProgress = seasonObj?.status === 'in_progress' || seasonObj?.status === 'active';

      if (!isInProgress && cache.current[year]) {
        const cached = cache.current[year];
        applySeasonData(cached);
        setLoading(false);
        return;
      }

      try {
        const [
          config,
          standingsData,
          matchData,
          leaguesData,
          scorers,
          assists,
          yellow,
          red,
          summary,
          galleries,
        ] = await Promise.all([
          fetchSeasonConfig(year),
          fetchStandings(year),
          fetchAllMatches(year),
          fetchTeamsForSeason(year),
          fetchTopScorers(year),
          fetchTopAssists(year),
          fetchTopYellow(year),
          fetchTopRed(year),
          fetchSeasonSummary(year),
          fetchSeasonMatchGalleries(year),
        ]);

        if (!isCurrent()) return;

        // Oblicz formę na froncie (wg daty, nie kolejki) i nextOpponent
        enrichStandings(standingsData, matchData.fixtures, matchData.matches);

        const seasonData = {
          config,
          standings: standingsData,
          fixtures: matchData.fixtures,
          matches: matchData.matches,
          leagues: leaguesData,
          topScorers: scorers,
          topAssists: assists,
          topYellow: yellow,
          topRed: red,
          seasonSummary: summary,
          matchGalleries: galleries,
        };

        if (!isInProgress) {
          cache.current[year] = seasonData;
        }
        applySeasonData(seasonData);
      } catch (err) {
        if (isCurrent()) {
          console.error(`Błąd ładowania sezonu ${year}:`, err);
          setError(`Nie udało się załadować danych sezonu ${year}.`);
        }
      } finally {
        if (isCurrent()) setLoading(false);
      }
    }

    function applySeasonData(data) {
      readySeasonRef.current = currentSeason;
      setLoadedSeason(currentSeason);
      lastMatchData.current = { fixtures: data.fixtures, matches: data.matches };
      retryFullSync.current = false;
      completedMatchesRef.current = completedMatchesSignature(data.matches);
      setCurrentRound(data.config.currentRound);
      setPlayedRounds(data.config.playedRounds);
      setTotalRounds(data.config.totalRounds);
      setTotalRoundsByLeague(data.config.totalRoundsByLeague || {});
      setPlayedRoundsByLeague(data.config.playedRoundsByLeague || {});
      setStandings(data.standings);
      setFixtures(data.fixtures);
      setMatches(data.matches);
      setCurrentLeagues(data.leagues);
      setTopScorers(data.topScorers);
      setTopAssists(data.topAssists);
      setTopYellow(data.topYellow);
      setTopRed(data.topRed);
      setSeasonSummary(data.seasonSummary);
      setMatchGalleries(data.matchGalleries || []);
    }

    loadSeason(currentSeason);
    return () => {
      cancelled = true;
      if (requestGeneration.current === generation) {
        requestGeneration.current += 1;
        readySeasonRef.current = null;
      }
    };
  }, [currentSeason, refreshTrigger]);

  // 3. Załaduj treści (niezależne od sezonu) - raz
  useEffect(() => {
    let cancelled = false;

    async function loadContent() {
      try {
        const [newsData, pollsData, sponsorData, freeData] = await Promise.all([
          fetchNews(),
          fetchPolls(),
          fetchSponsors(),
          fetchFreeAgents(),
        ]);

        if (cancelled) return;

        setNews(newsData);
        setPolls(pollsData);
        setSponsors(sponsorData);
        setFreeAgents(freeData);
      } catch (err) {
        console.warn('Błąd ładowania treści:', err);
      }
    }

    loadContent();
    return () => { cancelled = true; };
  }, [contentRefreshTrigger]);

  // Stats obiekt kompatybilny z App.js
  const stats = {
    tableByLeague: standings.tableByLeague,
    teamStats: standings.teamStats,
    playerStats: {},
    topScorers,
    topAssists,
    topYellow,
    topRed,
  };

  // Powrót do archiwalnego sezonu korzysta z cache. Zapis danych unieważnia go osobno.
  const handleSeasonChange = useCallback((year) => {
    if (selectedSeasonRef.current === year) return;
    selectedSeasonRef.current = year;
    requestGeneration.current += 1;
    readySeasonRef.current = null;
    setCurrentSeason(year);
    const s = seasonsRef.current.find(x => x.year === year);
    setSeasonStatus(s?.status || null);
  }, []);

  // Odśwież dane (po zmianach w panelu admina)
  const refreshData = useCallback(() => {
    // Zdarzenie zapisu nie zawsze wskazuje sezon, więc unieważnij wszystkie archiwa.
    cache.current = {};
    requestGeneration.current += 1;
    readySeasonRef.current = null;
    setRefreshError(null);
    if (selectedSeasonRef.current) setRefreshTrigger(t => t + 1);
    else setSeasonsRefreshTrigger(t => t + 1);
    setContentRefreshTrigger(t => t + 1);
  }, []);

  const refreshMatchData = useCallback(async (fullSync) => {
    if (!currentSeason || selectedSeasonRef.current !== currentSeason
      || readySeasonRef.current !== currentSeason) return;

    const generation = requestGeneration.current;
    const pending = matchRefreshRef.current;
    const full = fullSync || retryFullSync.current;
    // A full refresh on tab return must take precedence over a stale live poll.
    if (pending?.generation === generation && (pending.full || !full)) return;
    const request = { generation, full };
    matchRefreshRef.current = request;
    const isCurrent = () => matchRefreshRef.current === request && requestGeneration.current === generation
      && selectedSeasonRef.current === currentSeason && readySeasonRef.current === currentSeason;

    try {
      let matchData;
      if (!request.full) {
        const live = await fetchLiveMatches(currentSeason);
        if (!isCurrent()) return;
        matchData = mergeLiveMatches(lastMatchData.current, live);
      }
      if (!matchData) {
        request.full = true;
        matchData = await fetchAllMatches(currentSeason);
      }
      if (!isCurrent()) return;
      const signature = request.full ? completedMatchesSignature(matchData.matches) : completedMatchesRef.current;

      // Reaguj także na zakończenie jednego z kilku meczów, pominięty live i korektę wyniku.
      if (signature !== completedMatchesRef.current) {
        const [config, standingsData, scorers, assists, yellow, red] = await Promise.all([
          fetchSeasonConfig(currentSeason),
          fetchStandings(currentSeason),
          fetchTopScorers(currentSeason),
          fetchTopAssists(currentSeason),
          fetchTopYellow(currentSeason),
          fetchTopRed(currentSeason),
        ]);
        if (!isCurrent()) return;

        enrichStandings(standingsData, matchData.fixtures, matchData.matches);

        setCurrentRound(config.currentRound);
        setPlayedRounds(config.playedRounds);
        setTotalRounds(config.totalRounds);
        setTotalRoundsByLeague(config.totalRoundsByLeague || {});
        setPlayedRoundsByLeague(config.playedRoundsByLeague || {});
        setStandings(standingsData);
        setTopScorers(scorers);
        setTopAssists(assists);
        setTopYellow(yellow);
        setTopRed(red);
      } else {
        setStandings(prev => {
          const tableByLeague = Object.fromEntries(
            Object.entries(prev.tableByLeague).map(([league, rows]) => [
              league, rows.map(row => ({ ...row })),
            ])
          );
          const next = {
            tableByLeague,
            teamStats: Object.fromEntries(Object.values(tableByLeague).flat().map(row => [row.team, row])),
          };
          enrichStandings(next, matchData.fixtures, matchData.matches);
          return next;
        });
      }

      // Publikuj spójny zestaw dopiero po udanym pobraniu wszystkich zależnych danych.
      lastMatchData.current = matchData;
      retryFullSync.current = false;
      setFixtures(matchData.fixtures);
      setMatches(matchData.matches);
      completedMatchesRef.current = signature;
      setRefreshError(null);
    } catch (err) {
      if (isCurrent()) {
        retryFullSync.current = request.full;
        console.warn('Błąd odświeżania danych meczowych:', err);
        setRefreshError('Nie udało się odświeżyć wyników i statystyk. Wyświetlane dane mogą być nieaktualne.');
      }
    } finally {
      if (matchRefreshRef.current === request) matchRefreshRef.current = null;
    }
  }, [currentSeason]);

  useEffect(() => {
    function refreshFromStorage(event) {
      if (event.key === MATCH_DATA_UPDATED_STORAGE_KEY) {
        refreshData();
      }
    }

    window.addEventListener(MATCH_DATA_UPDATED_EVENT, refreshData);
    window.addEventListener('storage', refreshFromStorage);

    return () => {
      window.removeEventListener(MATCH_DATA_UPDATED_EVENT, refreshData);
      window.removeEventListener('storage', refreshFromStorage);
    };
  }, [refreshData]);

  const hasLiveFixtures = fixtures.some(fixture => fixture?.status === 'live');
  useEffect(() => {
    const liveCapableSeason = seasonStatus === 'active' || seasonStatus === 'in_progress';
    if (!currentSeason || !liveCapableSeason) return undefined;

    // Keep this timer independent of score changes so corrections to older games
    // still arrive during a long live match.
    const syncAll = () => { if (document.visibilityState === 'visible') refreshMatchData(true); };
    const syncLive = () => { if (document.visibilityState === 'visible') refreshMatchData(false); };
    const allTimer = window.setInterval(syncAll, IDLE_MATCH_REFRESH_INTERVAL_MS);
    const liveTimer = hasLiveFixtures && window.setInterval(syncLive, LIVE_MATCH_REFRESH_INTERVAL_MS);
    document.addEventListener('visibilitychange', syncAll);

    return () => {
      window.clearInterval(allTimer);
      if (hasLiveFixtures) window.clearInterval(liveTimer);
      document.removeEventListener('visibilitychange', syncAll);
    };
  }, [currentSeason, hasLiveFixtures, refreshMatchData, seasonStatus]);

  return {
    loading,
    error,
    refreshError,
    availableSeasons,
    currentSeason,
    loadedSeason,
    setCurrentSeason: handleSeasonChange,
    seasonStatus,
    currentRound,
    playedRounds,
    totalRounds,
    totalRoundsByLeague,
    playedRoundsByLeague,
    currentLeagues,
    fixtures,
    matches,
    stats,
    players,
    playersByTeam,
    news,
    polls,
    freeAgents,
    sponsors,
    typerConfig,
    seasonSummary,
    matchGalleries,
    defaultSeason,
    refreshData,
  };
}

// A missing live row may have finished, been interrupted or been removed.
// Only a complete snapshot resolves that transition and discovers new fixtures.
function mergeLiveMatches(current, live) {
  const previous = current.fixtures.filter(match => match.status === 'live');
  const byId = new Map(live.map(match => [match.id, match]));
  if (previous.length !== byId.size || previous.some(match => !byId.has(match.id))) return null;
  return {
    fixtures: current.fixtures.map(match => match.status === 'live' ? byId.get(match.id) : match),
    matches: current.matches,
  };
}

function completedMatchesSignature(matches) {
  return JSON.stringify(matches.map(match => [
    match.id, match.status, match.league, match.home, match.away,
    match.homeGoals, match.awayGoals, match.date, match.time, match.round, match.resultConfirmed,
  ]).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))));
}
