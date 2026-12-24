/**
 * The two scores of a quiz try (spec 007 research R4, data-model §5, FR-026). Computed by code on
 * read and never stored, so an accepted report changes past scores without touching learners' rows.
 */

/** Chosen option by question id; a blank question is absent. */
export type QuizAnswers = Record<string, number>;

export interface ScoredQuestion {
  id: string;
  answerIdx: number;
  /** Removed by a moderator or admin: not counted (FR-041). */
  removed: boolean;
}

export interface Scores {
  /** 0–100 from the answers fixed after listen 1; null when no question is counted. */
  firstScore: number | null;
  /** 0–100 from the answers at submit. */
  finalScore: number | null;
  /** Counted questions. */
  total: number;
}

/** `questions` are those of the try. A blank counts as wrong. */
export function scoreTry(
  questions: readonly ScoredQuestion[],
  firstAnswers: QuizAnswers,
  finalAnswers: QuizAnswers,
): Scores {
  const counted = questions.filter((q) => !q.removed);
  const total = counted.length;
  const score = (answers: QuizAnswers) =>
    total === 0 ? null : Math.round((100 * counted.filter((q) => answers[q.id] === q.answerIdx).length) / total);
  return { firstScore: score(firstAnswers), finalScore: score(finalAnswers), total };
}
