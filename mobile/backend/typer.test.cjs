const { test } = require('node:test');
const assert = require('node:assert/strict');
const { mkdtempSync, rmSync } = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createPilotServer, pilotStore, createVerifier } = require('./typer-server.cjs');
const { createPilotTyperClient } = require('../../src/lib/pilotTyperClient.js');

const initialTime = Date.UTC(2026, 11, 9, 10);
const expired = status => error => error.status === status;

async function localPilot(t) {
  let time = initialTime;
  const store = pilotStore(':memory:', () => time);
  const verify = createVerifier('https://example.supabase.co', 'sb_publishable_test', async (url, opts) => {
    assert.equal(url, 'https://example.supabase.co/auth/v1/user');
    assert.equal(opts.redirect, 'error');
    const user = { 'Bearer first': 'user-a', 'Bearer second': 'user-b' }[opts.headers.Authorization];
    if (opts.headers.Authorization === 'Bearer unavailable') throw new Error('offline');
    return Response.json(user ? { id: user } : {}, { status: user ? 200 : 401 });
  });
  const server = createPilotServer({ store, verify });
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    store.close();
  });
  const url = 'http://127.0.0.1:' + server.address().port;
  return { url, client: createPilotTyperClient(url), setTime: value => { time = value; } };
}

test('a pick is shared across clients, editable and isolated from other accounts', async t => {
  const { url, client } = await localPilot(t);
  const { matches } = await client.loadTyper('first');
  assert.equal(matches.length, 5);
  const id = matches[0].id;
  assert.equal(matches[0].choice, null);
  assert.equal((await client.saveTyperPick('first', id, '1')).choice, '1');
  const website = createPilotTyperClient(url);
  assert.equal((await website.loadTyper('first')).matches[0].choice, '1');
  await website.saveTyperPick('first', id, 'X');
  assert.equal((await client.loadTyper('first')).matches[0].choice, 'X');
  assert.equal((await client.loadTyper('second')).matches[0].choice, null);
  await client.saveTyperPick('second', id, '2');
  assert.equal((await website.loadTyper('first')).matches[0].choice, 'X');
  const invalid = await fetch(url + '/typer/picks/' + id, {
    method: 'PUT', headers: { Authorization: 'Bearer second', 'Content-Type': 'application/json' },
    body: JSON.stringify({ choice: '1', user_id: 'user-a' }),
  });
  assert.equal(invalid.status, 400);
});

test('auth failures and outages reject both reads and writes without replacing a saved pick', async t => {
  const { client } = await localPilot(t);
  const id = (await client.loadTyper('first')).matches[0].id;
  await client.saveTyperPick('first', id, '2');
  for (const [token, status] of [['expired', 401], ['unavailable', 503]]) {
    await assert.rejects(client.loadTyper(token), expired(status));
    await assert.rejects(client.saveTyperPick(token, id, '1'), expired(status));
  }
  assert.equal((await client.loadTyper('first')).matches[0].choice, '2');
});

test('a pick locks at kickoff and remains visible after the test round rolls forward', async t => {
  const { client, setTime } = await localPilot(t);
  const { matches } = await client.loadTyper('first');
  const match = matches[0];
  setTime(Date.parse(match.kickoffAt) - 1);
  await client.saveTyperPick('first', match.id, 'X');
  setTime(Date.parse(match.kickoffAt));
  await assert.rejects(client.saveTyperPick('first', match.id, '2'), expired(409));
  await assert.rejects(client.saveTyperPick('second', match.id, '2'), expired(409));
  setTime(Date.parse(matches.at(-1).kickoffAt));
  const next = await client.loadTyper('first');
  assert.equal(next.matches.filter(item => item.open).length, 5);
  assert.deepEqual(next.matches.find(item => item.id === match.id), { ...match, open: false, choice: 'X' });
  await assert.rejects(client.saveTyperPick('first', match.id, '2'), expired(409));
});

test('concurrent updates keep one pick and retries are idempotent', async t => {
  const { client } = await localPilot(t);
  const id = (await client.loadTyper('first')).matches[0].id;
  const responses = await Promise.all(['1', 'X', '2'].map(choice => client.saveTyperPick('first', id, choice)));
  assert.deepEqual(responses.map(match => match.choice), ['1', 'X', '2']);
  const { matches } = await client.loadTyper('first');
  assert.equal(matches.filter(match => match.id === id && !!match.choice).length, 1);
  const choice = matches.find(match => match.id === id).choice;
  const retry = await client.saveTyperPick('first', id, choice);
  assert.equal(retry.choice, choice);
});

test('opening the same database again restores the same round and pick', t => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'mlpn-pilot-typer-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const filename = path.join(dir, 'picks.sqlite');
  const first = pilotStore(filename, () => initialTime);
  const id = first.load('user-a').matches[0].id;
  first.save('user-a', id, 'X');
  first.close();
  const second = pilotStore(filename, () => initialTime + 1000);
  try { assert.equal(second.load('user-a').matches.find(match => match.id === id).choice, 'X'); }
  finally { second.close(); }
});

test('the client refuses an insecure LAN origin before sending an MLPN session', async () => {
  let calls = 0;
  const client = createPilotTyperClient('http://192.168.1.10:4199', () => { calls++; });
  await assert.rejects(client.loadTyper('first'), /HTTPS/);
  assert.equal(calls, 0);
});
