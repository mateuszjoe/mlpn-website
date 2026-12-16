import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useMember } from '../../contexts/MemberContext';
import { memberClient } from '../../lib/memberAuth';
import { createPilotTyperClient } from '../../lib/pilotTyperClient';

async function memberToken(userId, refresh) {
  const { data, error } = await memberClient.auth.getSession();
  let session = data?.session;
  if (!error && session?.user?.id === userId && refresh) {
    const refreshed = await memberClient.auth.refreshSession();
    session = refreshed.error ? null : refreshed.data?.session;
  }
  if (error || session?.user?.id !== userId || !session.access_token) {
    throw new Error('Zaloguj się ponownie na swoje konto MLPN.');
  }
  return session.access_token;
}

const scheduleTime = new Intl.DateTimeFormat('pl-PL', {
  timeZone: 'Europe/Warsaw', weekday: 'short', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit',
});

function MemberPicks({ userId, apiUrl }) {
  const client = useMemo(() => createPilotTyperClient(apiUrl), [apiUrl]);
  const [matches, setMatches] = useState([]);
  const [busy, setBusy] = useState(true);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const operation = useRef(0);
  const pending = useRef(false);

  const sync = useCallback(async (matchId, choice) => {
    if (pending.current) return;
    const current = ++operation.current;
    pending.current = true;
    setBusy(true); setError(''); setNotice('');
    const run = async refresh => {
      const token = await memberToken(userId, refresh);
      if (current !== operation.current) return;
      return matchId ? client.saveTyperPick(token, matchId, choice) : client.loadTyper(token);
    };
    try {
      let data;
      try { data = await run(false); }
      catch (reason) {
        if (reason.status !== 401 || current !== operation.current) throw reason;
        data = await run(true);
      }
      if (current !== operation.current) return;
      if (matchId) {
        setMatches(previous => previous.map(match => match.id === matchId ? data : match));
        setNotice('Typ zapisany na Twoim koncie testowym.');
      } else {
        setMatches(data.matches);
      }
    } catch (reason) {
      if (current !== operation.current) return;
      if (reason.status === 409) {
        setMatches(previous => previous.map(match => match.id === matchId ? { ...match, open: false } : match));
      }
      setError(reason.message || 'Nie udało się połączyć z Typerem.');
    } finally {
      if (current === operation.current) {
        pending.current = false;
        setBusy(false);
      }
    }
  }, [client, userId]);

  useEffect(() => {
    const refresh = () => { if (!document.hidden) sync(); };
    sync();
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      operation.current++;
      pending.current = false;
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [sync]);

  return <section className="mlpn-typer" aria-label="Typer na koncie kibica">
    <header className="mlpn-typer-heading">
      <div><h2>Spotkania testowe</h2><p>Wybierz drużynę lub remis. Możesz zmienić typ do rozpoczęcia spotkania.</p></div>
      <button type="button" className="mlpn-typer-button" disabled={busy} onClick={() => sync()}>Odśwież</button>
    </header>
    {error && <p role="alert">{error}</p>}
    <p role="status">{busy ? 'Łączenie z Typerem…' : notice}</p>
    {!busy && !error && !matches.length && <p>Brak spotkań w kolejce testowej.</p>}
    <div className="mlpn-typer-fixtures">{matches.map(match => {
      const open = match.open && Date.now() < Date.parse(match.kickoffAt);
      return <article className="mlpn-typer-match" key={match.id} aria-label={match.home + ' – ' + match.away}>
        <div className="mlpn-typer-match-top"><strong>{match.home} – {match.away}</strong></div>
        <div className="mlpn-typer-match-meta"><time dateTime={match.kickoffAt}>{scheduleTime.format(new Date(match.kickoffAt))}</time>
          {!open && ' · Typowanie zakończone'}</div>
        <div className="mlpn-typer-choices">
          {[['1', match.home], ['X', 'Remis'], ['2', match.away]].map(([code, label]) =>
            <button type="button" className={'mlpn-typer-choice' + (match.choice === code ? ' is-selected' : '')} key={code}
              disabled={!open || busy} aria-pressed={match.choice === code} onClick={() => sync(match.id, code)}>
              <span className="mlpn-typer-choice-code">{code}</span>
              <span className="mlpn-typer-choice-name">{label}</span>
            </button>)}
        </div>
      </article>;
    })}</div>
  </section>;
}

export default function PilotTyper({ apiUrl, onOpenAccount }) {
  const { loading, configured, user } = useMember();
  if (loading) return <p role="status">Wczytywanie konta kibica…</p>;
  if (!configured) return <p role="alert">Skonfiguruj logowanie konta MLPN w lokalnym podglądzie strony.</p>;
  if (!user?.id) return <div className="mlpn-games-loading">
    <p>Zaloguj się na to samo konto MLPN, którego używasz w aplikacji.</p>
    <button type="button" onClick={onOpenAccount}>Zaloguj się</button>
  </div>;
  return <MemberPicks key={user.id + apiUrl} userId={user.id} apiUrl={apiUrl} />;
}
