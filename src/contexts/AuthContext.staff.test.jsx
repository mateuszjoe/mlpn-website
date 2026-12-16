import React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import { AuthProvider, useAuth } from './AuthContext';
import { supabase } from '../lib/supabase';

jest.mock('../lib/readOnlyPreview', () => ({ IS_REVIEW_PREVIEW: false }));
jest.mock('../lib/supabase', () => ({ supabase: {
  auth: {
    getSession: jest.fn(), exchangeCodeForSession: jest.fn(),
    onAuthStateChange: jest.fn(), signOut: jest.fn(),
  },
  from: jest.fn(),
} }));

let root, current;
const staff = { data: { session: { user: { id: 'staff' } } } };
function Consumer() { current = useAuth(); return null; }
const render = () => act(async () => root.render(
  <React.StrictMode><AuthProvider><Consumer /></AuthProvider></React.StrictMode>
));

beforeEach(() => {
  global.IS_REACT_ACT_ENVIRONMENT = true;
  root = createRoot(document.createElement('div'));
  supabase.auth.getSession.mockResolvedValue(staff);
  supabase.auth.exchangeCodeForSession.mockResolvedValue(staff);
  supabase.auth.onAuthStateChange.mockReturnValue({ data: { subscription: { unsubscribe: jest.fn() } } });
  supabase.auth.signOut.mockResolvedValue({ error: null });
  const query = { select: () => query, eq: () => query,
    maybeSingle: async () => ({ data: { id: 'staff', role: 'admin' } }) };
  supabase.from.mockReturnValue(query);
});
afterEach(async () => {
  await act(async () => root.unmount());
  window.history.replaceState({}, '', '/');
  localStorage.clear();
  sessionStorage.clear();
  jest.restoreAllMocks();
});

test.each(['/auth/staff-callback', '/auth/staff-callback/'])('exchanges the code once at %s', async path => {
  window.history.replaceState({}, '', path + '?code=single-use');
  await render();
  expect(supabase.auth.exchangeCodeForSession).toHaveBeenCalledTimes(1);
  expect(supabase.auth.exchangeCodeForSession).toHaveBeenCalledWith('single-use');
  expect(window.location.pathname).toBe('/');
  expect(window.location.search).toBe('');
  expect(current.hasAdminAccess).toBe(true);
});

test.each(['/auth/callback', '/auth/callback/'])('leaves member login at %s alone', async path => {
  window.history.replaceState({}, '', path + '?code=member');
  await render();
  expect(supabase.auth.exchangeCodeForSession).not.toHaveBeenCalled();
  expect(window.location.search).toBe('?code=member');
});

test.each([true, false])('staff logout only clears staff credentials (offline %s)', async offline => {
  await render();
  const keep = ['mlpn-preview:member-auth', 'mlpn-preview:member-auth-code-verifier', 'sb-other-auth-token'];
  const remove = ['mlpn-auth', 'mlpn-auth-code-verifier', 'mlpn-auth-user', 'mlpn:post-login-route'];
  for (const storage of [localStorage, sessionStorage]) {
    [...keep, ...remove].forEach(key => storage.setItem(key, 'saved'));
  }
  if (offline) {
    jest.spyOn(console, 'error').mockImplementation(() => {});
    supabase.auth.signOut.mockRejectedValueOnce(new Error('offline'));
  }
  await act(async () => current.signOut());
  expect(supabase.auth.signOut).toHaveBeenCalledWith({ scope: 'local' });
  expect(current.user).toBeNull();
  expect(current.profile).toBeNull();
  expect(current.hasAdminAccess).toBe(false);
  for (const storage of [localStorage, sessionStorage]) {
    keep.forEach(key => expect(storage.getItem(key)).toBe('saved'));
    remove.forEach(key => expect(storage.getItem(key)).toBeNull());
  }
});
