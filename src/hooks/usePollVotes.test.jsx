import React from 'react';
import { act } from 'react-dom/test-utils';
import { createRoot } from 'react-dom/client';
import { useMember } from '../contexts/MemberContext';
import { memberClient } from '../lib/memberAuth';
import { usePollVotes } from './usePollVotes';

jest.mock('../lib/memberAuth', () => ({ memberClient: { rpc: jest.fn() } }));
jest.mock('../contexts/MemberContext', () => ({ useMember: jest.fn() }));
const polls = [
  { id: 'one', optionIds: ['a','b'], status: 'active', votes: [2,3] },
  { id: 'past', optionIds: ['x'], status: 'active', endsAt: '2021-01-01T10:00:00Z' },
];
const open = jest.fn();
let state, root;
function Probe() { state = usePollVotes(polls, open); return null; }
async function login(id) {
  useMember.mockReturnValue({ user: id ? { id } : null, loading: false });
  await act(async () => root.render(<Probe />));
}
beforeEach(() => {
  global.IS_REACT_ACT_ENVIRONMENT = true;
  root = createRoot(document.createElement('div'));
  open.mockClear();
  memberClient.rpc.mockReset().mockResolvedValue({ data: [] });
});
afterEach(async () => { await act(async () => root.unmount()); });

test('an anonymous vote opens login and never changes totals', async () => {
  await login(null);
  await act(async () => { await state.vote('one', 0); });
  expect(open).toHaveBeenCalledTimes(1);
  expect(memberClient.rpc).not.toHaveBeenCalled();
  expect(state.counts.one).toEqual([2,3]);
});
test('restores a choice and accepts only verified counts by option id', async () => {
  memberClient.rpc.mockResolvedValueOnce({ data: [{ poll_id: 'one', option_id: 'a' }] });
  await login('fan');
  expect(state.userVotes.one).toBe(0);
  memberClient.rpc.mockResolvedValueOnce({ data: [{ id: 'b', vote_count: 4 }, { id: 'a', vote_count: 1 }] });
  await act(async () => { expect(await state.vote('one', 1)).toBe(true); });
  expect(memberClient.rpc).toHaveBeenLastCalledWith('mlpn_vote', { p_poll_id: 'one', p_option_id: 'b' });
  expect(state.userVotes.one).toBe(1);
  expect(state.counts.one).toEqual([1,4]);
  memberClient.rpc.mockRejectedValueOnce(new Error('offline'));
  await act(async () => { await state.vote('one', 0); });
  expect(state.error).toBeTruthy();
  expect(state.userVotes.one).toBe(1);
  expect(state.counts.one).toEqual([1,4]);
});
test('blocks late and repeated votes and ignores responses after logout', async () => {
  await login('fan');
  await act(async () => { await state.vote('past', 0); });
  expect(memberClient.rpc).toHaveBeenCalledTimes(1);
  let resolve, result;
  memberClient.rpc.mockReturnValueOnce(new Promise(r => { resolve = r; }));
  await act(async () => { result = state.vote('one', 0); await state.vote('one', 0); });
  expect(memberClient.rpc).toHaveBeenCalledTimes(2);
  await login(null);
  await act(async () => {
    resolve({ data: [{ id: 'a', vote_count: 3 }, { id: 'b', vote_count: 3 }] });
    await result;
  });
  expect(state.userVotes).toEqual({});
  expect(state.counts.one).toEqual([2,3]);
});
