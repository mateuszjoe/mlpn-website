import { fetchDirectoryAppearances, fetchPlayerAppearances } from './playerAppearancesService';
import { publicSupabase } from '../lib/supabase';

jest.mock('../lib/supabase', () => ({ publicSupabase: { from: jest.fn() } }));
let requests, rows, failure;
beforeEach(() => {
  requests = []; rows = { match_lineups: [], match_events: [] }; failure = null;
  publicSupabase.from.mockImplementation(table => {
    const request = { table, filters: [] }; requests.push(request);
    const builder = {
      select: value => { request.select = value; return builder; },
      eq: (key, value) => { request.filters.push([key, value]); return builder; },
      in: () => builder, or: value => { request.or = value; return builder; }, order: () => builder,
      range: (from, to) => { request.range = [from, to]; return builder; },
      then: (resolve, reject) => Promise.resolve({ data: rows[table].slice(request.range[0], request.range[1] + 1), error: failure }).then(resolve, reject),
    };
    return builder;
  });
});

test('requests the selected season on both sources and includes scorer and assister', async () => {
  await fetchPlayerAppearances('player', 2026);
  expect(requests).toHaveLength(2);
  requests.forEach(request => expect(request.filters).toContainEqual(['matches.seasons.year', 2026]));
  expect(requests[0].filters).toContainEqual(['player_id', 'player']);
  expect(requests[1].or).toBe('player_id.eq.player,assist_player_id.eq.player');
  expect(requests[0].select).toContain('seasons!inner(year)');
});

test('one filtered pair of reads covers the whole player career without a request per year', async () => {
  await fetchPlayerAppearances('test');
  expect(requests).toHaveLength(2);
  expect(requests[0].filters).toEqual([['player_id', 'test']]);
  expect(requests[1].or).toBe('player_id.eq.test,assist_player_id.eq.test');
});

test('batch reads assign each lineup and event to its own player only', async () => {
  const matches = { id: 'm', status: 'completed', home_team_id: 'a', away_team_id: 'b', seasons: { year: 2021 } };
  rows.match_lineups = [{ player_id: 'one', team_id: 'a', matches }];
  rows.match_events = [{ id: 'event', player_id: 'two', assist_player_id: 'one', event_type: 'GOAL', team_id: 'a', matches }];
  const data = await fetchDirectoryAppearances(['one', 'two', 'three']);
  expect(data.get('one')).toMatchObject([{ inLineup: true, goals: 0, assists: 1 }]);
  expect(data.get('two')).toMatchObject([{ inLineup: false, goals: 1, assists: 0 }]);
  expect(data.get('three')).toEqual([]);
  expect(requests).toHaveLength(2);
  expect(requests[1].or).toBe('player_id.in.(one,two,three),assist_player_id.in.(one,two,three)');
});

test('does not truncate a prolific player at the API page limit', async () => {
  rows.match_events = Array.from({ length: 1001 }, (_,i) => ({ id: `event-${i}`, player_id: 'player', team_id: 'home', event_type: 'GOAL', matches: {
    id: `match-${i}`, status: 'completed', home_team_id: 'home', away_team_id: 'away', seasons: { year: 2026 },
  } }));
  const result = await fetchPlayerAppearances('player', 2026);
  expect(result).toHaveLength(1001);
  expect(requests.filter(r => r.table === 'match_events').map(r => r.range)).toEqual([[0, 999], [1000, 1999]]);
});

test('a database failure is not reported as an empty appearance list', async () => {
  failure = { message: 'Network unavailable' };
  await expect(fetchPlayerAppearances('player', 2026)).rejects.toBe(failure);
});
