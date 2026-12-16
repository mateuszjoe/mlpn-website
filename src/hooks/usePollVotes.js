import { useEffect, useRef, useState } from 'react';
import { useMember } from '../contexts/MemberContext';
import { memberClient } from '../lib/memberAuth';
import { IS_REVIEW_PREVIEW } from '../lib/readOnlyPreview';

export const pollClosed = poll => !poll || poll.status !== 'active' || poll.active === false ||
  (poll.endsAt && Date.parse(poll.endsAt) <= Date.now());

export function usePollVotes(polls, openAccount) {
  const { user, loading } = useMember();
  const userId = user?.id;
  const [snapshot, setSnapshot] = useState(null);
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const revision = useRef(0);
  const busy = useRef(false);

  useEffect(() => {
    const current = ++revision.current;
    const valid = () => current === revision.current;
    setError('');
    setSnapshot(null);
    const enabled = !!(polls.length && userId && memberClient && !IS_REVIEW_PREVIEW);
    busy.current = enabled;
    setPending(enabled);
    if (enabled) {
      (async () => {
        try {
          const { data, error: failure } = await memberClient.rpc('mlpn_my_votes');
          if (failure || !Array.isArray(data)) throw new Error();
          if (valid()) setSnapshot({ userId, choices: Object.fromEntries(data.map(v => [v.poll_id, v.option_id])), counts: {} });
        } catch {
          if (valid()) setError('Nie udało się pobrać Twoich głosów. Odśwież stronę.');
        } finally {
          if (valid()) { busy.current = false; setPending(false); }
        }
      })();
    }
    return () => { revision.current += 1; };
  }, [polls, userId]);

  const selected = snapshot && snapshot.userId === userId ? snapshot : null;
  const userVotes = {};
  const counts = {};
  for (const poll of polls) {
    const idx = poll.optionIds?.indexOf(selected?.choices[poll.id]);
    if (idx >= 0) userVotes[poll.id] = idx;
    counts[poll.id] = selected?.counts[poll.id] || poll.votes || [];
  }

  async function vote(pollId, idx) {
    if (busy.current || loading) return;
    if (IS_REVIEW_PREVIEW) { setError('Głosowanie jest wyłączone w podglądzie.'); return; }
    if (!userId) { openAccount(); return; }
    const poll = polls.find(item => item.id === pollId);
    if (pollClosed(poll)) { setError('Głosowanie zakończone.'); return; }
    const optionId = poll.optionIds?.[idx];
    if (!optionId || !selected || !memberClient) { setError('Nie udało się wczytać ankiety. Odśwież stronę.'); return; }
    const current = revision.current;
    busy.current = true;
    setPending(true);
    setError('');
    try {
      const { data, error: failure } = await memberClient.rpc('mlpn_vote', { p_poll_id: pollId, p_option_id: optionId });
      if (current !== revision.current) return;
      if (failure || !Array.isArray(data)) throw new Error();
      const totals = new Map(data.map(row => [row.id, row.vote_count]));
      const next = poll.optionIds.map(id => totals.get(id));
      if (!next.every(Number.isInteger)) throw new Error();
      setSnapshot({
        userId, choices: { ...selected.choices, [pollId]: optionId },
        counts: { ...selected.counts, [pollId]: next },
      });
      return true;
    } catch {
      if (current === revision.current) setError('Nie udało się potwierdzić głosu. Spróbuj ponownie.');
    } finally {
      if (current === revision.current) { busy.current = false; setPending(false); }
    }
  }
  return { counts, userVotes, vote, error, pending: pending || loading };
}
