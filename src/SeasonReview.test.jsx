import React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import { parseBrowserRoute, HomeDashboardFeatureCard, TeamStatsTable } from './App';
import { syncPageInfo } from './lib/publicPageInfo';

jest.mock('./lib/supabase', () => ({ publicSupabase: {}, supabase: {} }));
jest.mock('./services/supabaseQueries', () => ({}));

let host, root;
beforeEach(() => {
  global.IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  window.history.replaceState({}, '', '/');
});

test('direct links too early for III liga are limited to its first season', () => {
  window.history.replaceState({}, '', '/3-liga/tabela?sezon=2005');
  expect(parseBrowserRoute()).toMatchObject({ activeContext: '3rd', season: 2007, beforeFirstSeason: true });
  window.history.replaceState({}, '', '/1-liga/tabela?sezon=2005');
  expect(parseBrowserRoute()).toMatchObject({ activeContext: '1st', season: 2005 });
});

test('the tab and description follow navigation and restore the original fixture on back', () => {
  const doc = document.implementation.createHTMLDocument('Mecz');
  doc.head.innerHTML += '<meta name="description" content="Pierwszy mecz"><meta property="og:url" content="https://mlpn.pl/turnieje/cup/mecz/A-1/"><meta property="og:title" content="Mecz A"><meta property="og:description" content="Pierwszy mecz">';
  syncPageInfo('3-liga/tabela', {}, doc);
  expect(doc.title).toContain('III Liga – Tabela');
  syncPageInfo('druzyna/Detox', { team: 'Detox' }, doc);
  expect(doc.title).toContain('Detox');
  syncPageInfo('', {}, doc);
  expect(doc.title).toBe('MLPN Sulejówek');
  syncPageInfo('turnieje/cup/mecz/A-1', {}, doc);
  expect(doc.title).toBe('Mecz A');
  expect(doc.querySelector('meta[name=description]').content).toBe('Pierwszy mecz');
});

test('an archived homepage links to its results instead of listing unresolved fixtures', async () => {
  const fixtures = Array.from({ length: 187 }, (_, i) => ({ id: i + 1, season: 2020, status: 'scheduled' }));
  await act(async () => root.render(<HomeDashboardFeatureCard currentSeason={2020} seasonClosed fixtures={fixtures} />));
  expect(host.textContent).not.toContain('187');
  expect(host.querySelector('a').getAttribute('href')).toContain('/harmonogram?sezon=2020');
});

test('team statistics retain the official tie-break in both layouts and keep withdrawals last', async () => {
  const teamRows = [
    { team: 'Alfa', pos: 2, pts: 40, gf: 100 },
    { team: 'Zeta', pos: 1, pts: 40, gf: 85 },
    { team: 'Beta', pos: 3, pts: 43, withdrawn: true },
  ];
  await act(async () => root.render(<TeamStatsTable teamRows={teamRows} openTeam={jest.fn()} />));
  for (const selector of ['.mlpn-team-stats__compact', '.mlpn-team-stats__wide']) {
    const names = [...host.querySelectorAll(selector + ' .e3d-link')].map(link => link.textContent);
    expect(names).toEqual(['Zeta', 'Alfa', 'Beta']);
  }
});
