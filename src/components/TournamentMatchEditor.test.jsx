import React from 'react';
import { createRoot } from 'react-dom/client';
import { act, Simulate } from 'react-dom/test-utils';
import TournamentMatchEditor from './TournamentMatchEditor';
import { createManagedTournament, upsertTournamentTeam, upsertTournamentPlayer, setTournamentGroups, generateTournamentSchedule, generateTournamentBracket } from '../lib/tournamentManagement';
import { updateTournamentMatch, resolveTournamentMatches } from '../lib/tournamentEngine';

let host;
let root;
function scheduledTournament() {
  let tournament = createManagedTournament({ name: 'Puchar', date: '2026-12-20', location: 'Halinów' });
  ['Alfa', 'Beta', 'Gamma', 'Delta'].forEach(name => { tournament = upsertTournamentTeam(tournament, { name }); });
  tournament.teams.forEach(team => { tournament = upsertTournamentPlayer(tournament, team.id, { name: 'Zawodnik ' + team.name, number: 7 }); });
  tournament = setTournamentGroups(tournament, [{ name: 'A', teamIds: tournament.teams.slice(0, 2).map(team => team.id), advancing: 2 }, { name: 'B', teamIds: tournament.teams.slice(2).map(team => team.id), advancing: 2 }]);
  return generateTournamentSchedule(tournament, { startTime: '2026-12-20T09:00:00+01:00', durationMinutes: 10, breakMinutes: 2, courts: ['Boisko 1'] });
}
function completedTournament() {
  let tournament = scheduledTournament();
  tournament.matches.forEach(match => { tournament = updateTournamentMatch(tournament, match.id, { status: 'finished', homeScore: 2, awayScore: 0 }); });
  tournament = generateTournamentBracket(tournament, { qualifiers: 4, includeThirdPlace: false });
  tournament.matches.filter(match => match.stage === 'semifinal').forEach(match => { tournament = updateTournamentMatch(tournament, match.id, { status: 'finished', homeScore: 1, awayScore: 0 }); });
  const final = tournament.matches.find(match => match.stage === 'final');
  return updateTournamentMatch(tournament, final.id, { status: 'finished', homeScore: 3, awayScore: 1 });
}
beforeEach(() => { global.IS_REACT_ACT_ENVIRONMENT = true; host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); });
afterEach(async () => { await act(async () => root.unmount()); host.remove(); });
const render = async (tournament, matchId, onSave, access) => act(async () => root.render(<TournamentMatchEditor tournament={tournament} match={resolveTournamentMatches(tournament).find(match => match.id === matchId)} onSave={onSave} access={access} />));
const change = async (element, value) => act(async () => Simulate.change(element, { target: { value } }));
const click = async element => act(async () => Simulate.click(element, { button: 0 }));
const submit = async () => act(async () => Simulate.submit(host.querySelector('form')));
const button = text => [...host.querySelectorAll('button')].find(element => element.textContent.trim() === text);
const scores = () => host.querySelectorAll('.tc-editor-score input');
const confirmLabel = 'Zmień wynik i wyczyść kolejne mecze';

test('entry staff cannot clear a completed final even when the semifinal is still marked live', async () => {
  const tournament = completedTournament();
  const semifinal = tournament.matches.find(match => match.stage === 'semifinal');
  semifinal.status = 'live';
  const onSave = jest.fn();
  await render(tournament, semifinal.id, onSave, { enter: true });
  await change(scores()[1], '2');
  await click(button('Zakończ mecz'));
  expect(host.textContent).toContain('usunęłaby wynik zakończonego meczu');
  expect(button(confirmLabel)).toBeUndefined();
  expect(onSave).not.toHaveBeenCalled();
});

test('changing a semifinal winner requires confirmation before a completed final can be cleared', async () => {
  const tournament = completedTournament();
  const semifinal = tournament.matches.find(match => match.stage === 'semifinal');
  const final = tournament.matches.find(match => match.stage === 'final');
  const onSave = jest.fn(async () => {});
  await render(tournament, semifinal.id, onSave);
  await change(scores()[1], '2');
  await submit();
  expect(onSave).not.toHaveBeenCalled();
  expect(host.querySelector('[role=alert]').textContent).toContain('kolejnych meczów: 1');
  expect(final).toMatchObject({ status: 'finished', homeScore: 3, awayScore: 1 });
  await click(button(confirmLabel));
  expect(onSave).toHaveBeenCalledTimes(1);
  expect(onSave.mock.calls[0][0]).toBe(semifinal.id);
  expect(onSave.mock.calls[0][1]).toMatchObject({ homeScore: 1, awayScore: 2, status: 'finished' });
  const updated = updateTournamentMatch(tournament, ...onSave.mock.calls[0]);
  expect(updated.matches.find(match => match.id === final.id)).toMatchObject({ status: 'scheduled', homeScore: null, awayScore: null });
  expect(button(confirmLabel)).toBeUndefined();
});

test('cancelling downstream changes leaves the original final and the entered draft intact', async () => {
  const tournament = completedTournament();
  const semifinal = tournament.matches.find(match => match.stage === 'semifinal');
  const onSave = jest.fn();
  await render(tournament, semifinal.id, onSave);
  await change(scores()[1], '2');
  await submit();
  await click(button('Anuluj'));
  expect(onSave).not.toHaveBeenCalled();
  expect(scores()[1].value).toBe('2');
  expect(tournament.matches.find(match => match.stage === 'final').status).toBe('finished');
  expect(button(confirmLabel)).toBeUndefined();
  await submit();
  expect(button(confirmLabel)).toBeDefined();
  expect(onSave).not.toHaveBeenCalled();
});

test('editing the result invalidates an earlier destructive confirmation', async () => {
  const tournament = completedTournament();
  const semifinal = tournament.matches.find(match => match.stage === 'semifinal');
  const onSave = jest.fn(async () => {});
  await render(tournament, semifinal.id, onSave);
  await change(scores()[1], '2');
  await submit();
  await change(scores()[1], '0');
  expect(button(confirmLabel)).toBeUndefined();
  await submit();
  expect(onSave).toHaveBeenCalledTimes(1);
  expect(onSave.mock.calls[0][1].awayScore).toBe(0);
  expect(tournament.matches.find(match => match.stage === 'final').status).toBe('finished');
});

test('a rejected save preserves entered scores and allows retry', async () => {
  const tournament = completedTournament();
  const final = tournament.matches.find(match => match.stage === 'final');
  const onSave = jest.fn().mockRejectedValueOnce(new Error('Nie udało się zapisać')).mockResolvedValueOnce(undefined);
  await render(tournament, final.id, onSave);
  await change(scores()[0], '4');
  await submit();
  expect(host.querySelector('.tc-error').textContent).toContain('Nie udało się zapisać');
  expect(scores()[0].value).toBe('4');
  expect(final.homeScore).toBe(3);
  expect(host.querySelector('fieldset').disabled).toBe(false);
  await submit();
  expect(onSave).toHaveBeenCalledTimes(2);
  expect(onSave.mock.calls[1][1].homeScore).toBe(4);
  expect(host.querySelector('.tc-error')).toBeNull();
});

test('a scheduled match cannot silently discard an entered result', async () => {
  const tournament = scheduledTournament();
  const match = tournament.matches[0];
  const onSave = jest.fn(async () => {});
  await render(tournament, match.id, onSave);
  await change(scores()[0], '2');
  await change(scores()[1], '1');
  await submit();
  expect(onSave).not.toHaveBeenCalled();
  expect(host.querySelector('.tc-error').textContent).toContain('Zmień status na Na żywo lub Zakończony');
  expect(scores()[0].value).toBe('2');
  await change(host.querySelector('.tc-editor-score select'), 'finished');
  await submit();
  expect(onSave).toHaveBeenCalledWith(match.id, expect.objectContaining({ status: 'finished', homeScore: 2, awayScore: 1 }));
});

test('adding protocol events invalidates pending confirmation so the saved patch includes them', async () => {
  const tournament = completedTournament();
  const semifinal = tournament.matches.find(match => match.stage === 'semifinal');
  const onSave = jest.fn(async () => {});
  await render(tournament, semifinal.id, onSave);
  await change(scores()[1], '2');
  await submit();
  await click(button('Dodaj zdarzenie'));
  expect(host.querySelectorAll('.tc-editor-event-list li')).toHaveLength(1);
  expect(button(confirmLabel)).toBeUndefined();
  await submit();
  await click(button(confirmLabel));
  expect(onSave.mock.calls[0][1].events).toHaveLength(1);
});

const lastPatch = onSave => onSave.mock.calls[onSave.mock.calls.length - 1][1];
const liveFinal = () => {
  const completed = completedTournament();
  const id = completed.matches.find(match => match.stage === 'final').id;
  const tournament = updateTournamentMatch(completed, id, { status: 'live', homeScore: 1, awayScore: 1 });
  const match = resolveTournamentMatches(tournament).find(item => item.id === id);
  const teams = [match.homeTeamId, match.awayTeamId].map(teamId => tournament.teams.find(team => team.id === teamId));
  return { tournament, match, teams };
};
const side = index => host.querySelectorAll('.tme-side')[index];
const attempt = async (index, scored) => {
  const select = side(index).querySelector('select');
  await change(select, select.options[1].value);
  await click(side(index).querySelectorAll('button')[scored ? 0 : 1]);
};

test('one tap starts at 0:0, goal controls save immediately and a group draw can finish', async () => {
  const tournament = scheduledTournament();
  const match = tournament.matches[0];
  const onSave = jest.fn();
  await render(tournament, match.id, onSave);
  await click(button('Rozpocznij mecz'));
  expect(lastPatch(onSave)).toMatchObject({ status: 'live', homeScore: 0, awayScore: 0 });
  const steps = () => host.querySelectorAll('.tme-steps button');
  expect(steps()[0].disabled).toBe(true);
  await click(steps()[1]);
  expect(lastPatch(onSave)).toMatchObject({ status: 'live', homeScore: 1, awayScore: 0 });
  await click(steps()[0]);
  expect(lastPatch(onSave)).toMatchObject({ status: 'live', homeScore: 0, awayScore: 0 });
  expect(button('Rzuty karne')).toBeUndefined();
  await click(button('Zakończ mecz'));
  expect(lastPatch(onSave)).toMatchObject({ status: 'finished', homeScore: 0, awayScore: 0 });
  expect(onSave).toHaveBeenCalledTimes(4);
});

test('each shot and undo is saved live, separately from the protocol, then penalties decide the final', async () => {
  const { tournament, match, teams } = liveFinal();
  const onSave = jest.fn();
  await render(tournament, match.id, onSave);
  await click(button('Dodaj zdarzenie'));
  await click(button('Rzuty karne'));
  expect(side(0).querySelector('button').disabled).toBe(true);
  expect(side(0).textContent).toContain(teams[0].name);
  expect(side(1).textContent).toContain(teams[1].name);
  await attempt(0, true);
  const first = { teamId: teams[0].id, playerId: teams[0].players[0].id, scored: true };
  expect(lastPatch(onSave)).toMatchObject({ status: 'live', shootout: [first], homePenalties: null, awayPenalties: null });
  expect(lastPatch(onSave).events).toHaveLength(1);
  await attempt(1, true);
  expect(button('Zakończ karne i mecz').disabled).toBe(true);
  await click(button('Cofnij ostatnią próbę'));
  expect(lastPatch(onSave).shootout).toEqual([first]);
  await attempt(1, false);
  const shots = [first, { teamId: teams[1].id, playerId: teams[1].players[0].id, scored: false }];
  expect(lastPatch(onSave)).toMatchObject({ status: 'live', shootout: shots, homePenalties: null, awayPenalties: null });
  await click(button('Zakończ karne i mecz'));
  expect(onSave).toHaveBeenCalledTimes(5);
  expect(lastPatch(onSave)).toMatchObject({
    status: 'finished', homeScore: 1, awayScore: 1, homePenalties: 1, awayPenalties: 0, shootout: shots,
  });
  expect(lastPatch(onSave).events).toEqual(onSave.mock.calls[0][1].events);
});

test('a failed attempt can be retried without a phantom goal or duplicate', async () => {
  const { tournament, match } = liveFinal();
  const onSave = jest.fn().mockRejectedValueOnce(new Error('Brak połączenia')).mockResolvedValueOnce(undefined);
  await render(tournament, match.id, onSave);
  await click(button('Rzuty karne'));
  await attempt(1, true);
  expect(host.querySelector('.tc-error').textContent).toBe('Brak połączenia');
  expect(side(1).querySelectorAll('li')).toHaveLength(0);
  await click(side(1).querySelector('button'));
  expect(lastPatch(onSave).shootout).toHaveLength(1);
  expect(side(1).querySelectorAll('li')).toHaveLength(1);
  expect(host.querySelector('.tc-error')).toBeNull();
});

test('opening a match with saved shots resumes the series and confirms a full reset', async () => {
  const { tournament, match, teams } = liveFinal();
  const shootout = teams.map((team, index) => ({ teamId: team.id, playerId: team.players[0].id, scored: index === 0 }));
  const resumed = updateTournamentMatch(tournament, match.id, { shootout });
  const onSave = jest.fn();
  await render(resumed, match.id, onSave);
  expect(side(0).querySelector('li').textContent).toContain(teams[0].players[0].name);
  expect(side(1).querySelector('li').textContent).toContain(teams[1].players[0].name);
  await attempt(0, false);
  expect(lastPatch(onSave).shootout).toEqual([...shootout, { ...shootout[0], scored: false }]);
  await click(button('Wyczyść serię'));
  expect(onSave).toHaveBeenCalledTimes(1);
  await click(button('Anuluj'));
  expect(side(0).querySelectorAll('li')).toHaveLength(2);
  await click(button('Wyczyść serię'));
  await click(button('Potwierdź zmianę'));
  expect(lastPatch(onSave)).toMatchObject({
    status: 'live', homeScore: 1, awayScore: 1, shootout: [], homePenalties: null, awayPenalties: null,
  });
});

test('a missing squad prevents detailed shots but allows manual totals', async () => {
  const { tournament, match, teams } = liveFinal();
  const noPlayers = { ...tournament, teams: tournament.teams.map(team => team.id === teams[0].id ? { ...team, players: [] } : team) };
  const onSave = jest.fn();
  await render(noPlayers, match.id, onSave);
  await click(button('Rzuty karne'));
  expect(host.querySelector('.tme-shootout').textContent).toContain('Drużyny');
  expect(host.querySelector('.tme-side select')).toBeNull();
  const inputs = host.querySelectorAll('.tc-editor-penalties input');
  await change(inputs[0], '4');
  await change(inputs[1], '5');
  await click(button('Zakończ karne i mecz'));
  expect(lastPatch(onSave)).toMatchObject({ status: 'finished', homePenalties: 4, awayPenalties: 5, shootout: [] });
});

test('correcting the last shot of a finished semifinal confirms the final reset before reopening live', async () => {
  const completed = completedTournament();
  const match = resolveTournamentMatches(completed).find(item => item.stage === 'semifinal');
  const shootout = [match.homeTeamId, match.awayTeamId].map((teamId, index) => ({
    teamId, playerId: completed.teams.find(team => team.id === teamId).players[0].id, scored: index === 0,
  }));
  const tournament = updateTournamentMatch(completed, match.id, {
    homeScore: 1, awayScore: 1, homePenalties: 1, awayPenalties: 0, shootout,
  });
  const onSave = jest.fn();
  await render(tournament, match.id, onSave);
  expect(host.querySelector('.tme-last').textContent).toContain('pudło');
  await click(button('Cofnij ostatnią próbę'));
  expect(onSave).not.toHaveBeenCalled();
  expect(host.querySelector('[role=alert]').textContent).toContain('wznowi zakończony mecz');
  await click(button(confirmLabel));
  expect(lastPatch(onSave)).toMatchObject({ status: 'live', shootout: [shootout[0]], homePenalties: null, awayPenalties: null });
  const reopened = updateTournamentMatch(tournament, match.id, lastPatch(onSave));
  expect(reopened.matches.find(item => item.stage === 'final').status).toBe('scheduled');
  await render(reopened, match.id, onSave);
  await attempt(1, true);
  expect(lastPatch(onSave).shootout).toEqual([shootout[0], { ...shootout[1], scored: true }]);
  expect(button('Zakończ karne i mecz').disabled).toBe(true);
});

test('walkover offers the winning side 3:0, supports custom scores and requires confirmation to erase data', async () => {
  const { tournament, match, teams } = liveFinal();
  const onSave = jest.fn();
  await render(tournament, match.id, onSave);
  await click(button('Dodaj zdarzenie'));
  await click(button('Rzuty karne'));
  await attempt(0, true);
  await click(button('Walkower'));
  await click(button(teams[1].name));
  const inputs = host.querySelectorAll('.tme-walkover input');
  expect([...inputs].map(input => input.value)).toEqual(['0', '3']);
  await click(button('Zapisz walkower'));
  expect(onSave).toHaveBeenCalledTimes(1);
  expect(button('Potwierdź walkower')).toBeDefined();
  await change(inputs[1], '5');
  expect(button('Potwierdź walkower')).toBeUndefined();
  await click(button('Zapisz walkower'));
  await click(button('Potwierdź walkower'));
  expect(lastPatch(onSave)).toMatchObject({
    status: 'finished', walkoverWinnerId: teams[1].id, homeScore: 0, awayScore: 5,
    homePenalties: null, awayPenalties: null, shootout: [], events: [],
  });
  await click(button('Anuluj walkower'));
  expect(onSave).toHaveBeenCalledTimes(2);
  await click(button('Potwierdź anulowanie'));
  expect(lastPatch(onSave)).toMatchObject({ status: 'scheduled', walkoverWinnerId: null, homeScore: null, awayScore: null });
});
