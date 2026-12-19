import React, { useId, useState } from 'react';
import { Save, Trash2, Trophy } from 'lucide-react';
import { tournamentAwardLabels, upsertTournamentAward, removeTournamentAward } from '../lib/tournamentManagement';
import './TournamentAwards.css';

const empty = { label: '', teamId: '', playerId: '', value: '', unit: '' };
const suggestions = [...Object.values(tournamentAwardLabels), 'Król asyst', 'Fair play'];

export default function Awards({ tournament, submit, busy }) {
  const [form, setForm] = useState(empty);
  const [deleting, setDeleting] = useState('');
  const listId = useId();
  const awards = tournament.awards || [];
  const teams = tournament.teams.filter(team => team.players?.length);
  const roster = teams.find(team => team.id === form.teamId)?.players || [];
  const change = key => event => setForm({ ...form, [key]: event.target.value });
  const save = event => submit(event, current => upsertTournamentAward(current, form), () => setForm(empty));
  const edit = award => {
    setDeleting('');
    setForm({ id: award.id, label: award.label, teamId: award.teamId, playerId: award.playerId || '',
      value: award.value ?? '', unit: award.unit || '' });
  };
  const remove = id => submit(null, current => removeTournamentAward(current, id), () => {
    setDeleting('');
    if (form.id === id) setForm(empty);
  });
  return <section className="ta-awards">
    <h3>Wyróżnienia indywidualne</h3>
    <p className="ta-note">Zapisane wyróżnienia będą widoczne na stronie turnieju.</p>
    {!!awards.length && <ul className="ta-person-list">{awards.map(award => <li key={award.id}>
      <Trophy aria-hidden="true" size={18} />
      <span className="ta-person-name">
        <strong>{award.label}</strong>
        {award.playerName} · {tournament.teams.find(team => team.id === award.teamId)?.name}
        {award.value != null && <> · {award.value} {award.unit}</>}
      </span>
      {deleting === award.id ? <span className="ta-confirm">
        <span>Usunąć wyróżnienie?</span>
        <button type="button" className="ta-danger" onClick={() => remove(award.id)}>Usuń</button>
        <button type="button" className="ta-secondary" onClick={() => setDeleting('')}>Anuluj</button>
      </span> : <span className="ta-row-actions">
        <button type="button" className="ta-link" onClick={() => edit(award)}>Edytuj</button>
        <button type="button" className="ta-icon" aria-label={'Usuń wyróżnienie ' + award.label + ' ' + award.playerName}
          onClick={() => setDeleting(award.id)}><Trash2 size={16} /></button>
      </span>}
    </li>)}</ul>}
    {!teams.length ? <p className="ta-warning">W zakładce „Drużyny” dodaj zawodników do kadr, aby wybrać laureatów.</p> :
      <form className="ta-form" onSubmit={save}>
        <h4>{form.id ? 'Edytuj wyróżnienie' : 'Nowe wyróżnienie'}</h4>
        <div className="ta-grid">
          <label className="ta-wide">Kategoria
            <input required maxLength={120} list={listId} placeholder="Wybierz z listy lub wpisz własną kategorię"
              value={form.label} onChange={change('label')} />
            <datalist id={listId}>{suggestions.map(value => <option key={value} value={value} />)}</datalist>
          </label>
          <label>Drużyna<select required value={form.teamId} onChange={event => setForm({ ...form, teamId: event.target.value, playerId: '' })}>
            <option value="">Wybierz drużynę z kadrą</option>
            {teams.map(team => <option key={team.id} value={team.id}>{team.name}</option>)}
          </select></label>
          <label>Zawodnik<select required value={form.playerId} disabled={!roster.length} onChange={change('playerId')}>
            <option value="">Wybierz zawodnika</option>
            {roster.map(player => <option key={player.id} value={player.id}>
              {player.number != null && '#' + player.number + ' · '}{player.name}
            </option>)}
          </select></label>
          <label>Wynik (opcjonalnie)<input type="number" min="0" max="9999" value={form.value} onChange={change('value')} placeholder="Np. 10" /></label>
          <label>Jednostka (opcjonalnie)<input maxLength={40} value={form.unit} onChange={change('unit')} placeholder="Np. goli" /></label>
        </div>
        <div className="ta-actions">
          {form.id && <button type="button" className="ta-secondary" onClick={() => setForm(empty)}>Anuluj edycję</button>}
          <button type="submit" className="ta-primary" disabled={busy || !form.playerId || !form.label.trim()}>
            <Save size={15} />{form.id ? 'Zapisz wyróżnienie' : 'Dodaj wyróżnienie'}
          </button>
        </div>
      </form>}
  </section>;
}
