import { memberClient } from '../lib/memberAuth';

async function callQuiz(name, args) {
  if (!memberClient) throw new Error('QUIZ_UNAVAILABLE');
  const { data, error } = await memberClient.rpc(name, args);
  if (error) throw new Error(error.message);
  if (!data) throw new Error('QUIZ_UNAVAILABLE');
  return data;
}

export const getQuizState = () => callQuiz('mlpn_quiz_state', {});
export const startQuiz = (round, nickname) => callQuiz('mlpn_quiz_start', {
  p_round: round, p_nickname: nickname,
});
export const answerQuiz = (round, position, option) => callQuiz('mlpn_quiz_answer', {
  p_round: round, p_position: position, p_option: option,
});
export const getQuizRanking = (round = null, offset = 0) => callQuiz('mlpn_quiz_ranking', {
  p_round: round, p_offset: offset,
});
