import React, { useState } from 'react';
import { ExternalLink, RefreshCw } from 'lucide-react';
import { chooseFeaturedTournament } from '../lib/tournamentEntry';
import { canManageTournament } from '../lib/tournamentPermissions';
import { withAppBasePath } from '../lib/appPaths';
import TournamentAdmin from './TournamentAdmin';

export default function TournamentAdminPanel({ catalog, darkMode, storageReady, loadError, onSave, onReload, access }) {
  const [selected, setSelected] = useState('');
  const [busy, setBusy] = useState(false);
  const [generation, setGeneration] = useState(0);
  const entries = catalog.filter(item => !item.isDemo && !item.isTest && !item.isLocalCopy &&
    (access === undefined || canManageTournament(item, access)));
  const tournament = entries.find(item => item.slug === selected) || chooseFeaturedTournament(entries) || entries[0];
  const reload = async () => {
    if (busy || (storageReady && !window.confirm('Wczytać aktualne dane z serwera? Niezapisane zmiany w formularzu zostaną utracone.'))) return;
    setBusy(true);
    try {
      await onReload();
      setGeneration(value => value + 1);
    } catch { /* The repository supplies the error and retry action below. */ }
    finally { setBusy(false); }
  };
  const save = async next => {
    setBusy(true);
    try {
      const saved = await onSave(next, tournament._revision ?? 0);
      // Keep the organizer on this tournament even after its final is recorded.
      setSelected(saved.slug);
      return saved;
    } finally { setBusy(false); }
  };
  if (!storageReady) return loadError
    ? <div role="alert">{loadError} <button type="button" disabled={busy} onClick={reload}>Spróbuj ponownie</button></div>
    : <p role="status">Wczytywanie danych turniejów…</p>;
  if (!tournament) return <p>Brak turniejów do prowadzenia.</p>;
  const completed = tournament.matches.filter(match => match.status === 'finished').length;
  const live = tournament.matches.filter(match => match.status === 'live').length;
  return <section className={'tournament-center ta-console' + (darkMode ? ' is-dark' : '')} aria-label="Prowadzenie turniejów">
    <header className="ta-console-tools">
      <label>Turniej
        <select value={tournament.slug} disabled={busy} onChange={event => setSelected(event.target.value)}>
          {entries.map(item => <option key={item.slug} value={item.slug}>{item.name}</option>)}
        </select>
      </label>
      <div className="ta-links">
        <button type="button" disabled={busy} onClick={reload}><RefreshCw size={15} /> Odśwież</button>
        <a target="_blank" rel="noopener noreferrer" href={withAppBasePath('/turnieje/' + encodeURIComponent(tournament.slug))}>
          <ExternalLink size={15} /> Widok kibica
        </a>
      </div>
    </header>
    <div className="ta-console-info">
      Drużyny ({tournament.teams.length}) · Zakończone mecze ({completed}/{tournament.matches.length})
      {live > 0 && <strong> · Na żywo ({live})</strong>}
    </div>
    {(access === undefined || access?.admin || access?.settings) && !completed && !live && tournament.singleCourt && !tournament.matchMinutes &&
      <p className="ta-console-warn">Przed pierwszym gwizdkiem sprawdź czas gry, punktację i zasady rozstrzygania remisów w zakładce „Ustawienia”.</p>}
    <TournamentAdmin key={tournament.slug + ':' + generation} tournament={tournament} startInMatches saving={busy} onSave={save} access={access} />
  </section>;
}
