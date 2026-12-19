import React from 'react';
import { createRoot } from 'react-dom/client';
import { act, Simulate } from 'react-dom/test-utils';
import GamesPage from './GamesPage';
import schedule from '../data/reviewTyperSchedule.json';
import { fetchGamesMatchReports } from '../services/gamesRepository';
import { fetchFantasyCatalog } from '../services/fantasyCatalog';
import { getQuizState, getQuizRanking } from '../services/weeklyQuiz';

jest.mock('../components/games/typerSchedule', () => ({
  ...jest.requireActual('../components/games/typerSchedule'),
  isTyperPreview: () => false,
  isLocalTyperPreview: () => false,
}));
jest.mock('../contexts/MemberContext', () => ({ useMember: () => ({ user: null, configured: true }) }));
jest.mock('../services/weeklyQuiz', () => ({ getQuizState: jest.fn(), getQuizRanking: jest.fn() }));
jest.mock('../services/gamesRepository', () => ({ fetchGamesMatchReports: jest.fn() }));
jest.mock('../services/fantasyCatalog', () => ({ fetchFantasyCatalog: jest.fn() }));

// Use IDs from a published training round so the old public fallback would actually display it.
const matches = schedule.rounds[0].matchIds.map((id, i) => ({
  id, season: 2026, league: '1st', round: 1, date: '2026-04-12', status: 'completed',
  home: `Archiwalni ${i}`, away: `Goście ${i}`, homeGoals: 3, awayGoals: 1,
}));
const originalEnv = process.env;
let host, root;

beforeEach(() => {
  process.env = { ...originalEnv, NODE_ENV: 'production', REACT_APP_REVIEW_PREVIEW: 'false',
    REACT_APP_WEEKLY_QUIZ: 'true', REACT_APP_PILOT_TYPER_URL: '' };
  global.IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  jest.spyOn(window, 'scrollTo').mockImplementation(() => {});
  getQuizState.mockResolvedValue({ now: '2026-12-19T11:00:00Z', startsAt: '2026-12-16T19:00:00Z',
    endsAt: '2027-05-05T18:00:00Z', round: 1, roundEndsAt: '2026-12-23T19:00:00Z', ready: true, attempt: null });
  getQuizRanking.mockResolvedValue({ rows: [], total: 0, me: null });
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  jest.restoreAllMocks();
  process.env = originalEnv;
});

test.each(['typer', 'fantasy'])('public /gry/%s shows the season notice before and after results load', async route => {
  const onNavigate = jest.fn();
  for (const ready of [false, true]) {
    await act(async () => root.render(<GamesPage route={route} matches={matches} dataReady={ready} onNavigate={onNavigate} />));
    expect(host.textContent).toContain('Kolejny sezon wkrótce');
    expect(host.textContent).not.toMatch(/Archiwalni|treningow|Kolejka typera|Ustaw swoją ósemkę|Ładowanie|Zagraj/i);
    expect(host.querySelector('button, input, select')).toBeNull();
    expect(host.querySelector('nav [aria-current="page"]').getAttribute('href')).toBe(`/gry/${route}?sezon=2026`);
  }
  const quiz = host.querySelector('nav a[href="/gry/quiz?sezon=2026"]');
  await act(async () => Simulate.click(quiz, { button: 0 }));
  expect(onNavigate).toHaveBeenCalledWith('quiz');
  expect(fetchGamesMatchReports).not.toHaveBeenCalled();
  expect(fetchFantasyCatalog).not.toHaveBeenCalled();
  expect(getQuizState).not.toHaveBeenCalled();
});

test('only the weekly quiz is playable from the public lobby', async () => {
  function Lobby() {
    const [route, setRoute] = React.useState('home');
    return <GamesPage route={route} onNavigate={setRoute} matches={matches} />;
  }
  await act(async () => root.render(<Lobby />));
  expect(host.textContent).not.toMatch(/treningow/i);
  for (const game of ['typer', 'fantasy']) {
    const card = host.querySelector(`.mlpn-games-item--${game}`);
    expect(card.textContent).toContain('Kolejny sezon wkrótce');
    expect(card.textContent).not.toContain('Zagraj');
  }
  const play = host.querySelector('.mlpn-games-item--quiz a[href="/gry/quiz?sezon=2026"]');
  expect(play.textContent).toContain('Zagraj');
  await act(async () => Simulate.click(play, { button: 0 }));
  expect(host.textContent).toContain('Tydzień 1 z 20');
  expect(host.textContent).not.toContain('Kolejny sezon wkrótce');
  expect(getQuizRanking).toHaveBeenCalledWith(1, 0);
  expect(fetchGamesMatchReports).not.toHaveBeenCalled();
  expect(fetchFantasyCatalog).not.toHaveBeenCalled();
});
