import React, { useEffect, useRef, useState } from 'react';
import { Flag, Minus, Play, Plus, Save, X } from 'lucide-react';
import { getShootoutScore, updateTournamentMatch } from '../lib/tournamentEngine';
import TournamentShootout from './TournamentShootout';
import './TournamentMatchEditor.css';

const STAGES = { group: 'Faza grupowa', round16: '1/8 finału', quarterfinal: 'Ćwierćfinały', semifinal: 'Półfinały', third: 'O 3. miejsce', final: 'Finał', playoff: 'Baraż' };
const MATCH_STATUS = { scheduled: 'Nadchodzący', live: 'Na żywo', finished: 'Zakończony' };
const EVENT_TYPES = { goal: 'Gol', assist: 'Asysta', yellow: 'Żółta kartka', red: 'Czerwona kartka' };
const teamFor = (tournament, id) => tournament.teams.find(team => team.id === id);
const timeLabel = date => date && !Number.isNaN(new Date(date).getTime())
  ? new Intl.DateTimeFormat('pl-PL', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Warsaw' }).format(new Date(date)) : 'Brak godziny';
const numberOrNull = value => value === '' ? null : Number(value);
const emptyForm = {
  status: 'scheduled', homeScore: '', awayScore: '', homePenalties: '', awayPenalties: '',
  events: [], shootout: [], walkoverWinnerId: null,
};
const formFrom = result => Object.fromEntries(Object.entries(emptyForm).map(([field, initial]) => [field, result[field] ?? initial]));
const hasResult = form => form.events.length || form.shootout.length || form.walkoverWinnerId ||
  ['homeScore', 'awayScore', 'homePenalties', 'awayPenalties'].some(field => form[field] !== '');

function Walkover({ teams, form, save, cancel, dismiss, hasPrevious }) {
  const [winnerId, setWinnerId] = useState(form.walkoverWinnerId || '');
  const [scores, setScores] = useState(form.walkoverWinnerId ? [form.homeScore, form.awayScore] : [3, 0]);
  const choose = id => {
    dismiss();
    if ((winnerId || teams[0].id) !== id) setScores([scores[1], scores[0]]);
    setWinnerId(id);
  };
  return <section className="tme-walkover" aria-label="Walkower">
    <h4>Walkower</h4>
    <div className="tme-sides">
      {teams.map((team, index) => <div key={team.id}>
        <button type="button" className="tc-secondary" aria-pressed={team.id === winnerId}
          onClick={() => choose(team.id)}>{team.name}</button>
        <label>Gole: {team.name}
          <input type="number" min="0" max="999" step="1" inputMode="numeric" disabled={!winnerId}
            value={winnerId ? scores[index] : ''} onChange={event => setScores(scores.map((score, i) => i === index ? event.target.value : score))} />
        </label>
      </div>)}
    </div>
    <p>{winnerId ? 'Zwycięzca · ' + teams.find(team => team.id === winnerId).name : 'Wybierz zwycięzcę. Domyślny wynik to 3:0.'}</p>
    <button className="tc-primary" type="button" disabled={!winnerId} onClick={() => {
      save({ ...emptyForm, status: 'finished', walkoverWinnerId: winnerId, homeScore: scores[0], awayScore: scores[1] },
        hasPrevious ? 'Walkower zastąpi wynik i usunie zdarzenia oraz rzuty karne z tego meczu.' : '', 'Potwierdź walkower');
    }}>Zapisz walkower</button>
    <button className="tc-secondary" type="button" onClick={cancel}>Wróć do meczu</button>
  </section>;
}

function MatchEvents({ teams, events, change, setError }) {
  const [draft, setDraft] = useState({ type: 'goal', teamId: teams[0].id, playerId: teams[0].players?.[0]?.id || '', minute: '1' });
  const draftTeam = teams.find(team => team.id === draft.teamId);
  const addEvent = () => {
    if (!draft.playerId || !Number.isInteger(Number(draft.minute)) || Number(draft.minute) < 0 || draft.minute === '') {
      setError('Wybierz zawodnika i podaj prawidłową minutę zdarzenia.');
      return;
    }
    const id = `event-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    change('events', [...events, { ...draft, minute: Number(draft.minute), id }]);
  };
  if (!teams.some(team => team.players?.length) && !events.length) {
    return <p className="tc-explanation">Aby zapisywać strzelców i kartki, dodaj zawodników w zakładce „Drużyny”.</p>;
  }
  return <div className="tc-editor-events">
    <h4>Zdarzenia</h4>
    <div className="tc-event-form">
      <label>Zdarzenie<select value={draft.type} onChange={event => setDraft({ ...draft, type: event.target.value })}>
        {Object.entries(EVENT_TYPES).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
      </select></label>
      <label>Drużyna zdarzenia<select value={draft.teamId} onChange={event => setDraft({
        ...draft, teamId: event.target.value, playerId: teams.find(team => team.id === event.target.value)?.players?.[0]?.id || '',
      })}>{teams.map(team => <option key={team.id} value={team.id}>{team.name}</option>)}</select></label>
      <label>Zawodnik<select value={draft.playerId} onChange={event => setDraft({ ...draft, playerId: event.target.value })}>
        {!draftTeam?.players?.length && <option value="">Brak zawodników</option>}
        {draftTeam?.players?.map(player => <option key={player.id} value={player.id}>{player.name}</option>)}
      </select></label>
      <label>Minuta<input type="number" min="0" step="1" inputMode="numeric" value={draft.minute}
        onChange={event => setDraft({ ...draft, minute: event.target.value })} /></label>
      <button type="button" className="tc-secondary" onClick={addEvent}>Dodaj zdarzenie</button>
    </div>
    <ul className="tc-editor-event-list">{events.map(event => <li key={event.id}>
      <span>{event.minute == null ? 'Brak minuty' : event.minute + '′'}</span>
      <b>{EVENT_TYPES[event.type]}</b>
      <span>{teams.find(team => team.id === event.teamId)?.players?.find(player => player.id === event.playerId)?.name || 'Zawodnik nieustalony'}</span>
      <button type="button" aria-label={`Usuń zdarzenie ${event.minute} minuta ${EVENT_TYPES[event.type]}`}
        onClick={() => change('events', events.filter(item => item.id !== event.id))}><X size={15} /></button>
    </li>)}</ul>
  </div>;
}

export default function TournamentMatchEditor({ tournament, match, onSave, saving = false, access }) {
  const [form, setForm] = useState(() => formFrom(match));
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState(null);
  const [error, setError] = useState('');
  const [walkoverOpen, setWalkoverOpen] = useState(false);
  const [shootoutOpen, setShootoutOpen] = useState(false);
  const feedback = useRef(null);
  const lock = useRef(false);
  const teams = [teamFor(tournament, match.homeTeamId), teamFor(tournament, match.awayTeamId)].filter(Boolean);
  useEffect(() => {
    if (pending || error) feedback.current?.scrollIntoView?.({ block: 'nearest' });
  }, [pending, error]);
  const canEdit = access === undefined || access?.admin || access?.edit;
  if (!canEdit && !access?.enter) return null;
  if (!canEdit && match.status === 'finished') {
    return <p className="ta-note" role="status">Mecz zakończony. Korekta wymaga uprawnienia do edycji wyników.</p>;
  }
  if (teams.length !== 2) return <p role="status">Oczekiwanie na poprzedni etap</p>;

  const dismiss = () => { setPending(null); setError(''); };
  const change = (field, value) => {
    dismiss();
    setForm(current => {
      if (field === 'status' && value === 'live' && current.status === 'scheduled') {
        return { ...current, status: value, homeScore: current.homeScore || 0, awayScore: current.awayScore || 0 };
      }
      return { ...current, [field]: value };
    });
  };
  const persist = async patch => {
    if (lock.current || saving) return false;
    lock.current = true;
    setBusy(true);
    try {
      await onSave(match.id, patch);
      setForm(formFrom(patch));
      setWalkoverOpen(false);
      dismiss();
      return true;
    } catch (issue) {
      setError(issue.message || 'Nie udało się zapisać meczu.');
      return false;
    } finally {
      lock.current = false;
      setBusy(false);
    }
  };
  const save = async (result, warning = '', confirmText = 'Potwierdź zmianę') => {
    if (lock.current || saving) return false;
    dismiss();
    if (result.status === 'scheduled' && hasResult(result)) {
      setError('Zmień status na Na żywo lub Zakończony. Cofając mecz, najpierw wyczyść wynik i protokół.');
      return false;
    }
    const patch = {
      ...result, homeScore: numberOrNull(result.homeScore), awayScore: numberOrNull(result.awayScore),
      homePenalties: numberOrNull(result.homePenalties), awayPenalties: numberOrNull(result.awayPenalties),
    };
    try {
      if (result.shootout.length) {
        const totals = getShootoutScore({ ...result, homeTeamId: teams[0].id, awayTeamId: teams[1].id });
        patch.homePenalties = result.status === 'finished' ? totals.home : null;
        patch.awayPenalties = result.status === 'finished' ? totals.away : null;
      }
      const next = updateTournamentMatch(tournament, match.id, patch);
      const affected = tournament.matches.filter(previous => previous.id !== match.id && previous.status !== 'scheduled' &&
        next.matches.find(item => item.id === previous.id)?.status === 'scheduled');
      if (!canEdit && affected.some(previous => previous.status === 'finished')) {
        setError('Ta zmiana usunęłaby wynik zakończonego meczu. Poproś o pomoc osobę z uprawnieniami do edycji wyników.');
        return false;
      }
      if (warning || affected.length) {
        setPending({ patch, count: affected.length, warning, confirmText });
        return false;
      }
      return persist(patch);
    } catch (issue) {
      setError(issue.message);
      return false;
    }
  };

  const scheduled = form.status === 'scheduled';
  const live = form.status === 'live';
  const tied = match.stage !== 'group' && form.homeScore !== '' && form.awayScore !== '' && Number(form.homeScore) === Number(form.awayScore);
  const inSeries = form.shootout.length > 0;
  const hasTotals = form.homePenalties !== '' || form.awayPenalties !== '';
  const showPenalties = !scheduled && (inSeries || hasTotals || (tied && (!live || shootoutOpen)));
  const submit = event => {
    event.preventDefault();
    if (!walkoverOpen && !pending) save(form);
  };
  return <form className="tc-editor tme" onSubmit={submit} onChangeCapture={dismiss}>
    <fieldset disabled={busy || saving}>
      <div className="tc-editor-title">
        <span className="tc-eyebrow">{match.stageLabel || tournament.groups?.find(group => group.id === match.groupId)?.name || STAGES[match.stage]} · {timeLabel(match.kickoff)}</span>
        <h3>{teams[0].name} <span>—</span> {teams[1].name}</h3>
      </div>
      {walkoverOpen ? <Walkover teams={teams} form={form} save={save} dismiss={dismiss}
        hasPrevious={hasResult(form) || hasResult(formFrom(match))} cancel={() => { dismiss(); setWalkoverOpen(false); }} />
        : form.walkoverWinnerId ? <div className="tme-walkover">
          <h4>Walkower · {form.homeScore}:{form.awayScore}</h4>
          <p>Wygrywa {teamFor(tournament, form.walkoverWinnerId)?.name}</p>
          <button type="button" className="tc-secondary" onClick={() => { dismiss(); setWalkoverOpen(true); }}>Zmień walkower</button>
          <button type="button" className="tc-secondary" onClick={() => save(emptyForm,
            'Anulowanie walkoweru usunie wynik i cofnie mecz do nadchodzących.', 'Potwierdź anulowanie')}>Anuluj walkower</button>
        </div> : <>
          <div className="tc-editor-score">
            <label>Status meczu<select value={form.status} onChange={event => change('status', event.target.value)}>
              {Object.entries(MATCH_STATUS).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
            </select></label>
            {teams.map((team, index) => {
              const field = index ? 'awayScore' : 'homeScore';
              const score = form[field];
              return <div key={team.id} className="tme-score">
                <label>Gole: {team.name}
                  <input type="number" min="0" max="999" step="1" inputMode="numeric" value={score} placeholder="–"
                    onChange={event => change(field, event.target.value)} />
                </label>
                {live && !inSeries && !hasTotals && <div className="tme-steps">
                  <button type="button" className="tc-secondary" disabled={Number(score) < 1} aria-label={`Odejmij gola: ${team.name}`}
                    onClick={() => save({ ...form, [field]: Number(score) - 1 })}><Minus size={20} /></button>
                  <button type="button" className="tc-primary" aria-label={`Dodaj gola: ${team.name}`}
                    onClick={() => save({ ...form, [field]: Number(score) + 1 })}><Plus size={23} /></button>
                </div>}
              </div>;
            })}
          </div>
          {scheduled && (hasResult(form) ? <div className="tc-scheduled-warning">
            <p>Cofnięcie do Nadchodzący wymaga usunięcia wyniku i protokołu. Może też usunąć wyniki zależnych meczów.</p>
            <button type="button" className="tc-danger" onClick={() => { dismiss(); setForm(emptyForm); }}>Wyczyść wynik i protokół</button>
            <small>Potwierdź przyciskiem „Zapisz mecz”.</small>
          </div> : match.status === 'scheduled' && <button className="tc-primary tme-go tme-main" type="button" onClick={() => save({ ...emptyForm, status: 'live', homeScore: 0, awayScore: 0 })}>
            <Play size={16} />Rozpocznij mecz
          </button>)}
          {live && !showPenalties && (tied
            ? <button className="tc-primary tme-main" type="button" onClick={() => { dismiss(); setShootoutOpen(true); }}>Rzuty karne</button>
            : <button className="tc-primary tme-main" type="button" onClick={() => save({ ...form, status: 'finished' })}><Flag size={16} />Zakończ mecz</button>)}
          {showPenalties && <TournamentShootout teams={teams} form={form} change={change} save={save} />}
          <button className="tc-text-button tme-open" type="button" onClick={() => { dismiss(); setWalkoverOpen(true); }}>Walkower</button>
          <MatchEvents teams={teams} events={form.events} change={change} setError={setError} />
        </>}
      <div ref={feedback}>
        {pending && <div className="tc-scheduled-warning" role="alert">
          {pending.warning && <p>{pending.warning}</p>}
          {pending.count > 0 && <p>Zmiana awansu wyczyści wyniki kolejnych meczów: {pending.count}. Potwierdź zmianę.</p>}
          <button className="tc-danger" type="button" onClick={() => persist(pending.patch)}>
            {pending.count ? 'Zmień wynik i wyczyść kolejne mecze' : pending.confirmText}
          </button>
          <button className="tc-secondary" type="button" onClick={dismiss}>Anuluj</button>
        </div>}
        {error && <div className="tc-error" role="alert">{error}</div>}
      </div>
      {!walkoverOpen && !form.walkoverWinnerId && !pending && <div className="tc-editor-actions">
        <button className="tc-primary" type="submit"><Save size={17} />Zapisz mecz</button>
      </div>}
    </fieldset>
  </form>;
}
