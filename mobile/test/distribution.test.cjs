const { test } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const ignore = require('ignore');
const { build } = require('../eas.json');
const mobile = path.resolve(__dirname, '..');

for (const name of ['preview', 'production']) {
  test(name + ' produces a phone configuration with its own native callback and identifier', () => {
    const profile = build[name];
    const prod = name === 'production';
    const id = prod ? 'pl.mlpn.mobile' : 'pl.mlpn.mobile.test';
    const scheme = prod ? 'mlpn' : 'mlpn-test';
    assert.equal(profile.environment, name);
    assert.equal(profile.distribution, prod ? 'store' : 'internal');
    assert.equal(profile.android.buildType, prod ? 'app-bundle' : 'apk');
    assert.equal(profile.ios.simulator, false);
    assert.equal(profile.ios.buildConfiguration, 'Release');
    assert.equal(profile.env.MLPN_NATIVE_BUILD, '1');
    const cfg = JSON.parse(execFileSync(process.execPath, [
      require.resolve('expo/bin/cli'), 'config', '--type', 'introspect', '--json',
    ], { cwd: mobile, maxBuffer: 4000000, encoding: 'utf8', env: {
      ...process.env, ...profile.env, EXPO_OFFLINE: '1', EXPO_NO_TELEMETRY: '1', EXPO_NO_DOTENV: '1',
      EXPO_PUBLIC_SUPABASE_URL: 'https://example.invalid',
      EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_tests', EXPO_PUBLIC_PILOT_TYPER_URL: '',
    } }));
    assert.equal(cfg.android.package, id);
    assert.equal(cfg.ios.bundleIdentifier, id);
    assert.equal(cfg.slug, 'mlpn-mobile');
    assert.equal(cfg.extra.enablePilot, false);
    assert.equal(cfg.extra.oauthCallback, scheme + '://auth/callback');
    assert.deepEqual(cfg.platforms, ['android','ios']);
    const { ios, android } = cfg._internal.modResults;
    assert.ok(ios.infoPlist.CFBundleURLTypes.some(type => type.CFBundleURLSchemes.includes(scheme)));
    const manifest = android.manifest.manifest;
    assert.ok(manifest.application.some(app => app.activity.some(activity =>
      activity['intent-filter']?.some(filter => filter.data?.some(item => item.$['android:scheme'] === scheme)))));
    for (const perm of ['READ_EXTERNAL_STORAGE','WRITE_EXTERNAL_STORAGE','SYSTEM_ALERT_WINDOW']) {
      assert.ok(manifest['uses-permission'].some(item =>
        item.$['android:name'] === 'android.permission.' + perm && item.$['tools:node'] === 'remove'));
    }
  });
}

test('phone builds reject a pilot endpoint and an unconfigured backend', t => {
  const configure = require('../app.config.js');
  const original = process.env;
  t.after(() => { process.env = original; });
  process.env = { ...build.preview.env };
  assert.throws(() => configure({ config: {} }), /Supabase/);
  process.env.EXPO_PUBLIC_SUPABASE_URL = 'https://example.invalid';
  process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_tests';
  process.env.EXPO_PUBLIC_PILOT_TYPER_URL = 'http://127.0.0.1:4199';
  assert.throws(() => configure({ config: {} }), /Typera/);
});

test('Expo archive keeps shared libraries and excludes website, tests, credentials and local files', () => {
  const repo = path.resolve(mobile, '..');
  const rules = ignore().add(fs.readFileSync(path.join(repo, '.easignore'), 'utf8'));
  for (const name of ['mobile/app.config.js', 'mobile/package-lock.json', 'mobile/App.js',
    'mobile/src/member.js', 'mobile/assets/mlpn-on-dark.png', 'mobile/src/TeamMatch.js',
    'src/lib/teamLogos.js', 'src/lib/appPaths.js', 'src/lib/matchTimeline.js', 'src/lib/reviewSimulation.js']) {
    assert.ok(fs.existsSync(path.join(repo, name)), name);
    assert.equal(rules.ignores(name), false, name);
  }
  for (const name of ['mobile/.env.local', 'mobile/src/.env', 'mobile/credentials.json', 'mobile/ios/app.ipa',
    '.env.local', 'src/App.js', 'supabase/migrations/test.sql', 'mobile/backend/typer-server.cjs',
    'mobile/node_modules/test.js', 'mobile/.expo/log', 'mobile/dist/measurements.json', 'mobile/release.jks']) {
    assert.equal(rules.ignores(name), true, name);
  }
});
