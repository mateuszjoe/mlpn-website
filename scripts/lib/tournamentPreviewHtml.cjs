const config = require('../../src/data/tournamentPreviewConfig.json');
const paths = require('../../src/lib/catalogPaths.json');
const { createBookPreviewHtml } = require('./bookPreviewHtml.cjs');
const TABS = ['mecze', 'grupy', 'drabinka', 'statystyki', 'druzyny', 'organizator'];
const safeSegment = value => {
  const segment = String(value ?? '');
  if (!/^[a-z0-9_-]+$/i.test(segment)) throw new Error(`Unsafe tournament preview path segment: ${segment.slice(0, 50)}`);
  return segment;
};

function tournamentRoot({ preview = false, basePath = '' } = {}) {
  if (!/^(?:\/[a-z0-9_-]+)*$/i.test(basePath)) throw new Error('Unsafe tournament base path');
  if (preview && !/^podglad-turniejow-[a-f0-9]{24}$/.test(config.slug)) throw new Error('Unsafe tournament preview directory name');
  return `${basePath}/${safeSegment(preview ? config.slug : paths.tournaments)}/`;
}

function createTournamentHtml(html, options = {}) {
  const root = tournamentRoot(options);
  const template = options.preview ? createBookPreviewHtml(html) : html;
  let manifests = 0;
  const result = template.replace(/<link\b[^>]*>/gi, tag => {
    if (!/\brel\s*=\s*(['"])manifest\1/i.test(tag)) return tag;
    manifests += 1;
    if (!/\bhref\s*=\s*(['"])[^'"]*\1/i.test(tag)) throw new Error('Missing manifest href');
    return tag.replace(/(\bhref\s*=\s*)(['"])[^'"]*\2/i, `$1$2${root}manifest.webmanifest$2`);
  });
  if (manifests !== 1) throw new Error('Expected one public manifest link');
  return result;
}

function createTournamentManifest({ preview = false, basePath = '' } = {}) {
  const root = tournamentRoot({ preview, basePath });
  return {
    id: root,
    name: preview ? 'Turnieje MLPN — podgląd' : 'Turnieje MLPN', short_name: 'Turnieje MLPN', lang: 'pl',
    start_url: root, scope: root, display: 'standalone',
    theme_color: '#163c78', background_color: '#f4f7fb',
    icons: [192, 512].map(size => ({
      src: `${basePath}/icons/mlpn-${size}.png`, sizes: `${size}x${size}`, type: 'image/png', purpose: 'any',
    })),
  };
}

function getTournamentRoutes(tournaments = [], { preview = false } = {}) {
  const root = tournamentRoot({ preview }).slice(1, -1);
  const routes = new Set([root, `${root}/archiwum`]);
  const all = [...config.defaultTournamentSlugs.map(slug => ({ slug })), ...tournaments];
  for (const tournament of all) {
    const base = `${root}/${safeSegment(tournament.slug)}`;
    routes.add(base);
    TABS.forEach(tab => routes.add(`${base}/${tab}`));
    for (const team of tournament.teams || []) {
      routes.add(`${base}/druzyna/${safeSegment(team.id)}`);
      for (const player of team.players || []) routes.add(`${base}/zawodnik/${safeSegment(player.id)}`);
    }
    for (const player of tournament.players || []) routes.add(`${base}/zawodnik/${safeSegment(player.id)}`);
    for (const player of tournament.unassignedPlayers || []) routes.add(`${base}/zawodnik/${safeSegment(player.id)}`);
    for (const match of tournament.matches || []) routes.add(`${base}/mecz/${safeSegment(match.id)}`);
  }
  return [...routes];
}

module.exports = {
  config, createTournamentHtml, createTournamentManifest, getTournamentRoutes,
  createTournamentPreviewHtml: html => createTournamentHtml(html, { preview: true }),
  createTournamentPreviewManifest: () => createTournamentManifest({ preview: true }),
  getTournamentPreviewRoutes: tournaments => getTournamentRoutes(tournaments, { preview: true }),
};
