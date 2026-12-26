import { type LessonFacts, pickSuggestions } from '../../src/home/suggest';

/** Spec 010 T008: what the home page suggests (FR-007, FR-008, FR-013). */
const at = (day: number) => new Date(`2026-12-${String(day).padStart(2, '0')}T00:00:00Z`);

const lesson = (videoId: string, change: Partial<LessonFacts> = {}): LessonFacts => ({
  videoId,
  lastDictationAt: null,
  lastQuizAt: null,
  dictation: 'not_started',
  dictationDone: 0,
  dictationTotal: 10,
  quiz: 'none',
  quizDone: 0,
  quizTotal: 0,
  ...change,
});
const dictating = (videoId: string, day: number, change: Partial<LessonFacts> = {}) =>
  lesson(videoId, { lastDictationAt: at(day), dictation: 'started', dictationDone: 4, ...change });

const computer = { dictation: true };
const phone = { dictation: false };

describe('pickSuggestions', () => {
  it('takes the lesson worked on most recently that has an unfinished exercise', () => {
    const facts = [dictating('old', 1), dictating('new', 5), lesson('done', { lastDictationAt: at(9), dictation: 'done' })];
    expect(pickSuggestions(facts, computer).main).toEqual({ videoId: 'new', exercise: 'dictation', done: 4, total: 10 });
  });

  it('never suggests a lesson without work on it, and has no main task when everything is finished', () => {
    const facts = [lesson('untouched', { quiz: 'not_started' }), lesson('done', { lastDictationAt: at(2), dictation: 'done' })];
    expect(pickSuggestions(facts, computer)).toEqual({ main: null, more: null, waitingDictationId: null });
  });

  it('offers the exercise the learner started', () => {
    const facts = [dictating('a', 3, { quiz: 'not_started' })];
    expect(pickSuggestions(facts, computer).main?.exercise).toBe('dictation');
  });

  it('offers the one used last when both are started', () => {
    const both = dictating('a', 3, { lastQuizAt: at(4), quiz: 'open', quizDone: 2, quizTotal: 5 });
    expect(pickSuggestions([both], computer).main).toEqual({ videoId: 'a', exercise: 'quiz', done: 2, total: 5 });
    expect(pickSuggestions([{ ...both, lastDictationAt: at(5) }], computer).main?.exercise).toBe('dictation');
  });

  it('offers the quiz before dictation when neither is started', () => {
    // worked on the quiz before (its try was on a replaced quiz), a new one can be started
    const facts = [lesson('a', { lastQuizAt: at(2), quiz: 'not_started' })];
    expect(pickSuggestions(facts, computer).main?.exercise).toBe('quiz');
  });

  it('goes to dictation when there is no quiz or it is submitted', () => {
    const facts = [lesson('a', { lastQuizAt: at(2), quiz: 'submitted' })];
    expect(pickSuggestions(facts, computer).main).toEqual({ videoId: 'a', exercise: 'dictation', done: 0, total: 10 });
    expect(pickSuggestions([dictating('b', 2)], computer).main?.exercise).toBe('dictation');
  });

  it('treats a restarted lesson as unfinished', () => {
    const restarted = lesson('a', { lastDictationAt: at(6), dictation: 'started', dictationDone: 0 });
    expect(pickSuggestions([restarted], computer).main).toMatchObject({ videoId: 'a', done: 0 });
  });

  it('ignores dictation of a lesson without sentences', () => {
    expect(pickSuggestions([dictating('a', 3, { dictationTotal: 0 })], computer).main).toBeNull();
  });

  it('offers one more exercise of another recent lesson, on a computer only', () => {
    const facts = [dictating('second', 3), dictating('first', 5), dictating('third', 1)];
    expect(pickSuggestions(facts, computer).more).toEqual({ videoId: 'second', exercise: 'dictation', done: 4, total: 10 });
    expect(pickSuggestions(facts.slice(0, 1), computer).more).toBeNull();
    const quizzes = [1, 2].map((day) => lesson(`q${day}`, { lastQuizAt: at(day), quiz: 'open' }));
    expect(pickSuggestions(quizzes, phone)).toMatchObject({ main: { videoId: 'q2' }, more: null });
  });

  it('on a phone offers only the quiz and names the dictation that waits', () => {
    const facts = [dictating('dictation-only', 8), lesson('quiz', { lastQuizAt: at(2), quiz: 'open', quizTotal: 5 })];
    const got = pickSuggestions(facts, phone);
    expect(got.main).toEqual({ videoId: 'quiz', exercise: 'quiz', done: 0, total: 5 });
    expect(got.waitingDictationId).toBe('dictation-only');
    expect(pickSuggestions(facts, computer).waitingDictationId).toBeNull();
  });

  it('names a started dictation before one that was never started', () => {
    const facts = [lesson('quiz-only', { lastQuizAt: at(9), quiz: 'submitted' }), dictating('started', 2)];
    expect(pickSuggestions(facts, phone).waitingDictationId).toBe('started');
    expect(pickSuggestions(facts.slice(0, 1), phone).waitingDictationId).toBe('quiz-only');
  });
});
