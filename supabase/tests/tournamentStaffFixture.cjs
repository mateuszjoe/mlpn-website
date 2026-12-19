const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { registerHooks } = require('node:module');
const { PGlite } = require('@electric-sql/pglite');

// The browser imports these modules without extensions. Use the actual scoring
// and qualification code in Node 24, without a second implementation or Babel.
function loadCup() {
  const hooks = registerHooks({
    resolve(specifier, context, next) {
      const imports = ['./halinowCup2026Fixtures', './tournamentSchedule', './tournamentEngine'];
      if (!imports.includes(specifier)) return next(specifier, context);
      const resolved = next(specifier + '.js', context);
      return specifier === './halinowCup2026Fixtures' ? resolved : { ...resolved, format: 'module' };
    },
  });
  try {
    return {
      ...require('../../src/data/halinowCup2026'),
      ...require('../../src/lib/tournamentEngine'),
      ...require('../../src/lib/tournamentManagement'),
    };
  } finally { hooks.deregister(); }
}

const organizer = '10000000-0000-0000-0000-000000000001';
const scorer = '10000000-0000-0000-0000-000000000002';

async function prepare(db) {
  await db.exec(`
    CREATE ROLE anon;
    CREATE ROLE authenticated;
    CREATE SCHEMA auth;
    GRANT USAGE ON SCHEMA auth TO authenticated;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$
      SELECT nullif(current_setting('app.uid', true), '')::uuid
    $$;
    CREATE TABLE public.profiles(id uuid PRIMARY KEY, role text, account_status text, permissions jsonb);
    INSERT INTO public.profiles VALUES
      ('${organizer}', 'admin', 'active', '{}'),
      ('${scorer}', 'viewer', 'active', '{"results":{"enter":true,"edit":true}}');
  `);
  const dir = path.join(__dirname, '../migrations');
  // Use the league's actual active-account, editor and individual grant checks.
  const permissions = fs.readFileSync(path.join(dir, '017_user_permissions.sql'), 'utf8');
  const start = permissions.indexOf('CREATE OR REPLACE FUNCTION public.is_admin()');
  const end = permissions.indexOf('CREATE OR REPLACE FUNCTION public.has_any_permission(');
  assert.ok(start >= 0 && end > start);
  await db.exec(permissions.slice(start, end));
  const files = fs.readdirSync(dir).filter(name => /^20261125.+tournament.*\.sql$/.test(name) ||
    name === '20261216180000_tournament_group_qualifiers.sql' ||
    name === '20261219122815_tournament_protocol_awards.sql' ||
    name.endsWith('_tournament_staff_permissions.sql')).sort();
  assert.ok(files.some(name => name.endsWith('_tournament_staff_permissions.sql')));
  for (const file of files) await db.exec(fs.readFileSync(path.join(dir, file), 'utf8'));
}

module.exports = { prepare, loadCup, organizer, scorer, PGlite };
