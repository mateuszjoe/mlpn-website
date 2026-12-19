import { getGroupTies, resolveTournamentMatches, syncQualifiedGroups, validateMatch } from './tournamentEngine';
import { checkTournamentSchedule, tournamentMatchEnd } from './tournamentSchedule';

const own = (value, key) => Object.prototype.hasOwnProperty.call(value, key);
const fail = message => { throw new Error(message); };
const idPattern = /^[A-Za-z0-9][A-Za-z0-9_-]{0,119}$/;
const settingsFields = new Set(['name', 'slug', 'date', 'location', 'description', 'timezone', 'matchMinutes', 'rules', 'status', 'registration']);
const criteriaIds = ['points', 'headToHead', 'goalDifference', 'goalsScored'];
const active = match => match.status !== 'scheduled' || match.homeScore != null || match.awayScore != null ||
  match.homePenalties != null || match.awayPenalties != null || !!match.events?.length ||
  !!match.shootout?.length || match.walkoverWinnerId != null;
const clone = value => {
  if (typeof value === 'number' && !Number.isFinite(value)) fail('Dane zawierają nieprawidłową liczbę.');
  if (Array.isArray(value)) return value.map(clone);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => {
    if (['__proto__', 'constructor', 'prototype'].includes(key)) fail('Nieprawidłowe pole danych.');
    return [key, clone(item)];
  }));
  return value;
};
const text = (value, label, required = true, max = 200) => {
  if (typeof value !== 'string' || value.trim().length > max || (required && !value.trim())) fail(`Podaj prawidłowe pole: ${label}.`);
  return value.trim();
};
const identifier = value => typeof value === 'string' && idPattern.test(value) ? value : fail('Nieprawidłowy identyfikator.');
const integer = (value, label, min, max) => {
  if (!['number', 'string'].includes(typeof value) || String(value).trim() === '' || !Number.isInteger(Number(value)) || Number(value) < min || Number(value) > max) fail(`${label}: podaj liczbę całkowitą od ${min} do ${max}.`);
  return Number(value);
};
const unique = (items, label) => { if (new Set(items).size !== items.length) fail(`${label}: znaleziono duplikaty.`); };
const slugify = value => String(value).toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/ł/g, 'l').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 90);
const nextId = (prefix, existing) => { let number = 1; while (existing.includes(`${prefix}-${number}`)) number += 1; return `${prefix}-${number}`; };
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const checkedDate = value => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(Date.parse(`${value}T12:00:00Z`)) || new Date(`${value}T12:00:00Z`).toISOString().slice(0, 10) !== value) fail('Podaj prawidłową datę turnieju.');
  return value;
};
const checkedKickoff = value => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})$/.test(value) || !Number.isFinite(Date.parse(value))) fail('Podaj datę i godzinę ze strefą czasową.');
  checkedDate(value.slice(0, 10));
  return value;
};

export function localTime(value, timezone = 'Europe/Warsaw') {
  if (!value || Number.isNaN(new Date(value).getTime())) return '';
  const parts = new Intl.DateTimeFormat('sv-SE', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(value));
  const part = name => parts.find(item => item.type === name)?.value;
  return part('year') + '-' + part('month') + '-' + part('day') + 'T' + part('hour') + ':' + part('minute');
}

export function timestamp(value, timezone = 'Europe/Warsaw') {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) throw new Error('Podaj datę i godzinę.');
  const wall = Date.parse(value + ':00Z');
  let result = wall;
  for (let iteration = 0; iteration < 3; iteration += 1) {
    const displayed = Date.parse(localTime(new Date(result).toISOString(), timezone) + ':00Z');
    result += wall - displayed;
  }
  const iso = new Date(result).toISOString();
  if (localTime(iso, timezone) !== value) throw new Error('Ta godzina nie występuje w wybranej strefie czasowej.');
  return iso;
}

function normalizeRules(input = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) fail('Nieprawidłowe zasady punktacji.');
  const rules = { ...clone(input), pointsWin: integer(input.pointsWin ?? 3, 'Punkty za zwycięstwo', 0, 99),
    pointsDraw: integer(input.pointsDraw ?? 1, 'Punkty za remis', 0, 99), pointsLoss: integer(input.pointsLoss ?? 0, 'Punkty za porażkę', 0, 99) };
  const source = input.tiebreakers ?? [{ id: 'points' }, { id: 'headToHead', applyRecursively: true }, { id: 'goalDifference' }, { id: 'goalsScored' }];
  if (!Array.isArray(source) || !source.length) fail('Wybierz kolejność kryteriów tabeli.');
  rules.tiebreakers = source.map(item => {
    const criterion = typeof item === 'string' ? { id: item } : item;
    if (!criterion || !criteriaIds.includes(criterion.id)) fail('Nieobsługiwane kryterium tabeli.');
    if (criterion.id !== 'headToHead') return { id: criterion.id };
    const subCriteria = criterion.subCriteria ?? [{ id: 'points' }, { id: 'goalDifference' }, { id: 'goalsScored' }];
    if (!Array.isArray(subCriteria) || !subCriteria.length || subCriteria.some(sub => !['points', 'goalDifference', 'goalsScored'].includes(sub.id))) fail('Nieprawidłowe kryteria meczów bezpośrednich.');
    unique(subCriteria.map(sub => sub.id), 'Kryteria meczów bezpośrednich');
    return { id: criterion.id, applyRecursively: criterion.applyRecursively === true, subCriteria: subCriteria.map(sub => ({ id: sub.id })) };
  });
  unique(rules.tiebreakers.map(item => item.id), 'Kryteria tabeli');
  if (rules.tiebreakers[0].id !== 'points') fail('Pierwszym kryterium tabeli muszą być punkty.');
  if (input.advancing != null) rules.advancing = integer(input.advancing, 'Liczba awansujących drużyn', 1, 64);
  return rules;
}

function normalizePlayer(player) {
  if (!player || typeof player !== 'object') fail('Nieprawidłowe dane zawodnika.');
  return { ...clone(player), id: identifier(player.id), name: text(player.name, 'imię i nazwisko', true, 150),
    number: player.number == null || player.number === '' ? null : integer(player.number, 'Numer zawodnika', 0, 999) };
}

function normalizeRegistration(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) fail('Nieprawidłowe ustawienia zapisów.');
  const allowed = ['phone', 'email', 'facebookUrl', 'open', 'maxTeams'];
  if (Object.keys(input).some(key => !allowed.includes(key))) fail('Nieprawidłowe pola zapisów.');
  const phone = text(input.phone ?? '', 'telefon do zapisów', false, 40);
  if (phone && (!/^\+?[\d ()-]+$/.test(phone) || phone.replace(/\D/g, '').length < 6 || phone.replace(/\D/g, '').length > 15)) fail('Podaj prawidłowy telefon do zapisów.');
  const email = text(input.email ?? '', 'e-mail do zapisów', false, 254).toLowerCase();
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fail('Podaj prawidłowy e-mail do zapisów.');
  const facebookUrl = text(input.facebookUrl ?? '', 'Facebook do zapisów', false, 2000);
  if (facebookUrl) {
    let url;
    try { url = new URL(facebookUrl); } catch { fail('Podaj prawidłowy adres Facebooka lub Messengera.'); }
    const host = url.hostname.toLowerCase();
    if (url.protocol !== 'https:' || url.username || url.password ||
      !(host === 'facebook.com' || host.endsWith('.facebook.com') || host === 'm.me' || host === 'messenger.com' || host.endsWith('.messenger.com'))) {
      fail('Podaj adres HTTPS Facebooka lub Messengera.');
    }
  }
  if (own(input, 'open') && typeof input.open !== 'boolean') fail('Nieprawidłowy status zapisów.');
  const maxTeams = input.maxTeams == null || input.maxTeams === '' ? null : integer(input.maxTeams, 'Limit drużyn', 2, 128);
  return { phone, email, facebookUrl, open: input.open !== false, maxTeams };
}

function normalizeTeam(team) {
  if (!team || typeof team !== 'object' || !Array.isArray(team.players ?? [])) fail('Nieprawidłowe dane drużyny.');
  const logo = text(team.logo ?? '', 'logo', false, 2000);
  if (logo && !(/^https:\/\//i.test(logo) || /^\/(?!\/)/.test(logo))) fail('Logo musi mieć adres HTTPS lub ścieżkę na stronie.');
  const players = (team.players || []).map(normalizePlayer);
  if (players.length > 100) fail('Drużyna może zgłosić najwyżej 100 zawodników.');
  unique(players.map(player => player.id), 'Zawodnicy');
  unique(players.filter(player => player.number != null).map(player => player.number), 'Numery zawodników w drużynie');
  return { ...clone(team), id: identifier(team.id), name: text(team.name, 'nazwa drużyny', true, 120),
    shortName: text(team.shortName ?? team.name, 'krótka nazwa drużyny', true, 150), logo, players };
}

export const tournamentAwardLabels = {
  mvp: 'Najlepszy zawodnik', goalkeeper: 'Najlepszy bramkarz', scorer: 'Król strzelców', 'final-mvp': 'MVP finału',
};

function normalizeAwards(tournament, teams) {
  const { awards } = tournament;
  if (!Array.isArray(awards) || awards.length > 128) fail('Podaj listę najwyżej 128 wyróżnień.');
  unique(awards.map(item => identifier(item?.id)), 'Wyróżnienia');
  return awards.map(item => {
    if (typeof item.type !== 'string' || (item.type !== 'custom' && !own(tournamentAwardLabels, item.type))) fail('Nieprawidłowy rodzaj wyróżnienia.');
    const team = teams.get(item.teamId);
    if (!team) fail('Wyróżnienie wskazuje nieistniejącą drużynę.');
    const player = team.players.find(person => person.id === item.playerId);
    // Some historical reports identify a winner only by name.
    if (!player && (item.playerId != null || !(tournament.isImported || tournament.isPartialArchive))) {
      fail('Wybierz zawodnika z kadry wyróżnionej drużyny.');
    }
    const award = { ...item, label: text(item.label, 'kategoria wyróżnienia', true, 120),
      playerName: text(item.playerName, 'nazwisko wyróżnionego zawodnika', true, 150) };
    if (player && award.playerName !== player.name) fail('Nazwisko wyróżnionego zawodnika jest niezgodne z kadrą.');
    if (own(item, 'value')) award.value = integer(item.value, 'Wynik wyróżnienia', 0, 9999);
    if (own(item, 'unit')) {
      if (item.value == null) fail('Podaj wynik wyróżnienia lub usuń jednostkę.');
      award.unit = text(item.unit, 'jednostka wyniku', true, 40);
    }
    return award;
  });
}

/** Validates the whole JSON document without altering imported phases or scores. */
export function validateManagedTournament(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) fail('Nieprawidłowe dane turnieju.');
  const tournament = clone(input);
  tournament.id = identifier(tournament.id);
  tournament.slug = text(tournament.slug, 'adres turnieju', true, 100);
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(tournament.slug)) fail('Adres turnieju może zawierać małe litery, cyfry i myślniki.');
  tournament.name = text(tournament.name, 'nazwa turnieju', true, 180);
  if (tournament.date === null && tournament.isPartialArchive === true && ['archived', 'completed'].includes(tournament.status)) {
    if (!Number.isInteger(tournament.year) || tournament.year < 1900 || tournament.year > 2100) fail('Podaj prawidłowy rok archiwalnego turnieju (1900–2100).');
  } else {
    tournament.date = checkedDate(tournament.date);
  }
  tournament.location = text(tournament.location ?? '', 'miejsce turnieju', false, 250);
  tournament.description = text(tournament.description ?? '', 'opis turnieju', false, 10000);
  if (own(tournament, 'registration')) tournament.registration = normalizeRegistration(tournament.registration);
  tournament.timezone = tournament.timezone || 'Europe/Warsaw';
  try { new Intl.DateTimeFormat('pl', { timeZone: tournament.timezone }).format(new Date()); } catch { fail('Nieprawidłowa strefa czasowa.'); }
  if (!['upcoming', 'live', 'completed', 'archived'].includes(tournament.status)) fail('Nieprawidłowy status turnieju.');
  if (tournament.matchMinutes != null) tournament.matchMinutes = integer(tournament.matchMinutes, 'Długość meczu', 1, 180);
  tournament.rules = normalizeRules(tournament.rules);
  if (![tournament.teams, tournament.groups, tournament.matches].every(Array.isArray)) fail('Drużyny, grupy i mecze muszą być listami.');
  if (tournament.teams.length > 128 || tournament.groups.length > 64 || tournament.matches.length > 2000) fail('Przekroczono maksymalny rozmiar turnieju.');
  tournament.teams = tournament.teams.map(normalizeTeam);
  unique(tournament.teams.map(team => team.id), 'Drużyny');
  unique(tournament.teams.flatMap(team => team.players.map(player => player.id)), 'Identyfikatory zawodników');
  const teams = new Map(tournament.teams.map(team => [team.id, team]));
  if (own(tournament, 'awards')) tournament.awards = normalizeAwards(tournament, teams);
  const assigned = new Set();
  tournament.groups = tournament.groups.map(group => {
    if (!group || !Array.isArray(group.teamIds)) fail('Nieprawidłowy skład grupy.');
    const phase = integer(group.phase ?? 0, 'Faza grupowa', 0, 100);
    const teamIds = group.teamIds.map(identifier);
    unique(teamIds, 'Skład grupy');
    for (const id of teamIds) {
      if (!teams.has(id)) fail('Grupa zawiera nieistniejącą drużynę.');
      const key = `${phase}:${id}`;
      if (assigned.has(key)) fail('Drużyna może należeć tylko do jednej grupy w tej samej fazie.');
      assigned.add(key);
    }
    const result = { ...group, id: identifier(group.id), name: text(group.name, 'nazwa grupy', true, 100), phase, teamIds,
      numEncounters: integer(group.numEncounters ?? 1, 'Liczba spotkań każdej pary', 1, 2) };
    if (group.teamSources !== undefined && (!Array.isArray(group.teamSources) || group.teamSources.length < 2 ||
        group.teamSources.length > tournament.teams.length)) fail('Nieprawidłowa lista awansów do grupy.');
    if (group.advancing != null) result.advancing = integer(group.advancing, 'Liczba awansów z grupy', 0, group.teamSources?.length ?? teamIds.length);
    return result;
  });
  unique(tournament.groups.map(group => group.id), 'Grupy');
  const groups = new Map(tournament.groups.map(group => [group.id, group]));
  const qualifications = new Set();
  for (const group of tournament.groups) {
    for (const source of group.teamSources || []) {
      const previous = groups.get(source?.groupId);
      if (source?.type !== 'group' || !previous || previous.phase >= group.phase) fail('Awans musi prowadzić z wcześniejszej fazy.');
      source.position = integer(source.position, 'Miejsce w grupie', 1, previous.teamSources?.length ?? previous.teamIds.length);
      const key = [group.phase, source.groupId, source.position].join(':');
      if (qualifications.has(key)) fail('Powtórzone miejsce awansu do fazy grupowej.');
      qualifications.add(key);
    }
  }
  unique(tournament.matches.map(match => identifier(match.id)), 'Mecze');
  const matches = new Map(tournament.matches.map(match => [match.id, match]));
  for (const match of tournament.matches) {
    if (!['group', 'round16', 'quarterfinal', 'semifinal', 'third', 'final', 'playoff'].includes(match.stage)) fail('Nieprawidłowy etap meczu.');
    if (!['scheduled', 'live', 'finished'].includes(match.status)) fail('Nieprawidłowy status meczu.');
    if (!Array.isArray(match.events)) fail('Protokół meczu musi być listą.');
    for (const field of ['homeScore', 'awayScore', 'homePenalties', 'awayPenalties']) {
      if (match[field] == null) match[field] = null;
      else if (typeof match[field] !== 'number' || !Number.isInteger(match[field]) || match[field] < 0 || match[field] > 999) fail('Wynik musi być liczbą całkowitą od 0 do 999.');
    }
    if (match.kickoff) checkedKickoff(match.kickoff);
    if (match.durationMinutes != null) match.durationMinutes = integer(match.durationMinutes, 'Długość meczu', 1, 180);
    match.court = text(match.court ?? '', 'boisko', false, 100);
    if (match.status === 'scheduled') validateMatch(tournament, match);
    if (match.status === 'scheduled' && active(match)) fail('Mecz nadchodzący nie może mieć wyniku ani zdarzeń. Zmień jego status.');
    if (match.homeTeamId && !teams.has(match.homeTeamId)) fail('Mecz zawiera nieistniejącą drużynę.');
    if (match.awayTeamId && !teams.has(match.awayTeamId)) fail('Mecz zawiera nieistniejącą drużynę.');
    if (match.homeTeamId && match.homeTeamId === match.awayTeamId) fail('Drużyna nie może grać sama ze sobą.');
    if (match.stage === 'group') {
      const group = groups.get(match.groupId);
      if (!group) fail('Uczestnicy meczu nie należą do jego grupy.');
      if (group.teamSources) {
        const seeds = [match.homeSource, match.awaySource].map(source => group.teamSources.findIndex(slot =>
          source?.type === 'group' && slot.groupId === source.groupId && slot.position === source.position));
        if (seeds.includes(-1) || seeds[0] === seeds[1]) fail('Nieprawidłowe miejsca awansu do meczu grupowego.');
      } else if (!group.teamIds.includes(match.homeTeamId) || !group.teamIds.includes(match.awayTeamId)) {
        fail('Uczestnicy meczu nie należą do jego grupy.');
      }
    }
    for (const source of [match.homeSource, match.awaySource].filter(Boolean)) {
      if (source.type === 'group') {
        const group = groups.get(source.groupId);
        if (!group) fail('Awans wskazuje nieistniejącą grupę.');
        source.position = integer(source.position, 'Miejsce w grupie', 1, group.teamSources?.length ?? group.teamIds.length);
      } else if (!['winner', 'loser'].includes(source.type) || !matches.has(source.matchId)) fail('Awans wskazuje nieistniejący mecz.');
    }
  }
  const visited = new Set(); const visiting = new Set();
  function visit(id) {
    if (visiting.has(id)) fail('Drabinka zawiera cykliczne awanse.');
    if (visited.has(id)) return;
    visiting.add(id);
    const match = matches.get(id);
    for (const source of [match.homeSource, match.awaySource]) if (source?.matchId) visit(source.matchId);
    visiting.delete(id); visited.add(id);
  }
  matches.forEach(match => visit(match.id));
  if (syncQualifiedGroups(tournament).some((group, i) => group !== tournament.groups[i])) {
    fail('Skład kolejnej grupy nie odpowiada wynikom wcześniejszej fazy.');
  }
  for (const group of tournament.groups) {
    if (!own(group, 'tieDecisions')) continue;
    if (!Array.isArray(group.tieDecisions) || group.tieDecisions.length > group.teamIds.length / 2) {
      fail('Nieprawidłowa liczba rozstrzygnięć w grupie.');
    }
    const ties = getGroupTies(tournament, group.id);
    if (group.tieDecisions.some(item => !item || !ties.some(tie => tie.decision === item))) {
      fail('Rozstrzygnięcie musi obejmować dokładnie drużyny z równym dorobkiem w zakończonej grupie.');
    }
    group.tieDecisions = group.tieDecisions.map(({ teamIds, reason }) => ({ teamIds, reason: reason.trim() }));
  }
  const resolved = resolveTournamentMatches(tournament);
  resolved.forEach((match, index) => {
    const original = tournament.matches[index];
    if (active(original)) {
      if (match.homeTeamId !== original.homeTeamId || match.awayTeamId !== original.awayTeamId) fail('Uczestnicy rozegranego meczu nie pasują do awansów.');
      validateMatch(tournament, match);
    } else if (groups.get(original.groupId)?.teamSources &&
        (match.homeTeamId !== original.homeTeamId || match.awayTeamId !== original.awayTeamId)) {
      fail('Uczestnicy meczu nie odpowiadają awansom z poprzedniej fazy.');
    }
  });
  return tournament;
}

export function createManagedTournament(fields) {
  if (!fields || typeof fields !== 'object') fail('Podaj dane turnieju.');
  const slug = fields.slug || slugify(fields.name || '');
  return validateManagedTournament({ ...clone(fields), id: fields.id || `tournament-${slug}`, slug, status: 'upcoming',
    isManaged: true, isImported: false, isLocalCopy: false, isDemo: false,
    description: fields.description || '', location: fields.location || '', timezone: fields.timezone || 'Europe/Warsaw',
    rules: fields.rules || {}, teams: [], groups: [], matches: [] });
}

export function decideGroupTie(input, groupId, order, reason) {
  const tournament = validateManagedTournament(input);
  const group = tournament.groups.find(item => item.id === groupId);
  const tie = Array.isArray(order) && getGroupTies(tournament, groupId).find(item =>
    item.teamIds.length === order.length && item.teamIds.every(id => order.includes(id)));
  if (!tie) fail('Wskaż wszystkie drużyny z równym dorobkiem po zakończeniu grupy.');
  const decision = { teamIds: [...order], reason: text(reason, 'uzasadnienie rozstrzygnięcia', true, 200) };
  group.tieDecisions = [...(group.tieDecisions || []).filter(item => item !== tie.decision), decision];
  tournament.groups = syncQualifiedGroups(tournament);
  const resolved = resolveTournamentMatches(tournament);
  if (resolved.some((match, index) => active(match) &&
    (match.homeTeamId !== tournament.matches[index].homeTeamId || match.awayTeamId !== tournament.matches[index].awayTeamId))) {
    fail('Zmiana kolejności naruszyłaby obsadę rozpoczętego meczu.');
  }
  tournament.matches = resolved;
  return validateManagedTournament(tournament);
}

export function updateTournamentSettings(input, patch) {
  const tournament = validateManagedTournament(input);
  if (!patch || Object.keys(patch).some(key => !settingsFields.has(key))) fail('Nieprawidłowe pola ustawień turnieju.');
  const rules = own(patch, 'rules') ? normalizeRules({ ...tournament.rules, ...patch.rules }) : tournament.rules;
  if (!same(rules, tournament.rules) && tournament.matches.some(active)) fail('Nie można zmienić punktacji ani kryteriów po rozpoczęciu meczów.');
  if (patch.status === 'completed' && tournament.schedulePartial) fail('Najpierw uzupełnij terminarz turnieju.');
  if (patch.status === 'completed' && (!tournament.matches.length || tournament.matches.some(match => match.status !== 'finished'))) fail('Najpierw zakończ wszystkie mecze turnieju.');
  if (patch.status === 'upcoming' && tournament.matches.some(active)) fail('Turniej ma rozpoczęte mecze i nie może być oznaczony jako nadchodzący.');
  if (patch.status === 'live' && !tournament.matches.some(active)) fail('Najpierw rozpocznij przynajmniej jeden mecz.');
  const next = validateManagedTournament({ ...tournament, ...clone(patch), rules });
  if (next.matchMinutes !== tournament.matchMinutes && !next.isImported) {
    checkTournamentSchedule(next, new Set(next.matches.filter(match => !match.durationMinutes).map(match => match.id)));
  }
  return next;
}

export function upsertTournamentTeam(input, values) {
  const tournament = validateManagedTournament(input);
  if (!values || typeof values !== 'object') fail('Podaj drużynę.');
  const id = values.id || nextId('team', tournament.teams.map(team => team.id));
  const existing = tournament.teams.find(team => team.id === id);
  if (existing && own(values, 'players') && !same(values.players, existing.players)) fail('Skład zmieniaj przez edycję zawodników.');
  const team = normalizeTeam({ ...existing, ...clone(values), id, players: existing?.players || values.players || [] });
  return validateManagedTournament({ ...tournament, teams: existing ? tournament.teams.map(item => item.id === id ? team : item) : [...tournament.teams, team] });
}

export function tournamentTeamLinks(tournament, id) {
  const groups = tournament.groups.filter(group => group.teamIds.includes(id));
  const matches = tournament.matches.filter(match => match.homeTeamId === id || match.awayTeamId === id);
  const assigned = Boolean(groups.length || matches.length);
  let blocked = '';
  if (matches.some(active)) blocked = 'Drużyna ma rozpoczęte lub rozegrane mecze.';
  else if (tournament.awards?.some(award => award.teamId === id)) blocked = 'Drużyna ma przypisane wyróżnienia.';
  else if (tournament.championTeamId === id || tournament.finalStandings?.some(row => row.teamId === id) ||
      groups.some(group => group.reportedStandings?.some(row => row.teamId === id) || group.teamSources) ||
      (assigned && (tournament.isImported || tournament.isPartialArchive))) {
    blocked = 'Drużyna jest powiązana z klasyfikacją lub archiwum turnieju.';
  }
  return { groups, matches, assigned, blocked };
}

export function removeTournamentTeam(input, id, { removeFixtures = false } = {}) {
  const tournament = validateManagedTournament(input);
  if (!tournament.teams.some(team => team.id === id)) fail('Nie znaleziono drużyny.');
  const { groups, matches, assigned, blocked } = tournamentTeamLinks(tournament, id);
  if (blocked) fail(blocked);
  if (assigned && removeFixtures !== true) fail('Najpierw potwierdź usunięcie drużyny z grup i terminarza.');
  const affected = new Set(matches.map(match => match.id));
  const remaining = tournament.matches.filter(match => !affected.has(match.id));
  const sources = [...tournament.groups.flatMap(group => group.teamSources || []),
    ...remaining.flatMap(match => [match.homeSource, match.awaySource]).filter(Boolean)];
  if (sources.some(source => affected.has(source.matchId)) || groups.some(group =>
    group.advancing >= group.teamIds.length ||
    sources.some(source => source.groupId === group.id && (source.position >= group.teamIds.length || group.teamIds.length <= 2)))) {
    fail('Usunięcie tej drużyny uniemożliwiłoby awans. Wybierz drużynę na jej miejsce.');
  }
  tournament.teams = tournament.teams.filter(team => team.id !== id);
  tournament.matches = remaining;
  for (const group of groups) group.teamIds = group.teamIds.filter(teamId => teamId !== id);
  // Removing the final unplayed pairings may complete a qualification group.
  if (affected.size) {
    tournament.groups = syncQualifiedGroups(tournament);
    const resolved = resolveTournamentMatches(tournament);
    tournament.matches = remaining.map((match, index) => active(match) ? match : resolved[index]);
  }
  return validateManagedTournament(tournament);
}

/** Place an unassigned team, with its own roster, directly into the departing team's fixtures. */
export function replaceTournamentTeam(input, id, replacementId) {
  const tournament = validateManagedTournament(input);
  const replacement = tournament.teams.find(team => team.id === replacementId);
  if (!replacement || !tournament.teams.some(team => team.id === id)) fail('Nie znaleziono drużyny.');
  const source = tournamentTeamLinks(tournament, id);
  const target = tournamentTeamLinks(tournament, replacementId);
  if (source.blocked) fail(source.blocked);
  if (!source.assigned || target.assigned || target.blocked) fail('Wybierz drużynę bez grupy i meczów na miejsce drużyny z terminarza.');
  tournament.teams = tournament.teams.filter(team => team.id !== replacementId).map(team => team.id === id ? replacement : team);
  for (const group of source.groups) group.teamIds = group.teamIds.map(teamId => teamId === id ? replacementId : teamId);
  for (const match of source.matches) {
    if (match.homeTeamId === id) match.homeTeamId = replacementId;
    if (match.awayTeamId === id) match.awayTeamId = replacementId;
  }
  return validateManagedTournament(tournament);
}

// On a single court, taking the earliest available start first gives the
// maximum number of equal-length games that fit between existing kickoffs.
export function tournamentGroupOpenings(tournament) {
  if (!tournament.singleCourt || tournament.isImported || tournament.isPartialArchive ||
      !['upcoming', 'live'].includes(tournament.status)) return [];
  const duration = (tournament.matchMinutes ?? 12) * 60000;
  const occupied = tournament.matches.map(match => [Date.parse(match.kickoff), tournamentMatchEnd(match, tournament.matchMinutes)]);
  const openings = [];
  for (const group of tournament.groups) {
    if (group.phase !== 0 || group.teamSources || !group.teamIds.length || (group.numEncounters ?? 1) !== 1 ||
        !/^\d\d:\d\d–\d\d:\d\d$/.test(group.timeWindow)) continue;
    const games = tournament.matches.filter(match => match.groupId === group.id);
    if (games.some(game => active(game) || !game.kickoff)) continue;
    const [start, finish] = group.timeWindow.split('–').map(time =>
      Date.parse(timestamp(tournament.date + 'T' + time, tournament.timezone)));
    const slots = [];
    let availableFrom = start;
    let capacity = 0;
    for (let at = start; at + duration <= finish; at += 60000) {
      if (occupied.some(([from, to]) => from < at + duration && at < to)) continue;
      if (at >= availableFrom) {
        capacity += 1;
        availableFrom = at + duration;
      }
      slots.push({ at, time: localTime(at, tournament.timezone).slice(-5) });
    }
    if (capacity >= group.teamIds.length) openings.push({ group, slots });
  }
  return openings;
}

export function joinTournamentGroup(input, teamId, groupId, times) {
  const tournament = validateManagedTournament(input);
  const links = tournamentTeamLinks(tournament, teamId);
  if (links.assigned || links.blocked || !tournament.teams.some(team => team.id === teamId)) {
    fail('Wybierz wolną drużynę bez grupy i meczów.');
  }
  const entry = tournamentGroupOpenings(tournament).find(item => item.group.id === groupId);
  if (!entry) fail('Grupa już gra albo brakuje wolnych terminów. Możesz użyć opcji „Zastąp” przy wycofanej drużynie.');
  const { group, slots } = entry;
  if (!times || Object.keys(times).length !== group.teamIds.length) fail('Wybierz godzinę meczu z każdym rywalem.');
  const added = new Set();
  for (const opponentId of group.teamIds) {
    const slot = slots.find(item => item.time === times[opponentId]);
    if (!slot) fail('Wybierz wolną godzinę w czasie gry grupy dla każdego rywala.');
    const id = nextId('extra', tournament.matches.map(match => match.id));
    const match = { ...emptyMatch(id, 'group'), groupId, homeTeamId: teamId, awayTeamId: opponentId,
      kickoff: new Date(slot.at).toISOString(), court: '' };
    const index = tournament.matches.findIndex(other => Date.parse(other.kickoff) > slot.at);
    tournament.matches.splice(index < 0 ? tournament.matches.length : index, 0, match);
    added.add(id);
  }
  group.teamIds.push(teamId);
  checkTournamentSchedule(tournament, added);
  return validateManagedTournament(tournament);
}

export function upsertTournamentPlayer(input, teamId, values) {
  const tournament = validateManagedTournament(input);
  const team = tournament.teams.find(item => item.id === teamId);
  if (!team || !values || typeof values !== 'object') fail('Nie znaleziono drużyny lub zawodnika.');
  const id = values.id || nextId('player', tournament.teams.flatMap(item => item.players.map(player => player.id)));
  const previous = team.players.find(player => player.id === id);
  const player = normalizePlayer({ ...previous, ...clone(values), id });
  team.players = previous ? team.players.map(item => item.id === id ? player : item) : [...team.players, player];
  if (previous && previous.name !== player.name) {
    for (const award of tournament.awards || []) if (award.playerId === id) award.playerName = player.name;
  }
  return validateManagedTournament(tournament);
}

export function tournamentPlayerLock(tournament, playerId) {
  if (tournament.matches.some(match => match.events.some(event => event.playerId === playerId) ||
    match.shootout?.some(kick => kick.playerId === playerId))) return 'Zawodnik jest w protokole meczu. Nie można usunąć jego historii.';
  if (tournament.awards?.some(award => award.playerId === playerId)) return 'Zawodnik ma przypisane wyróżnienie.';
  return '';
}

export function removeTournamentPlayer(input, teamId, playerId) {
  const tournament = validateManagedTournament(input);
  const team = tournament.teams.find(item => item.id === teamId);
  if (!team?.players.some(player => player.id === playerId)) fail('Nie znaleziono zawodnika.');
  const blocked = tournamentPlayerLock(tournament, playerId);
  if (blocked) fail(blocked);
  team.players = team.players.filter(player => player.id !== playerId);
  return validateManagedTournament(tournament);
}

export function upsertTournamentAward(input, values) {
  const tournament = validateManagedTournament(input);
  const awards = tournament.awards || [];
  const previous = awards.find(item => item.id === values.id);
  if (values.id && !previous) fail('Nie znaleziono wyróżnienia.');
  const team = tournament.teams.find(item => item.id === values.teamId);
  const player = team?.players.find(item => item.id === values.playerId);
  if (!player) fail('Wybierz zawodnika z kadry wyróżnionej drużyny.');
  const label = text(values.label, 'kategoria wyróżnienia', true, 120);
  const type = Object.keys(tournamentAwardLabels).find(key => tournamentAwardLabels[key] === label) || 'custom';
  const award = { id: previous?.id || nextId('award', awards.map(item => item.id)), type, label,
    teamId: team.id, playerId: player.id, playerName: player.name };
  if (values.value != null && values.value !== '') award.value = integer(values.value, 'Wynik wyróżnienia', 0, 9999);
  if (values.unit) award.unit = text(values.unit, 'jednostka wyniku', true, 40);
  tournament.awards = previous ? awards.map(item => item.id === award.id ? award : item) : [...awards, award];
  return validateManagedTournament(tournament);
}

export function removeTournamentAward(input, id) {
  const tournament = validateManagedTournament(input);
  if (!tournament.awards?.some(item => item.id === id)) fail('Nie znaleziono wyróżnienia.');
  tournament.awards = tournament.awards.filter(item => item.id !== id);
  return tournament;
}

function affectedMatchIds(tournament, groupIds) {
  const affected = new Set(tournament.matches.filter(match => groupIds.has(match.groupId)).map(match => match.id));
  let changed = true;
  while (changed) {
    changed = false;
    for (const match of tournament.matches) if (!affected.has(match.id) && [match.homeSource, match.awaySource].some(source =>
      source?.type === 'group' ? groupIds.has(source.groupId) : source?.matchId && affected.has(source.matchId))) { affected.add(match.id); changed = true; }
  }
  return affected;
}

export function setTournamentGroups(input, groups) {
  const tournament = validateManagedTournament(input);
  if (!Array.isArray(groups)) fail('Podaj listę grup.');
  const reservedIds = [...tournament.groups.map(group => group.id), ...groups.map(group => group.id).filter(Boolean)];
  const nextGroups = groups.map((group, index) => {
    const old = tournament.groups.find(item => item.id === group.id);
    const id = group.id || nextId('group', reservedIds); reservedIds.push(id);
    return { ...old, ...clone(group), id, name: group.name || old?.name || `Grupa ${index + 1}`,
      phase: group.phase ?? old?.phase ?? 0, teamIds: group.teamIds || old?.teamIds || [] };
  });
  const changed = new Set([...tournament.groups, ...nextGroups].filter(group => {
    const old = tournament.groups.find(item => item.id === group.id); const next = nextGroups.find(item => item.id === group.id);
    return !old || !next || !same([old.phase, old.teamIds, old.advancing, old.numEncounters], [next.phase, next.teamIds, next.advancing, next.numEncounters]);
  }).map(group => group.id));
  if (changed.size && tournament.isImported && new Set(tournament.groups.map(group => group.phase)).size > 1) fail('Zachowaj oryginalne fazy grupowe importowanego turnieju.');
  const affected = affectedMatchIds(tournament, changed);
  if (tournament.matches.some(match => affected.has(match.id) && active(match))) fail('Zmiana grup naruszyłaby rozpoczęte lub rozegrane mecze.');
  return validateManagedTournament({ ...tournament, groups: nextGroups, matches: tournament.matches.filter(match => !affected.has(match.id)) });
}

function schedulingOptions(tournament, options = {}, fallbackStart) {
  const startTime = checkedKickoff(options.startTime || fallbackStart);
  const durationMinutes = integer(options.durationMinutes ?? tournament.matchMinutes ?? 12, 'Długość meczu', 1, 180);
  const breakMinutes = integer(options.breakMinutes ?? 3, 'Przerwa między meczami', 0, 120);
  if (!Array.isArray(options.courts || ['Boisko 1']) || !(options.courts || ['Boisko 1']).length) fail('Podaj co najmniej jedno boisko.');
  const courts = (options.courts || ['Boisko 1']).map(court => text(court, 'nazwa boiska', true, 100));
  unique(courts, 'Boiska');
  if (courts.length > 16) fail('Można zaplanować najwyżej 16 boisk.');
  return { startTime, durationMinutes, breakMinutes, courts, slot: (durationMinutes + breakMinutes) * 60000 };
}

function roundRobin(teamIds) {
  const rotation = [...teamIds];
  if (rotation.length % 2) rotation.push(null);
  const rounds = [];
  for (let round = 0; round < rotation.length - 1; round += 1) {
    const pairs = [];
    for (let index = 0; index < rotation.length / 2; index += 1) {
      const home = rotation[index]; const away = rotation[rotation.length - index - 1];
      if (home && away) pairs.push(round % 2 ? [away, home] : [home, away]);
    }
    rounds.push(pairs);
    rotation.splice(1, 0, rotation.pop());
  }
  return rounds;
}

const emptyMatch = (id, stage) => ({ id, stage, groupId: null, homeTeamId: null, awayTeamId: null, homeScore: null, awayScore: null,
  homePenalties: null, awayPenalties: null, status: 'scheduled', events: [] });

export function generateTournamentSchedule(input, options = {}) {
  const tournament = validateManagedTournament(input);
  const groupIds = options.groupIds || tournament.groups.map(group => group.id);
  if (!Array.isArray(groupIds) || !groupIds.length) fail('Najpierw utwórz grupy i przypisz drużyny.');
  unique(groupIds, 'Wybrane grupy');
  const groups = groupIds.map(id => tournament.groups.find(group => group.id === id));
  if (groups.some(group => !group || group.teamIds.length < 2)) fail('Każda wybrana grupa musi mieć co najmniej dwie drużyny.');
  if (new Set(groups.map(group => group.phase)).size > 1) fail('Generuj terminarz dla jednej fazy grupowej naraz.');
  const affected = affectedMatchIds(tournament, new Set(groupIds));
  if (tournament.matches.some(match => affected.has(match.id) && active(match))) fail('Nie można zastąpić terminarza po rozpoczęciu jego meczów lub zależnych rund.');
  const config = schedulingOptions(tournament, options);
  const rounds = groups.map(group => {
    const encounters = integer(options.numEncounters ?? options.rounds ?? group.numEncounters ?? 1, 'Liczba spotkań każdej pary', 1, 2);
    const firstLeg = roundRobin(group.teamIds);
    return { group: { ...group, numEncounters: encounters }, rounds: encounters === 2 ? [...firstLeg, ...firstLeg.map(round => round.map(([home, away]) => [away, home]))] : firstLeg };
  });
  const generated = []; let slot = 0;
  for (let round = 0; round < Math.max(...rounds.map(item => item.rounds.length)); round += 1) {
    const fixtures = rounds.flatMap(item => (item.rounds[round] || []).map((pair, index) => ({ group: item.group, pair, index })));
    fixtures.forEach(({ group, pair, index }, position) => generated.push({ ...emptyMatch(`rr-${group.id}-${round + 1}-${index + 1}`, 'group'),
      groupId: group.id, phase: group.phase, phaseName: group.phaseName || 'Faza grupowa', round: round + 1,
      homeTeamId: pair[0], awayTeamId: pair[1], kickoff: new Date(Date.parse(config.startTime) + (slot + Math.floor(position / config.courts.length)) * config.slot).toISOString(),
      court: config.courts[position % config.courts.length], durationMinutes: config.durationMinutes }));
    slot += Math.ceil(fixtures.length / config.courts.length);
  }
  const preserved = tournament.matches.filter(match => !(match.stage === 'group' && groupIds.includes(match.groupId)));
  // Move only dependent, unstarted rounds and retain their relative times, courts and breaks.
  const readyAt = Math.max(...generated.map(match => tournamentMatchEnd(match, config.durationMinutes))) + config.breakMinutes * 60000;
  const firstKnockout = Math.min(...preserved.filter(match => affected.has(match.id) && match.kickoff)
    .map(match => Date.parse(match.kickoff)));
  const delay = Math.max(0, readyAt - firstKnockout);
  const remaining = preserved.map(match => delay && affected.has(match.id) && match.kickoff
    ? { ...match, kickoff: new Date(Date.parse(match.kickoff) + delay).toISOString() } : match);
  const next = { ...tournament, matchMinutes: config.durationMinutes,
    groups: tournament.groups.map(group => rounds.find(item => item.group.id === group.id)?.group || group),
    matches: [...generated, ...remaining] };
  checkTournamentSchedule(next, new Set([...affected, ...generated.map(match => match.id)]));
  return validateManagedTournament(next);
}

function groupSeeds(groups, count) {
  if (groups.length === 1 && groups[0].teamIds.length >= count) {
    const seedOrder = size => size === 2 ? [1, 2] : seedOrder(size / 2).flatMap(seed => [seed, size + 1 - seed]);
    return seedOrder(count).map(position => ({ type: 'group', groupId: groups[0].id, position }));
  }
  if (groups.length === count) return groups.map(group => ({ type: 'group', groupId: group.id, position: 1 }));
  if (groups.length * 2 === count && groups.every(group => group.teamIds.length >= 2)) {
    const upper = []; const lower = [];
    for (let index = 0; index < groups.length; index += 2) {
      upper.push({ type: 'group', groupId: groups[index].id, position: 1 }, { type: 'group', groupId: groups[index + 1].id, position: 2 });
      lower.push({ type: 'group', groupId: groups[index + 1].id, position: 1 }, { type: 'group', groupId: groups[index].id, position: 2 });
    }
    return [...upper, ...lower];
  }
  fail('Ten układ wymaga jednej grupy, zwycięzców wszystkich grup albo dwóch awansujących z każdej grupy.');
}

export function generateTournamentBracket(input, options = {}) {
  const tournament = validateManagedTournament(input);
  const count = integer(options.qualifiers ?? 8, 'Liczba drużyn w drabince', 2, 16);
  if (![2, 4, 8, 16].includes(count)) fail('Drabinka musi mieć 2, 4, 8 lub 16 drużyn.');
  if (tournament.matches.some(match => match.stage !== 'group' && active(match))) fail('Nie można zastąpić rozpoczętej drabinki.');
  if (tournament.isImported && tournament.matches.some(match => match.stage !== 'group')) fail('Zachowaj oryginalną drabinkę importowanego turnieju.');
  const groupIds = options.groupIds || tournament.groups.filter(group => group.phase === Math.max(...tournament.groups.map(item => item.phase))).map(group => group.id);
  if (!Array.isArray(groupIds) || !groupIds.length) fail('Najpierw wybierz grupy do awansu.');
  unique(groupIds, 'Wybrane grupy');
  const groups = groupIds.map(id => tournament.groups.find(group => group.id === id));
  if (groups.some(group => !group || group.teamIds.length < 2) || new Set(groups.map(group => group.phase)).size > 1) fail('Wybierz prawidłowe grupy z jednej fazy.');
  let seeds = groupSeeds(groups, count);
  const qualifiersByGroup = new Map(groups.map(group => [group.id, seeds.filter(source => source.groupId === group.id).map(source => source.position).sort((a, b) => a - b)]));
  const duration = integer(options.durationMinutes ?? tournament.matchMinutes ?? 12, 'Długość meczu', 1, 180);
  const interval = integer(options.breakMinutes ?? 3, 'Przerwa między meczami', 0, 120);
  const groupEnd = Math.max(...tournament.matches.filter(match => match.stage === 'group' && match.kickoff).map(match =>
    tournamentMatchEnd(match, tournament.matchMinutes ?? duration)));
  const fallbackStart = Number.isFinite(groupEnd) ? new Date(groupEnd + interval * 60000).toISOString() : null;
  const config = schedulingOptions(tournament, options, fallbackStart);
  if (Number.isFinite(groupEnd) && Date.parse(config.startTime) < groupEnd + interval * 60000) fail('Faza pucharowa musi zaczynać się po meczach grupowych i przerwie.');
  const generated = []; let slot = 0; let semifinals = [];
  for (let size = count; size >= 2; size /= 2) {
    const stage = { 16: 'round16', 8: 'quarterfinal', 4: 'semifinal', 2: 'final' }[size];
    const ids = [];
    for (let index = 0; index < seeds.length; index += 2) {
      const id = `ko-${stage}-${index / 2 + 1}`; ids.push(id);
      generated.push({ ...emptyMatch(id, stage), homeSource: seeds[index], awaySource: seeds[index + 1],
        kickoff: new Date(Date.parse(config.startTime) + (slot + Math.floor(index / 2 / config.courts.length)) * config.slot).toISOString(),
        court: config.courts[index / 2 % config.courts.length], durationMinutes: config.durationMinutes });
    }
    if (size === 4) semifinals = ids;
    slot += Math.ceil(ids.length / config.courts.length);
    seeds = ids.map(matchId => ({ type: 'winner', matchId }));
  }
  if (options.includeThirdPlace && semifinals.length === 2) {
    const final = generated.find(match => match.stage === 'final');
    const third = { ...emptyMatch('ko-third-1', 'third'), homeSource: { type: 'loser', matchId: semifinals[0] }, awaySource: { type: 'loser', matchId: semifinals[1] },
      kickoff: final.kickoff, court: config.courts[0], durationMinutes: config.durationMinutes };
    final.kickoff = new Date(Date.parse(final.kickoff) + config.slot).toISOString();
    generated.push(third);
  }
  const next = { ...tournament, groups: tournament.groups.map(group => qualifiersByGroup.has(group.id) ?
    { ...group, advancing: qualifiersByGroup.get(group.id).length, qualifiedPositions: qualifiersByGroup.get(group.id), playoffPositions: [] } : group),
    matches: [...tournament.matches.filter(match => match.stage === 'group'), ...generated] };
  // Finishing the last group game may have temporarily completed the tournament
  // when the bracket had not been drawn yet.
  if (next.status === 'completed' && next.matches.some(active)) next.status = 'live';
  next.matches = resolveTournamentMatches(next);
  checkTournamentSchedule(next, new Set(generated.map(match => match.id)));
  return validateManagedTournament(next);
}
