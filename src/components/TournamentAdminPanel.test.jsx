import React from 'react';
import { createRoot } from 'react-dom/client';
import { act, Simulate } from 'react-dom/test-utils';
import TournamentLiveCenter from './TournamentLiveCenter';
import { useAuth } from '../contexts/AuthContext';
import { loadTournamentDocuments, saveTournamentDocument } from '../services/tournamentRepository';
import { validateManagedTournament } from '../lib/tournamentManagement';
import { halinowCup2026 } from '../data/halinowCup2026';

jest.mock('../contexts/AuthContext', () => ({ useAuth: jest.fn() }));
jest.mock('../services/tournamentRepository', () => ({
  loadTournamentDocuments: jest.fn(), saveTournamentDocument: jest.fn(), TournamentRepositoryError: Error,
}));
jest.mock('../components/TournamentRegistration', () => () => null);
jest.mock('../components/TournamentShareTools', () => () => null);

let host, root, record;
const button = label => [...host.querySelectorAll('button')].find(item => item.textContent.trim() === label);
const click = element => act(async () => Simulate.click(element, { button: 0 }));
const mount = () => act(async () => root.render(<TournamentLiveCenter adminPanel />));

beforeEach(() => {
  jest.resetAllMocks();
  global.IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  useAuth.mockReturnValue({ user: { id: 'organizer' }, isAdmin: true, isAccountActive: true });
  record = { ...validateManagedTournament(halinowCup2026), _revision: 2, status: 'live' };
  loadTournamentDocuments.mockImplementation(async () => [record]);
  saveTournamentDocument.mockImplementation(async (next, revision) => {
    if (revision !== record._revision) throw new Error('Dane turnieju zmieniły się.');
    record = { ...validateManagedTournament(next), _revision: revision + 1 };
    return record;
  });
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  jest.restoreAllMocks();
});

test('the admin desk starts the next game, saves each goal and finishes with the latest revision', async () => {
  await mount();
  expect(host.querySelector('.ta-match-select select').value).toBe('A-1');
  expect(host.querySelector('.ta-links a').getAttribute('href')).toContain('/turnieje/halinow-2026');
  expect(button('Wyróżnienia')).toBeTruthy();
  await click(button('Rozpocznij mecz'));
  expect(record.matches[0]).toMatchObject({ status: 'live', homeScore: 0, awayScore: 0 });
  await click(host.querySelector('button[aria-label^="Dodaj gola"]'));
  expect(record.matches[0]).toMatchObject({ status: 'live', homeScore: 1 });
  await click(button('Zakończ mecz'));
  expect(record.matches[0]).toMatchObject({ status: 'finished', homeScore: 1, awayScore: 0 });
  expect(saveTournamentDocument.mock.calls.map(([, revision]) => revision)).toEqual([2, 3, 4]);
  await click(host.querySelector('.ta-next-game'));
  expect(host.querySelector('.ta-match-select select').value).toBe('A-2');
});

test('stale data cannot overwrite another administrator and a deliberate refresh loads the new state', async () => {
  await mount();
  record = { ...record, _revision: 3, name: 'Zaktualizowany turniej' };
  await act(async () => window.dispatchEvent(new Event('focus')));
  expect(loadTournamentDocuments).toHaveBeenCalledTimes(1);
  await click(button('Rozpocznij mecz'));
  expect(host.textContent).toContain('Dane turnieju zmieniły się.');
  expect(record.matches[0].status).toBe('scheduled');
  jest.spyOn(window, 'confirm').mockReturnValue(true);
  await click(button('Odśwież'));
  expect(host.textContent).toContain('Zaktualizowany turniej');
  await click(button('Rozpocznij mecz'));
  expect(record._revision).toBe(4);
});

test.each([[false, true], [true, false]])('staff without grants and inactive admins cannot edit (%s, %s)', async (isAdmin, isAccountActive) => {
  useAuth.mockReturnValue({ user: { id: 'other' }, isAdmin, isAccountActive });
  await mount();
  expect(host.querySelector('.ta-console')).toBeNull();
  expect(saveTournamentDocument).not.toHaveBeenCalled();
});

test('active scorekeepers inherit only live results for managed tournaments, even after reloading', async () => {
  useAuth.mockReturnValue({ user: { id: 'ref' }, isAdmin: false, isAccountActive: true, can: key => key === 'results.enter' });
  const unrelated = [
    { isImported: true }, { isPartialArchive: true }, { isManaged: false }, { status: 'archived' }, { _revision: 0 },
  ].map((fields, i) => ({ ...record, slug: 'other-' + i, ...fields }));
  loadTournamentDocuments.mockImplementation(async () => [record, ...unrelated]);
  await mount();
  expect([...host.querySelectorAll('.ta-console-tools option')].map(option => option.value)).toEqual([record.slug]);
  expect(host.querySelector('.ta-tabs').textContent).toBe('Mecze');
  expect(host.querySelector('.ta-console-warn')).toBeNull();
  await click(button('Rozpocznij mecz'));
  await click(host.querySelector('[aria-label^="Dodaj gola"]'));
  expect(record.matches[0]).toMatchObject({ status: 'live', homeScore: 1 });
  jest.spyOn(window, 'confirm').mockReturnValue(true);
  await click(button('Odśwież'));
  expect(host.querySelector('.tme-score input').value).toBe('1');
  await click(button('Zakończ mecz'));
  expect(record.matches[0].status).toBe('finished');
  expect(host.querySelector('.tc-editor')).toBeNull();
  expect(saveTournamentDocument.mock.calls.map(([, revision]) => revision)).toEqual([2, 3, 4]);
});

test('results editors can revisit completed managed tournaments without inheriting the admin tools', async () => {
  useAuth.mockReturnValue({ user: { id: 'editor' }, isAccountActive: true, can: key => key === 'results.edit' });
  record = { ...record, status: 'completed', matches: [{ ...record.matches[0], status: 'finished', homeScore: 2, awayScore: 1 }] };
  await mount();
  expect(host.querySelector('.tme-score input').value).toBe('2');
  expect(host.querySelector('.ta-timing,.ta-generators')).toBeNull();
  expect(button('Wyróżnienia')).toBeUndefined();
  expect(button('Ustawienia')).toBeUndefined();
});

test('inactive staff cannot use their season grants', async () => {
  useAuth.mockReturnValue({ user: { id: 'paused' }, isAccountActive: false, can: () => true });
  await mount();
  expect(host.querySelector('.ta-console')).toBeNull();
  expect(saveTournamentDocument).not.toHaveBeenCalled();
});

test('a failed read does not open the editor with fallback fixtures', async () => {
  loadTournamentDocuments.mockRejectedValueOnce(new Error('Brak połączenia.'));
  await mount();
  expect(host.querySelector('.tournament-admin')).toBeNull();
  await click(button('Spróbuj ponownie'));
  expect(button('Rozpocznij mecz')).toBeTruthy();
});
