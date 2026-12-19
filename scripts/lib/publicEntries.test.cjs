const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {sections, pageHtml, profilePages, tournamentPage} = require('./publicEntries.cjs');
const cup = require('../../src/data/halinowCup2026Fixtures');
const html = fs.readFileSync(path.resolve(__dirname, '../../public/index.html'), 'utf8');

test('static sections include every league, games, directory, contact and public info', () => {
  for (const route of ['','harmonogram','baza-zawodnikow','baza-druzyn','archiwum','aktualnosci','ankiety',
    'wolni-zawodnicy','info/kontakt','info/regulamin-ligi','info/polityka-prywatnosci','info/usuwanie-danych',
    'info/sponsorzy','info/rodo','info/o-nas','info/nowosci','ksiega-mlpn','gry','gry/quiz','gry/typer','gry/fantasy',
    ...[1,2,3].flatMap(n => ['', '/tabela','/kalendarz','/galerie','/statystyki','/druzyny'].map(tab=>n+'-liga'+tab))]) {
    const doc = pageHtml(html, route, sections[route]);
    assert.equal((doc.match(/<title>/g)||[]).length,1);
    assert.equal((doc.match(/name="description"/g)||[]).length,1);
    for(const field of ['title','description','image','url']) assert.ok(doc.includes('property="og:'+field+'"'));
  }
  assert.equal(sections.admin, undefined);
  assert.match(pageHtml(html, 'gry/quiz', sections['gry/quiz']), /<title>Quiz MLPN/);
});

test('match and team titles are escaped, paths stay safe, season is available to old links', () => {
  const pages = profilePages({
    teams:[{name:'Al Mar Wołomin'}, {name:'../bad'}, {name:'..'}, {name:'A\\b'}],
    players:[{id:'p1'}], matches:[{id:'a1',season_year:2010,home_team_name:'Test $&',away_team_name:'</title><script>'}],
    sponsors:[{id:'s1',name:'Test',description:'[MLPN_SPONSOR_PROFILE]{"profileSlug":"partner"}'}],
  });
  assert.equal(pages.size,5);
  assert.ok(pages.has('sponsor/partner'));
  assert.ok(pages.has('zawodnik/p1'));
  assert.match(pageHtml(html,'druzyna/Al Mar Wołomin',pages.get('druzyna/Al Mar Wołomin')), /Al%20Mar%20Wo%C5%82omin/);
  const doc = pageHtml(html,'mecz/a1',pages.get('mecz/a1'));
  assert.doesNotMatch(doc, /<\/title><script>/);
  assert.match(doc, /\$&amp;/);
  assert.match(doc, /data-match-id="a1" content="2010"/);
});

test('public tournament shares include event, tab and scheduled opponents without a score', () => {
  const base = 'turnieje/halinow-2026/';
  assert.match(tournamentPage(base+'mecze',[cup])[0],/Halinów Cup 2026.*Terminarz/);
  assert.match(tournamentPage(base+'mecz/A-1',[cup])[0],/Majanowscy i Partnerzy.*Zefir Rżyska/);
  assert.match(pageHtml(html,base+'organizator',tournamentPage(base+'organizator',[cup])),/noindex/);
});

test('every season match in the book has its own year in links and rankings', () => {
  const data = require('../../src/data/mlpnBookTeamRecords.json');
  for(const record of data.records) {
    for(const link of [record,...(record.ranking||[])]) {
      if(!link.sourceUrl?.includes('/mecz/'))continue;
      assert.equal(new URL(link.sourceUrl,'https://mlpn.pl').searchParams.get('sezon'),String(record.season));
    }
  }
});
