const { book } = require('./catalogPaths.json');
const sections = {
  '': ['MLPN Sulejówek', 'MLPN – Miejska Liga Piłki Nożnej w Sulejówku. Sprawdź terminarz meczów, wyniki na żywo, tabele trzech lig oraz statystyki drużyn i zawodników.'],
  harmonogram: ['Harmonogram spotkań', 'Mecze wszystkich lig MLPN według dat i godzin. Wybierz dzień lub ligę.'],
  aktualnosci: ['Aktualności', 'Komunikaty organizatorów, zawieszenia i wydarzenia w MLPN.'],
  archiwum: ['Archiwum', 'Zakończone wydarzenia i materiały z historii MLPN.'],
  ankiety: ['Ankiety', 'Głosowania i wyniki ankiet ligi w Sulejówku.'],
  'wolni-zawodnicy': ['Wolni zawodnicy', 'Zawodnicy poszukujący drużyny w MLPN.'],
  'baza-druzyn': ['Baza drużyn', 'Znajdź drużynę MLPN i sprawdź jej skład, wyniki i historię.'],
  'baza-zawodnikow': ['Baza zawodników', 'Profile zawodników MLPN, ich drużyny, występy, bramki i asysty.'],
  [book]: ['Księga MLPN', 'Rekordy, mistrzowie, medaliści i historia ligi w Sulejówku od 2003 roku.'],
  gry: ['Gry MLPN', 'Quiz, Typer i Fantasy liga. Sprawdź dostępne gry MLPN.'],
  'gry/quiz': ['Quiz MLPN', 'Pięć pytań w 60 sekund. Sprawdź wiedzę o lidze i zobacz ranking uczestników.'],
  'gry/typer': ['Typer', 'Typowanie spotkań MLPN w systemie 1X2 i informacje o rozgrywkach Typera.'],
  'gry/fantasy': ['Fantasy liga', 'Własna ósemka i informacje o rozgrywkach Fantasy ligi MLPN.'],
  'info/o-nas': ['O lidze', 'Poznaj Miejską Ligę Piłki Nożnej w Sulejówku.'],
  'info/nowosci': ['Co nowego', 'Nowe funkcje strony MLPN, wyszukiwarka i konto kibica.'],
  'info/regulamin-ligi': ['Regulamin ligi', 'Zasady rozgrywek, awansów i spadków w MLPN.'],
  'info/sponsorzy': ['Sponsorzy ligi', 'Firmy i instytucje wspierające lokalną piłkę nożną w Sulejówku.'],
  'info/rodo': ['RODO', 'Informacje o ochronie danych osobowych w MLPN.'],
  'info/polityka-prywatnosci': ['Polityka prywatności', 'Informacje o kontach i przetwarzaniu danych przez MLPN.'],
  'info/usuwanie-danych': ['Usuwanie danych', 'Jak zgłosić prośbę o usunięcie danych konta MLPN.'],
  'info/kontakt': ['Kontakt', 'Telefon, adres e-mail i formularz kontaktowy do organizatorów MLPN.'],
};
for (const [i, league] of ['I Liga', 'II Liga', 'III Liga'].entries()) {
  const root = (i + 1) + '-liga';
  sections[root] = [league, league + ' MLPN w Sulejówku. Przegląd sezonu, tabela, wyniki i statystyki.'];
  for (const [path, title] of Object.entries({
    tabela: 'Tabela', kalendarz: 'Kalendarz i wyniki', galerie: 'Galerie meczowe',
    druzyny: 'Drużyny', statystyki: 'Statystyki',
  })) sections[root + '/' + path] = [league + ' – ' + title, title + ' | ' + league + ' MLPN. Wybierz sezon rozgrywek w Sulejówku.'];
}

function tournamentPage(route, catalog) {
  const [, slug, tab, id] = route.split('/');
  if (!slug) return ['Turnieje MLPN', 'Aktualny turniej, terminarz, wyniki i archiwum turniejów MLPN.'];
  if (slug === 'archiwum') return ['Archiwum turniejów', 'Poprzednie edycje turniejów MLPN, wyniki i wyróżnienia.'];
  const event = catalog.find(t => t.slug === slug);
  const title = event?.name || 'Turnieje MLPN';
  const labels = { mecze: 'Terminarz i wyniki', grupy: 'Faza grupowa', drabinka: 'Faza pucharowa',
    statystyki: 'Statystyki', druzyny: 'Drużyny', organizator: 'Organizator', zawodnik: 'Zawodnik', druzyna: 'Drużyna', mecz: 'Mecz' };
  const teamName = key => event?.teams?.find(t => t.id === key)?.name;
  let label = labels[tab];
  if (tab === 'druzyna') label = teamName(id) || label;
  if (tab === 'mecz') {
    const m = event?.matches?.find(row => row.id === id);
    const home = teamName(m?.homeTeamId), away = teamName(m?.awayTeamId);
    label = home && away ? home + ' – ' + away : m?.stageLabel || label;
  }
  const name = label ? title + ' · ' + label : title;
  return [name, name + '. Sprawdź terminarz, grupy i wyniki turnieju MLPN.'];
}

// Reuse the same copy when a user changes tabs without loading a new document.
function syncPageInfo(route, { team, match, sponsor, tournament }, doc = document) {
  const og = field => doc.querySelector('meta[property="og:' + field + '"]');
  const original = og('url')?.content;
  let info = Object.prototype.hasOwnProperty.call(sections, route) && sections[route];
  if (route.startsWith('turnieje/') || route === 'turnieje') {
    info = tournamentPage(route, [{ slug: route.split('/')[1], name: tournament }]);
  } else if (route.startsWith('druzyna/') && team) {
    info = [team, team + ' w MLPN. Kadra, ostatnie wyniki i historia drużyny.'];
  } else if (route.startsWith('mecz/')) {
    const name = match?.home && match?.away ? match.home + ' – ' + match.away : 'Mecz MLPN';
    info = [name, 'Szczegóły meczu ' + name + ' w MLPN.'];
  } else if (route.startsWith('zawodnik/')) {
    info = ['Profil zawodnika', 'Historia występów zawodnika, bramki, asysty i kluby w MLPN.'];
  } else if (route.startsWith('sponsor/')) {
    info = [sponsor || 'Sponsor ligi', 'Partner Miejskiej Ligi Piłki Nożnej w Sulejówku.'];
  }
  // The initial HTML may contain more specific details (e.g. a tournament fixture).
  const isOriginal = original && new URL(original, doc.baseURI).pathname.replace(/^\/+|\/+$/g, '') === route;
  const desc = doc.querySelector('meta[name="description"]');
  if (isOriginal && og('title') && og('description')) {
    doc.title = og('title').content;
    if (desc) desc.content = og('description').content;
  } else {
    doc.title = info && route ? info[0] + ' | MLPN Sulejówek' : sections[''][0];
    if (desc) desc.content = (info || sections[''])[1];
  }
}

module.exports = { sections, tournamentPage, syncPageInfo };
