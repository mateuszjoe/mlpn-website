import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Clock3, Trophy } from 'lucide-react';
import { getQuizState, startQuiz, answerQuiz, getQuizRanking } from '../../services/weeklyQuiz';
import './QuizGame.css';
import './WeeklyQuiz.css';

const WEEKS = 20;
const PAGE_SIZE = 50;
const warsawDate = new Intl.DateTimeFormat('pl-PL', {
  timeZone: 'Europe/Warsaw', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit',
});
const formatDate = iso => warsawDate.format(new Date(iso));
const nicknameHint = 'Użyj od 2 do 32 znaków. Dozwolone są litery, cyfry, spacje, kropki, myślniki i podkreślenia.';

function Retry({ onRetry }) {
  return <div className="weekly-retry" role="alert">
    Nie udało się pobrać danych.
    <button className="mlpn-quiz-secondary" type="button" onClick={onRetry}>Spróbuj ponownie</button>
  </div>;
}

function Ranking({ week, finished }) {
  const heading = useRef(null);
  const [scope, setScope] = useState(week);
  const [offset, setOffset] = useState(0);
  const [retry, setRetry] = useState(0);
  const [data, setData] = useState(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    setFailed(false);
    setData(null);
    getQuizRanking(scope, offset).then(result => {
      if (active) setData(result);
    }).catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [scope, offset, retry]);

  const winners = finished && !scope ? data?.rows.filter(row => row.rank === 1) : null;
  const last = offset + (data?.rows.length || 0);
  const changePage = pageOffset => {
    setOffset(pageOffset);
    heading.current.focus({ preventScroll: true });
    heading.current.scrollIntoView?.({ block: 'start' });
  };
  return <section className="mlpn-quiz-ranking" aria-label="Ranking quizu">
    <div className="mlpn-quiz-ranking-heading">
      <h3 tabIndex={-1} ref={heading}>Ranking</h3>
      <select aria-label="Zakres rankingu" value={scope || ''} onChange={event => {
        setScope(Number(event.target.value) || null);
        setOffset(0);
      }}>
        <option value="">Cały cykl</option>
        {Array.from({ length: week || WEEKS }, (_, index) => (week || WEEKS) - index)
          .map(number => <option value={number} key={number}>Tydzień {number}</option>)}
      </select>
    </div>
    {failed ? <Retry onRetry={() => setRetry(value => value + 1)} /> :
      !data ? <p role="status">Ładowanie rankingu…</p> :
      !data.total ? <p className="mlpn-quiz-ranking-empty">Nie ma jeszcze wyników.</p> : <>
        {winners?.length > 0 && <div className="mlpn-quiz-winner">
          <Trophy aria-hidden="true" size={32} />
          <div>
            <span>Pierwsze miejsce w całym cyklu · {winners[0].points} pkt</span>
            <strong>{winners.length > 5 ? 'Ex aequo' : winners.map(row => row.nickname).join(' · ')}</strong>
          </div>
        </div>}
        {data.me && <p className="weekly-place">Twoje miejsce <strong>{data.me.rank}.</strong> · {data.me.points} pkt</p>}
        <div className="mlpn-quiz-ranking-table">
          <table>
            <thead><tr><th scope="col">#</th><th scope="col">Gracz</th>
              {!scope && <th scope="col">Quizy</th>}<th scope="col">Pkt</th></tr></thead>
            <tbody>{data.rows.map(row => <tr key={row.nickname} className={row.me ? 'is-you' : undefined}>
              <td>{row.rank}</td><th scope="row">{row.nickname}</th>
              {!scope && <td>{row.played}</td>}<td><strong>{row.points}</strong></td>
            </tr>)}</tbody>
          </table>
        </div>
        {data.total > PAGE_SIZE && <nav aria-label="Strony rankingu" className="weekly-pages">
          <button type="button" aria-label="Poprzednia strona" className="mlpn-quiz-secondary"
            disabled={!offset} onClick={() => changePage(offset - PAGE_SIZE)}><ChevronLeft size={18} /></button>
          <span>{offset + 1}–{last} z {data.total}</span>
          <button type="button" aria-label="Następna strona" className="mlpn-quiz-secondary"
            disabled={last >= data.total} onClick={() => changePage(offset + PAGE_SIZE)}><ChevronRight size={18} /></button>
        </nav>}
      </>}
  </section>;
}

// Anchor each server response to a monotonic clock. The user's system clock
// cannot extend an attempt, and the server alone decides when it is over.
function useQuizClock(snapshot, refresh) {
  const [remaining, setRemaining] = useState(60);
  useEffect(() => {
    if (!snapshot) return;
    const { state, received } = snapshot;
    const deadline = state.attempt && !state.attempt.finished ? state.attempt.deadline :
      state.roundEndsAt || (Date.parse(state.now) < Date.parse(state.startsAt) ? state.startsAt : null);
    if (!deadline) return;
    const end = received + Date.parse(deadline) - Date.parse(state.now);
    let timer;
    const tick = () => {
      const ms = end - performance.now();
      setRemaining(Math.max(0, Math.min(60, Math.ceil(ms / 1000))));
      if (ms <= 0) { refresh(); return; }
      // Sleep until the final minute. A long pre-season wait can exceed the browser timer limit.
      timer = window.setTimeout(tick, ms > 60000 ? Math.min(ms - 60000, 2e9) : Math.min(ms, 250));
    };
    tick();
    return () => window.clearTimeout(timer);
  }, [snapshot, refresh]);
  return remaining;
}

function Question({ question, remaining, disabled, submit }) {
  const title = useRef(null);
  useEffect(() => {
    title.current?.focus({ preventScroll: true });
    title.current?.scrollIntoView?.({ block: 'start' });
  }, [question.position]);
  return <>
    <div className={`mlpn-quiz-timer${remaining <= 10 ? ' is-urgent' : ''}`}>
      <Clock3 size={27} aria-hidden="true" />
      <div>
        <span>Czas na cały quiz</span>
        <strong role="timer">{Math.floor(remaining / 60)}:{String(remaining % 60).padStart(2, '0')}</strong>
      </div>
      <p>Pytanie {question.position} z 5</p>
      {remaining <= 10 && <span role="status" className="sr-only">Ostatnie 10 sekund.</span>}
      <div className="mlpn-quiz-timer-bar" aria-hidden="true"><i style={{ width: `${remaining / 60 * 100}%` }} /></div>
    </div>
    <div className="mlpn-quiz-play">
      <h3 tabIndex={-1} ref={title}>{question.question}</h3>
      <div className="mlpn-quiz-options" key={question.position}>
        {question.options.map((option, index) => <button key={index} type="button" className="mlpn-quiz-option"
          disabled={disabled || remaining === 0} onClick={event => { if (!event.detail || event.detail === 1) submit(index); }}>
          <span className="mlpn-quiz-letter">{'ABCD'[index]}</span><span>{option}</span>
        </button>)}
      </div>
    </div>
  </>;
}

function QuizSession({ signedIn, onLogin }) {
  const [snapshot, setSnapshot] = useState(null);
  const [nickname, setNickname] = useState('');
  const [nameError, setNameError] = useState('');
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [expired, setExpired] = useState(false);
  const pending = useRef(null);

  const run = useCallback(async (action = getQuizState) => {
    if (pending.current) return;
    const request = {};
    pending.current = request;
    setBusy(true);
    setFailed(false);
    setNameError('');
    try {
      const state = await action();
      if (pending.current === request) {
        setSnapshot({ state, received: performance.now() });
        setExpired(false);
      }
    } catch (error) {
      if (pending.current !== request) return;
      if (error.message?.includes('NICKNAME_TAKEN')) setNameError('Ten pseudonim jest zajęty. Wybierz inny.');
      else if (error.message?.includes('INVALID_NICKNAME')) setNameError(nicknameHint);
      else if (error.message?.includes('NOT_AUTHENTICATED')) {
        setSnapshot(null);
        setExpired(true);
      }
      else setFailed(true);
    } finally {
      if (pending.current === request) {
        pending.current = null;
        setBusy(false);
      }
    }
  }, []);

  useEffect(() => {
    run();
    const resume = () => { if (!document.hidden) run(); };
    document.addEventListener('visibilitychange', resume);
    return () => {
      pending.current = null;
      document.removeEventListener('visibilitychange', resume);
    };
  }, [run]);

  const remaining = useQuizClock(snapshot, run);
  if (expired) return <div className="mlpn-quiz-start">
    <button className="mlpn-quiz-primary" type="button" onClick={onLogin}>Zaloguj się ponownie</button>
  </div>;
  if (!snapshot) return failed ? <Retry onRetry={() => run()} /> : <p className="mlpn-games-loading" role="status">Ładowanie quizu…</p>;
  const { state } = snapshot;
  const { round, startsAt, roundEndsAt, endsAt } = state;
  const attempt = signedIn && state.attempt;
  const active = attempt && !attempt.finished;
  const ended = Date.parse(state.now) >= Date.parse(endsAt);
  const unavailable = round && !state.ready;
  const retry = <Retry onRetry={() => run()} />;

  if (active) {
    if (!attempt.question) return retry;
    return <>
      {failed && retry}
      <Question question={attempt.question} remaining={remaining} disabled={busy || failed}
        submit={option => run(() => answerQuiz(round, attempt.question.position, option))} />
    </>;
  }

  const start = event => {
    event.preventDefault();
    const name = nickname.trim().replace(/\s+/g, ' ');
    if (!state.nickname && (name.length < 2 || !/^[a-zA-Z0-9ąćęłńóśźżĄĆĘŁŃÓŚŹŻ ._-]+$/.test(name) || !/[^ ._-]/.test(name))) {
      setNameError(nicknameHint);
      return;
    }
    run(() => startQuiz(round, state.nickname || name));
  };

  return <>
    {failed && !unavailable && retry}
    {ended ? <div className="mlpn-quiz-result-hero"><h3>Quiz zakończony</h3><p>20 tygodni · 100 pytań</p></div> :
      attempt?.finished ? <div className="mlpn-quiz-result-hero" role="status">
        <h3>{attempt.answered < 5 ? 'Czas minął' : 'Twój wynik'}</h3>
        <div className="mlpn-quiz-result-score">{attempt.score}<span> / 5</span></div>
        <p>{round === WEEKS ? 'Koniec cyklu' : 'Kolejny quiz'} · {formatDate(roundEndsAt)}</p>
      </div> : <div className="mlpn-quiz-start">
        <span className="mlpn-quiz-eyebrow">{round ? `Tydzień ${round} z ${WEEKS}` : '20 tygodni · 100 pytań'}</span>
        <h3>{round ? `Do ${formatDate(roundEndsAt)}` : `Start ${formatDate(startsAt)}`}</h3>
        <p>Nowe pytania w każdą środę o 20:00. Za każdą poprawną odpowiedź zdobywasz 1 punkt.</p>
        <div className="mlpn-quiz-start-facts">
          <span>5 pytań</span><span>60 sekund łącznie</span><span>1 próba w tygodniu</span>
        </div>
        {unavailable ? retry :
          !signedIn ? <button type="button" className="mlpn-quiz-primary" onClick={onLogin}>Zaloguj się, aby zagrać</button> :
          round && <form className="weekly-start" onSubmit={start}>
            {state.nickname ? <span>Grasz jako <strong>{state.nickname}</strong></span> :
              <label>Publiczny pseudonim w rankingu
                <input type="text" maxLength={32} autoComplete="off" required disabled={busy}
                  value={nickname} onChange={event => { setNickname(event.target.value); setNameError(''); }} />
              </label>}
            {nameError && <span role="alert">{nameError}</span>}
            {remaining < 60 && <strong>Do końca tygodnia pozostało {remaining} s.</strong>}
            <button type="submit" className="mlpn-quiz-primary" disabled={busy || failed || !remaining}>Rozpocznij quiz</button>
          </form>}
      </div>}
    {(round || ended) && <Ranking key={`${round}-${Boolean(attempt?.finished)}`} week={round} finished={ended} />}
  </>;
}

export default function WeeklyQuiz({ user, onLogin }) {
  useEffect(() => {
    const alreadyPresent = document.body.classList.contains('mlpn-quiz-page');
    document.body.classList.add('mlpn-quiz-page');
    return () => { if (!alreadyPresent) document.body.classList.remove('mlpn-quiz-page'); };
  }, []);

  return <section className="mlpn-quiz mlpn-weekly" aria-label="Quiz MLPN">
    <QuizSession key={user?.id || 'guest'} signedIn={Boolean(user?.id)} onLogin={onLogin} />
  </section>;
}
