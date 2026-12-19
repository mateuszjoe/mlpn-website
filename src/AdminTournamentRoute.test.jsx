import React from 'react';
import { createRoot } from 'react-dom/client';
import { act, Simulate } from 'react-dom/test-utils';
import App from './App';
import { AuthProvider } from './contexts/AuthContext';
import { useMLPNData } from './hooks/useMLPNData';
import { publicSupabase, supabase } from './lib/supabase';
import { halinowCup2026 } from './data/halinowCup2026';

jest.mock('./hooks/useMLPNData', () => ({ useMLPNData: jest.fn() }));
jest.mock('./contexts/MemberContext', () => ({ useMember: () => ({ user: null }) }));
jest.mock('./services/supabaseQueries', () => ({}));
jest.mock('./lib/supabase', () => ({
  publicSupabase: { from: jest.fn() },
  supabase: {
    auth: { getSession: jest.fn(), onAuthStateChange: jest.fn(), signInWithPassword: jest.fn() },
    from: jest.fn(), rpc: jest.fn(),
  },
}));

const session = { user: { id: 'ref' } };
const season = {
  availableSeasons: [], fixtures: [], matches: [], currentLeagues: [], players: [], playersByTeam: {},
  news: [], polls: [], freeAgents: [], sponsors: [], matchGalleries: [], currentRound: 1,
  totalRoundsByLeague: {}, playedRoundsByLeague: {}, stats: { tableByLeague: {}, teamStats: {} },
  setCurrentSeason: jest.fn(), refreshData: jest.fn(),
};
let host, root;
const click = element => act(async () => Simulate.click(element, { button: 0 }));
const button = name => [...host.querySelectorAll('button')].find(item => item.textContent.trim() === name);
const render = async state => {
  useMLPNData.mockReturnValue({ ...season, ...state });
  await act(async () => root.render(<AuthProvider><App /></AuthProvider>));
};

beforeEach(() => {
  global.IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  jest.spyOn(window, 'scrollTo').mockImplementation(() => {});
  supabase.auth.getSession.mockResolvedValue({ data: { session: null } });
  supabase.auth.onAuthStateChange.mockReturnValue({ data: { subscription: { unsubscribe: jest.fn() } } });
  supabase.auth.signInWithPassword.mockResolvedValue({ data: { session } });
  const profile = { id: session.user.id, role: 'viewer', account_status: 'active', permissions: { results: { enter: true, edit: true } } };
  const query = { select: () => query, eq: () => query, order: () => query, maybeSingle: async () => ({ data: profile }) };
  supabase.from.mockReturnValue(query);
  const record = { slug: halinowCup2026.slug, revision: 3, document: halinowCup2026 };
  const docs = { select: () => docs, order: () => docs, abortSignal: async () => ({ data: [record] }) };
  publicSupabase.from.mockReturnValue(docs);
  supabase.rpc.mockImplementation((name, { p_document, p_expected_revision }) => ({
    abortSignal: async () => ({ data: [{ slug: p_document.slug, document: p_document, revision: p_expected_revision + 1 }] }),
  }));
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  window.history.replaceState({}, '', '/');
  jest.restoreAllMocks();
  jest.clearAllMocks();
});

test('a scorekeeper can log in, keep a draft and save a match while the league fails and recovers', async () => {
  window.history.replaceState({}, '', '/admin/turnieje');
  await render({ loading: true });
  const login = host.querySelector('input[type=email]');
  expect(login).toBeTruthy();
  await act(async () => Simulate.change(login, { target: { value: 'ref@example.invalid' } }));
  await render({ error: 'Błąd sezonu' });
  expect(host.querySelector('input[type=email]')).toBe(login);
  await act(async () => Simulate.change(host.querySelector('input[type=password]'), { target: { value: 'test' } }));
  await act(async () => Simulate.submit(login.form));
  expect(supabase.auth.signInWithPassword).toHaveBeenCalledWith({ email: 'ref@example.invalid', password: 'test' });
  expect(window.location.pathname).toBe('/admin/turnieje');
  expect([...host.querySelectorAll('.ta-tabs button')].map(tab => tab.textContent)).toEqual(['Grupy', 'Mecze']);
  await click(button('Rozpocznij mecz'));
  const goals = host.querySelector('.tme-score input');
  await act(async () => Simulate.change(goals, { target: { value: '2' } }));
  await render({ loading: true });
  await render({ currentSeason: 2026, loadedSeason: 2026 });
  await render({ error: 'Błąd sezonu' });
  expect(host.querySelector('.tme-score input')).toBe(goals);
  expect(goals.value).toBe('2');
  await click(button('Zakończ mecz'));
  expect(supabase.rpc).toHaveBeenLastCalledWith('save_tournament_document', {
    p_expected_revision: 4, p_document: expect.objectContaining({
      matches: expect.arrayContaining([expect.objectContaining({ id: 'A-1', status: 'finished', homeScore: 2 })]),
    }),
  });
  expect(publicSupabase.from).toHaveBeenCalledTimes(1);
});

test('when league data is unavailable the staff menu still leads to tournaments, while league pages show the error', async () => {
  window.history.replaceState({}, '', '/admin');
  supabase.auth.getSession.mockResolvedValue({ data: { session } });
  await render({ error: 'Błąd sezonu' });
  const tournaments = [...host.querySelectorAll('main nav button')].find(item => item.textContent.trim() === 'Turnieje');
  expect(tournaments).toBeTruthy();
  await click(tournaments);
  expect(button('Rozpocznij mecz')).toBeTruthy();
  await act(async () => {
    window.history.replaceState({}, '', '/1-liga/tabela');
    window.dispatchEvent(new PopStateEvent('popstate'));
  });
  expect(host.textContent).toContain('Błąd sezonu');
});
