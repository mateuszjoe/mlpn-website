-- One 20-week series. Keep the question bank and answer keys out of client
-- bundles, version control and the Data API. Load it separately as the owner.
create schema mlpn_quiz;
revoke all on schema mlpn_quiz from public, anon, authenticated;

create table mlpn_quiz.rounds (
  round integer primary key check (round between 1 and 20),
  starts_at timestamptz not null,
  ends_at timestamptz not null check (ends_at > starts_at)
);

-- Compute both boundaries in Polish local time, including the week of DST.
insert into mlpn_quiz.rounds (round, starts_at, ends_at)
select n, local_start at time zone 'Europe/Warsaw',
       (local_start + interval '1 week') at time zone 'Europe/Warsaw'
from (
  select n, timestamp '2026-12-16 20:00' + (n - 1) * interval '1 week' as local_start
  from generate_series(1, 20) n
) dates;

create function mlpn_quiz.normalized(input text) returns text
language sql immutable strict set search_path = '' as $$
  select translate(regexp_replace(input, '[[:space:]]+', '', 'g'),
                   'ABCDEFGHIJKLMNOPQRSTUVWXYZĄĆĘŁŃÓŚŹŻ', 'abcdefghijklmnopqrstuvwxyząćęłńóśźż')
$$;

create function mlpn_quiz.valid_options(items jsonb) returns boolean
language sql immutable strict set search_path = '' as $$
  select case when jsonb_typeof(items) = 'array' then (
    select count(*) = 4 and count(distinct mlpn_quiz.normalized(value #>> '{}')) = 4
      and bool_and(jsonb_typeof(value) = 'string' and mlpn_quiz.normalized(value #>> '{}') <> '')
    from jsonb_array_elements(items)
  ) else false end
$$;

create table mlpn_quiz.questions (
  round integer references mlpn_quiz.rounds,
  position integer check (position between 1 and 5),
  question text not null check (mlpn_quiz.normalized(question) <> ''),
  options jsonb not null check (mlpn_quiz.valid_options(options)),
  correct integer not null check (correct between 0 and 3),
  source text,
  primary key (round, position)
);
create unique index quiz_distinct_questions on mlpn_quiz.questions (mlpn_quiz.normalized(question));

create table mlpn_quiz.players (
  member_id uuid primary key references auth.users(id) on delete cascade,
  nickname text not null check (
    length(nickname) between 2 and 32
    and nickname collate "C" ~ '^[A-Za-z0-9ĄĆĘŁŃÓŚŹŻąćęłńóśźż ._-]+$'
    and nickname collate "C" ~ '[A-Za-z0-9ĄĆĘŁŃÓŚŹŻąćęłńóśźż]'
  )
);
create unique index quiz_distinct_nicknames on mlpn_quiz.players (mlpn_quiz.normalized(nickname));

create table mlpn_quiz.attempts (
  member_id uuid references mlpn_quiz.players on delete cascade,
  round integer references mlpn_quiz.rounds,
  started_at timestamptz not null,
  deadline timestamptz not null check (deadline > started_at and deadline <= started_at + interval '60 seconds'),
  answered integer not null default 0 check (answered between 0 and 5),
  score integer not null default 0 check (score between 0 and answered),
  -- Carry prior totals once per new attempt. A standings read only needs one
  -- row per player, even if they entered every round.
  latest boolean not null default true,
  prior_played integer not null default 0 check (prior_played between 0 and round - 1),
  prior_points integer not null default 0 check (prior_points between 0 and prior_played * 5),
  primary key (member_id, round)
);
create index quiz_round_attempts on mlpn_quiz.attempts (round);
create unique index quiz_latest_attempt on mlpn_quiz.attempts (member_id) where latest;

alter table mlpn_quiz.rounds enable row level security;
alter table mlpn_quiz.questions enable row level security;
alter table mlpn_quiz.players enable row level security;
alter table mlpn_quiz.attempts enable row level security;
revoke all on all tables in schema mlpn_quiz from public, anon, authenticated;

create function mlpn_quiz.state() returns jsonb
language plpgsql stable security definer set search_path = '' set timezone = 'UTC' as $$
declare
  member uuid := auth.uid();
  ts timestamptz := statement_timestamp();
  current_pack mlpn_quiz.rounds;
  entry mlpn_quiz.attempts;
  finished boolean;
  next_question jsonb;
  attempt jsonb;
begin
  select * into current_pack from mlpn_quiz.rounds where starts_at <= ts and ts < ends_at;
  select * into entry from mlpn_quiz.attempts where member_id = member and round = current_pack.round;
  if found then
    finished := entry.answered = 5 or ts >= entry.deadline;
    if not finished then
      select jsonb_build_object('position', q.position, 'question', q.question, 'options', q.options)
      into next_question from mlpn_quiz.questions q
      where q.round = entry.round and q.position = entry.answered + 1;
    end if;
    attempt := jsonb_build_object(
      'deadline', entry.deadline, 'answered', entry.answered, 'finished', finished,
      'score', case when finished then entry.score end, 'question', next_question
    );
  end if;
  return jsonb_build_object(
    'now', ts, 'startsAt', (select min(starts_at) from mlpn_quiz.rounds),
    'endsAt', (select max(ends_at) from mlpn_quiz.rounds),
    'round', current_pack.round, 'roundStartsAt', current_pack.starts_at, 'roundEndsAt', current_pack.ends_at,
    'ready', (select count(*) = 5 from mlpn_quiz.questions where round = current_pack.round),
    'nickname', (select nickname from mlpn_quiz.players where member_id = member),
    'attempt', attempt
  );
end
$$;

create function mlpn_quiz.start_attempt(p_round integer, p_nickname text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  member uuid := auth.uid();
  ts timestamptz := statement_timestamp();
  cutoff timestamptz;
  previous mlpn_quiz.attempts;
begin
  if member is null then raise exception 'NOT_AUTHENTICATED'; end if;
  select ends_at into cutoff from mlpn_quiz.rounds
  where round = p_round and starts_at <= ts and ts < ends_at;
  if not found or (select count(*) from mlpn_quiz.questions where round = p_round) <> 5 then
    return mlpn_quiz.state();
  end if;

  -- Serialize first starts even before the player has a row. A retry or a
  -- second tab must never reset a deadline, change the name or roll totals twice.
  perform pg_advisory_xact_lock(hashtextextended('mlpn_quiz:' || member::text, 0));
  if not exists (select from mlpn_quiz.players where member_id = member) then
    begin
      insert into mlpn_quiz.players (member_id, nickname)
      values (member, btrim(regexp_replace(coalesce(p_nickname, ''), ' +', ' ', 'g')));
    exception
      when check_violation then raise exception 'INVALID_NICKNAME';
      when unique_violation then raise exception 'NICKNAME_TAKEN';
    end;
  end if;

  select * into previous from mlpn_quiz.attempts where member_id = member and latest for update;
  if found then
    if previous.round >= p_round then return mlpn_quiz.state(); end if;
    update mlpn_quiz.attempts set latest = false where member_id = member and round = previous.round;
  end if;
  insert into mlpn_quiz.attempts (member_id, round, started_at, deadline, prior_played, prior_points)
  values (member, p_round, ts, least(ts + interval '60 seconds', cutoff),
          coalesce(previous.prior_played + 1, 0), coalesce(previous.prior_points + previous.score, 0));
  return mlpn_quiz.state();
end
$$;

create function mlpn_quiz.answer(p_round integer, p_position integer, p_option integer) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  member uuid := auth.uid();
  ts timestamptz := statement_timestamp();
begin
  if member is null then raise exception 'NOT_AUTHENTICATED'; end if;
  if p_position is null or p_option is null or p_position not between 1 and 5 or p_option not between 0 and 3 then
    raise exception 'INVALID_ANSWER';
  end if;
  -- The predicate is rechecked on row-lock release. Only the first answer
  -- to the current position counts. Retries return state without side effects.
  update mlpn_quiz.attempts a
  set answered = a.answered + 1, score = a.score + (q.correct = p_option)::integer
  from mlpn_quiz.questions q
  where a.member_id = member and a.round = p_round and a.latest
    and a.started_at <= ts and ts < a.deadline and a.answered = p_position - 1
    and q.round = a.round and q.position = p_position;
  if not found and exists (select from mlpn_quiz.rounds where round = p_round and starts_at <= ts and ts < ends_at)
      and not exists (select from mlpn_quiz.attempts where member_id = member and round = p_round) then
    raise exception 'QUIZ_NOT_STARTED';
  end if;
  return mlpn_quiz.state();
end
$$;

create function mlpn_quiz.ranking(p_round integer, p_offset integer) returns jsonb
language sql stable security definer set search_path = '' as $$
  with scores as (
    -- Include expired attempts even if the player closed their browser.
    select member_id, score as points, 1 as played
    from mlpn_quiz.attempts
    where round = p_round and (answered = 5 or deadline <= statement_timestamp())
    union all
    select member_id, prior_points + case when answered = 5 or deadline <= statement_timestamp() then score else 0 end,
           prior_played + (answered = 5 or deadline <= statement_timestamp())::integer
    from mlpn_quiz.attempts where p_round is null and latest
  ), standings as materialized (
    select rank() over (order by s.points desc) as rank,
           p.nickname, s.points, s.played, coalesce(p.member_id = (select auth.uid()), false) as me
    from scores s join mlpn_quiz.players p using (member_id)
    where s.played > 0
  ), page as (
    select * from standings order by rank, nickname collate "C" limit 50 offset greatest(0, p_offset)
  )
  select jsonb_build_object(
    'rows', coalesce((select jsonb_agg(page order by rank, nickname collate "C") from page), '[]'::jsonb),
    'me', (select to_jsonb(standings) from standings where me),
    'total', (select count(*) from standings)
  )
$$;

-- Only invoker wrappers are exposed via PostgREST. The definer routines are
-- private and always derive identity from the caller's signed session.
create function public.mlpn_quiz_state() returns jsonb
language sql stable security invoker set search_path = '' as $$ select mlpn_quiz.state() $$;
create function public.mlpn_quiz_start(p_round integer, p_nickname text) returns jsonb
language sql security invoker set search_path = '' as $$ select mlpn_quiz.start_attempt(p_round, p_nickname) $$;
create function public.mlpn_quiz_answer(p_round integer, p_position integer, p_option integer) returns jsonb
language sql security invoker set search_path = '' as $$ select mlpn_quiz.answer(p_round, p_position, p_option) $$;
create function public.mlpn_quiz_ranking(p_round integer default null, p_offset integer default 0) returns jsonb
language sql stable security invoker set search_path = '' as $$ select mlpn_quiz.ranking(p_round, p_offset) $$;

revoke all on all functions in schema mlpn_quiz from public, anon, authenticated;
revoke all on function public.mlpn_quiz_state(), public.mlpn_quiz_ranking(integer, integer),
  public.mlpn_quiz_start(integer, text), public.mlpn_quiz_answer(integer, integer, integer)
  from public, anon, authenticated;
grant usage on schema mlpn_quiz to anon, authenticated;
grant execute on function public.mlpn_quiz_state(), public.mlpn_quiz_ranking(integer, integer),
  mlpn_quiz.state(), mlpn_quiz.ranking(integer, integer) to anon, authenticated;
grant execute on function public.mlpn_quiz_start(integer, text), public.mlpn_quiz_answer(integer, integer, integer),
  mlpn_quiz.start_attempt(integer, text), mlpn_quiz.answer(integer, integer, integer) to authenticated;
