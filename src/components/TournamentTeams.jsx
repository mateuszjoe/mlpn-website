import React, { useMemo, useState } from 'react';
import { ArrowRightLeft, Plus, Save, Trash2 } from 'lucide-react';
import {
  upsertTournamentTeam, removeTournamentTeam, replaceTournamentTeam, tournamentTeamLinks,
  upsertTournamentPlayer, removeTournamentPlayer, tournamentPlayerLock,
  tournamentGroupOpenings, joinTournamentGroup,
} from '../lib/tournamentManagement';
import { byKickoff } from '../lib/tournamentSchedule';
import './TournamentTeams.css';

function TeamForm({ team, submit, onSaved, busy }) {
  const [name, setName] = useState(team?.name || '');
  const [shortName, setShortName] = useState(team?.shortName || '');
  const [logo, setLogo] = useState(team?.logo || '');
  const save = event => submit(event, current => upsertTournamentTeam(current, {
    id: team?.id, name, shortName: shortName.trim() || name.trim(), logo,
  }), onSaved);
  return <form className="ta-form ta-team-form" onSubmit={save}>
    <h3>{team ? 'Edytuj drużynę' : 'Dodaj drużynę'}</h3>
    <div className="ta-grid">
      <label>Nazwa drużyny<input required value={name} maxLength={120} onChange={event => setName(event.target.value)} /></label>
      <label>Skrót<input value={shortName} maxLength={150} onChange={event => setShortName(event.target.value)} /></label>
      <label className="ta-wide">Logo (adres URL)<input value={logo} maxLength={2000} placeholder="https://…" onChange={event => setLogo(event.target.value)} /></label>
    </div>
    <div className="ta-actions"><button className="ta-primary" type="submit" disabled={busy}>
      <Save size={15} />{team ? 'Zapisz drużynę' : 'Dodaj drużynę'}
    </button></div>
  </form>;
}

function Roster({ tournament, team, submit, busy, access }) {
  const [deleting, setDeleting] = useState('');
  const [draft, setForm] = useState({ name: '', number: '' });
  const canAdd = access?.admin || access?.roster || access?.playerCreate;
  const canRemove = access?.admin || access?.roster || access?.playerDelete;
  const canEdit = id => access?.admin || (access?.playerEdit &&
    !tournament.awards?.some(award => award.playerId === id));
  const form = draft.id && (!canEdit(draft.id) || !team.players?.some(player => player.id === draft.id))
    ? { name: '', number: '' } : draft;
  const clear = () => setForm({ name: '', number: '' });
  const save = event => submit(event, current => upsertTournamentPlayer(current, team.id, {
    ...form, number: form.number === '' ? null : Number(form.number),
  }), clear);
  const remove = id => submit(null, current => removeTournamentPlayer(current, team.id, id), () => {
    setDeleting('');
    if (form.id === id) clear();
  });
  return <section className="ta-roster">
    <h3>Kadra · {team.name}</h3>
    {(canAdd || form.id) && <form className="ta-form ta-player-form" onSubmit={save}>
      <div className="ta-grid">
        <label>Imię i nazwisko<input required maxLength={150} value={form.name} onChange={event => setForm({ ...form, name: event.target.value })} /></label>
        <label>Numer<input type="number" min="0" max="999" value={form.number} onChange={event => setForm({ ...form, number: event.target.value })} /></label>
      </div>
      <div className="ta-actions">
        {form.id && <button type="button" className="ta-secondary" onClick={clear}>Anuluj edycję</button>}
        <button type="submit" className="ta-primary" disabled={busy}><Save size={15} />{form.id ? 'Zapisz zawodnika' : 'Dodaj zawodnika'}</button>
      </div>
    </form>}
    <ul className="ta-person-list">{(team.players || []).map(person => {
      const lock = tournamentPlayerLock(tournament, person.id);
      const editable = canEdit(person.id);
      return <li key={person.id}>
        <span className="ta-number">{person.number ?? '—'}</span>
        <span className="ta-person-name">{person.name}{lock && <small>{lock}</small>}</span>
        {canRemove && !lock && deleting === person.id ? <span className="ta-confirm">
          <span>Usunąć zawodnika?</span>
          <button type="button" className="ta-danger" onClick={() => remove(person.id)}>Usuń</button>
          <button type="button" className="ta-secondary" onClick={() => setDeleting('')}>Anuluj</button>
        </span> : (editable || canRemove) && <span className="ta-row-actions">
          {editable && <button type="button" className="ta-link" onClick={() => {
            setDeleting(''); setForm({ id: person.id, name: person.name, number: person.number ?? '' });
          }}>Edytuj</button>}
          {canRemove && <button type="button" className="ta-icon" aria-label={'Usuń zawodnika ' + person.name}
            title={lock || 'Usuń zawodnika'} disabled={!!lock} onClick={() => setDeleting(person.id)}><Trash2 size={15} /></button>}
        </span>}
      </li>;
    })}</ul>
    {!team.players?.length && <p className="ta-note">Brak zawodników</p>}
  </section>;
}

function TeamChange({ tournament, team, links, candidates, replacing, submit, onClose, busy, admin }) {
  const [replacement, setReplacement] = useState('');
  const teamName = id => tournament.teams.find(item => item.id === id)?.name || 'Do ustalenia';
  const time = new Intl.DateTimeFormat('pl-PL', { hour: '2-digit', minute: '2-digit', timeZone: tournament.timezone || 'Europe/Warsaw' });
  const save = event => submit(event, current => replacing
    ? replaceTournamentTeam(current, team.id, replacement)
    : removeTournamentTeam(current, team.id, { removeFixtures: admin }), () => onClose(replacement));
  return <form className="ta-form ta-team-change" onSubmit={save}>
    <strong>{replacing ? 'Zastąpić' : 'Usunąć'} drużynę {team.name}?</strong>
    <p>{links.groups.map(group => group.name).join(', ') || 'Bez grupy'} · Zawodników do usunięcia: {team.players?.length || 0}</p>
    {replacing && <label>Drużyna na zmianę<select required value={replacement} onChange={event => setReplacement(event.target.value)}>
      <option value="">Wybierz drużynę bez grupy i meczów</option>
      {candidates.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
    </select></label>}
    {replacing && !candidates.length && <p>Najpierw dodaj nową drużynę. Pozostaw ją bez grupy i meczów.</p>}
    {links.matches.length > 0 && <>
      <p>{replacing ? 'Nowa drużyna zachowa swoją kadrę i przejmie terminy spotkań' : 'Z terminarza znikną tylko poniższe spotkania'} ({links.matches.length})</p>
      <ul>{byKickoff(links.matches).map(match => <li key={match.id}>
        {match.kickoff && <b>{time.format(new Date(match.kickoff))} </b>}
        {teamName(match.homeTeamId)} – {teamName(match.awayTeamId)}
      </li>)}</ul>
    </>}
    <div className="ta-actions">
      <button type="button" className="ta-secondary" onClick={() => onClose()}>Anuluj</button>
      <button type="submit" className="ta-danger" disabled={busy || (replacing && !replacement)}>{replacing ? 'Zastąp drużynę' : 'Usuń drużynę'}</button>
    </div>
  </form>;
}

function GroupEntry({ tournament, team, openings, submit, busy }) {
  const [groupId, setGroupId] = useState('');
  const [times, setTimes] = useState({});
  const entry = openings.find(item => item.group.id === groupId);
  const duration = tournament.matchMinutes ?? 12;
  const overlaps = (time, at) => time && Math.abs(entry.slots.find(item => item.time === time).at - at) < duration * 60000;
  const save = event => submit(event, current => joinTournamentGroup(current, team.id, groupId, times));
  if (!openings.length) return <p className="ta-warning">
    W grupach, które jeszcze nie zaczęły gry, brakuje miejsca na komplet meczów. Drużyna bez grupy pozostanie w rezerwie.
    Wybierz „Zastąp” przy wycofującej się drużynie, aby przejąć jej terminy. Po usunięciu drużyny możesz też ręcznie przypisać wolne godziny.
  </p>;
  if (!team) return <p className="ta-note">Po zapisaniu drużyny możesz przypisać jej grupę i godziny spotkań.</p>;
  return <form className="ta-form ta-group-entry" onSubmit={save}>
    <h4>Dodaj do terminarza · {team.name}</h4>
    <label>Grupa pierwszej fazy<select required value={groupId} onChange={event => {
      setGroupId(event.target.value); setTimes({});
    }}>
      <option value="">Wybierz grupę z wolnymi terminami</option>
      {openings.map(({ group }) => <option key={group.id} value={group.id}>{group.name} · {group.timeWindow}</option>)}
    </select></label>
    {entry && <>
      <p className="ta-note">Wybierz początek każdego meczu. Czas na jedno spotkanie wynosi {duration} min. Pozostałe mecze zachowają swoje godziny.</p>
      <div className="ta-grid">{entry.group.teamIds.map(id => <label key={id}>
        {tournament.teams.find(item => item.id === id).name}
        <select required value={times[id] || ''} onChange={event => setTimes({ ...times, [id]: event.target.value })}>
          <option value="">Wybierz godzinę</option>
          {entry.slots.map(({ at, time }) => <option value={time} key={at}
            disabled={entry.group.teamIds.some(other => other !== id && overlaps(times[other], at))}>{time}</option>)}
        </select>
      </label>)}</div>
      <div className="ta-actions">
        <button type="submit" className="ta-primary" disabled={busy || !entry.group.teamIds.every(id => times[id])}>
          <Save size={15} />Dodaj drużynę i mecze do grupy
        </button>
      </div>
    </>}
  </form>;
}

export default function Teams({ tournament, submit, busy, access = { admin: true } }) {
  const [selected, setSelected] = useState('');
  const [action, setAction] = useState('');
  const [search, setSearch] = useState('');
  const team = tournament.teams.find(item => item.id === selected);
  const admin = access?.admin === true;
  const canCreate = admin || access?.teamCreate;
  const canEdit = admin || access?.teamEdit;
  const openings = useMemo(() => admin ? tournamentGroupOpenings(tournament) : [], [admin, tournament]);
  const timedGroups = admin && tournament.singleCourt && !tournament.isImported && !tournament.isPartialArchive &&
    ['upcoming', 'live'].includes(tournament.status) && tournament.groups.some(group => group.phase === 0 && group.timeWindow);
  const select = id => { setSelected(id); setAction(''); };
  const links = new Map(tournament.teams.map(item => [item.id, tournamentTeamLinks(tournament, item.id)]));
  const canDelete = item => admin || (access?.teamDelete && !item.players?.length &&
    !links.get(item.id).assigned && !links.get(item.id).blocked);
  const canChange = team && !links.get(team.id).blocked &&
    ((action === 'replace' && admin && links.get(team.id).assigned) || (action === 'remove' && canDelete(team)));
  const candidates = tournament.teams.filter(item => !links.get(item.id).assigned && !links.get(item.id).blocked);
  const visible = tournament.teams.filter(item => item.name.toLocaleLowerCase('pl').includes(search.toLocaleLowerCase('pl').trim()));
  const afterSave = next => {
    if (!team) {
      setSearch('');
      select(next.teams.find(item => !links.has(item.id))?.id || '');
    }
  };
  return <div className="ta-teams">
    <div className="ta-heading">
      <h3>Drużyny <span>({tournament.teams.length})</span></h3>
      {canCreate && <button type="button" className="ta-secondary" onClick={() => { select(''); setSearch(''); }}><Plus size={15} />Dodaj drużynę</button>}
    </div>
    {tournament.teams.length > 6 && <input type="search" aria-label="Szukaj drużyny" placeholder="Szukaj drużyny…"
      value={search} onChange={event => { setSearch(event.target.value); setAction(''); }} />}
    <ul className="ta-team-list">{visible.map(item => {
      const { groups, assigned, blocked } = links.get(item.id);
      const chooseAction = kind => { setSelected(item.id); setAction(kind); };
      return <li key={item.id} className={selected === item.id ? 'is-selected' : ''}>
        <button type="button" className="ta-team-name" onClick={() => select(item.id)} aria-pressed={selected === item.id}>
          <strong>{item.name}</strong>
          <small>{groups.map(group => group.name).join(', ') || 'Bez grupy'} · Kadra: {item.players?.length || 0}</small>
        </button>
        {admin && assigned && !blocked && <button type="button" className="ta-link" aria-label={'Zastąp drużynę ' + item.name}
          onClick={() => chooseAction('replace')}><ArrowRightLeft size={15} />Zastąp</button>}
        {canDelete(item) && <button type="button" className="ta-icon" aria-label={'Usuń drużynę ' + item.name} title={blocked || 'Usuń drużynę'}
          disabled={!!blocked} onClick={() => chooseAction('remove')}><Trash2 size={16} /></button>}
      </li>;
    })}</ul>
    {!visible.length && search && <p className="ta-note">Nie znaleziono drużyny.</p>}
    {admin && team && links.get(team.id).blocked && <p className="ta-note">{links.get(team.id).blocked} Możesz edytować jej dane i kadrę.</p>}
    {canChange ? <TeamChange key={team.id + action} tournament={tournament} team={team} links={links.get(team.id)} admin={admin}
      candidates={candidates} replacing={action === 'replace'} submit={submit} busy={busy}
      onClose={next => { if (next !== undefined) setSearch(''); select(next ?? selected); }} /> : <>
      {(team ? canEdit : canCreate) && <TeamForm key={'team-' + selected} team={team} submit={submit} onSaved={afterSave} busy={busy} />}
      {timedGroups && (!team || candidates.includes(team)) && <GroupEntry key={'join-' + selected} tournament={tournament}
        openings={openings} team={team} submit={submit} busy={busy} />}
      {team && <Roster key={team.id} tournament={tournament} team={team} submit={submit} busy={busy} access={access} />}
    </>}
  </div>;
}
