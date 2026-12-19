import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { act, Simulate } from 'react-dom/test-utils';
import TournamentCenter from './TournamentCenter';
import { tournamentCatalog } from '../data/tournamentDemo';
import { demoTournament as demo } from '../lib/__fixtures__/tournamentDemo';
import { getTournamentStats, updateTournamentMatch } from '../lib/tournamentEngine';

jest.mock('../lib/supabase', () => ({ publicSupabase: { rpc: jest.fn() } }));

jest.mock('../components/TournamentShareTools', () => function MockShare({ tournament, basePath }) {
  return <a data-share href={basePath + '/' + tournament.slug}>Link do turnieju</a>;
});
jest.mock('../components/TournamentAdmin', () => {
  const React = require('react');
  const { updateTournamentMatch } = require('../lib/tournamentEngine');
  return function MockAdmin({ tournament, onSave, saving }) {
    const [error, setError] = React.useState('');
    const [notice, setNotice] = React.useState('');
    return <div data-admin><output data-revision>{tournament._revision || 0}</output><button disabled={saving} onClick={async () => {
      const match = tournament.matches.find(item => item.status === 'live') || tournament.matches[0];
      try { await onSave(updateTournamentMatch(tournament, match.id, { homeScore: match.homeScore + 1 })); setError(''); setNotice('Zapisano zmiany.'); }
      catch (failure) { setError(failure.message); }
    }}>Zapisz wynik testowy</button>{error && <p role="alert">{error}</p>}{notice && <p role="status">{notice}</p>}</div>;
  };
});

const basePath = '/podglad-turniejow-test-secret';
let host;
let root;
let archive;

function Wrapper({ initialRoute = 'home', initialCatalog = tournamentCatalog, canManage = false, storageReady = true, save, create }) {
  const [route, setRoute] = useState(initialRoute);
  const [catalog, setCatalog] = useState(initialCatalog);
  return <TournamentCenter route={route} onNavigate={setRoute} basePath={basePath} catalog={catalog} canManage={canManage} storageReady={storageReady}
    onSave={async (next, revision) => { const saved = save ? await save(next, revision) : { ...next, _revision: revision + 1 }; setCatalog(current => current.map(item => item.id === saved.id ? saved : item)); return saved; }}
    onCreate={async next => { const saved = create ? await create(next) : next; setCatalog(current => [...current, saved]); return saved; }} />;
}

beforeEach(() => {
  global.IS_REACT_ACT_ENVIRONMENT = true;
  window.scrollTo = jest.fn();
  localStorage.clear();
  host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host);
  archive = { ...JSON.parse(JSON.stringify(demo)), id: 'archive-test', slug: 'archiwum-test', isDemo: false, isImported: true, _revision: 7,
    name: 'Archiwalny turniej testowy', status: 'live' };
  tournamentCatalog.push(demo, archive);
});
afterEach(async () => {
  await act(async () => root.unmount()); host.remove(); localStorage.clear();
  const index = tournamentCatalog.indexOf(archive); if (index >= 0) tournamentCatalog.splice(index, 1);
  const demoIndex = tournamentCatalog.indexOf(demo); if (demoIndex >= 0) tournamentCatalog.splice(demoIndex, 1);
});
const render = async (route, props = {}) => act(async () => root.render(<Wrapper initialRoute={route} {...props} />));
const button = text => [...host.querySelectorAll('button, a')].find(element => element.textContent.trim() === text);
const click = async element => act(async () => Simulate.click(element, { button: 0 }));
const change = async (element, value) => act(async () => Simulate.change(element, { target: { value } }));

test('fans see live attempts outside the regular score and the walkover label without a fake match log', async () => {
  const [left, right] = archive.teams;
  const game = { ...archive.matches[0], id: 'pks', stage: 'final', status: 'live', homeTeamId: left.id, awayTeamId: right.id,
    homeScore: 1, awayScore: 1, events: [], homePenalties: null, awayPenalties: null,
    shootout: [{ teamId: left.id, playerId: left.players[0].id, scored: true }, { teamId: right.id, playerId: right.players[0].id, scored: false }] };
  archive.matches = [game];
  await render(archive.slug + '/mecz/pks');
  expect(host.querySelector('.tc-score strong').textContent).toBe('1 : 1');
  expect(host.querySelector('.tc-score small').textContent).toBe('k. 1 : 0');
  expect(host.querySelector('.tc-shootout').textContent).toContain(left.players[0].name);
  expect(host.querySelector('.tc-shootout').textContent).toContain(right.players[0].name);
  expect([...host.querySelectorAll('.tc-shootout em')].map(node => node.textContent)).toEqual(['Gol', 'Pudło']);
  archive.matches = [{ ...game, id: 'walkover', status: 'finished', shootout: [], homeScore: 0, awayScore: 3, walkoverWinnerId: right.id }];
  await act(async () => root.render(<Wrapper key="walkover" initialRoute={archive.slug + '/mecz/walkover'} />));
  expect(host.querySelector('.tc-match-status').textContent).toBe('Walkower');
  expect(host.textContent).not.toContain('Brak protokołu');
});

test('a bronze game is featured before the final and listed first for its team', async () => {
  const cup = { ...demo, isDemo: false, status: 'live', slug: 'test-bronze' };
  const game = (index, stage, status, kickoff) => ({ id: stage + index, stage, status, kickoff, events: [],
    homeTeamId: cup.teams[index].id, awayTeamId: cup.teams[index + 1].id,
    homeScore: status === 'finished' ? 1 : null, awayScore: status === 'finished' ? 0 : null });
  cup.matches = [
    game(0, 'semifinal', 'finished', '2026-12-20T09:12:00+01:00'),
    game(2, 'final', 'scheduled', '2026-12-20T10:00:00+01:00'),
    game(0, 'third', 'scheduled', '2026-12-20T09:48:00+01:00'),
  ];
  localStorage.setItem('mlpn-tournament-favorite-v1:' + cup.slug, cup.teams[0].id);
  await render(cup.slug, { initialCatalog: [cup] });
  expect(host.querySelector('.tc-match.is-featured').textContent).toContain('09:48');
  expect(host.querySelector('.tc-favorite-matches .tc-match').textContent).toContain('09:48');
  await click(button('Wszystkie mecze'));
  expect([...host.querySelectorAll('.tc-match-meta')].map(item => item.textContent.match(/\d\d:\d\d/)[0]))
    .toEqual(['09:12', '09:48', '10:00']);
});

test('catalog is a compact list of real tournaments with direct links', async () => {
  tournamentCatalog.splice(tournamentCatalog.indexOf(demo), 1);
  await render('archiwum');
  expect(host.querySelector('h1').textContent).toBe('Turnieje');
  const links = [...host.querySelectorAll('.tc-catalog-item a')];
  expect(links).toHaveLength(tournamentCatalog.length);
  expect(links[0].textContent).toContain('Wkrótce');
  expect(host.textContent).not.toContain('Turniej testowy MLPN');
  expect(host.querySelector('.tc-catalog-hero')).toBeNull();
  const link = links.find(element => element.querySelector('h2').textContent === archive.name);
  expect(link.getAttribute('href')).toBe(basePath + '/' + archive.slug);
  expect(button('Dodaj turniej')).toBeUndefined();
});

test('main tournament entry opens the nearest announcement with real registrations and contact channels', async () => {
  const upcoming = { ...tournamentCatalog[0], date: '2099-12-20', groups: [], matches: [], schedulePartial: false, teams: demo.teams.slice(0, 2) };
  await render('home', { initialCatalog: [upcoming] });
  expect(host.querySelector('h1').textContent).toBe(upcoming.name);
  expect(host.querySelector('.tc-catalog-list')).toBeNull();
  expect(host.querySelector('.tr-team-count').getAttribute('aria-label')).toBe('Zgłoszone drużyny: 2');
  expect(host.querySelector('a[href^="tel:"]')).not.toBeNull();
  expect(host.querySelector('a[href^="mailto:"]')).not.toBeNull();
  expect(host.querySelector('a[href*="facebook.com"]')).not.toBeNull();
  await click(button('Formularz zgłoszeniowy'));
  expect(host.querySelector('form[aria-label="Zgłoszenie drużyny"]').closest('[hidden]')).toBeNull();
  const team = host.querySelector('.tr-team-list a');
  expect(team.getAttribute('href')).toContain(`${basePath}/${upcoming.slug}/druzyna/`);
  await click(team);
  expect(host.querySelector('.tc-profile-heading h2').textContent).toBe(upcoming.teams[0].name);
});

test('Halinów shows both group phases, openings and the complete schedule before play starts', async () => {
  await render('halinow-2026');
  expect(host.querySelector('h1').textContent).toBe('Halinów Cup 2026');
  expect(host.textContent).toContain('niedziela, 20 grudnia 2026');
  const groups = host.querySelectorAll('.tc-draw-group');
  expect(groups).toHaveLength(6);
  expect(groups[1].textContent).toContain('RKS Mitoman');
  expect(groups[2].textContent).toContain('Pioruny');
  expect(host.querySelectorAll('.tc-draw-group li a')).toHaveLength(22);
  expect(host.querySelectorAll('.tc-draw-openers a')).toHaveLength(18);
  expect(host.textContent).toContain('66 meczów');
  expect(groups[4].textContent).toContain('A1 – B2');
  expect(groups[5].textContent).toContain('A2 – B1');
  expect(host.textContent).not.toMatch(/Do ustalenia|po trzy pierwsze|undefined|null/i);
  expect(host.textContent).not.toContain('08:36');
  expect(host.querySelector('.tournament-registration')).toBeNull();
  await click(button('Terminarz'));
  const stage = host.querySelectorAll('.tc-filters select')[1];
  const games = () => [...host.querySelectorAll('.tc-match')];
  expect(games()).toHaveLength(66);
  expect(games()[0].textContent).toContain('08:00');
  expect(games()[65].textContent).toContain('21:00');
  await change(stage, 'group:C');
  expect(games()).toHaveLength(15);
  expect(host.querySelectorAll('.tc-match')[1].textContent).toContain('Underdog');
  await change(stage, 'phase:Grupy ćwierćfinałowe');
  expect(games()).toHaveLength(12);
  expect(games().slice(0, 4).map(game => game.textContent.match(/Grupa [EF]/)[0]))
    .toEqual(['Grupa E', 'Grupa E', 'Grupa F', 'Grupa F']);
  await change(stage, 'group:F');
  expect(games()).toHaveLength(6);
  await click(button('Grupy'));
  expect(host.querySelectorAll('.tc-draw-group li')).toHaveLength(22);
  expect(host.textContent).not.toContain('ex aequo');
  await click(button('Grupy ćwierćfinałowe'));
  expect(host.querySelectorAll('.tc-draw-source')).toHaveLength(8);
  expect(host.querySelectorAll('.tc-draw-group li a')).toHaveLength(0);
  expect(host.textContent).toContain('1. miejsce w grupie A');
});

test('Halinów medal games link to match details with explicit qualification routes', async () => {
  await render('halinow-2026/drabinka');
  expect([...host.querySelectorAll('.tc-finals-grid .tc-match')].map(match => [
    match.querySelector('time').textContent,
    ...[...match.querySelectorAll('.tc-slot')].map(slot => slot.textContent),
  ])).toEqual([
    ['20:24', 'E1', 'F2'], ['20:36', 'E2', 'F1'], ['20:48', 'P1', 'P2'], ['21:00', 'Z1', 'Z2'],
  ]);
  expect(host.querySelector('.tc-slot-key').textContent).toContain('zwycięzcy półfinałów');
  expect(host.querySelector('.tc-slot-key').textContent).toContain('przegrani półfinałów');
  expect(host.querySelector('.is-winner')).toBeNull();
  await click(host.querySelector('.tc-finals-grid a[href$="/mecz/final"]'));
  expect(host.textContent).toContain('Zwycięzca półfinału nr 1');
  expect(host.textContent).toContain('Zwycięzca półfinału nr 2');
});

test('Halinów fills each qualifying place only once its source group is settled', async () => {
  const cup = tournamentCatalog.find(item => item.slug === 'halinow-2026');
  const liveCup = { ...cup, status: 'live', matches: cup.matches.map(match => {
    if (match.groupId !== 'A') return match;
    const homeWon = match.homeTeamId < match.awayTeamId;
    return { ...match, status: 'finished', homeScore: homeWon ? 1 : 0, awayScore: homeWon ? 0 : 1 };
  }) };
  await render('halinow-2026/grupy', { initialCatalog: [liveCup] });
  await click(button('Grupy ćwierćfinałowe'));
  expect(host.querySelectorAll('.tc-draw-source')).toHaveLength(6);
  const qualified = host.querySelectorAll('.tc-draw-group li a');
  expect(qualified).toHaveLength(2);
  expect(qualified[0].textContent).toContain('Majanowscy i Partnerzy');
  expect(qualified[1].textContent).toContain('Zefir Rżyska');
  await click(qualified[0]);
  expect(host.querySelector('.tc-profile-heading').textContent).toContain('Grupa E');
});

test('main entry falls back to the latest completed tournament summary and verified awards', async () => {
  const finished = tournamentCatalog.find(item => item.slug === 'halinowcup2025');
  await render('home', { initialCatalog: [finished] });
  expect(host.querySelector('h1').textContent).toBe(finished.name);
  expect(host.querySelector('.tc-recap-heading h2').textContent).toBe('Podsumowanie');
  expect(host.querySelector('.tc-champion').textContent).toContain('Pędzący Kombajn');
  expect(host.querySelector('.tc-final-standings').textContent).toContain('Offside');
  expect(host.querySelector('.tc-awards').textContent).toContain('Konrad Śliwka');
  expect(host.querySelector('.tc-awards').textContent).toContain('Łukasz Trąbiński');
  expect(host.querySelector('.tournament-registration')).toBeNull();
  await click(button('Wszystkie turnieje'));
  expect(host.querySelector('.tc-catalog-list')).not.toBeNull();
});

test('a started match takes precedence over registration even if the tournament status has not caught up', async () => {
  const active = { ...demo, isDemo: false, status: 'upcoming' };
  expect(active.matches.some(match => match.status === 'live')).toBe(true);
  await render('home', { initialCatalog: [active] });
  expect(host.querySelector('.tournament-registration')).toBeNull();
  expect(host.querySelector('.tc-match.is-live')).not.toBeNull();
});

test('external sidebar receives active tournament sections and mobile selector navigates without a second desktop menu', async () => {
  const navigation = jest.fn();
  const navigate = jest.fn();
  await act(async () => root.render(<TournamentCenter route={demo.slug + '/mecz/' + demo.matches[0].id}
    catalog={[demo]} basePath={basePath} externalNavigation onNavigationChange={navigation} onNavigate={navigate} />));
  const state = navigation.mock.calls.at(-1)[0];
  expect(state.title).toBe(demo.name);
  expect(state.items.find(item => item.active).id).toBe(demo.slug + '/mecze');
  expect(state.items.map(item => item.label)).toEqual(expect.arrayContaining(['Faza grupowa', 'Faza pucharowa', 'Statystyki', 'Wszystkie turnieje']));
  expect(state.items.some(item => item.kind === 'organizator')).toBe(false);
  expect(host.querySelector('.tc-tabs')).toBeNull();
  await change(host.querySelector('.tc-mobile-sections select'), 'grupy');
  expect(navigate).toHaveBeenCalledWith(demo.slug + '/grupy');
});

test('team and player hyperlinks stay inside the unlisted preview and open useful profiles', async () => {
  await render(demo.slug + '/grupy');
  const link = host.querySelector('.tc-group tbody a');
  expect(link.getAttribute('href')).toContain(basePath + '/' + demo.slug + '/druzyna/');
  await click(link);
  expect(host.querySelector('.tc-profile-heading').textContent).toContain('Drużyna');
  const playerLink = host.querySelector('.tc-profile-roster .tc-player-link');
  expect(playerLink.getAttribute('href')).toContain(basePath + '/' + demo.slug + '/zawodnik/');
  await click(playerLink);
  expect(host.querySelector('.tc-profile-heading').textContent).toContain('Zawodnik');
  expect(host.textContent).toContain('meczów ze zdarzeniem');
  expect(host.querySelector('[data-share]').getAttribute('href')).toBe(basePath + '/' + demo.slug);
});

test('visitors cannot open management through a direct organizer URL', async () => {
  const save = jest.fn();
  await render(archive.slug + '/organizator', { save });
  expect(host.querySelector('[data-admin]')).toBeNull();
  expect(host.querySelector('.tc-tabs a[href$="/organizator"]')).toBeNull();
  expect(host.textContent).toContain('Zaloguj się na konto administratora');
  expect(button('Utwórz kopię do testów')).toBeUndefined();
  expect(save).not.toHaveBeenCalled();
});

test('management waits for shared storage and saves with the current revision', async () => {
  const save = jest.fn(async (next, revision) => ({ ...next, _revision: revision + 1 }));
  await render(archive.slug + '/organizator', { canManage: true, storageReady: false, save });
  expect(host.querySelector('[data-admin]')).toBeNull();
  expect(host.textContent).toContain('Ładowanie danych turnieju');
  await act(async () => root.render(<Wrapper key="ready" initialRoute={archive.slug + '/organizator'} canManage storageReady save={save} />));
  expect(host.querySelector('[data-revision]').textContent).toBe('7');
  const before = getTournamentStats(archive).goals;
  await click(button('Zapisz wynik testowy'));
  expect(save).toHaveBeenCalledTimes(1);
  expect(save.mock.calls[0][1]).toBe(7);
  expect(getTournamentStats(save.mock.calls[0][0]).goals).toBe(before + 1);
  expect(host.querySelector('[data-revision]').textContent).toBe('8');
  expect(host.querySelector('[role=status]').textContent).toContain('Zapisano zmiany');
  expect(localStorage.length).toBe(0);
  await click(button('Statystyki'));
  expect(host.querySelectorAll('.tc-stat-bar b')[1].textContent).toBe(String(before + 1));
});

test('a rejected shared save leaves visible results and revision unchanged', async () => {
  const save = jest.fn(async () => { throw new Error('Dane zostały zmienione przez innego organizatora.'); });
  await render(archive.slug + '/organizator', { canManage: true, save });
  await click(button('Zapisz wynik testowy'));
  expect(host.querySelector('[role=alert]').textContent).toContain('innego organizatora');
  expect(host.querySelector('[data-revision]').textContent).toBe('7');
  expect(host.querySelector('.tc-notice')).toBeNull();
  await click(button('Statystyki'));
  expect(host.querySelectorAll('.tc-stat-bar b')[1].textContent).toBe(String(getTournamentStats(archive).goals));
});

test('admin creation awaits persistence and opens the new tournament organizer', async () => {
  const create = jest.fn(async next => ({ ...next, _revision: 1 }));
  await render('archiwum', { canManage: true, create });
  await click(button('Dodaj turniej'));
  host.querySelector('input[name=name]').value = 'Nowy Puchar';
  host.querySelector('input[name=date]').value = '2026-12-20';
  host.querySelector('input[name=location]').value = 'Halinów';
  await act(async () => Simulate.submit(host.querySelector('.tc-create-form')));
  expect(create).toHaveBeenCalledTimes(1);
  expect(create.mock.calls[0][0]).toMatchObject({ name: 'Nowy Puchar', date: '2026-12-20', location: 'Halinów', teams: [], matches: [] });
  expect(host.querySelector('.tc-detail-title h1').textContent).toBe('Nowy Puchar');
  expect(host.querySelector('[data-admin]')).not.toBeNull();
});

test('unknown tournaments and player IDs have a recoverable empty state', async () => {
  await render('missing-slug');
  expect(host.textContent).toContain('Nie znaleziono turnieju');
  await act(async () => root.render(<TournamentCenter route={demo.slug + '/zawodnik/missing-player'} basePath={basePath} />));
  expect(host.textContent).toContain('Nie znaleziono zawodnika');
});

test('section links support direct URLs and leave modified clicks to the browser', async () => {
  await render(demo.slug + '/mecze');
  const link = host.querySelector('.tc-tabs a[href="' + basePath + '/' + demo.slug + '/drabinka"]');
  expect(link).not.toBeNull();
  await act(async () => Simulate.click(link, { button: 0, ctrlKey: true }));
  expect(host.querySelector('.tc-tabs a[aria-current=page]').textContent).toBe('Mecze');
  await click(link);
  expect(host.querySelector('.tc-tabs a[aria-current=page]').textContent).toBe('Drabinka');
});

test('missing historical score is described honestly in its profile', async () => {
  const match = archive.matches.find(item => item.status === 'scheduled');
  await render(archive.slug + '/mecz/' + match.id);
  expect(host.textContent).toContain('Brak wyniku i protokołu');
});

test('upcoming Halinów fixture shows the kickoff without empty rosters or missing result alerts', async () => {
  await render('halinow-2026/mecz/A-1');
  expect(host.querySelector('.tc-match-status').textContent).toBe('Nadchodzący');
  expect(host.querySelector('.tc-score').textContent).toBe('08:00');
  expect(host.textContent).not.toMatch(/Brak danych|Brak wyniku|Brak protokołu|Zgłoszona kadra/);
});

test('knockout notes distinguish medals from advancing to the next round and never invent shootout scores', async () => {
  await render('halinowcup2025/mecz/1ClvDqWEsgGXkIWO5TmN');
  expect(host.querySelector('.tc-match-note').textContent).toBe('3. miejsce · Kick Sport (po rzutach karnych)');
  expect(host.querySelector('.tc-score small')).toBeNull();
  await act(async () => root.render(<TournamentCenter route="pucharburmistrza2025/mecz/uqTSvFQqYiunpEaCHXtd" />));
  expect(host.querySelector('.tc-match-note').textContent).toBe('Zwycięzca turnieju · STARSZAKI (po rzutach karnych)');
  expect(host.textContent).not.toContain('Awans');
});

test('the archive shows a two-day date and official scoring award separately from partial event totals', async () => {
  await render('halinowcup2025/statystyki');
  expect(host.querySelector('.tc-title-meta').textContent).toContain('20–21 grudnia 2025');
  expect(host.querySelector('.tc-switch [aria-pressed=true]').textContent).toBe('Drużyny');
  expect(host.querySelector('.tc-scorer-honours').textContent).toContain('10 goli w turnieju');
  await click(button('Strzelcy'));
  expect(host.querySelector('.tc-explanation').textContent).toContain('1 z 227 goli');
  expect(host.querySelector('.tc-ranking-heading').textContent).toContain('Gole w protokołach');
  expect(host.querySelector('.tc-ranking-row strong').textContent).toBe('1');
  await click(host.querySelector('.tc-scorer-honours .tc-player-link'));
  expect(host.querySelector('.tc-profile-heading h2').textContent).toBe('Konrad Śliwka');
  expect(host.querySelector('.tc-scorer-honours').textContent).toContain('10 goli w turnieju');
  expect(host.querySelector('.tc-stat-bar b').textContent).toBe('1');
  expect(host.querySelector('.tc-stat-bar').textContent).toContain('gole w protokołach');
  expect(host.querySelector('.tc-match-events summary').textContent).toContain('1 zdarzenie');
  await click(button('Wszystkie turnieje'));
  expect(host.querySelector('.tc-catalog-list').textContent).toContain('20–21 grudnia 2025');
});

test('champion is shown for confirmed finals and absent for unresolved finals', async () => {
  await render('halinowcup2025');
  expect(host.querySelector('.tc-champion').textContent).toContain('Zwycięzca turnieju');
  expect(host.querySelector('.tc-champion .tc-team-name').getAttribute('href')).toContain('/druzyna/');
  await act(async () => root.render(<TournamentCenter route={demo.slug} basePath={basePath} />));
  expect(host.querySelector('.tc-champion')).toBeNull();
});

test('group phase selection shows only its groups and survives a team-profile visit', async () => {
  const historical = tournamentCatalog.find(item => item.slug === 'halinowcup2025');
  const phases = [...new Set(historical.groups.map(group => group.phaseName))];
  await render(historical.slug + '/grupy');
  const selector = host.querySelector('select[aria-label="Faza grupowa"]');
  expect(selector.value).toBe(phases[0]);
  await change(selector, phases[1]);
  const expected = historical.groups.filter(group => group.phaseName === phases[1]).map(group => group.name);
  expect([...host.querySelectorAll('.tc-group-heading h3')].map(el => el.textContent)).toEqual(expected);
  await click(host.querySelector('.tc-group tbody a'));
  await click(button('Grupy'));
  expect(host.querySelector('select[aria-label="Faza grupowa"]').value).toBe(phases[1]);
  expect([...host.querySelectorAll('.tc-group-heading h3')].map(el => el.textContent)).toEqual(expected);
});

test('tournament views omit source explanations and promotional slogans', async () => {
  await render('halinowcup2025');
  expect(host.querySelector('.tc-local-banner')).toBeNull();
  expect(host.querySelector('.tc-source')).toBeNull();
  expect(host.querySelector('.tc-source-notes')).toBeNull();
  expect(host.textContent).not.toMatch(/Tournify|import|Jeden puchar|Historia turniejów|źródł/);
  await click(button('Drabinka'));
  expect(host.textContent).not.toMatch(/Tournify|import|źródł/);
});

test('archival status filter uses the same missing-result label as the match card', async () => {
  const missing = archive.matches.filter(match => match.status === 'scheduled');
  expect(missing.length).toBeGreaterThan(0);
  await render(archive.slug + '/mecze');
  const status = host.querySelectorAll('.tc-filters select')[2];
  expect(status.querySelector('option[value=scheduled]').textContent).toBe('Brak wyniku');
  await change(status, 'scheduled');
  expect(host.querySelectorAll('.tc-match')).toHaveLength(missing.length);
  expect([...host.querySelectorAll('.tc-match-status')].every(element => element.textContent === 'Brak wyniku')).toBe(true);
});

test('unknown rosters and missing team assignments are distinct from empty rosters', async () => {
  archive.teams[0].players = [];
  archive.unassignedPlayers = [{ id: 'unassigned-player', name: 'Jan Testowy' }];
  await render(archive.slug + '/druzyny');
  expect(host.querySelector('.tc-team-card-meta').textContent).toContain('Brak danych o kadrze');
  expect(host.textContent).not.toContain('0 zawodników w kadrze');
  expect(host.querySelector('.tc-unassigned h2').textContent).toBe('Drużyna nieustalona');
  await click(host.querySelector('.tc-unassigned a'));
  expect(host.querySelector('.tc-profile-heading p').textContent).toBe('Drużyna nieustalona');
});

test('round-of-16 appears before quarterfinals in the bracket and schedule filter', async () => {
  const tournament = { ...archive, id: 'round16-test', slug: 'round16-test', matches: [{ ...archive.matches[0], id: 'round16-first', stage: 'round16', groupId: null }, ...archive.matches] };
  await render(tournament.slug + '/drabinka', { initialCatalog: [tournament] });
  expect(host.querySelector('.tc-bracket-stage h3').textContent).toContain('1/8 finału');
  await click(button('Mecze'));
  expect(host.querySelector('.tc-filters option[value=round16]').textContent).toBe('1/8 finału');
});

test('partial catalogue uses verified participant totals and sorts unknown dates by known year', async () => {
  await render('archiwum');
  const items = [...host.querySelectorAll('.tc-catalog-item')];
  const old = items.find(item => item.textContent.includes('Puchar Ligi MLPN 2023'));
  const recent = items.find(item => item.textContent.includes('Puchar Ligi MLPN 2026'));
  expect(old.textContent).toContain('2023 · data nieznana');
  expect(old.textContent).toContain('12 drużyn');
  expect(old.textContent).toContain('Archiwum częściowe');
  expect(old.textContent).not.toMatch(/4 drużyn|0 meczów|Wkrótce/);
  expect(recent.textContent).toContain('13 drużyn');
  expect(recent.textContent).toContain('2 znane mecze');
  expect(items.indexOf(old)).toBeGreaterThan(items.indexOf(recent));
});

test('historical podium remains useful without inventing a schedule or exact date', async () => {
  await render('puchar-ligi-mlpn-2023');
  expect(host.querySelector('.tc-status-badge').textContent).toBe('Archiwum częściowe');
  expect(host.querySelector('.tc-title-meta').textContent).toBe('2023 · data nieznana');
  expect(host.querySelector('.tc-champion').textContent).toContain('GREEN Team');
  expect(host.querySelectorAll('.tc-final-standings li')).toHaveLength(4);
  expect([...host.querySelectorAll('.tc-final-standings li .tc-team-name > span:last-child')].map(item => item.textContent)).toEqual(['GREEN Team', 'Netservis Dobczyn', 'Rebelianci', 'Joga Finito']);
  expect(host.textContent).toContain('Uczestnicy: 12 · znane drużyny: 4');
  expect(host.textContent).toContain('Brak danych o meczach');
  expect(host.textContent).not.toMatch(/Turniej w przygotowaniu|Najbliższy mecz|października/);
  await click(host.querySelector('.tc-final-standings a'));
  expect(host.querySelector('.tc-profile-heading h2').textContent).toBe('GREEN Team');
  expect(host.querySelector('.tc-stat-bar').hidden).toBe(true);
  await click(button('Drużyny'));
  expect(host.querySelector('.tc-section-heading').textContent).toContain('Znane drużyny: 4 z 12');
  await click(button('Statystyki'));
  expect(host.querySelector('.tc-stat-bar')).toBeNull();
  expect(host.textContent).toContain('Brak danych o meczach');
});

test('partial group tables show reported points and leave unknown results empty', async () => {
  await render('puchar-ligi-mlpn-2026/grupy');
  expect(host.querySelector('.tc-section-heading h2').textContent).toBe('II faza grupowa');
  const tables = [...host.querySelectorAll('.tc-reported-group table')];
  expect(tables).toHaveLength(2);
  expect(tables.map(table => [...table.querySelectorAll('tbody tr')].map(row => row.querySelector('td:last-child').textContent))).toEqual([['7', '4', '—', '—'], ['9', '6', '—', '—']]);
  expect(host.querySelectorAll('.tc-confirmed-advance')).toHaveLength(4);
  expect([...host.querySelectorAll('thead th')].map(item => item.textContent)).toEqual(['#', 'Drużyna', 'PKT', '#', 'Drużyna', 'PKT']);
  expect(host.textContent).not.toContain('0:0');
});

test('partial 2026 bracket contains only confirmed games and preserves final penalties', async () => {
  await render('puchar-ligi-mlpn-2026/drabinka');
  expect(host.querySelectorAll('.tc-match')).toHaveLength(2);
  expect([...host.querySelectorAll('.tc-score strong')].map(item => item.textContent)).toEqual(['2 : 4', '0 : 0']);
  expect(host.querySelector('.tc-score small').textContent).toBe('k. 4 : 3');
  expect(host.querySelectorAll('.tc-bracket-stage')).toHaveLength(2);
  expect(host.querySelector('.tc-bronze')).toBeNull();
  await click(button('Przegląd'));
  expect(host.querySelector('.tc-champion').textContent).toContain('Rebelianci');
  expect(host.querySelectorAll('.tc-final-standings li')).toHaveLength(2);
  expect([...host.querySelectorAll('.tc-stat-bar b')].map(item => item.textContent)).toEqual(['13', '2', '6']);
  expect(host.querySelector('.tc-stat-bar').textContent).toContain('goli w znanych meczach');
  await click(button('Statystyki'));
  expect(host.querySelector('.tc-stat-bar').textContent).toContain('znanych meczów');
});

test('a changed semifinal does not retain the archived champion when its final is unresolved', async () => {
  const original = tournamentCatalog.find(item => item.slug === 'puchar-ligi-mlpn-2026');
  const changed = updateTournamentMatch(original, 'puchar-ligi-2026-semifinal-1', { homeScore: 4, awayScore: 2 });
  await render(changed.slug, { initialCatalog: [changed] });
  expect(host.querySelector('.tc-champion')).toBeNull();
  expect(host.querySelector('.tc-final-standings')).toBeNull();
});
