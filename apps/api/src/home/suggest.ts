/**
 * What the home page suggests (spec 010 FR-007, FR-008, FR-013; data-model "Lesson facts and
 * suggestion rules"), as pure functions. Fixed rules, no AI.
 */
export type DictationState = 'not_started' | 'started' | 'done';
export type QuizState = 'none' | 'not_started' | 'open' | 'submitted';
export type Exercise = 'quiz' | 'dictation';

export interface LessonFacts {
  videoId: string;
  /** Last work on each exercise; a lesson with neither was never worked on. */
  lastDictationAt: Date | null;
  lastQuizAt: Date | null;
  dictation: DictationState;
  dictationDone: number;
  dictationTotal: number;
  quiz: QuizState;
  quizDone: number;
  quizTotal: number;
}

export interface Suggestion {
  videoId: string;
  exercise: Exercise;
  done: number;
  total: number;
}

export interface Suggestions {
  main: Suggestion | null;
  /** One more exercise of another recent lesson; never on a phone. */
  more: Suggestion | null;
  /** Phone only: the lesson whose dictation waits, a started one before one not started. */
  waitingDictationId: string | null;
}

const time = (d: Date | null) => d?.getTime() ?? 0;
const lastWork = (f: LessonFacts) => Math.max(time(f.lastDictationAt), time(f.lastQuizAt));
const openDictation = (f: LessonFacts) => f.dictation !== 'done' && f.dictationTotal > 0;
const openQuiz = (f: LessonFacts) => f.quiz === 'not_started' || f.quiz === 'open';

/** The unfinished exercise to offer on a lesson, or null: the started one, else quiz then dictation. */
function exerciseOf(f: LessonFacts, dictation: boolean): Exercise | null {
  const d = dictation && openDictation(f);
  const q = openQuiz(f);
  if (d && q) {
    const startedDictation = f.dictation === 'started';
    if (startedDictation && f.quiz === 'open') return time(f.lastDictationAt) > time(f.lastQuizAt) ? 'dictation' : 'quiz';
    return startedDictation ? 'dictation' : 'quiz';
  }
  return d ? 'dictation' : q ? 'quiz' : null;
}

const toSuggestion = (f: LessonFacts, exercise: Exercise): Suggestion =>
  exercise === 'dictation'
    ? { videoId: f.videoId, exercise, done: f.dictationDone, total: f.dictationTotal }
    : { videoId: f.videoId, exercise, done: f.quizDone, total: f.quizTotal };

export function pickSuggestions(facts: readonly LessonFacts[], { dictation }: { dictation: boolean }): Suggestions {
  const worked = facts
    .filter((f) => lastWork(f) > 0)
    .sort((a, b) => lastWork(b) - lastWork(a) || a.videoId.localeCompare(b.videoId));
  const offers = worked.flatMap((f) => {
    const exercise = exerciseOf(f, dictation);
    return exercise ? [toSuggestion(f, exercise)] : [];
  });
  const waiting = worked.filter(openDictation);
  return {
    main: offers[0] ?? null,
    more: dictation ? (offers[1] ?? null) : null,
    waitingDictationId: dictation ? null : ((waiting.find((f) => f.dictation === 'started') ?? waiting[0])?.videoId ?? null),
  };
}
