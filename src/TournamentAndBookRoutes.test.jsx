import { buildRouteUrl, parseBrowserRoute } from './App';
import { BOOK_PREVIEW_SLUG, BOOK_PREVIEW_SECTION, BOOK_PUBLIC_SECTION } from './lib/bookPreview';
import {
  TOURNAMENT_PREVIEW_CONTEXT, TOURNAMENT_PREVIEW_SLUG, TOURNAMENT_PUBLIC_CONTEXT,
  syncTournamentManifest, tournamentBasePath,
} from './lib/tournamentPreview';
import { tournamentUrl } from './lib/tournamentNotifications';

jest.mock('./lib/supabase', () => ({ publicSupabase: {}, supabase: {} }));
jest.mock('./services/supabaseQueries', () => ({}));

const originalPublicUrl = process.env.PUBLIC_URL;
beforeEach(() => { process.env.PUBLIC_URL = ''; });
afterEach(() => {
  syncTournamentManifest(null);
  document.head.querySelectorAll('link[rel="manifest"]').forEach(link => link.remove());
  window.history.replaceState({}, '', '/');
  if (originalPublicUrl === undefined) delete process.env.PUBLIC_URL;
  else process.env.PUBLIC_URL = originalPublicUrl;
});

function visit(path) {
  window.history.replaceState({}, '', path);
  return parseBrowserRoute();
}

test('the tournament console stays in the admin panel after a page refresh', () => {
  const state = visit('/admin/turnieje/?sezon=2026');
  expect(state).toMatchObject({ activeContext: 'admin', activeSection: 'tournaments' });
  expect(buildRouteUrl({ ...state, currentSeason: state.season })).toBe('/admin/turnieje?sezon=2026');
});

test('a shared match with no query uses only metadata for the matching id', () => {
  const entry = document.createElement('meta');
  entry.name = 'mlpn-match-season';
  entry.dataset.matchId = 'm1';
  entry.content = '2021';
  document.head.appendChild(entry);
  try {
    expect(visit('/mecz/m1/').season).toBe(2021);
    expect(visit('/mecz/m1?sezon=2026').season).toBe(2026);
    expect(visit('/mecz/m2/').season).toBeFalsy();
  } finally { entry.remove(); }
});

test.each([
  ['turnieje', TOURNAMENT_PUBLIC_CONTEXT],
  [TOURNAMENT_PREVIEW_SLUG, TOURNAMENT_PREVIEW_CONTEXT],
])('round-trips the %s catalogue, archive, tabs and profiles without switching scopes', (slug, context) => {
  for (const section of ['home', 'archiwum', 'halinow-2026', 'halinow-2026/grupy', 'halinow-2026/organizator',
    'halinowcup2025/mecz/m-1', 'halinowcup2025/druzyna/team_1', 'halinowcup2025/zawodnik/player-1']) {
    const path = '/' + slug + (section === 'home' ? '' : '/' + section);
    const state = visit(path + '/?sezon=2026');
    expect(state).toMatchObject({ activeContext: context, activeSection: section, season: 2026 });
    expect(buildRouteUrl({ ...state, currentSeason: state.season })).toBe(path + '?sezon=2026');
  }
  const qrUrl = tournamentUrl({ slug: 'halinow-2026' }, tournamentBasePath(context), 'https://mlpn.pl');
  expect(qrUrl).toBe('https://mlpn.pl/' + slug + '/halinow-2026');
});

test.each([
  ['ksiega-mlpn', BOOK_PUBLIC_SECTION],
  [BOOK_PREVIEW_SLUG, BOOK_PREVIEW_SECTION],
])('round-trips the %s book address', (slug, section) => {
  const state = visit('/' + slug + '/');
  expect(state).toMatchObject({ activeContext: 'home', activeSection: section });
  expect(buildRouteUrl(state)).toBe('/' + slug);
});

test('only public addresses are hash aliases and private slugs stay out of shared player links', () => {
  expect(visit('/#/turnieje/archiwum').activeSection).toBe('archiwum');
  expect(visit('/#/ksiega-mlpn').activeSection).toBe(BOOK_PUBLIC_SECTION);
  for (const slug of [TOURNAMENT_PREVIEW_SLUG, BOOK_PREVIEW_SLUG]) {
    expect(visit('/#/' + slug)).toMatchObject({ activeContext: 'home', activeSection: 'home' });
    expect(buildRouteUrl({ ...visit('/' + slug), selectedPlayerId: 'player-1' })).toBe('/zawodnik/player-1');
  }
});

test('isolated project paths preserve their prefix in links, QR codes and manifest transitions', () => {
  process.env.PUBLIC_URL = '/mlpn-preview';
  document.head.innerHTML = '<link rel="manifest" href="/mlpn-preview/manifest.json">';
  const manifest = document.head.querySelector('link[rel="manifest"]');
  for (const slug of ['turnieje', TOURNAMENT_PREVIEW_SLUG, 'turnieje']) {
    const base = '/mlpn-preview/' + slug;
    const route = visit(base + '/halinow-2026/grupy');
    expect(buildRouteUrl(route)).toBe(base + '/halinow-2026/grupy');
    expect(tournamentUrl({ slug: 'halinow-2026' }, tournamentBasePath(route.activeContext)))
      .toBe(window.location.origin + base + '/halinow-2026');
    syncTournamentManifest(route.activeContext);
    expect(manifest.getAttribute('href')).toBe(base + '/manifest.webmanifest');
  }
  syncTournamentManifest(null);
  expect(manifest.getAttribute('href')).toBe('/mlpn-preview/manifest.json');
});
