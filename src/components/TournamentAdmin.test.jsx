import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { act, Simulate } from 'react-dom/test-utils';
import TournamentAdmin from './TournamentAdmin';
import { createManagedTournament, upsertTournamentTeam, upsertTournamentPlayer, setTournamentGroups, generateTournamentSchedule, generateTournamentBracket } from '../lib/tournamentManagement';
import { updateTournamentMatch } from '../lib/tournamentEngine';
import { halinowCup2026 } from '../data/halinowCup2026';

let host;
let root;
let latest;
const create = () => createManagedTournament({ name: 'Puchar testowy', date: '2026-12-20', location: 'Halinów' });
function prepared() {
  let tournament = create();
  ['Alfa', 'Beta', 'Gamma', 'Delta'].forEach(name => { tournament = upsertTournamentTeam(tournament, { name }); });
  tournament = upsertTournamentPlayer(tournament, tournament.teams[0].id, { name: 'Jan Kowalski', number: 7 });
  return setTournamentGroups(tournament, [{ name: 'Grupa A', teamIds: tournament.teams.slice(0, 2).map(team => team.id), advancing: 1 }, { name: 'Grupa B', teamIds: tournament.teams.slice(2).map(team => team.id), advancing: 1 }]);
}
const scheduled = () => generateTournamentSchedule(prepared(), { startTime: '2026-12-20T09:00:00+01:00', durationMinutes: 10, breakMinutes: 2, courts: ['Boisko 1'] });
function Harness({ initial = create(), save = async () => {}, access }) {
  const [tournament, setTournament] = useState(initial); const [revision, setRevision] = useState(0);
  latest = tournament;
  return <TournamentAdmin tournament={tournament} revision={revision} access={access} onSave={async next => { await save(next); setTournament(next); setRevision(value => value + 1); }} />;
}
beforeEach(() => { global.IS_REACT_ACT_ENVIRONMENT = true; host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); });
afterEach(async () => { await act(async () => root.unmount()); host.remove(); });
const render = async (initial, save, access) => act(async () => root.render(<Harness initial={initial} save={save} access={access} />));
const click = async element => act(async () => Simulate.click(element, { button: 0 }));
const change = async (element, value) => act(async () => Simulate.change(element, { target: { value } }));
const check = async (element, checked) => act(async () => Simulate.change(element, { target: { checked } }));
const submit = async form => act(async () => Simulate.submit(form));
const button = (text, scope = host) => [...scope.querySelectorAll('button')].find(element => element.textContent.trim() === text);
const field = (text, scope = host) => [...scope.querySelectorAll('label')].find(element => [...element.childNodes].filter(node => node.nodeType === 3).map(node => node.textContent).join('').trim() === text)?.querySelector('input,select');

test('editing a partial archive preserves an unknown date without inventing a day', async () => {
  const initial = { ...create(), status: 'archived', date: null, year: 2023, isPartialArchive: true };
  const save = jest.fn(async () => {});
  await render(initial, save);
  expect(field('Data (jeśli znana)').required).toBe(false);
  await change(field('Nazwa turnieju'), 'Puchar Ligi MLPN 2023');
  await submit(host.querySelector('form'));
  expect(save).toHaveBeenCalledTimes(1);
  expect(latest).toMatchObject({ name: 'Puchar Ligi MLPN 2023', date: null, year: 2023, status: 'archived' });
});

test('ordinary tournaments still require a complete date in settings', async () => {
  await render(create());
  expect(field('Data').required).toBe(true);
});

test('organizer can edit public registration channels, close entries and set capacity', async () => {
  const save = jest.fn(async () => {});
  await render(create(), save);
  expect(field('Telefon do zapisów').value).toBe('517611687');
  expect(field('E-mail do zapisów').value).toBe('kontakt@mlpn.pl');
  await change(field('Telefon do zapisów'), '+48 600 700 800');
  await change(field('E-mail do zapisów'), 'turniej@example.com');
  await change(field('Facebook lub Messenger'), 'https://m.me/mlpn');
  await change(field('Limit drużyn (opcjonalnie)'), '24');
  await check(field('Zapisy otwarte'), false);
  await submit(host.querySelector('form'));
  expect(save).toHaveBeenCalledTimes(1);
  expect(latest.registration).toEqual({ phone: '+48 600 700 800', email: 'turniej@example.com', facebookUrl: 'https://m.me/mlpn', maxTeams: 24, open: false });
  expect(latest.teams).toEqual([]);
});

test('invalid registration links do not save and entered contact settings stay editable', async () => {
  const save = jest.fn(async () => {});
  await render(create(), save);
  await change(field('Facebook lub Messenger'), 'https://facebook.com.example.com/mlpn');
  await submit(host.querySelector('form'));
  expect(save).not.toHaveBeenCalled();
  expect(host.querySelector('[role=alert]').textContent).toContain('Facebooka');
  expect(field('Facebook lub Messenger').value).toBe('https://facebook.com.example.com/mlpn');
});

test('save waits for persistence, prevents duplicate requests and preserves a rejected draft', async () => {
  let reject;
  const save = jest.fn(() => new Promise((resolve, rejectPromise) => { reject = rejectPromise; }));
  await render(create(), save);
  await change(field('Nazwa turnieju'), 'Poprawiona nazwa');
  await submit(host.querySelector('form'));
  await submit(host.querySelector('form'));
  expect(save).toHaveBeenCalledTimes(1);
  expect(host.querySelector('.ta-body').disabled).toBe(true);
  expect(host.querySelector('[role=status]')).toBeNull();
  await act(async () => reject(new Error('Brak połączenia')));
  expect(host.querySelector('[role=alert]').textContent).toContain('Brak połączenia');
  expect(field('Nazwa turnieju').value).toBe('Poprawiona nazwa');
  expect(latest.name).toBe('Puchar testowy');
  save.mockResolvedValueOnce(undefined);
  await submit(host.querySelector('form'));
  expect(latest.name).toBe('Poprawiona nazwa');
  expect(host.querySelector('[role=status]').textContent).toContain('Zapisano zmiany');
});

test('adding a team with optional fields empty and managing its roster persists valid data', async () => {
  const save = jest.fn(async () => {});
  await render(create(), save);
  await click(button('Drużyny'));
  await change(field('Nazwa drużyny'), 'Nowa Drużyna');
  await submit(host.querySelector('form'));
  expect(latest.teams).toHaveLength(1);
  expect(latest.teams[0].shortName).toBe('Nowa Drużyna');
  await change(field('Imię i nazwisko'), 'Jan Kowalski');
  await change(field('Numer'), '7');
  await submit(host.querySelector('.ta-player-form'));
  expect(latest.teams[0].players[0]).toMatchObject({ name: 'Jan Kowalski', number: 7 });
  await change(field('Imię i nazwisko'), 'Piotr Nowak');
  await change(field('Numer'), '7');
  await submit(host.querySelector('.ta-player-form'));
  expect(host.querySelector('[role=alert]').textContent).toContain('Numery zawodników');
  expect(save).toHaveBeenCalledTimes(2);
  expect(field('Imię i nazwisko').value).toBe('Piotr Nowak');
  await click(button('Edytuj', host.querySelector('.ta-person-list')));
  await change(field('Imię i nazwisko'), 'Jan Nowak');
  await submit(host.querySelector('.ta-player-form'));
  expect(latest.teams[0].players[0].name).toBe('Jan Nowak');
});

test('unused player removal requires confirmation while players with goals remain protected', async () => {
  let initial = scheduled();
  const match = initial.matches[0];
  initial = updateTournamentMatch(initial, match.id, { status: 'finished', homeScore: 1, awayScore: 0, events: [{ id: 'goal-1', type: 'goal', teamId: initial.teams[0].id, playerId: initial.teams[0].players[0].id, minute: 2 }] });
  initial = upsertTournamentPlayer(initial, initial.teams[0].id, { name: 'Rezerwowy Testowy', number: 9 });
  await render(initial);
  await click(button('Drużyny'));
  await click(host.querySelector('.ta-team-name'));
  expect(host.querySelector('button[aria-label="Usuń zawodnika Jan Kowalski"]').disabled).toBe(true);
  await click(host.querySelector('button[aria-label="Usuń zawodnika Rezerwowy Testowy"]'));
  expect(latest.teams[0].players).toHaveLength(2);
  await click(button('Usuń', host.querySelector('.ta-person-list')));
  expect(latest.teams[0].players).toHaveLength(1);
  expect(host.querySelector('button[aria-label="Usuń drużynę Alfa"]').disabled).toBe(true);
});

test('groups assign each team once and generate a home-and-away schedule after confirmation', async () => {
  await render(prepared());
  await click(button('Grupy'));
  const groups = host.querySelectorAll('.ta-group-editor>section');
  const betaInB = [...groups[1].querySelectorAll('label')].find(label => label.textContent === 'Beta').querySelector('input');
  expect(betaInB.disabled).toBe(true);
  await click(button('Mecze', host.querySelector('.ta-tabs')));
  const scheduleForm = host.querySelector('.ta-generators details:first-child form');
  await change(field('System rozgrywek', scheduleForm), '2');
  await submit(scheduleForm);
  expect(latest.matches).toHaveLength(4);
  expect(latest.groups.every(group => group.numEncounters === 2)).toBe(true);
  expect(latest.matches[0].kickoff).toBe('2026-12-20T08:00:00.000Z');
  await change(field('System rozgrywek', scheduleForm), '1');
  await submit(scheduleForm);
  expect(latest.matches).toHaveLength(4);
  expect(button('Zastąp terminarz')).toBeDefined();
  await submit(scheduleForm);
  expect(latest.matches).toHaveLength(2);
});

test('group edits confirm removal of affected unplayed fixtures', async () => {
  await render(scheduled());
  await click(button('Grupy'));
  const group = host.querySelector('.ta-group-editor>section');
  const checkbox = [...group.querySelectorAll('label')].find(label => label.textContent === 'Beta').querySelector('input');
  await check(checkbox, false);
  await submit(host.querySelector('form'));
  expect(latest.matches).toHaveLength(2);
  expect(button('Potwierdź podział')).toBeDefined();
  await submit(host.querySelector('form'));
  expect(latest.groups[0].teamIds).toHaveLength(1);
  expect(latest.matches).toHaveLength(1);
});

test('knockout generation preserves group results and protects a started knockout', async () => {
  let initial = scheduled();
  initial.matches.forEach(match => { initial = updateTournamentMatch(initial, match.id, { status: 'finished', homeScore: 1, awayScore: 0 }); });
  await render(initial);
  await click(button('Mecze', host.querySelector('.ta-tabs')));
  const form = host.querySelector('.ta-generators details:nth-child(2) form');
  await change(field('Liczba drużyn', form), '2');
  await check(field('Mecz o 3. miejsce', form), false);
  await submit(form);
  expect(latest.matches.filter(match => match.stage === 'final')).toHaveLength(1);
  expect(latest.matches.filter(match => match.stage === 'group').every(match => match.homeScore === 1)).toBe(true);
  const final = latest.matches.find(match => match.stage === 'final');
  const playing = updateTournamentMatch(latest, final.id, { status: 'live', homeScore: 0, awayScore: 0 });
  await act(async () => root.render(<TournamentAdmin tournament={playing} onSave={async () => {}} />));
  await click(button('Mecze', host.querySelector('.ta-tabs')));
  expect(host.querySelector('.ta-generators details:nth-child(2) form')).toBeNull();
  expect(host.textContent).toContain('Nie można zastąpić rozegranej drabinki');
});

test('editing match time keeps scores and failed result saves keep entered values', async () => {
  const save = jest.fn(async () => {});
  await render(scheduled(), save);
  await click(button('Mecze', host.querySelector('.ta-tabs')));
  await change(field('Termin meczu'), '2026-12-20T13:45');
  await change(field('Boisko'), 'Hala 2');
  await submit(host.querySelector('.ta-timing form'));
  expect(latest.matches[0]).toMatchObject({ kickoff: '2026-12-20T12:45:00.000Z', court: 'Hala 2', homeScore: null });
  await change(field('Status meczu'), 'finished');
  await change(field('Gole: Alfa'), '2');
  await change(field('Gole: Beta'), '1');
  save.mockRejectedValueOnce(new Error('Nie zapisano wyniku'));
  await submit(host.querySelector('.tc-editor'));
  expect(host.querySelector('.tc-error').textContent).toContain('Nie zapisano wyniku');
  expect(field('Gole: Alfa').value).toBe('2');
  expect(latest.matches[0].homeScore).toBeNull();
  await submit(host.querySelector('.tc-editor'));
  expect(latest.matches[0]).toMatchObject({ homeScore: 2, awayScore: 1, status: 'finished', court: 'Hala 2' });
});

test('imported phases cannot be rebuilt while team details and rosters remain editable', async () => {
  const initial = { ...scheduled(), isImported: true };
  await render(initial);
  await click(button('Grupy'));
  expect(host.querySelector('.ta-group-editor')).toBeNull();
  expect(host.querySelectorAll('.ta-group-readonly section')).toHaveLength(2);
  await click(button('Mecze', host.querySelector('.ta-tabs')));
  expect(host.querySelector('.ta-generators form')).toBeNull();
  await click(button('Drużyny'));
  await click(host.querySelector('.ta-team-name'));
  await change(field('Nazwa drużyny'), 'Alfa poprawiona');
  await submit(host.querySelector('form'));
  expect(latest.teams[0].name).toBe('Alfa poprawiona');
  expect(latest.groups).toEqual(initial.groups);
  expect(latest.matches).toEqual(initial.matches);
});

test('a group tie can be settled from the match panel and the saved decision is visible under groups', async () => {
  let initial = generateTournamentBracket(scheduled(), { qualifiers: 4 });
  initial = updateTournamentMatch(initial, initial.matches[0].id, { status: 'finished', homeScore: 0, awayScore: 0 });
  initial = updateTournamentMatch(initial, initial.matches[1].id, { status: 'finished', homeScore: 1, awayScore: 0 });
  const save = jest.fn(async () => {});
  await render(initial, save);
  await click(button('Mecze'));
  expect(host.querySelectorAll('.ta-tie')).toHaveLength(1);
  await click(host.querySelector('[aria-label="Przesuń wyżej Beta"]'));
  await submit(host.querySelector('.ta-tie'));
  expect(save).not.toHaveBeenCalled();
  await change(field('Uzasadnienie rozstrzygnięcia'), 'Losowanie');
  await submit(host.querySelector('.ta-tie'));
  expect(save).toHaveBeenCalledTimes(1);
  expect(latest.matches.find(match => match.stage === 'semifinal').homeTeamId).toBe('team-2');
  expect(host.querySelector('.ta-tie')).toBeNull();
  await click(button('Grupy'));
  expect(host.querySelector('.ta-tie').textContent).toContain('Beta → Alfa');
  expect(host.querySelector('.ta-tie').textContent).toContain('Losowanie');
  await click(button('Zmień rozstrzygnięcie'));
  expect(field('Uzasadnienie rozstrzygnięcia').value).toBe('Losowanie');
});

test('manual timing conflict is shown without persisting an invalid schedule', async () => {
  const save = jest.fn(async () => {});
  await render(scheduled(), save);
  await click(button('Mecze'));
  await change(field('Termin meczu'), '2026-12-20T09:12');
  await submit(host.querySelector('.ta-timing form'));
  expect(save).not.toHaveBeenCalled();
  expect(host.querySelector('[role=alert]').textContent).toContain('boisku');
});

test('Halinów shows every match with the printed qualification slots and locks regeneration', async () => {
  const save = jest.fn();
  await render(halinowCup2026, save);
  expect(host.textContent).not.toContain('pozostałe pary');
  await click(button('Grupy'));
  const sections = host.querySelectorAll('.ta-group-readonly section');
  expect(sections).toHaveLength(6);
  expect([...sections[4].querySelectorAll('li')].map(li => li.textContent)).toEqual(['A1', 'B2', 'C1', 'D2']);
  expect([...sections[5].querySelectorAll('li')].map(li => li.textContent)).toEqual(['A2', 'B1', 'C2', 'D1']);
  expect(button('Zapisz grupy')).toBeUndefined();
  await click(button('Mecze'));
  expect(field('Mecz').options).toHaveLength(66);
  expect(host.querySelector('.ta-generators')).toBeNull();
  expect(host.textContent).not.toContain('Propozycja');
  await change(field('Etap'), 'group:C');
  expect(field('Mecz').options).toHaveLength(15);
  expect(field('Mecz').selectedOptions[0].textContent).toContain('12:00 · Grupa C');
  expect(host.querySelector('.tc-editor-title').textContent).toContain('DTZ');
  await change(field('Etap'), 'group:E');
  expect(field('Mecz').options).toHaveLength(6);
  expect(field('Mecz').selectedOptions[0].textContent).toContain('18:00 · Grupa E · A1 — B2');
  expect(host.querySelector('[role=status]').textContent).toContain('A1 — B2');
  expect(host.querySelector('.tc-editor')).toBeNull();
  expect(field('Termin meczu').value).toBe('2026-12-20T18:00');
  await change(field('Etap'), 'semifinal');
  expect(field('Mecz').options).toHaveLength(2);
  expect(field('Mecz').selectedOptions[0].textContent).toContain('E1 — F2');
  await change(field('Etap'), 'final');
  expect(field('Mecz').selectedOptions[0].textContent).toContain('Zwycięzca · Półfinał 1 — Zwycięzca · Półfinał 2');
  expect(save).not.toHaveBeenCalled();
});

// Higher draw numbers win every game, so first place A1 belongs to team A5.
function finishHalinowGroups(groupIds) {
  return halinowCup2026.matches.filter(match => groupIds.includes(match.groupId))
    .reduce((tournament, match) => {
      const homeWins = match.homeTeamId > match.awayTeamId;
      return updateTournamentMatch(tournament, match.id, {
        status: 'finished', homeScore: homeWins ? 1 : 0, awayScore: homeWins ? 0 : 1,
      });
    }, halinowCup2026);
}

test('Halinów keeps a vacant slot in place when only the other group has finished', async () => {
  await render(finishHalinowGroups(['B']));
  await click(button('Grupy'));
  const slots = host.querySelectorAll('.ta-group-readonly section')[4].querySelectorAll('li');
  expect([...slots].map(li => li.textContent)).toEqual(['A1', 'B2 · NGKS Betoniarze', 'C1', 'D2']);
  await click(button('Mecze'));
  await change(field('Etap'), 'group:E');
  expect(field('Mecz').selectedOptions[0].textContent).toContain('A1 — NGKS Betoniarze');
  expect(host.querySelector('.tc-editor')).toBeNull();
});

test('Halinów opens the correct qualified teams, preserves the draw and retries a failed result save', async () => {
  const save = jest.fn().mockRejectedValueOnce(new Error('Brak połączenia')).mockResolvedValueOnce(undefined);
  await render(finishHalinowGroups(['A', 'B', 'C', 'D']), save);
  await click(button('Mecze'));
  await change(field('Etap'), 'group:E');
  expect(field('Mecz').value).toBe('E-1');
  expect(host.querySelector('.tc-editor-title').textContent).toContain('Pompa Team');
  await change(field('Status meczu'), 'finished');
  await change(field('Gole: Pompa Team'), '2');
  await change(field('Gole: NGKS Betoniarze'), '0');
  await submit(host.querySelector('.tc-editor'));
  expect(host.querySelector('[role=alert]').textContent).toContain('Brak połączenia');
  expect(field('Gole: Pompa Team').value).toBe('2');
  await submit(host.querySelector('.tc-editor'));
  expect(latest.matches).toHaveLength(66);
  expect(latest.matches.find(match => match.id === 'E-1')).toMatchObject({
    status: 'finished', homeScore: 2, awayScore: 0, homeTeamId: 'A5', awayTeamId: 'B4',
    homeSource: { type: 'group', groupId: 'A', position: 1 }, awaySource: { type: 'group', groupId: 'B', position: 2 },
  });
  expect(latest.matches[0]).toMatchObject({ status: 'finished', homeScore: 0, awayScore: 1 });
  expect(host.querySelector('.ta-next-game').textContent).toContain('18:12');
});

test('a Halinów scorekeeper can move to the next listed game without empty event inputs', async () => {
  await render(halinowCup2026);
  await click(button('Mecze'));
  expect(host.querySelector('.tc-event-form')).toBeNull();
  await change(field('Status meczu'), 'finished');
  await change(field('Gole: Majanowscy i Partnerzy'), '2');
  await change(field('Gole: Zefir Rżyska'), '0');
  await submit(host.querySelector('.tc-editor'));
  expect(host.querySelector('.ta-next-game').textContent).toContain('08:12');
  await click(host.querySelector('.ta-next-game'));
  expect(field('Mecz').value).toBe('A-2');
  expect(latest.matches[0].homeScore).toBe(2);
});

test('entry staff can start, score, finish and move on, but only an editor can correct the final score', async () => {
  const save = jest.fn();
  await render(halinowCup2026, save, { enter: true });
  expect(host.querySelector('.ta-tabs').textContent).toBe('Mecze');
  expect(host.querySelector('.ta-timing')).toBeNull();
  await click(button('Rozpocznij mecz'));
  await click(host.querySelector('[aria-label^="Dodaj gola"]'));
  expect(latest.matches[0]).toMatchObject({ status: 'live', homeScore: 1 });
  expect(host.textContent).toContain('Zapisano mecz.');
  await change(field('Gole: Zefir Rżyska'), '1');
  expect(host.textContent).not.toContain('Zapisano mecz.');
  await click(button('Zakończ mecz'));
  expect(latest.matches[0]).toMatchObject({ status: 'finished', homeScore: 1, awayScore: 1 });
  expect(host.querySelector('.tc-editor')).toBeNull();
  expect(host.textContent).toContain('Korekta wymaga');
  await click(host.querySelector('.ta-next-game'));
  expect(field('Mecz').value).toBe('A-2');
  expect(host.textContent).not.toContain('Zapisano mecz.');
  await change(field('Mecz'), 'A-1');
  expect(host.querySelector('.tc-editor')).toBeNull();
  await render(latest, save, { edit: true });
  await change(field('Gole: Zefir Rżyska'), '2');
  await submit(host.querySelector('.tc-editor'));
  expect(latest.matches[0].awayScore).toBe(2);
  expect(save).toHaveBeenCalledTimes(4);
});

test('a draft scorer does not leave a previous save acknowledgement on screen', async () => {
  await render(scheduled(), undefined, { enter: true });
  await click(button('Rozpocznij mecz'));
  await click(host.querySelector('[aria-label^="Dodaj gola"]'));
  expect(host.textContent).toContain('Zapisano mecz.');
  await click(button('Dodaj zdarzenie'));
  expect(host.textContent).not.toContain('Zapisano mecz.');
  expect(latest.matches[0].events).toHaveLength(0);
  await submit(host.querySelector('.tc-editor'));
  expect(latest.matches[0].events).toHaveLength(1);
});

test('a schedule-only account has timing but no results, structure, awards or regeneration controls', async () => {
  await render(scheduled(), undefined, { schedule: true });
  expect(host.querySelector('.ta-tabs').textContent).toBe('Mecze');
  expect(host.querySelector('.ta-timing')).toBeTruthy();
  expect(host.querySelector('.tc-editor,.ta-generators')).toBeNull();
  await change(field('Boisko'), 'Hala 2');
  await submit(host.querySelector('.ta-timing form'));
  expect(latest.matches[0]).toMatchObject({ court: 'Hala 2', homeScore: null });
});

test('only admin can restructure groups, generate games or award prizes', async () => {
  const tournament = scheduled();
  await render(tournament, undefined, { settings: true, schedule: true, edit: true });
  expect(button('Ustawienia')).toBeTruthy();
  expect(button('Wyróżnienia')).toBeUndefined();
  await click(button('Grupy'));
  expect(host.querySelector('.ta-group-editor')).toBeNull();
  expect(host.querySelector('.ta-group-readonly')).toBeTruthy();
  await click(button('Mecze'));
  expect(host.querySelector('.ta-generators')).toBeNull();
  await render(tournament, undefined, { admin: true });
  expect(host.querySelector('.ta-generators')).toBeTruthy();
  expect(button('Wyróżnienia')).toBeTruthy();
});

test('pending group ties are signalled to entry staff and can be resolved by results editors', async () => {
  let tournament = generateTournamentBracket(scheduled(), { qualifiers: 4 });
  tournament = updateTournamentMatch(tournament, tournament.matches[0].id, { status: 'finished', homeScore: 0, awayScore: 0 });
  await render(tournament, undefined, { enter: true });
  expect(host.textContent).toContain('Poproś administratora o rozstrzygnięcie remisu');
  expect(host.querySelector('.ta-tie')).toBeNull();
  await render(tournament, undefined, { edit: true });
  await click(button('Mecze'));
  await change(field('Uzasadnienie rozstrzygnięcia'), 'Losowanie');
  await submit(host.querySelector('.ta-tie'));
  expect(latest.groups[0].tieDecisions[0].reason).toBe('Losowanie');
});

test('no inherited permissions hides all actions, even if a different tab was active before', async () => {
  const tournament = scheduled();
  await render(tournament, undefined, { settings: true });
  expect(field('Nazwa turnieju')).toBeTruthy();
  expect(field('Status turnieju').disabled).toBe(true);
  await render(tournament, undefined, {});
  expect(host.querySelector('form,button')).toBeNull();
  expect(host.textContent).toContain('Brak uprawnień');
});
