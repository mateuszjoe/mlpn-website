const { test } = require('node:test');
const assert = require('node:assert/strict');
const { publicFixtures, latestResult, detailsLink } = require('../src/matches.cjs');
const configure = require('../app.config.js');
const { callbackCode } = require('../src/memberProtocol.cjs');

const season = { year: 2026, status: 'active' };
const row = { id: 'm', home_team_id: 'a', away_team_id: 'b', home_team_name: 'Alfa',
  away_team_name: 'Beta', match_date: '2026-11-17', match_time: '20:00:00',
  status: 'completed', home_goals: 4, away_goals: 5, league_code: '3rd', round: 25 };

test('season finale uses dates, times and walkovers rather than a round number', () => {
  const fixtures = publicFixtures([
    { ...row, id: '26', round: 26, match_date: '2026-11-08' }, row,
    { ...row, match_time: '19:00:00', round: 27 },
    { ...row, status: 'scheduled', match_date: '2026-11-20' },
  ], 'b', { ...season, status: 'completed' });
  assert.equal(fixtures.length, 3);
  assert.deepEqual(latestResult(fixtures), fixtures[1]);
  assert.equal(latestResult(fixtures).score, '4 – 5');
  assert.equal(detailsLink(latestResult(fixtures)), 'https://mlpn.pl/mecz/m?sezon=2026');
  assert.equal(detailsLink({id:'m?/9',season:2026}), 'https://mlpn.pl/mecz/m%3F%2F9?sezon=2026');
  assert.equal(latestResult(publicFixtures([{...row,status:'walkover_away'}], 'a', season)).played, true);
});

test('hidden dates, cancelled matches, byes and unrelated teams do not create an upcoming match', () => {
  const future = { ...row, status:'scheduled' };
  const rows = [
    { ...future, status:'cancelled' }, { ...future, status:'postponed' }, { ...future, match_date:null },
    { ...future, away_team_name:'-przerwa-' }, { ...future, home_team_id:'other' },
    { ...future, notes:'[MLPN_SCHEDULE_HIDDEN]' }, future,
    { ...future, status:'live', notes:'[MLPN_SCHEDULE_HIDDEN]', venue:'secret' },
  ];
  const fixtures = publicFixtures(rows, 'a', season);
  assert.equal(fixtures.length,2);
  assert.equal(fixtures[0].score,null);
  assert.equal(fixtures[0].time,'20:00');
  assert.equal(fixtures[1].date,null);
  assert.equal(fixtures[1].venue,'');
  assert.equal(fixtures[1].score,'4 – 5');
  assert.equal(latestResult(fixtures),null);
});

test('production and test have separate app IDs and exact OAuth callbacks', t => {
  const vars = ['MLPN_APP_VARIANT','EXPO_PUBLIC_SUPABASE_URL','EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY','EXPO_PUBLIC_PILOT_TYPER_URL'];
  const old = vars.map(key => process.env[key]);
  t.after(() => vars.forEach((key,i) => {
    if (old[i] === undefined) delete process.env[key];
    else process.env[key] = old[i];
  }));
  process.env.MLPN_APP_VARIANT = 'test';
  process.env.EXPO_PUBLIC_PILOT_TYPER_URL = 'http://127.0.0.1:4199';
  const dev = configure({config:{}});
  assert.equal(dev.extra.enablePilot,true);
  process.env.MLPN_APP_VARIANT = 'production';
  delete process.env.EXPO_PUBLIC_PILOT_TYPER_URL;
  process.env.EXPO_PUBLIC_SUPABASE_URL = 'https://example.supabase.co';
  process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY = 'sb_secret_forbidden';
  assert.throws(() => configure({config:{}}));
  process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_fake';
  const prod = configure({config:{}});
  assert.equal(prod.extra.enablePilot,false);
  assert.equal(prod.android.package, 'pl.mlpn.mobile');
  assert.equal(prod.ios.bundleIdentifier, 'pl.mlpn.mobile');
  assert.notEqual(prod.android.package, dev.android.package);
  assert.notEqual(prod.ios.bundleIdentifier, dev.ios.bundleIdentifier);
  assert.deepEqual(prod.platforms,['android','ios']);
  assert.equal(callbackCode('mlpn://auth/callback?code=ok',prod.extra.oauthCallback), 'ok');
  assert.equal(callbackCode('mlpn-test://auth/callback?code=ok',prod.extra.oauthCallback), null);
  assert.equal(callbackCode('mlpn://auth/callback?code=ok',dev.extra.oauthCallback), null);
});
