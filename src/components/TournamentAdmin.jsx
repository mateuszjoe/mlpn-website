import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, Check, Plus, Save, Trash2, X } from 'lucide-react';
import { getGroupTies, resolveGroupSource, updateTournamentMatch, resolveTournamentMatches } from '../lib/tournamentEngine';
import { byKickoff } from '../lib/tournamentSchedule';
import {
  updateTournamentSettings, setTournamentGroups, localTime, timestamp,
  decideGroupTie, generateTournamentSchedule, generateTournamentBracket,
} from '../lib/tournamentManagement';
import Teams from './TournamentTeams';
import Awards from './TournamentAwards';
import TournamentMatchEditor from './TournamentMatchEditor';
import './TournamentAdmin.css';

const TABS = [['settings', 'Ustawienia'], ['teams', 'Drużyny'], ['groups', 'Grupy'], ['matches', 'Mecze'], ['awards', 'Wyróżnienia']];
const STAGES = { group: 'Grupy', playoff: 'Baraże', round16: '1/8 finału', quarterfinal: 'Ćwierćfinały', semifinal: 'Półfinały', third: 'O 3. miejsce', final: 'Finał' };
const CRITERIA = { points: 'Punkty', headToHead: 'Mecze bezpośrednie', goalDifference: 'Bilans bramek', goalsScored: 'Zdobyte bramki' };
const STATUSES = { upcoming: 'Nadchodzący', live: 'W trakcie', completed: 'Zakończony', archived: 'Archiwalny' };
const started = match => match.status === 'live' || match.status === 'finished' || match.homeScore != null || match.awayScore != null || !!match.events?.length;
const teamById = (tournament, id) => tournament.teams.find(team => team.id === id);
const hasTimedGroups = tournament => tournament.groups.some(group => group.timeWindow);
const hasQualifyingGroups = tournament => tournament.groups.some(group => group.teamSources?.length);
const courtsFrom = text => text.split(/[,;\n]/).map(value => value.trim()).filter(Boolean);

function useDraft(defaults) {
  const serialized = JSON.stringify(defaults);
  const [draft, setDraft] = useState(defaults);
  useEffect(() => { setDraft(JSON.parse(serialized)); }, [serialized]);
  const change = (key, value) => setDraft(current => ({ ...current, [key]: value }));
  return [draft, change, setDraft];
}

function Submit({ children = 'Zapisz', busy = false }) {
  return <button className="ta-primary" type="submit" disabled={busy}><Save size={15} />{busy ? 'Zapisywanie…' : children}</button>;
}

function Settings({ tournament, submit, busy, admin }) {
  const dateOptional = tournament.isPartialArchive === true && ['archived', 'completed'].includes(tournament.status) && Number.isInteger(tournament.year);
  const initialCriteria = tournament.rules?.tiebreakers?.length ? tournament.rules.tiebreakers : [{ id: 'points' }, { id: 'headToHead' }, { id: 'goalDifference' }, { id: 'goalsScored' }];
  const [form, change] = useDraft({ name: tournament.name, date: tournament.date || '', location: tournament.location || '', status: tournament.status || 'upcoming', matchMinutes: tournament.matchMinutes || 10, pointsWin: tournament.rules?.pointsWin ?? 3, pointsDraw: tournament.rules?.pointsDraw ?? 1, pointsLoss: tournament.rules?.pointsLoss ?? 0, criteria: initialCriteria,
    registrationPhone: tournament.registration?.phone ?? '517611687', registrationEmail: tournament.registration?.email ?? 'kontakt@mlpn.pl',
    registrationFacebook: tournament.registration?.facebookUrl ?? 'https://www.facebook.com/MLPN-w-Sulej%C3%B3wku-475269012595910/',
    registrationOpen: tournament.registration?.open ?? !hasTimedGroups(tournament), maxTeams: tournament.registration?.maxTeams ?? '',
  });
  const move = (index, direction) => { const next = [...form.criteria]; [next[index], next[index + direction]] = [next[index + direction], next[index]]; change('criteria', next); };
  return <form className="ta-form" onSubmit={event => submit(event, current => updateTournamentSettings(current, { name: form.name, date: dateOptional && !form.date ? null : form.date, location: form.location, ...(form.status !== current.status ? { status: form.status } : {}), matchMinutes: Number(form.matchMinutes),
    registration: { phone: form.registrationPhone, email: form.registrationEmail, facebookUrl: form.registrationFacebook, open: form.registrationOpen, maxTeams: form.maxTeams },
    rules: { ...current.rules, pointsWin: Number(form.pointsWin), pointsDraw: Number(form.pointsDraw), pointsLoss: Number(form.pointsLoss), tiebreakers: form.criteria } }))}>
    <h3>Ustawienia turnieju</h3>
    {hasTimedGroups(tournament) && !tournament.matches.some(started) && <p className="ta-warning">
      Przed pierwszym meczem sprawdź czas gry, punktację i kryteria kolejności w tabeli. Odstęp 12 minut między rozpoczęciami obejmuje także zmianę drużyn.
    </p>}
    <div className="ta-grid"><label className="ta-wide">Nazwa turnieju<input required maxLength={160} value={form.name} onChange={event => change('name', event.target.value)} /></label><label>{dateOptional ? 'Data (jeśli znana)' : 'Data'}<input type="date" required={!dateOptional} value={form.date} onChange={event => change('date', event.target.value)} /></label><label>Miejsce<input value={form.location} onChange={event => change('location', event.target.value)} maxLength={160} /></label><label>Status turnieju<select disabled={!admin} value={form.status} onChange={event => change('status', event.target.value)}>{Object.entries(STATUSES).map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select></label><label>Czas meczu (min)<input type="number" min="1" max="180" required value={form.matchMinutes} onChange={event => change('matchMinutes', event.target.value)} /></label></div>
    <h4>Zapisy i kontakt</h4>
    <div className="ta-grid">
      <label className="ta-checkbox"><input type="checkbox" checked={form.registrationOpen} onChange={event => change('registrationOpen', event.target.checked)} />Zapisy otwarte</label>
      <label>Limit drużyn (opcjonalnie)<input type="number" min="2" max="128" value={form.maxTeams} onChange={event => change('maxTeams', event.target.value)} placeholder="Bez limitu" /></label>
      <label>Telefon do zapisów<input type="tel" maxLength="40" value={form.registrationPhone} onChange={event => change('registrationPhone', event.target.value)} /></label>
      <label>E-mail do zapisów<input type="email" maxLength="254" value={form.registrationEmail} onChange={event => change('registrationEmail', event.target.value)} /></label>
      <label className="ta-wide">Facebook lub Messenger<input type="url" maxLength="2000" value={form.registrationFacebook} onChange={event => change('registrationFacebook', event.target.value)} placeholder="https://…" /></label>
    </div>
    <h4>Punktacja</h4><div className="ta-grid ta-three"><label>Zwycięstwo<input type="number" min="0" max="99" required value={form.pointsWin} onChange={event => change('pointsWin', event.target.value)} /></label><label>Remis<input type="number" min="0" max="99" required value={form.pointsDraw} onChange={event => change('pointsDraw', event.target.value)} /></label><label>Porażka<input type="number" min="0" max="99" required value={form.pointsLoss} onChange={event => change('pointsLoss', event.target.value)} /></label></div>
    <h4>Kolejność w tabeli</h4><ol className="ta-criteria">{form.criteria.map((criterion, index) => <li key={criterion.id}><span>{CRITERIA[criterion.id] || criterion.id}</span>{index > 0 && <span><button type="button" className="ta-icon" disabled={index === 1} aria-label={'Przesuń w górę: ' + CRITERIA[criterion.id]} onClick={() => move(index, -1)}><ArrowUp size={16} /></button><button type="button" className="ta-icon" disabled={index === form.criteria.length - 1} aria-label={'Przesuń w dół: ' + CRITERIA[criterion.id]} onClick={() => move(index, 1)}><ArrowDown size={16} /></button></span>}</li>)}</ol>
    <div className="ta-actions"><Submit busy={busy}>Zapisz ustawienia</Submit></div>
  </form>;
}

function TieOrder({ tournament, group, tie, submit, busy }) {
  const [editing, setEditing] = useState(!tie.decision);
  const [draft, change] = useDraft({ order: tie.decision?.teamIds || tie.teamIds, reason: tie.decision?.reason || '' });
  const move = (index, direction) => {
    const order = [...draft.order];
    order.splice(index + direction, 0, order.splice(index, 1)[0]);
    change('order', order);
  };
  const title = group.name + ' · miejsca ' + tie.position + '–' + (tie.position + tie.teamIds.length - 1);
  if (!editing && tie.decision) return <div className="ta-tie">
    <h4>{title}</h4>
    <p>{tie.decision.teamIds.map(id => teamById(tournament, id).name).join(' → ')}</p>
    <p>{tie.decision.reason}</p>
    <button className="ta-link" type="button" onClick={() => setEditing(true)}>Zmień rozstrzygnięcie</button>
  </div>;
  return <form className="ta-tie ta-form" onSubmit={event => submit(event,
    current => decideGroupTie(current, group.id, draft.order, draft.reason), () => setEditing(false))}>
    <h4>{title}</h4>
    <ol className="ta-criteria">{draft.order.map((id, index) => {
      const name = teamById(tournament, id).name;
      return <li key={id}><span>{index + tie.position}. {name}</span><span>
        <button type="button" className="ta-icon" disabled={index === 0} aria-label={'Przesuń wyżej ' + name} onClick={() => move(index, -1)}><ArrowUp size={16} /></button>
        <button type="button" className="ta-icon" disabled={index === draft.order.length - 1} aria-label={'Przesuń niżej ' + name} onClick={() => move(index, 1)}><ArrowDown size={16} /></button>
      </span></li>;
    })}</ol>
    <label>Uzasadnienie rozstrzygnięcia<input required maxLength={200} value={draft.reason} onChange={event => change('reason', event.target.value)} /></label>
    <div className="ta-actions">
      {tie.decision && <button type="button" className="ta-secondary" onClick={() => {
        change('order', tie.decision.teamIds); change('reason', tie.decision.reason); setEditing(false);
      }}>Anuluj</button>}
      <Submit busy={busy}>Zatwierdź kolejność</Submit>
    </div>
  </form>;
}

function GroupTies({ tournament, submit, busy, pendingOnly, canDecide = true }) {
  if (tournament.isImported) return null;
  const ties = tournament.groups.flatMap(group => getGroupTies(tournament, group.id)
    .filter(tie => !pendingOnly || !tie.decision).map(tie => canDecide ? <TieOrder
      key={JSON.stringify([group.id, tie.teamIds, tie.decision])} tournament={tournament} group={group}
      tie={tie} submit={submit} busy={busy} /> : <p key={group.id + ':' + tie.position} className="ta-note">
        {group.name} · miejsca {tie.position}–{tie.position + tie.teamIds.length - 1}. Poproś administratora o rozstrzygnięcie remisu.
      </p>));
  return ties.length ? <section className="ta-ties"><h3>Remisy w grupach</h3>{ties}</section> : null;
}

function sourceLabel(tournament, source) {
  if (source?.type === 'group') {
    if (/^[A-Z]$/.test(source.groupId)) return source.groupId + source.position;
    const group = tournament.groups.find(item => item.id === source.groupId);
    return source.position + '. ' + (group?.name || 'grupa');
  }
  if (source?.type === 'winner' || source?.type === 'loser') {
    const match = tournament.matches.find(item => item.id === source.matchId);
    return (source.type === 'winner' ? 'Zwycięzca' : 'Przegrany') + ' · ' + (match?.stageLabel || source.matchId);
  }
  return 'Do ustalenia';
}

function GroupTeams({ tournament, group }) {
  if (!group.teamSources?.length) {
    return <ul>{group.teamIds.map(id => <li key={id}>{teamById(tournament, id)?.name || 'Drużyna nieustalona'}</li>)}</ul>;
  }
  // Slots like A1 are ranks. The team with the draw ID A1 may finish anywhere.
  return <ul>{group.teamSources.map(source => {
    const team = teamById(tournament, resolveGroupSource(tournament, source));
    return <li key={source.groupId + ':' + source.position}>
      <strong>{sourceLabel(tournament, source)}</strong>{team && ' · ' + team.name}
    </li>;
  })}</ul>;
}

function Groups({ tournament, submit, busy, admin }) {
  const [form, , setForm] = useDraft({ groups: tournament.groups });
  const [confirm, setConfirm] = useState(false);
  // Changing a group would also delete its manually scheduled fixtures.
  const locked = !admin || tournament.isImported || hasTimedGroups(tournament) || hasQualifyingGroups(tournament) || tournament.matches.some(started);
  const update = (index, key, value) => { setConfirm(false); setForm(current => ({ groups: current.groups.map((group, itemIndex) => itemIndex === index ? { ...group, [key]: value } : group) })); };
  const persist = event => { event?.preventDefault(); if (tournament.matches.length && !confirm) { setConfirm(true); return; } submit(null, current => setTournamentGroups(current, form.groups), () => setConfirm(false)); };
  if (locked) return <>
    <GroupTies tournament={tournament} submit={submit} busy={busy} />
    <h3>Grupy</h3>
    {admin && <p className="ta-note">{hasTimedGroups(tournament)
      ? 'Podział na grupy jest powiązany z terminarzem. Nazwy i kadry poprawisz w zakładce „Drużyny”, a godziny spotkań w zakładce „Mecze”.'
      : 'Podział na grupy jest zamknięty.'}</p>}
    <div className="ta-group-readonly">{tournament.groups.map(group => <section key={group.id}>
      <h4>{[group.phaseName, group.name, group.timeWindow].filter(Boolean).join(' · ')}</h4>
      <GroupTeams tournament={tournament} group={group} />
    </section>)}</div>
  </>;
  return <form className="ta-form" onSubmit={persist}><div className="ta-heading"><h3>Podział na grupy</h3><button type="button" className="ta-secondary" onClick={() => { setConfirm(false); setForm(current => ({ groups: [...current.groups, { name: 'Grupa ' + String.fromCharCode(65 + current.groups.length), teamIds: [], advancing: 2 }] })); }}><Plus size={15} />Dodaj grupę</button></div>{!form.groups.length && <p className="ta-note">Dodaj grupy i przydziel drużyny.</p>}<div className="ta-group-editor">{form.groups.map((group, index) => <section key={group.id || 'new-' + index}><div className="ta-grid"><label>Nazwa grupy<input required value={group.name} maxLength={80} onChange={event => update(index, 'name', event.target.value)} /></label><label>Liczba awansujących<input type="number" min="0" max={Math.max(group.teamIds.length, 2)} required value={group.advancing ?? 2} onChange={event => update(index, 'advancing', Number(event.target.value))} /></label></div><div className="ta-team-choices">{tournament.teams.map(team => { const selected = group.teamIds.includes(team.id); const assignedElsewhere = form.groups.some((other, otherIndex) => otherIndex !== index && other.teamIds.includes(team.id)); return <label key={team.id}><input type="checkbox" checked={selected} disabled={!selected && assignedElsewhere} onChange={event => update(index, 'teamIds', event.target.checked ? [...group.teamIds, team.id] : group.teamIds.filter(id => id !== team.id))} /><span>{team.name}</span></label>; })}</div><button type="button" className="ta-link ta-delete-group" onClick={() => { setConfirm(false); setForm(current => ({ groups: current.groups.filter((_, itemIndex) => itemIndex !== index) })); }}><Trash2 size={14} />Usuń grupę</button></section>)}</div>{confirm && <div className="ta-warning">Zapisać nowy podział? Nierozpoczęte mecze zmienionych grup i zależna drabinka zostaną usunięte.<button type="button" className="ta-link" onClick={() => setConfirm(false)}>Anuluj</button></div>}<div className="ta-actions"><Submit busy={busy}>{confirm ? 'Potwierdź podział' : 'Zapisz grupy'}</Submit></div></form>;
}

function Generators({ tournament, submit, busy }) {
  const [form, change] = useDraft({ start: tournament.date ? tournament.date + 'T09:00' : '', bracketStart: '', duration: tournament.matchMinutes || 10, interval: 2, courts: 'Boisko 1', encounters: 1, qualifiers: 8, bronze: true });
  const [confirmation, setConfirmation] = useState('');
  const scheduleLocked = tournament.isImported || tournament.matches.some(match => match.stage === 'group' && started(match));
  const bracketLocked = tournament.isImported || tournament.matches.some(match => match.stage !== 'group' && started(match));
  const generate = (event, kind) => { event.preventDefault(); const existing = tournament.matches.some(match => kind === 'schedule' ? true : match.stage !== 'group'); if (existing && confirmation !== kind) { setConfirmation(kind); return; } submit(null, current => { const options = { startTime: kind === 'bracket' && !form.bracketStart ? undefined : timestamp(kind === 'bracket' ? form.bracketStart : form.start, tournament.timezone), durationMinutes: Number(form.duration), breakMinutes: Number(form.interval), courts: courtsFrom(form.courts) }; return kind === 'schedule' ? generateTournamentSchedule(current, { ...options, numEncounters: Number(form.encounters) }) : generateTournamentBracket(current, { ...options, qualifiers: Number(form.qualifiers), includeThirdPlace: form.bronze }); }, () => setConfirmation('')); };
  const timing = kind => <div className="ta-grid"><label>{kind === 'bracket' ? 'Początek fazy pucharowej (opcjonalnie)' : 'Początek turnieju'}<input type="datetime-local" required={kind === 'schedule'} value={kind === 'bracket' ? form.bracketStart : form.start} onChange={event => { setConfirmation(''); change(kind === 'bracket' ? 'bracketStart' : 'start', event.target.value); }} />{kind === 'bracket' && <small>Domyślnie po zakończeniu grup.</small>}</label><label>Boiska (oddziel przecinkiem)<input required value={form.courts} onChange={event => { setConfirmation(''); change('courts', event.target.value); }} /></label><label>Czas meczu (min)<input type="number" min="1" max="180" required value={form.duration} onChange={event => { setConfirmation(''); change('duration', event.target.value); }} /></label><label>Przerwa między meczami (min)<input type="number" min="0" max="120" required value={form.interval} onChange={event => { setConfirmation(''); change('interval', event.target.value); }} /></label></div>;
  const partial = tournament.schedulePartial === true;
  return <div className="ta-generators">
    {!partial && !hasTimedGroups(tournament) && <details><summary>Ułóż terminarz grup</summary>{scheduleLocked ? <p className="ta-note">Nie można zastąpić terminarza rozegranego turnieju.</p> : <form className="ta-form" onSubmit={event => generate(event, 'schedule')}>{timing('schedule')}<label>System rozgrywek<select value={form.encounters} onChange={event => { setConfirmation(''); change('encounters', event.target.value); }}><option value="1">Jeden mecz z każdym</option><option value="2">Mecz i rewanż</option></select></label>{confirmation === 'schedule' && <p className="ta-warning">Zastąpić nierozpoczęte mecze nowym terminarzem?{tournament.matches.some(match => match.stage !== 'group') && ' W razie potrzeby godziny drabinki przesuną się po zakończeniu grup.'}</p>}<div className="ta-actions">{confirmation === 'schedule' && <button type="button" className="ta-secondary" onClick={() => setConfirmation('')}>Anuluj</button>}<Submit busy={busy}>{confirmation === 'schedule' ? 'Zastąp terminarz' : 'Ułóż terminarz'}</Submit></div></form>}</details>}
    {!partial && <details><summary>Utwórz drabinkę</summary>{bracketLocked ? <p className="ta-note">Nie można zastąpić rozegranej drabinki.</p> : <form className="ta-form" onSubmit={event => generate(event, 'bracket')}>{timing('bracket')}<div className="ta-grid"><label>Liczba drużyn<select value={form.qualifiers} onChange={event => { setConfirmation(''); change('qualifiers', event.target.value); }}>{[2, 4, 8, 16].map(count => <option key={count} value={count}>{count}</option>)}</select></label><label className="ta-checkbox"><input type="checkbox" checked={form.bronze} onChange={event => { setConfirmation(''); change('bronze', event.target.checked); }} />Mecz o 3. miejsce</label></div>{confirmation === 'bracket' && <p className="ta-warning">Zastąpić nierozpoczęte mecze pucharowe nową drabinką?</p>}<div className="ta-actions">{confirmation === 'bracket' && <button type="button" className="ta-secondary" onClick={() => setConfirmation('')}>Anuluj</button>}<Submit busy={busy}>{confirmation === 'bracket' ? 'Zastąp drabinkę' : 'Utwórz drabinkę'}</Submit></div></form>}</details>}
  </div>;
}

function MatchTiming({ tournament, match, submit, busy }) {
  const [form, change] = useDraft({ kickoff: localTime(match.kickoff, tournament.timezone), court: match.court || '' });
  return <details className="ta-timing"><summary>Termin i boisko</summary><form className="ta-form" onSubmit={event => submit(event, current => updateTournamentMatch(current, match.id, { kickoff: timestamp(form.kickoff, tournament.timezone), court: form.court }))}><div className="ta-grid"><label>Termin meczu<input type="datetime-local" required value={form.kickoff} onChange={event => change('kickoff', event.target.value)} /></label><label>Boisko<input value={form.court} maxLength={80} onChange={event => change('court', event.target.value)} /></label></div><div className="ta-actions"><Submit busy={busy}>Zapisz termin</Submit></div></form></details>;
}

function Matches({ tournament, submit, commit, busy, access }) {
  const admin = access === undefined || access?.admin;
  const settings = admin || access?.settings;
  const results = admin || access?.enter || access?.edit;
  const [selected, setSelected] = useState(''); const [team, setTeam] = useState('all'); const [stage, setStage] = useState('all');
  const matches = useMemo(() => byKickoff(resolveTournamentMatches(tournament)), [tournament]);
  const visible = matches.filter(match =>
    (team === 'all' || match.homeTeamId === team || match.awayTeamId === team) &&
    (stage === 'all' || match.stage === stage || stage === 'group:' + match.groupId));
  const current = visible.find(match => match.id === selected) || visible.find(match => match.status === 'live') ||
    (hasTimedGroups(tournament) && visible.find(match => match.status === 'scheduled')) || visible[0];
  // Keep the selected match after changing its time and therefore its list position.
  const currentId = current?.id;
  const nextGame = current?.status === 'finished' && hasTimedGroups(tournament)
    ? visible.slice(visible.indexOf(current) + 1).find(match => match.status !== 'finished' && match.homeTeamId && match.awayTeamId)
    : null;
  useEffect(() => { if (currentId && currentId !== selected) setSelected(currentId); }, [selected, currentId]);
  const teamName = (id, source) => teamById(tournament, id)?.name || sourceLabel(tournament, source);
  const resultKey = current ? JSON.stringify([Boolean(admin || access?.edit), current.id, current.homeTeamId, current.awayTeamId, current.status, current.homeScore, current.awayScore, current.homePenalties, current.awayPenalties, current.shootout, current.walkoverWinnerId, current.events]) : '';
  return <>
    <GroupTies tournament={tournament} submit={submit} busy={busy} pendingOnly canDecide={Boolean(settings || access?.edit)} />
    <h3>Mecze</h3>
    {settings && tournament.schedulePartial && <p className="ta-note">W terminarzu jest {matches.length} potwierdzonych spotkań. Czas gry, punktację i kryteria tabeli ustalisz w „Ustawieniach” przed pierwszym meczem.</p>}
    {admin && !hasQualifyingGroups(tournament) && <Generators tournament={tournament} submit={submit} busy={busy} />}
    {!!matches.length && <>
      <div className="ta-grid ta-match-filters">
        <label>Drużyna<select value={team} onChange={event => setTeam(event.target.value)}>
          <option value="all">Wszystkie drużyny</option>
          {tournament.teams.map(item => <option value={item.id} key={item.id}>{item.name}</option>)}
        </select></label>
        <label>Etap<select value={stage} onChange={event => setStage(event.target.value)}>
          <option value="all">Wszystkie etapy</option>
          {tournament.groups.filter(group => group.timeWindow).map(group =>
            <option key={group.id} value={'group:' + group.id}>{group.name} · {group.timeWindow}</option>)}
          {Object.entries(STAGES).filter(([id]) => matches.some(match => match.stage === id)).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
        </select></label>
      </div>
      <label className="ta-match-select">Mecz<select value={current?.id || ''} onChange={event => setSelected(event.target.value)}>
        {visible.map(match => {
          const time = localTime(match.kickoff, tournament.timezone);
          const group = tournament.groups.find(item => item.id === match.groupId);
          const score = match.status === 'scheduled' ? '—' : match.homeScore + ':' + match.awayScore;
          return <option key={match.id} value={match.id}>
            {group?.timeWindow ? time.slice(-5) : time.replace('T', ' ')} · {match.stageLabel || group?.name || STAGES[match.stage]} · {match.status === 'live' && 'LIVE · '}{teamName(match.homeTeamId, match.homeSource)} {score} {teamName(match.awayTeamId, match.awaySource)}
          </option>;
        })}
        {!visible.length && <option value="">Brak meczów</option>}
      </select></label>
    </>}
    {current && <>
      {(admin || access?.schedule) && <MatchTiming key={current.id} tournament={tournament} match={current} submit={submit} busy={busy} />}
      {results && (current.homeTeamId && current.awayTeamId
        ? <TournamentMatchEditor key={resultKey} tournament={tournament} match={current} saving={busy} access={access}
          onSave={(id, patch) => commit(currentTournament => updateTournamentMatch(currentTournament, id, patch), { silentError: true, message: 'Zapisano mecz.' })} />
        : <p className="ta-note" role="status">
          <strong>{teamName(current.homeTeamId, current.homeSource)} — {teamName(current.awayTeamId, current.awaySource)}</strong>
          <br />Oczekiwanie na wyniki poprzedniego etapu.
        </p>)}
      {nextGame && <button className="ta-secondary ta-next-game" type="button" disabled={busy} onClick={() => setSelected(nextGame.id)}>
        Kolejny mecz na liście · {localTime(nextGame.kickoff, tournament.timezone).slice(-5)} · {teamName(nextGame.homeTeamId)} – {teamName(nextGame.awayTeamId)}
      </button>}
    </>}
    {!matches.length && <p className="ta-note">Brak meczów</p>}
  </>;
}

export default function TournamentAdmin({ tournament, onSave, saving = false, startInMatches = false, access }) {
  const admin = access === undefined || access?.admin;
  const allowed = {
    settings: access?.settings,
    teams: access?.roster || access?.teamCreate || access?.teamEdit || access?.teamDelete ||
      access?.playerCreate || access?.playerEdit || access?.playerDelete,
    groups: access?.settings || access?.edit,
    matches: access?.enter || access?.edit || access?.schedule,
    awards: false,
  };
  const tabs = TABS.filter(([id]) => admin || allowed[id]);
  const [selectedTab, setTab] = useState(() => startInMatches && tournament.matches.length ? 'matches' : 'settings');
  const tab = tabs.some(([id]) => id === selectedTab) ? selectedTab : allowed.matches ? 'matches' : tabs[0]?.[0];
  const [working, setWorking] = useState(false);
  const [error, setError] = useState(''); const [notice, setNotice] = useState('');
  const lock = useRef(false); const activeTournament = useRef(tournament);
  activeTournament.current = tournament;
  const busy = saving || working;
  const commit = async (transform, { silentError = false, message = 'Zapisano zmiany.' } = {}) => {
    if (lock.current || saving) throw new Error('Poczekaj na zakończenie zapisu.');
    lock.current = true; setWorking(true); setError(''); setNotice('');
    try { const next = transform(activeTournament.current); await onSave(next); setNotice(message); return next; }
    catch (failure) { const issue = failure instanceof Error ? failure : new Error('Nie udało się zapisać zmian.'); if (!silentError) setError(issue.message); throw issue; }
    finally { lock.current = false; setWorking(false); }
  };
  const submit = (event, transform, afterSave) => { event?.preventDefault(); return commit(transform).then(next => { afterSave?.(next); }).catch(() => {}); };
  useEffect(() => { setError(''); setNotice(''); }, [tournament.id]);
  if (!tab) return <p role="alert">Brak uprawnień do prowadzenia tego turnieju.</p>;
  return <section className="tournament-admin" aria-label="Zarządzanie turniejem">
    <nav className="ta-tabs" aria-label="Zarządzanie turniejem">
      {tabs.map(([id, label]) => <button type="button" key={id} aria-pressed={tab === id} disabled={busy}
        onClick={() => { setTab(id); setError(''); setNotice(''); }}>{label}</button>)}
    </nav>
    {error && <div className="ta-feedback is-error" role="alert"><span>{error}</span><button type="button" aria-label="Zamknij błąd" onClick={() => setError('')}><X size={15} /></button></div>}
    {notice && <div className="ta-feedback" role="status"><Check size={16} /><span>{notice}</span></div>}
    <fieldset className="ta-body" disabled={busy}
      onChangeCapture={() => setNotice('')}
      onClickCapture={event => { if (event.target.closest('button')) setNotice(''); }}>
      {tab === 'settings' && <Settings tournament={tournament} submit={submit} busy={busy} admin={admin} />}
      {tab === 'teams' && <Teams tournament={tournament} submit={submit} busy={busy} access={access} />}
      {tab === 'groups' && <Groups tournament={tournament} submit={submit} busy={busy} admin={admin} />}
      {tab === 'matches' && <Matches tournament={tournament} submit={submit} commit={commit} busy={busy} access={access} />}
      {tab === 'awards' && <Awards tournament={tournament} submit={submit} busy={busy} />}
    </fieldset>
  </section>;
}
