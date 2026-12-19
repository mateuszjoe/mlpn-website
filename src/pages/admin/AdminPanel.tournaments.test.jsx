import React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import AdminPanel from './AdminPanel';
import { useAuth } from '../../contexts/AuthContext';

jest.mock('../../contexts/AuthContext', () => ({ useAuth: jest.fn() }));
jest.mock('../../lib/supabase', () => ({ publicSupabase: {}, supabase: {} }));
jest.mock('../../services/supabaseQueries', () => ({}));
jest.mock('../../components/TournamentLiveCenter', () => ({ __esModule: true,
  default: ({ adminPanel }) => adminPanel ? 'Prowadzenie turnieju' : 'Widok kibica' }));

test('a direct tournament link survives sign-in and checks staff privileges before showing the console', async () => {
  global.IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div');
  const root = createRoot(host);
  const redirect = jest.fn();
  const render = async auth => {
    useAuth.mockReturnValue({ user: null, isAdmin: false, loading: false, hasAdminAccess: false, canAny: () => false, ...auth });
    await act(async () => root.render(<AdminPanel activeSection="tournaments" setActiveSection={redirect} />));
  };
  try {
    await render({});
    expect(redirect).not.toHaveBeenCalled();
    const user = { id: 'organizer' };
    await render({ user, loading: true });
    expect(redirect).not.toHaveBeenCalled();
    await render({ user, isAdmin: true, hasAdminAccess: true });
    expect(redirect).not.toHaveBeenCalled();
    expect(host.textContent).toContain('Prowadzenie turnieju');
    for (const grant of ['results.enter', 'results.edit', 'rosters.edit', 'schedule.edit', 'players.create']) {
      await render({ user, hasAdminAccess: true, canAny: keys => keys.includes(grant) });
      expect(host.textContent).toContain('Prowadzenie turnieju');
      expect(redirect).not.toHaveBeenCalled();
    }
    await render({ user, hasAdminAccess: true, canAny: keys => keys.includes('news.edit') });
    expect(redirect).toHaveBeenCalledWith('dashboard');
    expect(host.textContent).not.toContain('Prowadzenie turnieju');
    expect(host.textContent).not.toContain('Turnieje');
  } finally { await act(async () => root.unmount()); }
});
