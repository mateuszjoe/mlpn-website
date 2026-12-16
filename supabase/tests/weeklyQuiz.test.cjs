const { test } = require('node:test');
const assert = require('node:assert/strict');
const { PGlite } = require('@electric-sql/pglite');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');

const migration = readFileSync(join(__dirname, '../migrations/20261216230000_weekly_quiz.sql'), 'utf8');
const id = n => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
const utc = value => new Date(value).toISOString();
const emptyRanking = { rows: [], me: null, total: 0 };

test('Weekly MLPN quiz in an isolated PostgreSQL instance', async t => {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(`
    create role anon;
    create role authenticated;
    create schema auth;
    create table auth.users (id uuid primary key);
    create function auth.uid() returns uuid language sql stable as $$
      select nullif(current_setting('app.member', true), '')::uuid
    $$;
    insert into auth.users select ('00000000-0000-4000-8000-' || lpad(i::text, 12, '0'))::uuid
    from generate_series(1, 80) i;
    alter default privileges in schema public grant execute on functions to anon, authenticated;
  `);
  // The fake clock exists only in this test's in-memory copy of the SQL.
  await db.exec(migration.replaceAll('statement_timestamp()', "current_setting('test.clock')::timestamptz"));
  const clock = iso => db.exec(`set test.clock = '${iso}'`);
  const guest = () => db.exec("reset role; set role anon; set app.member = ''");
  const member = n => db.exec(`reset role; set role authenticated; set app.member = '${id(n)}'`);
  const rpc = (name, ...args) => db.query(
    `select public.mlpn_quiz_${name}(${args.map((_, i) => '$' + (i + 1)).join(',')}) as result`, args
  ).then(r => r.rows[0].result);
  const state = () => rpc('state');
  const start = (nickname, round = 1) => rpc('start', round, nickname);
  const answer = (pos, option, round = 1) => rpc('answer', round, pos, option);
  const ranking = (...args) => rpc('ranking', ...args);

  await t.test('20 consecutive Wednesdays at 20:00 Warsaw time, including DST and both series boundaries', async () => {
    const schedule = (await db.query(`
      select round, starts_at, ends_at, to_char(starts_at at time zone 'Europe/Warsaw', 'ID HH24:MI') as local
      from mlpn_quiz.rounds order by round
    `)).rows;
    assert.equal(schedule.length, 20);
    assert.equal(utc(schedule[0].starts_at), '2026-12-16T19:00:00.000Z');
    assert.equal(utc(schedule[14].starts_at), '2027-03-24T19:00:00.000Z');
    assert.equal(utc(schedule[15].starts_at), '2027-03-31T18:00:00.000Z');
    assert.equal(utc(schedule.at(-1).starts_at), '2027-04-28T18:00:00.000Z');
    assert.equal(utc(schedule.at(-1).ends_at), '2027-05-05T18:00:00.000Z');
    await guest();
    for (const [i, row] of schedule.entries()) {
      assert.equal(row.local, '3 20:00');
      if (i) assert.equal(utc(row.starts_at), utc(schedule[i - 1].ends_at));
      await clock(utc(+new Date(row.starts_at) - 1));
      assert.equal((await state()).round, i || null);
      await clock(utc(row.starts_at));
      const current = await state();
      assert.equal(current.round, i + 1);
      assert.equal(current.ready, false);
      assert.equal(utc(current.roundEndsAt), utc(row.ends_at));
    }
    await clock(utc(schedule.at(-1).ends_at));
    const over = await state();
    assert.equal(over.round, null);
    assert.equal(over.roundEndsAt, null);
    assert.equal(over.roundStartsAt, null);
  });

  await t.test('incomplete packs, invalid or duplicate questions, guest access and private tables', async () => {
    await clock('2026-12-16T19:00:00Z');
    await member(1);
    assert.equal((await start('Gracz')).attempt, null);
    assert.equal((await state()).nickname, null);
    await db.exec(`
      reset role;
      insert into mlpn_quiz.questions
      select r, i, 'Test ' || r || '/' || i, '["A","B","C","D"]'::jsonb, 0, 'test'
      from generate_series(1,20) r cross join generate_series(1,5) i;
    `);
    await assert.rejects(db.exec("update mlpn_quiz.questions set question=' tEsT 1/1' where round=20 and position=1"), /unique/);
    await assert.rejects(db.exec(`update mlpn_quiz.questions set options='["a","B","c","A"]'`), /check constraint/);
    await guest();
    const current = await state();
    assert.equal(current.ready, true);
    assert.equal(current.attempt, null);
    assert.deepEqual(await ranking(), emptyRanking);
    await assert.rejects(start('Test'), /permission denied/);
    await assert.rejects(answer(1, 0), /permission denied/);
    for (const role of [guest, () => member(1)]) {
      await role();
      for (const table of ['players', 'attempts', 'questions', 'rounds']) {
        await assert.rejects(db.query('select * from mlpn_quiz.' + table), /permission denied/);
      }
      await assert.rejects(db.exec('update mlpn_quiz.attempts set score = 5'), /permission denied/);
    }
  });

  await t.test('public alias, one deadline, no replay, next question only, score only after completion', async () => {
    await member(1);
    await assert.rejects(answer(1, 0), /QUIZ_NOT_STARTED/);
    for (const invalid of ['a@example.test', 'X', null, '  ', 'a'.repeat(33), '...']) {
      await assert.rejects(start(invalid), /INVALID_NICKNAME/);
    }
    assert.equal((await start('Test', 2)).attempt, null);
    const first = await start('  ŁÓDŹ    1 ');
    assert.equal(first.nickname, 'ŁÓDŹ 1');
    assert.deepEqual(first.attempt.question, { position: 1, question: 'Test 1/1', options: ['A', 'B', 'C', 'D'] });
    assert.equal(utc(first.attempt.deadline), '2026-12-16T19:01:00.000Z');
    await clock('2026-12-16T19:00:12Z');
    assert.deepEqual((await start('Nowy')).attempt, first.attempt);
    assert.equal((await state()).nickname, first.nickname);
    assert.deepEqual((await answer(2, 0)).attempt, first.attempt);
    await assert.rejects(answer(1, 4), /INVALID_ANSWER/);
    await assert.rejects(answer(1, null), /INVALID_ANSWER/);
    const second = await answer(1, 3);
    assert.equal(second.attempt.question.position, 2);
    assert.deepEqual((await answer(1, 0)).attempt, second.attempt);
    assert.equal(second.attempt.score, null);
    assert.deepEqual(await ranking(), emptyRanking);
    for (const i of [2,3,4,5]) await answer(i, 0);
    const last = await state();
    assert.deepEqual(last.attempt, { finished: true, score: 4, answered: 5, question: null, deadline: first.attempt.deadline });
    assert.deepEqual(await answer(5, 0), last);
    assert.deepEqual(await start(null), last);
    await member(2);
    await assert.rejects(start('łódź1'), /NICKNAME_TAKEN/);
    assert.equal((await state()).attempt, null);
    assert.equal((await state()).nickname, null);
  });

  await t.test('timeout without a submit, ties, stale requests, round-end clipping and carry across skipped weeks', async () => {
    await member(2);
    await start('Beta');
    for (const i of [1,2,3,4]) await answer(i, 0);
    assert.equal((await ranking()).total, 1);
    await clock('2026-12-16T19:01:12Z');
    assert.equal((await ranking(1)).total, 2);
    const timeout = await answer(5, 0);
    assert.equal(timeout.attempt.score, 4);
    assert.equal(timeout.attempt.answered, 4);
    assert.equal(timeout.attempt.question, null);
    assert.deepEqual((await ranking()).rows.map(r => r.rank), [1, 1]);
    await guest();
    assert.equal((await ranking()).me, null);
    assert.deepEqual((await ranking()).rows[0], { nickname: 'Beta', rank: 1, points: 4, played: 1, me: false });
    await clock('2026-12-30T18:59:58Z');
    await member(1);
    const capped = await start(null, 2);
    assert.equal(utc(capped.attempt.deadline), '2026-12-30T19:00:00.000Z');
    assert.equal((await ranking()).me.played, 1);
    assert.equal((await ranking(2)).me, null);
    await answer(1, 0, 2);
    assert.equal((await ranking()).me.points, 4);
    await clock('2026-12-30T19:00:00Z');
    assert.equal((await answer(2, 0, 2)).attempt, null);
    assert.equal((await start(null, 2)).attempt, null);
    assert.equal((await ranking()).me.played, 2);
    assert.equal((await ranking()).me.points, 5);
    assert.equal((await ranking(2)).me.points, 1);
    await member(2);
    await start(null, 3);
    assert.equal((await answer(1, 0, 2)).attempt.answered, 0);
    await clock('2027-05-05T18:00:00Z');
    assert.equal((await ranking(3)).me.points, 0);
    assert.deepEqual((await ranking()).me, { nickname: 'Beta', rank: 2, points: 4, played: 2, me: true });
    assert.deepEqual((await ranking(1)).rows.map(r => r.rank), [1, 1]);
  });

  await t.test('stable pages, caller outside top 50, no ID exposure, deletion cascades', async () => {
    await db.exec(`
      reset role;
      insert into mlpn_quiz.players select id, 'Gracz' || right(id::text, 2)
        from auth.users where id > '${id(2)}';
      insert into mlpn_quiz.attempts (member_id, round, started_at, deadline, answered, score)
        select member_id, 1, '2026-12-16T19:00:00Z', '2026-12-16T19:01:00Z', 5, 5
        from mlpn_quiz.players where member_id > '${id(2)}';
    `);
    await member(2);
    const first = await ranking();
    const second = await ranking(null, 50);
    assert.equal(first.total, 80);
    assert.equal(first.rows.length, 50);
    assert.equal(first.me.rank, 80);
    assert.equal(second.rows.length, 30);
    assert.deepEqual(first.me, second.rows.at(-1));
    assert.equal(new Set([...first.rows, ...second.rows].map(r => r.nickname)).size, 80);
    assert.equal((await ranking(1)).me.rank, 79);
    assert.doesNotMatch(JSON.stringify(second), /00000000-|member_id/);
    await db.exec(`reset role; delete from auth.users where id = '${id(2)}'`);
    assert.equal((await ranking()).total, 79);
    assert.equal((await ranking(3)).total, 0);
  });
});
