const test = require('node:test');
const assert = require('node:assert/strict');
const { callbackCode, profileFromUser, readConfig } = require('../src/memberProtocol.cjs');
const { createSessionStorage } = require('../src/sessionStorage.cjs');

test('mobile and web use the same member team preference, including accounts without a team', () => {
  const teamId = 'c63f46cb-aa03-4ca3-85f4-21dce43e53ec';
  assert.deepEqual(profileFromUser({ user_metadata: {
    name: 'Login Google', mlpn_preview_display_name: 'Kibic', mlpn_preview_team_id: teamId,
  } }), { displayName: 'Kibic', teamId });
  assert.deepEqual(profileFromUser({ user_metadata: { name: 'Kibic', team_id: teamId } }), {
    displayName: 'Kibic', teamId: null,
  });
});

test('only the configured callback can complete a native or localhost PKCE flow', () => {
  const callback = 'mlpn-test://auth/callback';
  assert.equal(callbackCode(callback + '?code=one', callback), 'one');
  assert.equal(callbackCode('mlpn-test://auth/wrong?code=x', callback), null);
  assert.equal(callbackCode('mlpn-test://other:443/auth/callback?code=x', callback), null);
  assert.equal(callbackCode('other://auth/callback?code=x', callback), null);
  assert.equal(callbackCode('mlpn-test://attacker@auth/callback?code=x', callback), null);
  assert.throws(() => callbackCode(callback + '#access_token=123', callback));
  assert.throws(() => callbackCode(callback + '?error=access_denied', callback));
  const webCallback = 'http://localhost:8081/auth/callback';
  assert.equal(callbackCode(`${webCallback}?code=two`, webCallback), 'two');
  assert.equal(callbackCode('http://localhost:8082/auth/callback?code=two', webCallback), null);
});

test('only HTTPS origins and publishable or legacy anon client keys can configure the app', () => {
  const url = 'https://project.supabase.co';
  const jwt = role => `eyJhbGciOiJIUzI1NiJ9.${Buffer.from(JSON.stringify({ role })).toString('base64url')}.signature`;
  assert.deepEqual(readConfig(url, 'sb_publishable_fake'), { url, key: 'sb_publishable_fake' });
  assert.equal(readConfig(url, jwt('anon')).key, jwt('anon'));
  assert.equal(readConfig(url, jwt('service_role')), null);
  assert.equal(readConfig(url, 'sb_secret_fake'), null);
  assert.equal(readConfig('http://project.supabase.co', jwt('anon')), null);
  assert.equal(readConfig(`${url}/auth`, jwt('anon')), null);
});

test('long sessions round-trip and remain recoverable after a failed keychain write', async () => {
  const values = new Map();
  let generation = 0;
  let rejectKey = '';
  const store = createSessionStorage({
    async getItemAsync(key) { return values.get(key) ?? null; },
    async setItemAsync(key, value) {
      assert.ok(Buffer.byteLength(value) < 2048);
      if (key === rejectKey) throw new Error('injected');
      values.set(key, value);
    },
    async deleteItemAsync(key) { values.delete(key); },
  }, () => String(++generation));
  const session = '⚽😀'.repeat(900);
  await store.setItem('test', session);
  assert.equal(await store.getItem('test'), session);
  rejectKey = 'test.2.1';
  await assert.rejects(store.setItem('test', session + '!'), /injected/);
  assert.equal(await store.getItem('test'), session);
  assert.ok(![...values.keys()].some(key => key.includes('.2.')));
  await store.setItem('test', 'renewed');
  assert.equal(await store.getItem('test'), 'renewed');
  assert.ok(![...values.keys()].some(key => key.includes('.1.')));
  await store.removeItem('test');
  assert.equal(await store.getItem('test'), null);
  assert.equal(values.size, 0);
});
