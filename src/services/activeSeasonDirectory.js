import { publicSupabase } from '../lib/supabase';
import { buildActiveSeasonDirectory } from '../lib/activeSeasonSearch';
import { resolvePreferredTeamLogo } from '../lib/teamLogos';

const PAGE_SIZE = 500;
const CACHE_MS = 5 * 60 * 1000;
const directoryCache = new Map();

async function readPages(query) {
  const rows = [];
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await query().order('id').range(from, from + PAGE_SIZE - 1);
    if (error) throw error;
    if (!Array.isArray(data)) throw new Error('Nie udało się pobrać listy zawodników i drużyn.');
    rows.push(...data);
    if (data.length < PAGE_SIZE) return rows;
  }
}

// Keep one team request per season. Only a search needs the player list.
function loadDirectory(season, withPlayers) {
  const year = Number(season);
  if (!Number.isInteger(year) || year < 2003 || year > 2200) {
    return Promise.reject(new Error('Nieprawidłowy aktualny sezon.'));
  }
  let entry = directoryCache.get(year);
  if (!entry || Date.now() - entry.loadedAt >= CACHE_MS) {
    entry = {
      loadedAt: Date.now(),
      teams: readPages(() => publicSupabase.from('season_teams')
        .select('id,team_id,left_round,seasons!inner(year),leagues(code),teams!inner(id,name,abbreviation,logo_url)')
        .eq('seasons.year', year).is('left_round', null)),
    };
    directoryCache.set(year, entry);
  }
  const key = withPlayers ? 'directory' : 'picker';
  if (!entry[key]) {
    const rosters = withPlayers ? readPages(() => publicSupabase.from('team_players')
      .select('id,player_id,team_id,left_date,seasons!inner(year),players!inner(first_name,last_name,display_name)')
      .eq('seasons.year', year).is('left_date', null)) : [];
    entry[key] = Promise.all([entry.teams, rosters]).then(([teams, players]) => {
      const directory = buildActiveSeasonDirectory(year, teams, players);
      return { ...directory, teams: directory.teams.map(team => ({ ...team,
        logoUrl: resolvePreferredTeamLogo(team.name, team.logoUrl) })) };
    }).catch(error => {
      if (directoryCache.get(year) === entry) directoryCache.delete(year);
      throw error;
    });
  }
  return entry[key];
}

export const fetchActiveSeasonDirectory = season => loadDirectory(season, true);
export const fetchActiveSeasonTeams = season => loadDirectory(season, false);
