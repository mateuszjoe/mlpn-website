import React, { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { fetchPlayersDirectory, DIRECTORY_PAGE_SIZE } from '../services/supabaseQueries';
import { appearanceLabel } from '../lib/playerAppearances';
import './PlayersDirectory.css';

function DirectoryPager({ page, count, onPage }) {
  const pages = Math.ceil(count / DIRECTORY_PAGE_SIZE);
  if (pages <= 1) return null;
  return <nav className="player-directory__pages" aria-label="Strony bazy zawodników">
    <button type="button" aria-label="Poprzednia strona" disabled={!page} onClick={() => onPage(page - 1)}><ChevronLeft size={17} /></button>
    <select aria-label="Strona wyników" value={page} onChange={event => onPage(Number(event.target.value))}>
      {Array.from({ length: pages }, (_, index) => <option key={index} value={index}>{index + 1} / {pages}</option>)}
    </select>
    <button type="button" aria-label="Następna strona" disabled={page + 1 >= pages} onClick={() => onPage(page + 1)}><ChevronRight size={17} /></button>
  </nav>;
}

export default function PlayersDirectory({ season, openPlayer, displayTeamName }) {
  const directory = useRef(null);
  const [query, setQuery] = useState('');
  const [scope, setScope] = useState('active');
  const [page, setPage] = useState(0);
  const [retry, setRetry] = useState(0);
  const [result, setResult] = useState({ loading: true });
  const { rows = [], count = 0, loading, error } = result;

  useEffect(() => {
    const controller = new AbortController();
    setResult({ loading: true });
    const timer = setTimeout(async () => {
      try {
        const response = await fetchPlayersDirectory({ page, query, scope, season, signal: controller.signal });
        if (!controller.signal.aborted) setResult(response);
      } catch {
        if (!controller.signal.aborted) setResult({ error: true });
      }
    }, query ? 300 : 0);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [page, query, scope, season, retry]);

  const pager = <DirectoryPager page={page} count={count} onPage={next => {
    setPage(next);
    directory.current?.scrollIntoView?.({ block: 'start' });
  }} />;
  return <section ref={directory} className="player-directory">
    <div className="player-directory__top">
      <h1 className="text-2xl font-extrabold">Baza zawodników</h1>
      {!loading && !error && <span aria-live="polite">{count ? `${page * DIRECTORY_PAGE_SIZE + 1}–${page * DIRECTORY_PAGE_SIZE + rows.length} z ${count}` : '0 wyników'}</span>}
    </div>
    <div className="player-directory__controls">
      <input type="search" value={query} maxLength={60} aria-label="Szukaj zawodnika"
        placeholder="Imię, nazwisko, drużyna, pozycja lub miasto"
        onChange={event => { setQuery(event.target.value); setPage(0); }} />
      <select aria-label="Zakres zawodników" value={scope} onChange={event => { setScope(event.target.value); setPage(0); }}>
        <option value="active">Aktywne profile</option>
        {season && <option value="registered">Zgłoszeni w sezonie {season}</option>}
        <option value="all">Wszystkie profile</option>
      </select>
      {pager}
    </div>
    {loading ? <p role="status">Ładowanie bazy zawodników…</p> : error ?
      <p role="alert">Nie udało się załadować bazy. <button className="underline" onClick={() => setRetry(value => value + 1)}>Spróbuj ponownie</button></p> :
      !rows.length ? <p role="status">Brak wyników dla podanych kryteriów.</p> :
      <>
        <div className="player-directory__row player-directory__labels" aria-hidden="true">
          <span>Zawodnik</span><span>Pozycja</span><span>Roczn.</span><span>M</span><span>G</span><span>A</span><span>Kartki</span>
        </div>
        {rows.map(p => <button key={p.id} type="button" onClick={() => openPlayer(p.id)} className="player-directory__row">
          <span className="player-directory__player">
            <strong>{p.name}</strong>
            <small>
              {p.currentTeam ? <>{!p.isRegistered && 'Ostatnio · '}{displayTeamName(p.currentTeam)}{p.currentSeason && ` · ${p.currentSeason}`}</> : 'Bez przypisanej drużyny'}
              {p.currentLeague && ` · ${p.currentLeague}`}{p.city && ` · ${p.city}`}{!p.isActive && ' · Nieaktywny'}
            </small>
          </span>
          <span>{p.position || '—'}</span><span>{p.birthYear || '—'}</span>
          <span><small>Mecze</small>{appearanceLabel(p.totals)}</span><span><small>Gole</small>{p.totals.goals}</span>
          <span><small>Asysty</small>{p.totals.assists}</span><span><small>Kartki</small>{p.totals.yellowCards}/{p.totals.redCards}</span>
        </button>)}
        {rows.some(row => row.totals.partialAppearances) && <small>≥ oznacza minimum potwierdzonych występów. Kreska w liczbie meczów oznacza brak pełnych danych.</small>}
        {pager}
      </>}
  </section>;
}
