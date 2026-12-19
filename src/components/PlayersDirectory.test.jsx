import React from 'react';
import { createRoot } from 'react-dom/client';
import { act, Simulate } from 'react-dom/test-utils';
import PlayersDirectory from './PlayersDirectory';
import { fetchPlayersDirectory } from '../services/supabaseQueries';
jest.mock('../services/supabaseQueries', () => ({ fetchPlayersDirectory: jest.fn(), DIRECTORY_PAGE_SIZE: 24 }));

let host, root, openPlayer;
const result = { count: 25, rows: [{ id: 'one', name: 'Jan Test', currentSeason: 2021, currentTeam: 'Gold Dent', isRegistered: false, isActive: true, totals: { appearances: 12, partialAppearances: true, goals: 25, assists: 0, yellowCards: 1, redCards: 0 } }] };
const flush = () => act(async () => { jest.advanceTimersByTime(310); });

beforeEach(async () => {
  jest.useFakeTimers();
  global.IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  openPlayer = jest.fn();
  fetchPlayersDirectory.mockReset().mockResolvedValue(result);
  await act(async () => root.render(<PlayersDirectory season={2026} openPlayer={openPlayer} displayTeamName={name => name} />));
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  jest.useRealTimers();
});

test('labels historical rosters, opens player, and resets pagination when scope changes', async () => {
  await flush();
  expect(host.textContent).toContain('Ostatnio · Gold Dent · 2021');
  expect(host.textContent).toContain('≥12');
  await act(async () => host.querySelector('button.player-directory__row').click());
  expect(openPlayer).toHaveBeenCalledWith('one');
  await act(async () => host.querySelector('[aria-label="Następna strona"]').click());
  await flush();
  expect(fetchPlayersDirectory).toHaveBeenLastCalledWith(expect.objectContaining({ page: 1 }));
  await act(async () => Simulate.change(host.querySelector('[aria-label="Zakres zawodników"]'), { target: { value: 'registered' } }));
  await flush();
  expect(fetchPlayersDirectory).toHaveBeenLastCalledWith(expect.objectContaining({ page: 0, scope: 'registered', season: 2026 }));
});

test('an old response cannot replace a newer search', async () => {
  let resolveFirst;
  fetchPlayersDirectory.mockReturnValueOnce(new Promise(resolve => { resolveFirst = resolve; }));
  await flush();
  fetchPlayersDirectory.mockResolvedValueOnce({ count: 0, rows: [] });
  await act(async () => Simulate.change(host.querySelector('input'), { target: { value: 'xyz' } }));
  await flush();
  await act(async () => resolveFirst(result));
  expect(host.textContent).toContain('Brak wyników');
  expect(host.textContent).not.toContain('Jan Test');
});
