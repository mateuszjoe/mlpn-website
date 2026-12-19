import React, { useState } from 'react';
import { Check, Undo2, X } from 'lucide-react';
import { getShootoutScore } from '../lib/tournamentEngine';

export default function TournamentShootout({ teams, form, change, save }) {
  const { status, shootout, homePenalties, awayPenalties } = form;
  const [selected, setSelected] = useState({});
  const [manual, setManual] = useState(false);
  const missingRoster = teams.some(team => !team.players?.length);
  const hasAttempts = shootout.length > 0;
  const last = shootout[shootout.length - 1];
  const lastTeam = teams.find(team => team.id === last?.teamId);
  const lastPlayer = lastTeam?.players?.find(player => player.id === last.playerId);
  const hasTotals = homePenalties !== '' || awayPenalties !== '';
  const live = status === 'live';
  const useTotals = !hasAttempts && (missingRoster || hasTotals || !live || manual);
  const { home, away } = getShootoutScore({ ...form, homeTeamId: teams[0].id, awayTeamId: teams[1].id });
  const totals = [home, away];
  const updateShots = (next, warning) => save({
    ...form, status: 'live', shootout: next, homePenalties: '', awayPenalties: '',
  }, warning);
  const takeShot = async (teamId, playerId, scored) => {
    if (await updateShots([...shootout, { teamId, playerId, scored }])) {
      setSelected(current => ({ ...current, [teamId]: '' }));
    }
  };
  return <section className="tme-shootout" aria-label="Rzuty karne">
    <h4>Rzuty karne</h4>
    {missingRoster && <p>Do zapisu każdej próby dodaj zawodników obu drużyn w zakładce „Drużyny”. Możesz też wpisać wynik zbiorczy.</p>}
    {useTotals ? <>
      <div className="tc-editor-penalties">
        {teams.map((team, index) => {
          const field = index ? 'awayPenalties' : 'homePenalties';
          return <label key={team.id}>Karne: {team.name}
            <input type="number" min="0" max="999" step="1" inputMode="numeric"
              value={form[field]} onChange={event => change(field, event.target.value)} />
          </label>;
        })}
      </div>
      {live && !missingRoster && !hasTotals && <button className="tc-secondary" type="button" onClick={() => setManual(false)}>Zapisuj każdą próbę</button>}
    </> : <>
      <div className="tme-sides">
        {teams.map((team, index) => {
          const attempts = shootout.filter(shot => shot.teamId === team.id);
          const playerId = selected[team.id] || '';
          const canShoot = shootout.length < 500 && team.players?.some(player => player.id === playerId);
          return <section className="tme-side" key={team.id} aria-label={team.name}>
            <strong>{team.name}</strong>
            <div className="tme-tally" aria-live="polite">
              <b>{totals[index]}</b> z {attempts.length} {attempts.length === 1 ? 'próby' : 'prób'}
            </div>
            {live && !missingRoster && <>
              <label>Wykonawca
                <select aria-label={`Wykonawca: ${team.name}`} value={playerId}
                  onChange={event => setSelected({ ...selected, [team.id]: event.target.value })}>
                  <option value="">Wybierz</option>
                  {team.players.map(player => <option value={player.id} key={player.id}>
                    {player.number != null ? player.number + ' · ' : ''}{player.name}
                  </option>)}
                </select>
              </label>
              <div className="tme-shots">
                <button type="button" className="tc-primary tme-go" aria-label={`Gol: ${team.name}`}
                  disabled={!canShoot} onClick={() => takeShot(team.id, playerId, true)}><Check size={17} />Gol</button>
                <button type="button" className="tc-secondary" aria-label={`Pudło: ${team.name}`}
                  disabled={!canShoot} onClick={() => takeShot(team.id, playerId, false)}><X size={17} />Pudło</button>
              </div>
            </>}
            <ol>
              {attempts.map((shot, position) => <li key={position}>
                {shot.scored ? <Check size={16} aria-label="Gol" /> : <X size={16} aria-label="Pudło" />}
                {team.players?.find(player => player.id === shot.playerId)?.name || 'Zawodnik nieustalony'}
              </li>)}
            </ol>
          </section>;
        })}
      </div>
      {hasAttempts ? <>
        <p className="tme-last">
          Ostatnia próba · <strong>{lastPlayer?.name || 'Zawodnik nieustalony'}</strong> ({lastTeam?.name}) · {last.scored ? 'gol' : 'pudło'}
          {!live && <span>Cofnij próbę, aby wznowić mecz i poprawić strzał.</span>}
        </p>
        <button type="button" className="tc-secondary" onClick={() => updateShots(shootout.slice(0, -1),
          live ? '' : 'Cofnięcie ostatniej próby wznowi zakończony mecz.')}>
          <Undo2 size={16} />Cofnij ostatnią próbę
        </button>
        {shootout.length > 1 && <button type="button" className="tc-text-button"
          onClick={() => updateShots([], 'Usuniesz wszystkie próby i przywrócisz mecz do gry. Wynik z gry pozostanie bez zmian.')}>Wyczyść serię</button>}
      </> : <button type="button" className="tc-secondary" onClick={() => setManual(true)}>Wpisz wynik zbiorczy</button>}
    </>}
    {live && <button className="tc-primary" type="button"
      disabled={useTotals ? homePenalties === '' || awayPenalties === '' || Number(homePenalties) === Number(awayPenalties) : totals[0] === totals[1]}
      onClick={() => save({ ...form, status: 'finished' })}>Zakończ karne i mecz</button>}
  </section>;
}
