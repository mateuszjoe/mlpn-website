const http = require('node:http');
const https = require('node:https');
const { readFileSync, mkdirSync } = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const DAY = 86400000;
const WEEK = 7 * DAY;
const LOOPBACK = ['localhost', '127.0.0.1', '[::1]'];
const FIXTURES = [
  // Sample pairings for this pilot. The times are offsets from Monday 00:00 UTC.
  ['Starszaki', 'Rebelianci', 4 * DAY + 17 * 3600000],
  ['Elo Melo', 'Legioholicy', 5 * DAY + 13 * 3600000],
  ['FC Zieloni', 'SC Halinów', 5 * DAY + 15 * 3600000],
  ['Tidy Team', 'Nankatsu', 6 * DAY + 12 * 3600000],
  ['Fanatycy', 'Sportowe Zakapiory', 6 * DAY + 15 * 3600000],
];

function failure(status) {
  return Object.assign(new Error('Pilot Typera: ' + status), { status });
}

function weeklyMatches(start) {
  const prefix = 'pilot-' + new Date(start).toISOString().slice(0, 10) + '-';
  return FIXTURES.map(([home, away, offset], index) => ({
    id: prefix + (index + 1), home, away, kickoffAt: new Date(start + offset).toISOString(),
  }));
}

function currentRoundStart(now) {
  const day = new Date(now);
  const monday = Math.floor(now / DAY) * DAY - ((day.getUTCDay() + 6) % 7) * DAY;
  return now < monday + FIXTURES[FIXTURES.length - 1][2] ? monday : monday + WEEK;
}

function pilotStore(filename, clock = Date.now) {
  const db = new DatabaseSync(filename);
  db.exec(`
    PRAGMA busy_timeout = 5000;
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS pilot_picks (
      user_id TEXT NOT NULL, match_id TEXT NOT NULL, choice TEXT NOT NULL CHECK(choice IN ('1', 'X', '2')),
      PRIMARY KEY (user_id, match_id)
    ) WITHOUT ROWID;
  `);
  db.function('pilot_now', clock);
  const read = db.prepare('SELECT choice FROM pilot_picks WHERE user_id = ? AND match_id = ?');
  const write = db.prepare(`INSERT INTO pilot_picks(user_id, match_id, choice)
    SELECT ?, ?, ? WHERE ? > pilot_now()
    ON CONFLICT(user_id, match_id) DO UPDATE SET choice = excluded.choice`);
  const withChoice = (userId, match, now) => ({
    ...match, open: Date.parse(match.kickoffAt) > now, choice: read.get(userId, match.id)?.choice ?? null,
  });
  return {
    load(userId) {
      const now = clock();
      const start = currentRoundStart(now);
      const current = weeklyMatches(start).map(match => withChoice(userId, match, now));
      const previous = weeklyMatches(start - WEEK).map(match => withChoice(userId, match, now)).filter(match => match.choice);
      return { matches: [...current, ...previous] };
    },
    save(userId, id, choice) {
      if (!['1', 'X', '2'].includes(choice)) throw failure(400);
      const now = clock();
      const start = currentRoundStart(now);
      const match = [...weeklyMatches(start), ...weeklyMatches(start - WEEK)].find(item => item.id === id);
      if (!match) throw failure(404);
      // Check the deadline in the actual write, including a retry or a change to an earlier pick.
      if (!write.run(userId, id, choice, Date.parse(match.kickoffAt)).changes) throw failure(409);
      return { ...match, open: Date.parse(match.kickoffAt) > clock(), choice };
    },
    close: () => db.close(),
  };
}

function createVerifier(authUrl, publicKey, fetcher = fetch) {
  const url = new URL(authUrl);
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || url.pathname !== '/') {
    throw new Error('Skonfiguruj adres HTTPS projektu MLPN.');
  }
  let publicRole = false;
  try { publicRole = JSON.parse(Buffer.from(publicKey.split('.')[1], 'base64url')).role === 'anon'; } catch { /* Modern key */ }
  if (!publicKey?.startsWith('sb_publishable_') && !publicRole) throw new Error('Wymagany jest publiczny klucz projektu MLPN.');
  return async token => {
    let response;
    try {
      response = await fetcher(url.origin + '/auth/v1/user', {
        headers: { apikey: publicKey, Authorization: 'Bearer ' + token },
        signal: AbortSignal.timeout(7500), redirect: 'error',
      });
    } catch { throw failure(503); }
    if ([401, 403].includes(response.status)) throw failure(401);
    if (!response.ok) throw failure(503);
    let user;
    try { user = await response.json(); } catch { throw failure(503); }
    if (!user || typeof user.id !== 'string' || !user.id || user.is_anonymous) throw failure(401);
    return user.id;
  };
}

function webOriginAllowed(origin, allowedOrigin) {
  if (!origin || origin === allowedOrigin) return true;
  try {
    const url = new URL(origin);
    return url.origin === origin && LOOPBACK.includes(url.hostname) && ['http:', 'https:'].includes(url.protocol);
  } catch { return false; }
}

async function readChoice(req) {
  if (req.headers['content-type']?.split(';')[0] !== 'application/json') throw failure(415);
  let text = '';
  for await (const chunk of req) {
    if (Buffer.byteLength(text) + chunk.length > 1024) throw failure(413);
    text += chunk;
  }
  try {
    const value = JSON.parse(text);
    if (value && Object.keys(value).length === 1 && Object.hasOwn(value, 'choice')) return value.choice;
  } catch { /* Invalid pick */ }
  throw failure(400);
}

function createPilotServer({ store, verify, tls, allowedOrigin }) {
  const handler = async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Vary', 'Origin');
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    try {
      const origin = req.headers.origin;
      if (!webOriginAllowed(origin, allowedOrigin)) throw failure(403);
      if (origin) res.setHeader('Access-Control-Allow-Origin', origin);
      const isRead = req.url === '/typer';
      const match = /^\/typer\/picks\/(pilot-\d{4}-\d{2}-\d{2}-[1-5])$/.exec(req.url);
      if (!isRead && !match) throw failure(404);
      if (req.method === 'OPTIONS') {
        res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
        res.setHeader('Access-Control-Allow-Methods', 'GET, PUT, OPTIONS');
        res.writeHead(204).end();
        return;
      }
      if (req.method !== (isRead ? 'GET' : 'PUT')) throw failure(405);
      const bearer = /^Bearer ([^\s]+)$/i.exec(req.headers.authorization || '');
      if (!bearer) throw failure(401);
      const choice = isRead ? null : await readChoice(req);
      const userId = await verify(bearer[1]);
      const value = isRead ? store.load(userId) : store.save(userId, match[1], choice);
      res.end(JSON.stringify(value));
    } catch (error) {
      const status = error.status || 500;
      res.writeHead(status).end(JSON.stringify({ status }));
    }
  };
  return tls ? https.createServer(tls, handler) : http.createServer(handler);
}

if (require.main === module) {
  const env = process.env;
  const host = env.MLPN_PILOT_HOST || '127.0.0.1';
  const port = Number(env.MLPN_PILOT_PORT || 4199);
  const tls = env.MLPN_PILOT_TLS_CERT && env.MLPN_PILOT_TLS_KEY
    ? { cert: readFileSync(env.MLPN_PILOT_TLS_CERT), key: readFileSync(env.MLPN_PILOT_TLS_KEY) } : null;
  if (!tls && (env.MLPN_PILOT_TLS_CERT || env.MLPN_PILOT_TLS_KEY || ![...LOOPBACK, '::1'].includes(host))) {
    throw new Error('Do połączeń w sieci lokalnej skonfiguruj certyfikat TLS oraz odpowiadający mu klucz.');
  }
  const verify = createVerifier(env.EXPO_PUBLIC_SUPABASE_URL || env.REACT_APP_MEMBER_SUPABASE_URL || env.REACT_APP_SUPABASE_URL,
    env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY || env.REACT_APP_MEMBER_SUPABASE_PUBLISHABLE_KEY || env.REACT_APP_SUPABASE_ANON_KEY);
  const dir = path.join(__dirname, '../../.local/pilot-typer');
  mkdirSync(dir, { recursive: true });
  const store = pilotStore(path.join(dir, 'picks.sqlite'));
  const server = createPilotServer({ store, verify, tls, allowedOrigin: env.MLPN_PILOT_WEB_ORIGIN });
  server.listen(port, host, () => console.log('Testowy Typer MLPN: ' + (tls ? 'https://' : 'http://') + host + ':' + port));
  server.on('close', () => store.close());
}

module.exports = { createPilotServer, pilotStore, createVerifier };
