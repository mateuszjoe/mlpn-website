import React from 'react';
import { createRoot } from 'react-dom/client';
import { act, Simulate } from 'react-dom/test-utils';
import { answerQuiz, getQuizRanking, getQuizState, startQuiz } from '../../services/weeklyQuiz';
import WeeklyQuiz from './WeeklyQuiz';

jest.mock('../../services/weeklyQuiz', () => ({
  answerQuiz: jest.fn(), getQuizRanking: jest.fn(), getQuizState: jest.fn(), startQuiz: jest.fn(),
}));

let host, root;
const user = { id: 'private-id', email: 'private@example.org' };
const login = jest.fn();
const state = {
  startsAt: '2026-12-16T19:00:00Z', endsAt: '2027-05-05T18:00:00Z',
  now: '2026-12-16T19:01:00Z', round: 1, ready: true, nickname: null, attempt: null,
  roundStartsAt: '2026-12-16T19:00:00Z', roundEndsAt: '2026-12-23T19:00:00Z',
};
const question = { position: 1, question: 'Pierwsze pytanie', options: ['A', 'B', 'C', 'D'] };
const inGame = {
  ...state, nickname: 'Żółty',
  attempt: { deadline: '2026-12-16T19:02:00Z', answered: 0, finished: false, score: null, question },
};
const result = {
  ...inGame, now: inGame.attempt.deadline,
  attempt: { ...inGame.attempt, answered: 3, finished: true, score: 2, question: null },
};
const render = (member = user) => act(async () => root.render(<WeeklyQuiz user={member} onLogin={login} />));
const find = selector => host.querySelector(selector);
const click = selector => act(async () => Simulate.click(find(selector)));
const submit = () => act(async () => Simulate.submit(find('form')));
const setValue = (selector, value) => act(async () => Simulate.change(find(selector), { target: { value } }));
const tick = ms => act(async () => { jest.advanceTimersByTime(ms); });

beforeEach(() => {
  global.IS_REACT_ACT_ENVIRONMENT = true;
  jest.useFakeTimers('modern');
  jest.resetAllMocks();
  getQuizState.mockResolvedValue(state);
  getQuizRanking.mockResolvedValue({ rows: [], total: 0, me: null });
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  jest.useRealTimers();
});

test('guests see the Warsaw launch date and can log in, with no polling before the first week', async () => {
  getQuizState.mockResolvedValueOnce({
    ...state, now: '2026-12-16T18:58:00Z', round: null, ready: false, roundEndsAt: null, roundStartsAt: null,
  });
  await render(null);
  expect(host.textContent).toContain('16 grudnia 2026');
  expect(host.textContent).toContain('20:00');
  await click('.mlpn-quiz-primary');
  expect(login).toHaveBeenCalledTimes(1);
  await tick(119999);
  expect(getQuizState).toHaveBeenCalledTimes(1);
  await tick(1);
  expect(getQuizRanking).toHaveBeenCalledWith(1, 0);
  expect(find('form')).toBeNull();
});

test('first start uses an explicit public nickname and handles conflicts without leaking account details', async () => {
  startQuiz.mockRejectedValueOnce(new Error('NICKNAME_TAKEN')).mockResolvedValue(inGame);
  await render();
  expect(find('input').value).toBe('');
  await setValue('input', user.email);
  await submit();
  expect(startQuiz).not.toHaveBeenCalled();
  await setValue('input', 'Gracz');
  await submit();
  expect(find('[role=alert]').textContent).toMatch(/zajęty/);
  await setValue('input', ' Żółty ');
  await submit();
  expect(startQuiz).toHaveBeenLastCalledWith(1, 'Żółty');
  expect(find('[role=timer]').textContent).toBe('1:00');
  expect(host.innerHTML).not.toContain(user.email);
  expect(host.innerHTML).not.toContain(user.id);
});

test('one answer request at a time, no score hints or timer reset, expiry restores the server result', async () => {
  let resolveAnswer;
  answerQuiz.mockImplementationOnce(() => new Promise(resolve => { resolveAnswer = resolve; }));
  getQuizState.mockResolvedValueOnce(inGame).mockResolvedValue(result);
  await render();
  await tick(10000);
  await act(async () => {
    Simulate.click(find('.mlpn-quiz-option'));
    Simulate.click(find('.mlpn-quiz-option'));
  });
  expect(answerQuiz).toHaveBeenCalledTimes(1);
  expect(answerQuiz).toHaveBeenCalledWith(1, 1, 0);
  expect(find('.mlpn-quiz-option').disabled).toBe(true);
  await act(async () => resolveAnswer({
    ...inGame, now: '2026-12-16T19:01:10Z', attempt: {
      ...inGame.attempt, answered: 1, question: { ...question, position: 2, question: 'Drugie pytanie' },
    },
  }));
  expect(host.textContent).toContain('Drugie pytanie');
  expect(find('[role=timer]').textContent).toBe('0:50');
  expect(find('.mlpn-quiz-result-score')).toBeNull();
  await tick(50000);
  expect(find('.mlpn-quiz-result-score').textContent).toBe('2 / 5');
  expect(host.textContent).toContain('Czas minął');
  expect(find('.mlpn-quiz-option')).toBeNull();
  expect(find('form')).toBeNull();
  expect(getQuizState).toHaveBeenCalledTimes(2);
});

test('an uncertain submission is reconciled with the server, without a second attempt', async () => {
  getQuizState.mockResolvedValueOnce({ ...inGame, now: '2026-12-16T19:01:42Z' }).mockResolvedValue(result);
  answerQuiz.mockRejectedValueOnce(new Error('private-example-error'));
  await render();
  expect(find('[role=timer]').textContent).toBe('0:18');
  await click('.mlpn-quiz-option');
  expect(host.textContent).not.toContain('private-example-error');
  await click('.weekly-retry button');
  expect(find('.mlpn-quiz-result-score').textContent).toBe('2 / 5');
  expect(answerQuiz).toHaveBeenCalledTimes(1);
  expect(startQuiz).not.toHaveBeenCalled();
});

test('a late response from a previous login cannot show their question or nickname', async () => {
  let resolveFirst;
  getQuizState.mockImplementationOnce(() => new Promise(resolve => { resolveFirst = resolve; }));
  await render();
  await render({ id: 'other' });
  await act(async () => resolveFirst(inGame));
  expect(host.textContent).not.toContain(question.question);
  expect(host.textContent).not.toContain(inGame.nickname);
  expect(find('input').value).toBe('');
});

test('an expired session offers sign-in and hides account-specific content', async () => {
  getQuizState.mockResolvedValueOnce(inGame);
  answerQuiz.mockRejectedValueOnce(new Error('NOT_AUTHENTICATED'));
  await render();
  await click('.mlpn-quiz-option');
  expect(host.textContent).not.toContain(question.question);
  expect(host.textContent).not.toContain(inGame.nickname);
  await click('.mlpn-quiz-primary');
  expect(login).toHaveBeenCalledTimes(1);
});

test('final rankings honour ties and pagination, support individual weeks and retry', async () => {
  const winners = ['Abc', 'Def'].map(nickname => ({ rank: 1, nickname, points: 90, played: 20, me: false }));
  const me = { rank: 51, nickname: 'Novak', points: 1, played: 1, me: true };
  getQuizState.mockResolvedValue({ ...state, round: null, roundEndsAt: null, now: state.endsAt });
  getQuizRanking.mockRejectedValueOnce(new Error('retry'))
    .mockResolvedValueOnce({ total: 51, rows: winners, me })
    .mockResolvedValueOnce({ total: 51, rows: [me], me })
    .mockResolvedValueOnce({ total: 0, rows: [], me: null });
  await render();
  await click('.weekly-retry button');
  expect(getQuizRanking).toHaveBeenLastCalledWith(null, 0);
  expect(find('.mlpn-quiz-winner').textContent).toContain('Abc · Def');
  expect(find('.weekly-place').textContent).toContain('51.');
  await click('[aria-label="Następna strona"]');
  expect(getQuizRanking).toHaveBeenLastCalledWith(null, 50);
  expect(find('.is-you').textContent).toContain(me.nickname);
  await setValue('select', '20');
  expect(getQuizRanking).toHaveBeenLastCalledWith(20, 0);
  expect(find('.mlpn-quiz-winner')).toBeNull();
});
