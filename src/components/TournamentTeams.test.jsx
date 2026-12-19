import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { act, Simulate } from 'react-dom/test-utils';
import TournamentAdmin from './TournamentAdmin';
import { halinowCup2026 } from '../data/halinowCup2026';
import { upsertTournamentAward, upsertTournamentPlayer, upsertTournamentTeam, validateManagedTournament } from '../lib/tournamentManagement';
import { updateTournamentMatch } from '../lib/tournamentEngine';

let host, root, latest;
function Harness({ initial, access }) {
  const [tournament, setTournament] = useState(initial);
  latest = tournament;
  return <TournamentAdmin tournament={tournament} access={access} onSave={async next => setTournament(validateManagedTournament(next))} />;
}
beforeEach(() => {
  global.IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); });
const find = selector => host.querySelector(selector);
const click = element => act(async () => Simulate.click(element));
const tab = name => click([...host.querySelectorAll('.ta-tabs button')].find(button => button.textContent.trim() === name));
const render = async (name, initial = validateManagedTournament(halinowCup2026)) => {
  await act(async () => root.render(<Harness initial={initial} />));
  await tab(name);
};
const change = (element, value) => act(async () => Simulate.change(element, { target: { value } }));
const save = () => act(async () => Simulate.submit(find('form')));

const withAccess = (access, initial = validateManagedTournament(halinowCup2026)) =>
  act(async () => root.render(<Harness initial={initial} access={access} />));

test('a team creator adds only a reserve without other team actions or access to the draw', async () => {
  await withAccess({ teamCreate: true });
  await change(find('.ta-team-form input'), 'Rezerwa');
  await save();
  expect(latest.teams.at(-1)).toMatchObject({ name: 'Rezerwa', players: [] });
  expect(latest.matches).toHaveLength(66);
  expect(find('.ta-team-form, .ta-group-entry, .ta-warning, .ta-player-form, .ta-icon, .ta-link')).toBeNull();
});

test('a team editor can rename a team without changing its players or schedule', async () => {
  const initial = upsertTournamentPlayer(halinowCup2026, 'A1', { name: 'Jan' });
  await withAccess({ teamEdit: true }, initial);
  expect(find('.ta-team-form, .ta-heading button')).toBeNull();
  await click(find('.ta-team-name'));
  await change(find('.ta-team-form input'), 'Nowa nazwa');
  await save();
  expect(latest.teams[0]).toMatchObject({ name: 'Nowa nazwa', players: initial.teams[0].players });
  expect(latest.matches).toEqual(initial.matches);
  expect(find('.ta-player-form, .ta-link, .ta-icon')).toBeNull();
});

test('team deletion permission only removes an unassigned empty reserve', async () => {
  let initial = upsertTournamentTeam(halinowCup2026, { name: 'Rezerwa' });
  initial = upsertTournamentTeam(initial, { name: 'Z kadrą' });
  initial = upsertTournamentPlayer(initial, 'team-2', { name: 'Jan' });
  await withAccess({ teamDelete: true }, initial);
  expect(host.querySelectorAll('.ta-icon')).toHaveLength(1);
  expect(find('.ta-link, .ta-team-form, .ta-group-entry')).toBeNull();
  await click(find('[aria-label="Usuń drużynę Rezerwa"]'));
  await save();
  expect(latest.teams).toEqual(initial.teams.filter(team => team.name !== 'Rezerwa'));
  expect(latest.matches).toEqual(initial.matches);
});

test.each(['roster', 'playerCreate'])('%s can add a roster entry without changing teams or editing names', async key => {
  await withAccess({ [key]: true });
  await click(find('.ta-team-name'));
  await change(find('.ta-player-form input'), 'Jan');
  await change(find('.ta-player-form input[type=number]'), '17');
  await save();
  expect(latest.teams[0].players).toEqual([{ id: 'player-1', name: 'Jan', number: 17 }]);
  expect(find('.ta-team-form, .ta-link, .ta-heading button, .ta-team-list .ta-icon')).toBeNull();
  expect(!!find('.ta-roster .ta-icon')).toBe(key === 'roster');
});

test.each(['roster', 'playerDelete'])('%s removes an unused entry, preserving players in match records', async key => {
  let initial = upsertTournamentPlayer(halinowCup2026, 'A1', { name: 'Jan' });
  initial = upsertTournamentPlayer(initial, 'A1', { name: 'Kamil' });
  initial = updateTournamentMatch(initial, 'A-1', { status: 'live', homeScore: 1, awayScore: 0,
    events: [{ id: 'e1', type: 'goal', teamId: 'A1', playerId: 'player-1', minute: 1 }] });
  await withAccess({ [key]: true }, initial);
  await click(find('.ta-team-name'));
  expect(find('[aria-label="Usuń zawodnika Jan"]').disabled).toBe(true);
  expect(!!find('.ta-player-form')).toBe(key === 'roster');
  await click(find('[aria-label="Usuń zawodnika Kamil"]'));
  await click(find('.ta-confirm .ta-danger'));
  expect(latest.teams[0].players).toEqual([initial.teams[0].players[0]]);
  expect(latest.matches).toEqual(initial.matches);
});

test('editing players does not create, remove or change award winners', async () => {
  let initial = upsertTournamentPlayer(halinowCup2026, 'A1', { name: 'Jan' });
  initial = upsertTournamentPlayer(initial, 'A1', { name: 'Kamil' });
  initial = upsertTournamentAward(initial, { teamId: 'A1', playerId: 'player-1', label: 'MVP' });
  await withAccess({ playerEdit: true }, initial);
  await click(find('.ta-team-name'));
  expect(find('.ta-player-form, .ta-icon, .ta-person-list li:first-child .ta-link')).toBeNull();
  await click(find('.ta-person-list li:last-child .ta-link'));
  await change(find('.ta-player-form input'), 'Karol');
  await save();
  expect(latest.teams[0].players.map(p => p.name)).toEqual(['Jan', 'Karol']);
  expect(latest.awards).toEqual(initial.awards);
  expect(find('.ta-player-form')).toBeNull();
});

test('losing permissions closes destructive team and roster confirmations', async () => {
  await withAccess({ admin: true }, upsertTournamentPlayer(halinowCup2026, 'A1', { name: 'Jan' }));
  await tab('Drużyny');
  await click(find('[aria-label="Usuń drużynę Majanowscy i Partnerzy"]'));
  expect(find('.ta-team-change')).not.toBeNull();
  await withAccess({ teamDelete: true, roster: true });
  expect(find('.ta-team-change, .ta-team-list .ta-icon')).toBeNull();
  await click(find('[aria-label="Usuń zawodnika Jan"]'));
  expect(find('.ta-confirm')).not.toBeNull();
  await withAccess({ playerEdit: true });
  expect(find('.ta-confirm, .ta-icon, .ta-player-form')).toBeNull();
  await click(find('.ta-roster .ta-link'));
  await withAccess({ playerCreate: true });
  expect(find('.ta-player-form input').value).toBe('');
  expect(find('.ta-player-form').textContent).toContain('Dodaj zawodnika');
});

test('withdrawing a team lists the affected fixtures and can be cancelled before submitting', async () => {
  await render('Drużyny');
  await change(find('input[type=search]'), 'pompa');
  expect(host.querySelectorAll('.ta-team-name')).toHaveLength(1);
  const withdraw = () => click(find('[aria-label="Usuń drużynę Pompa Team"]'));
  await withdraw();
  expect(host.querySelectorAll('.ta-team-change li')).toHaveLength(4);
  expect(find('.ta-team-change').textContent).toContain('08:24');
  expect(find('.ta-team-change').textContent).toContain('Grupa A');
  await click(find('.ta-team-change .ta-secondary'));
  expect(latest.teams).toHaveLength(22);
  await withdraw();
  await save();
  expect(latest.teams).toHaveLength(21);
  expect(latest.matches).toHaveLength(62);
});

test('substitution offers only unattached teams, keeps their roster and preserves all kickoff times', async () => {
  let initial = upsertTournamentTeam(halinowCup2026, { name: 'Zmiana' });
  initial = upsertTournamentPlayer(initial, 'team-1', { name: 'Marek' });
  await render('Drużyny', initial);
  await click(find('[aria-label="Zastąp drużynę Pompa Team"]'));
  expect(find('.ta-team-change .ta-danger').disabled).toBe(true);
  expect(find('select').options).toHaveLength(2);
  await change(find('select'), 'team-1');
  await save();
  expect(find('.ta-roster').textContent).toContain('Marek');
  expect(latest.matches.map(game => game.kickoff)).toEqual(initial.matches.map(game => game.kickoff));
});

test('a spare team can take explicitly selected group fixtures once enough time is free', async () => {
  await render('Drużyny', upsertTournamentTeam(halinowCup2026, { name: 'Rezerwa' }));
  const selectSpare = () => click([...host.querySelectorAll('.ta-team-name')].find(item => item.textContent.includes('Rezerwa')));
  await selectSpare();
  expect(find('.ta-warning').textContent).toContain('Zastąp');
  expect(find('.ta-group-entry')).toBeNull();
  await click(find('[aria-label="Usuń drużynę Pompa Team"]'));
  await save();
  await selectSpare();
  const group = find('.ta-group-entry select');
  expect(group.options).toHaveLength(2);
  await change(group, 'A');
  const choices = host.querySelectorAll('.ta-group-entry .ta-grid select');
  expect(choices).toHaveLength(4);
  expect(find('.ta-group-entry button').disabled).toBe(true);
  await change(choices[0], '08:24');
  expect(choices[1].options[1].disabled).toBe(true);
  await change(choices[1], '09:48');
  await change(choices[2], '09:24');
  await change(choices[3], '08:48');
  await act(async () => Simulate.submit(find('.ta-group-entry')));
  expect(latest.groups[0].teamIds).toContain('team-1');
  expect(latest.matches).toHaveLength(66);
  expect(find('.ta-group-entry')).toBeNull();
});

test('awards support arbitrary categories, roster selection, editing and confirmed removal', async () => {
  let initial = upsertTournamentPlayer(halinowCup2026, 'A1', { name: 'Jan' });
  initial = upsertTournamentPlayer(initial, 'A2', { name: 'Piotr' });
  await render('Wyróżnienia', initial);
  const [team, player] = host.querySelectorAll('select');
  expect(player.disabled).toBe(true);
  await change(find('input[list]'), 'Odkrycie turnieju');
  await change(team, 'A1');
  await change(player, 'player-1');
  await change(team, 'A2');
  expect(player.value).toBe('');
  expect(player.textContent).not.toContain('Jan');
  await change(player, 'player-2');
  await save();
  expect(latest.awards).toHaveLength(1);
  expect(find('.ta-person-name').textContent).toContain('Piotr');
  await click(find('.ta-link'));
  await change(find('input[list]'), 'MVP finału');
  await save();
  expect(latest.awards).toEqual([expect.objectContaining({ type: 'final-mvp', label: 'MVP finału', playerName: 'Piotr' })]);
  await click(find('.ta-icon'));
  expect(latest.awards).toHaveLength(1);
  await click(find('.ta-confirm .ta-danger'));
  expect(latest.awards).toHaveLength(0);
});

test('awards explain how to start when no squads have been entered', async () => {
  await render('Wyróżnienia');
  expect(find('.ta-warning').textContent).toContain('dodaj zawodników');
  expect(find('form')).toBeNull();
});

test('a saved winner is protected in the roster until the award is removed', async () => {
  await render('Wyróżnienia', upsertTournamentPlayer(halinowCup2026, 'A1', { name: 'Jan' }));
  const [team, player] = host.querySelectorAll('select');
  await change(find('input[list]'), 'Najlepszy bramkarz');
  await change(team, 'A1');
  await change(player, 'player-1');
  await save();
  await tab('Drużyny');
  await click(find('.ta-team-name'));
  expect(find('[aria-label="Usuń zawodnika Jan"]').disabled).toBe(true);
  expect(find('[aria-label="Usuń drużynę Majanowscy i Partnerzy"]').disabled).toBe(true);
  await tab('Wyróżnienia');
  await click(find('.ta-icon'));
  await click(find('.ta-confirm .ta-danger'));
  await tab('Drużyny');
  await click(find('.ta-team-name'));
  expect(find('[aria-label="Usuń zawodnika Jan"]').disabled).toBe(false);
});
