import React from 'react';
import { createRoot } from 'react-dom/client';
import { act, Simulate } from 'react-dom/test-utils';
import PilotTyper from './PilotTyper';
import { useMember } from '../../contexts/MemberContext';
import { memberClient } from '../../lib/memberAuth';
import { createPilotTyperClient } from '../../lib/pilotTyperClient';

jest.mock('../../contexts/MemberContext', () => ({ useMember: jest.fn() }));
jest.mock('../../lib/memberAuth', () => ({ memberClient: { auth: { getSession: jest.fn(), refreshSession: jest.fn() } } }));
jest.mock('../../lib/pilotTyperClient', () => ({ createPilotTyperClient: jest.fn() }));

let host, root, client;
const fixture = { id: 'm1', home: 'Starszaki', away: 'Rebelianci', open: true, choice: null, kickoffAt: '2099-12-10T17:00:00Z' };
const render = (id = 'a') => {
  useMember.mockReturnValue({ configured: true, user: id ? { id } : null });
  return act(async () => root.render(<PilotTyper apiUrl="http://127.0.0.1:4199" />));
};
const session = (id, token) => ({ data: { session: { user: { id }, access_token: token } } });

beforeEach(() => {
  global.IS_REACT_ACT_ENVIRONMENT = true;
  jest.resetAllMocks();
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  client = { loadTyper: jest.fn().mockResolvedValue({ matches: [fixture] }), saveTyperPick: jest.fn() };
  createPilotTyperClient.mockReturnValue(client);
  memberClient.auth.getSession.mockResolvedValue(session('a', 'session-a'));
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

test('loads and saves with the active member token and shows only a confirmed selection', async () => {
  await render();
  const draw = host.querySelectorAll('article button')[1];
  client.saveTyperPick.mockRejectedValueOnce(new Error('Brak połączenia.'));
  await act(async () => Simulate.click(draw));
  expect(host.querySelector('[role=alert]').textContent).toBe('Brak połączenia.');
  expect(draw.getAttribute('aria-pressed')).toBe('false');
  client.saveTyperPick.mockResolvedValue({ ...fixture, choice: 'X' });
  await act(async () => Simulate.click(draw));
  expect(client.saveTyperPick).toHaveBeenLastCalledWith('session-a', 'm1', 'X');
  expect(draw.getAttribute('aria-pressed')).toBe('true');
});

test('refreshes an expired session once and rejects a different signed-in account before reading', async () => {
  client.loadTyper.mockRejectedValueOnce(Object.assign(new Error('expired'), { status: 401 }));
  memberClient.auth.refreshSession.mockResolvedValue(session('a', 'fresh-a'));
  await render();
  expect(client.loadTyper).toHaveBeenLastCalledWith('fresh-a');
  expect(memberClient.auth.refreshSession).toHaveBeenCalledTimes(1);
  await render('b');
  expect(host.querySelector('[role=alert]').textContent).toMatch(/Zaloguj się/);
  expect(host.querySelector('article')).toBeNull();
  expect(client.loadTyper).toHaveBeenCalledTimes(2);
});

test('leaving the account while its read is pending clears all fixture and selection data', async () => {
  let resolve;
  client.loadTyper.mockImplementationOnce(() => new Promise(done => { resolve = done; }));
  await render();
  await render(null);
  await act(async () => resolve({ matches: [{ ...fixture, choice: '2' }] }));
  expect(host.textContent).toMatch(/Zaloguj się/);
  expect(host.querySelector('article')).toBeNull();
});
