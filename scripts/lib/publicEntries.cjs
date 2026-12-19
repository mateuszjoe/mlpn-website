// Public entry documents for GitHub Pages. Unknown paths still use the real 404.
const { sections, tournamentPage } = require('../../src/lib/publicPageInfo');

const esc = value => String(value).replace(/[&<>"']/g, c => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[c]);
function pageHtml(html, route, [name, description, season]) {
  const title = esc(route ? name + ' | MLPN Sulejówek' : name);
  const desc = esc(description);
  const url = 'https://mlpn.pl/' + (route ? route.split('/').map(encodeURIComponent).join('/') + '/' : '');
  const extra = [
    '<meta property="og:type" content="website">',
    '<meta property="og:locale" content="pl_PL">',
    '<meta property="og:site_name" content="MLPN Sulejówek">',
    '<meta property="og:url" content="' + esc(url) + '">',
    '<meta property="og:title" content="' + title + '">',
    '<meta property="og:description" content="' + desc + '">',
    '<meta property="og:image" content="https://mlpn.pl/icons/mlpn-512.png">',
  ];
  if (route.endsWith('/organizator')) extra.push('<meta name="robots" content="noindex,nofollow">');
  if (season) extra.push('<meta name="mlpn-match-season" data-match-id="' + esc(route.split('/')[1]) + '" content="' + esc(season) + '">');
  return html.replace(/<title>[^<]*<\/title>/i, () => '<title>' + title + '</title>' + extra.join(''))
    .replace(/<meta\s+name="description"[^>]*>/i, () => '<meta name="description" content="' + desc + '">')
    .replace(/<noscript>\s*<h1>[\s\S]*?<\/noscript>/i, match => route ? '<noscript><h1>' + title + '</h1><p>' + desc + '</p></noscript>' : match);
}

// Database values are data, never directory paths.
function validSegment(value) {
  return typeof value === 'string' && value.trim() === value && value.length > 0 &&
    !/^[.]|[\\/\x00-\x1f<>:"|?*]|[.]$|^(?:aux|prn|nul|con|com\d|lpt\d)(?:\.|$)/i.test(value) &&
    Buffer.byteLength(value) < 240;
}
function profilePages({ teams, players, matches, sponsors }) {
  const pages = new Map();
  function add(type, key, content) {
    if (validSegment(key)) pages.set(type + '/' + key, content);
  }
  for (const team of teams) {
    add('druzyna', team.name, [team.name, team.name + ' w MLPN. Kadra, ostatnie wyniki i historia drużyny.']);
  }
  // The static catalogue needs only the public id. Player records stay in the app.
  for (const row of players) add('zawodnik', row.id, ['Profil zawodnika', 'Historia występów zawodnika, bramki, asysty i kluby w MLPN.']);
  for (const row of matches) {
    const name = [row.home_team_name, row.away_team_name].filter(Boolean).join(' – ') || 'Mecz MLPN';
    const season = Number(row.season_year);
    if (!Number.isInteger(season) || season < 2003) continue;
    add('mecz', row.id, [name + ' · ' + season, 'Szczegóły meczu ' + name + ' w sezonie ' + season + ' MLPN.', season]);
  }
  for (const row of sponsors) {
    const profile = [row.name, row.name + ' – partner Miejskiej Ligi Piłki Nożnej w Sulejówku.'];
    add('sponsor', row.id, profile);
    const marker = '[MLPN_SPONSOR_PROFILE]';
    let slug = row.profile_slug;
    if (!slug && row.description?.startsWith(marker)) {
      try { slug = JSON.parse(row.description.slice(marker.length)).profileSlug; } catch { /* use id */ }
    }
    if (slug) add('sponsor', slug, profile);
  }
  return pages;
}

async function loadPublicPages(url, key) {
  const { createClient } = require('@supabase/supabase-js');
  const db = createClient(url, key, {auth: {persistSession:false, autoRefreshToken:false, detectSessionInUrl:false}});
  async function rows(table, fields) {
    const result = [];
    for (let from = 0; ; from += 1000) {
      let query = db.from(table).select(fields).order('id').range(from, from + 999);
      if (table === 'sponsors') query = query.eq('is_active', true);
      const {data, error} = await query;
      if (error) throw Error('Cannot build public entries for ' + table + ': ' + error.message);
      result.push(...data);
      if (data.length < 1000) return result;
    }
  }
  const [teams, players, matches, sponsors] = await Promise.all([
    rows('teams', 'id,name'), rows('players', 'id'),
    rows('v_matches', 'id,season_year,home_team_name,away_team_name'), rows('sponsors', '*'),
  ]);
  if (!players.length || !teams.length || !matches.length) throw Error('Missing public route catalogue');
  return profilePages({teams, players, matches, sponsors});
}
module.exports = { sections, pageHtml, tournamentPage, profilePages, loadPublicPages };
