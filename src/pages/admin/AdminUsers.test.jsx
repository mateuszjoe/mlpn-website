import React from 'react';
import { createRoot } from 'react-dom/client';
import { act, Simulate } from 'react-dom/test-utils';
import { createClient } from '@supabase/supabase-js';
import AdminUsers from './AdminUsers';
import AdminConfirmDanger from './components/AdminConfirmDanger';
import { supabase } from '../../lib/supabase';
import { useAuth } from '../../contexts/AuthContext';
import { hasPermission, hasAnyPermission } from '../../lib/adminPermissions';

jest.mock('../../lib/supabase', () => ({ supabase: { from: jest.fn(), auth: { getSession: jest.fn(), signOut: jest.fn() } } }));
jest.mock('../../contexts/AuthContext', () => ({ useAuth: jest.fn() }));
jest.mock('@supabase/supabase-js', () => ({ createClient: jest.fn() }));

const account = (id, name, extra = {}) => ({ id, display_name: name, first_name: '', last_name: '',
  email: id + '@example.test', role: 'viewer', account_status: 'active', permissions: {}, ...extra });
const fixtureUsers = [
  account('member', 'Łukasz Wiśniewski'),
  account('player', 'Zawodnik', { role: 'player' }),
  account('banned-user', 'Użytkownik zbanowany', { account_status: 'banned' }),
  account('admin', 'Administrator główny', { role: 'admin' }),
  account('editor', 'Redaktor ligi', { role: 'editor' }),
  account('duty', 'Dyżurny meczu', { permissions: { results: { enter: true } } }),
  account('suspended-staff', 'Zawieszona obsługa', { account_status: 'suspended', permissions: { schedule: { edit: 'true' } } }),
];
const admin = account('actor', 'Zarządzający', { role: 'admin' });
let host, root, users, query, update, remove;
function actor(profile = admin) {
  useAuth.mockReturnValue({ profile,
    can: key => hasPermission(profile.permissions, key, profile.role),
    canAny: keys => hasAnyPermission(profile.permissions, keys, profile.role) });
}
beforeEach(() => {
  global.IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host);
  users = fixtureUsers.map(user => ({ ...user }));
  actor();
  update = jest.fn(); remove = jest.fn();
  query = {
    select: jest.fn(() => query),
    order: jest.fn(() => query),
    range: jest.fn((start, end) => { query.page = users.slice(start, end + 1); return query; }),
    abortSignal: jest.fn(async () => ({ data: query.page, count: users.length, error: null })),
    update, delete: remove,
  };
  supabase.from.mockReset().mockReturnValue(query);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); jest.restoreAllMocks(); });
const render = async () => act(async () => root.render(<AdminUsers darkMode={false} />));
const tabs = () => [...host.querySelectorAll('[role="tab"]')];
const tab = name => tabs().find(element => element.textContent.startsWith(name));
const rows = () => [...host.querySelectorAll('[data-account-id]')];
const ids = () => rows().map(element => element.getAttribute('data-account-id'));
const click = async element => act(async () => Simulate.click(element));
const change = async (element, value) => act(async () => Simulate.change(element, { target: { value } }));
const newAccountButton = () => [...host.querySelectorAll('button')].find(element => /Now(e|y|a) (konto|użytkownik)/i.test(element.textContent));

test('password verification closes only the temporary session', async () => {
  const auth = { signInWithPassword: jest.fn().mockResolvedValue({ error: null }), signOut: jest.fn() };
  createClient.mockReturnValue({ auth });
  supabase.auth.getSession.mockResolvedValue({ data: { session: { user: admin } } });
  const confirm = jest.fn();
  await act(async () => root.render(<AdminConfirmDanger isOpen onClose={jest.fn()} onConfirm={confirm} />));
  await change(host.querySelector('input[type="password"]'), 'test-password');
  await act(async () => Simulate.submit(host.querySelector('form')));
  expect(auth.signOut).toHaveBeenCalledWith({ scope: 'local' });
  expect(supabase.auth.signOut).not.toHaveBeenCalled();
  expect(confirm).toHaveBeenCalledTimes(1);
});

test.each(['signup', 'edit', 'edit failure'])('account management limits logout to its temporary session on %s', async mode => {
  const auth = {
    signInWithPassword: jest.fn().mockResolvedValue({ error: null }),
    updateUser: jest.fn().mockResolvedValue({ error: null }),
    signUp: jest.fn().mockResolvedValue({ data: { user: { id: 'new' }, session: {} } }),
    signOut: jest.fn(),
  };
  if (mode === 'edit failure') auth.updateUser.mockRejectedValueOnce(new Error('offline'));
  createClient.mockReturnValue({ auth });
  users = [account('member', 'Jan Nowak', { first_name: 'Jan', last_name: 'Nowak' })];
  await render();
  const signup = mode === 'signup';
  await click(signup ? newAccountButton() : host.querySelector('[data-account-id="member"] button[title="Edytuj konto"]'));
  const fields = signup
    ? { email: 'new@example.test', first_name: 'Jan', last_name: 'Nowak', display_name: 'Jan Nowak', password: 'testing', password_confirm: 'testing' }
    : { current_password: 'old-password', new_password: 'testing', new_password_confirm: 'testing' };
  for (const [name, value] of Object.entries(fields)) {
    const input = host.querySelector('input[name="' + name + '"]');
    await act(async () => Simulate.change(input, { target: { name, value } }));
  }
  await act(async () => Simulate.submit(host.querySelector('form')));
  expect(signup ? auth.signUp : auth.updateUser).toHaveBeenCalledTimes(1);
  expect(auth.signOut).toHaveBeenCalledWith({ scope: 'local' });
  expect(supabase.auth.signOut).not.toHaveBeenCalled();
});

test('ordinary users and staff have separate lists and accurate unfiltered counts', async () => {
  await render();
  expect(tabs()).toHaveLength(2);
  expect(tab('Użytkownicy').textContent).toContain('3');
  expect(tab('Obsługa MLPN').textContent).toContain('4');
  expect(tab('Użytkownicy').getAttribute('aria-selected')).toBe('true');
  expect(ids()).toEqual(['member', 'player', 'banned-user']);
  for (const row of rows()) {
    expect(row.textContent).toContain('Użytkownik');
    expect(row.textContent).not.toContain('Własne uprawnienia');
  }
  await click(tab('Obsługa MLPN'));
  expect(ids()).toEqual(['admin', 'editor', 'duty', 'suspended-staff']);
  expect(tab('Obsługa MLPN').getAttribute('aria-selected')).toBe('true');
  expect(host.querySelector('[data-account-id="admin"]').textContent).toContain('Administrator');
  expect(host.querySelector('[data-account-id="editor"]').textContent).toContain('Redaktor');
  expect(host.querySelector('[data-account-id="duty"]').textContent).toContain('Własne uprawnienia');
  expect(host.querySelector('[data-account-id="suspended-staff"]').textContent).toContain('Zawieszone');
  expect(update).not.toHaveBeenCalled(); expect(remove).not.toHaveBeenCalled();
});

test('10,000 accounts across stable batches, including the oldest fan and staff entries', async () => {
  users = Array.from({ length: 9998 }, (_, i) => account('u' + i, 'Kibic ' + i));
  users.push(account('old', 'Łukasz Żółć', { role: 'player', first_name: 'Łukasz', last_name: 'Żółć', account_status: 'suspended' }),
    account('old-duty', 'Organizator', { permissions: { results: { enter: 'true' } } }));
  await render();
  expect(query.range).toHaveBeenCalledTimes(20);
  expect(query.range).toHaveBeenLastCalledWith(9500, 9999);
  expect(query.order).toHaveBeenNthCalledWith(1, 'created_at', { ascending: false });
  expect(query.order).toHaveBeenNthCalledWith(2, 'id', { ascending: true });
  expect(query.select.mock.calls[0][0]).not.toContain('*');
  expect(tab('Użytkownicy').textContent).toContain('(9999)');
  expect(tab('Obsługa MLPN').textContent).toContain('(1)');
  expect(rows()).toHaveLength(50);
  await click(host.querySelector('.mlpn-account-pages button:last-child'));
  expect(ids()[0]).toBe('u50');
  await change(host.querySelector('[aria-label="Strona kont"]'), '200');
  expect(rows()).toHaveLength(49);
  expect(ids().at(-1)).toBe('old');
  await change(host.querySelector('[aria-label="Status kont"]'), 'suspended');
  expect(ids()).toEqual(['old']);
  await change(host.querySelector('[aria-label="Status kont"]'), 'all');
  expect(ids()[0]).toBe('u0');
  await change(host.querySelector('[aria-label="Szukaj konta"]'), 'lukasz zolc');
  expect(ids()).toEqual(['old']);
  await click(host.querySelector('[data-account-id="old"] button[title="Edytuj konto"]'));
  expect(host.querySelector('[name="email"]').value).toBe('old@example.test');
  await change(host.querySelector('[aria-label="Szukaj konta"]'), '');
  await click(tab('Obsługa MLPN'));
  expect(ids()).toEqual(['old-duty']);
  expect(query.range).toHaveBeenCalledTimes(20);
});

test('a failed second page never displays partial results and allows retry', async () => {
  query.abortSignal.mockResolvedValueOnce({ data: users.slice(0, 2), count: users.length })
    .mockRejectedValueOnce(new Error('offline'));
  await render();
  expect(query.range).toHaveBeenLastCalledWith(2,501);
  expect(rows()).toHaveLength(0);
  expect(tab('Użytkownicy').textContent).toBe('Użytkownicy');
  expect(host.textContent).toContain('Nie udało się pobrać pełnej listy kont.');
  await click(host.querySelector('[role="alert"] button'));
  expect(tab('Użytkownicy').textContent).toContain('(3)');
  expect(rows()).toHaveLength(3);
});

test.each(['duplicate', 'short', 'changed', 'unknown'])('refuses incomplete page with %s result', async kind => {
  query.abortSignal.mockResolvedValueOnce({ data: users.slice(0, 2), count: users.length })
    .mockResolvedValueOnce({ data: kind === 'short' ? [] : users.slice(kind === 'duplicate' ? 1 : 2, kind === 'duplicate' ? users.length - 1 : users.length),
      count: kind === 'unknown' ? null : kind === 'changed' ? 8 : users.length });
  await render();
  expect(rows()).toHaveLength(0);
  expect(host.textContent).toContain('Nie udało się pobrać pełnej listy kont.');
});

test('a late response cannot restore the account list after revoking access', async () => {
  let resolve;
  query.abortSignal.mockReturnValueOnce(new Promise(done => { resolve = done; }));
  await render();
  actor(account('visitor', 'Kibic'));
  await render();
  expect(query.abortSignal.mock.calls[0][0].aborted).toBe(true);
  await act(async () => resolve({ data: users, count: users.length }));
  expect(rows()).toHaveLength(0);
  expect(tabs()).toHaveLength(0);
});

test('search ignores Polish accents and status filtering does not change group counts', async () => {
  await render();
  await change(host.querySelector('[aria-label="Szukaj konta"]'), 'lukasz wisniewski');
  expect(ids()).toEqual(['member']);
  expect(tab('Użytkownicy').textContent).toContain('3');
  await change(host.querySelector('[aria-label="Szukaj konta"]'), '');
  await change(host.querySelector('[aria-label="Status kont"]'), 'banned');
  expect(ids()).toEqual(['banned-user']);
  expect(tab('Obsługa MLPN').textContent).toContain('4');
  expect(update).not.toHaveBeenCalled(); expect(remove).not.toHaveBeenCalled();
});

test('searches contact email only inside the selected group and provides an empty result state', async () => {
  await render();
  await change(host.querySelector('[aria-label="Szukaj konta"]'), 'admin@example.test');
  expect(ids()).toEqual([]);
  expect(host.textContent).toMatch(/Brak|Nie znaleziono/);
  await click(tab('Obsługa MLPN'));
  await change(host.querySelector('[aria-label="Szukaj konta"]'), 'admin@example.test');
  expect(ids()).toEqual(['admin']);
  expect(host.querySelector('[data-account-id="member"]')).toBeNull();
  expect(supabase.from.mock.calls.every(([table]) => table === 'profiles')).toBe(true);
  expect(update).not.toHaveBeenCalled(); expect(remove).not.toHaveBeenCalled();
});

test('revoked last staff permission moves an account to ordinary users on the next load', async () => {
  await render();
  await click(tab('Obsługa MLPN'));
  expect(ids()).toContain('duty');
  await act(async () => root.render(null));
  users = users.map(user => user.id === 'duty' ? { ...user, permissions: { results: { enter: false } } } : user);
  await render();
  expect(ids()).toContain('duty');
  expect(tab('Użytkownicy').textContent).toContain('4');
  expect(tab('Obsługa MLPN').textContent).toContain('3');
  expect(update).not.toHaveBeenCalled();
});

test('new account starts without any selected permissions and switching groups closes its draft', async () => {
  await render();
  await click(newAccountButton());
  expect(host.querySelector('form')).not.toBeNull();
  expect([...host.querySelectorAll('form input[type="checkbox"]')].some(input => input.checked)).toBe(false);
  expect(host.querySelector('select[name="access_mode"]')?.value).not.toBe('admin');
  await click(tab('Obsługa MLPN'));
  expect(host.querySelector('form')).toBeNull();
  expect(update).not.toHaveBeenCalled(); expect(remove).not.toHaveBeenCalled();
});

test('an account without account-management permissions cannot fetch or browse accounts', async () => {
  actor(account('ordinary', 'Użytkownik'));
  await render();
  expect(supabase.from).not.toHaveBeenCalled();
  expect(rows()).toHaveLength(0);
  expect(host.textContent).toMatch(/Brak uprawnień|Brak uprawnien/);
  expect(newAccountButton()).toBeUndefined();
});

test('a limited account editor can browse staff but cannot edit or delete administrator accounts', async () => {
  actor(account('limited', 'Edytor kont', { permissions: { users: { edit: true, delete: true } } }));
  await render();
  await click(tab('Obsługa MLPN'));
  for (const id of ['admin', 'editor']) {
    const row = host.querySelector('[data-account-id="' + id + '"]');
    expect(row).not.toBeNull();
    expect(row.querySelector('button[title="Edytuj konto"]')).toBeNull();
    expect(row.querySelector('button[title="Usun konto z panelu"]')).toBeNull();
  }
  expect(host.querySelector('[data-account-id="duty"] button[title="Edytuj konto"]')).not.toBeNull();
  expect(update).not.toHaveBeenCalled(); expect(remove).not.toHaveBeenCalled();
});

test('editing an ordinary player without changes preserves the player role and never writes a viewer downgrade', async () => {
  users = [account('player', 'Jan Nowak', { role: 'player', first_name: 'Jan', last_name: 'Nowak' })];
  await render();
  await click(host.querySelector('[data-account-id="player"] button[title="Edytuj konto"]'));
  expect(host.querySelector('form')).not.toBeNull();
  await act(async () => Simulate.submit(host.querySelector('form'), { preventDefault: jest.fn() }));
  expect(host.querySelector('form')).toBeNull();
  expect(host.textContent).toContain('Konto zostalo zaktualizowane.');
  expect(update).not.toHaveBeenCalled();
  expect(remove).not.toHaveBeenCalled();
  expect(ids()).toEqual(['player']);
  expect(tab('Użytkownicy').getAttribute('aria-selected')).toBe('true');
});
