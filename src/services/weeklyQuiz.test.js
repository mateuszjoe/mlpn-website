import { getQuizState, startQuiz, answerQuiz, getQuizRanking } from './weeklyQuiz';
import { memberClient } from '../lib/memberAuth';

jest.mock('../lib/memberAuth', () => ({ memberClient: { rpc: jest.fn() } }));

test('uses the member session, never sends score, owner id, time or correct answer', async () => {
  const data = { round: 7 };
  memberClient.rpc.mockResolvedValue({ data });
  expect(await getQuizState()).toEqual(data);
  await startQuiz(7, 'Kibic');
  await answerQuiz(7, 1, 0);
  await getQuizRanking(null, 50);
  await getQuizRanking(7);
  expect(memberClient.rpc.mock.calls).toEqual([
    ['mlpn_quiz_state', {}],
    ['mlpn_quiz_start', { p_round: 7, p_nickname: 'Kibic' }],
    ['mlpn_quiz_answer', { p_round: 7, p_position: 1, p_option: 0 }],
    ['mlpn_quiz_ranking', { p_round: null, p_offset: 50 }],
    ['mlpn_quiz_ranking', { p_round: 7, p_offset: 0 }],
  ]);
});

test('retains recoverable nickname errors and rejects empty state', async () => {
  memberClient.rpc.mockResolvedValueOnce({ error: { message: 'NICKNAME_TAKEN' } }).mockResolvedValueOnce({ data: null });
  await expect(startQuiz(1, 'Kibic')).rejects.toThrow('NICKNAME_TAKEN');
  await expect(getQuizState()).rejects.toThrow('QUIZ_UNAVAILABLE');
});
