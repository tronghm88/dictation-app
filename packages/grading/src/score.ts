// Sentence score (H-11, FR-047). Weights and floor come from GradingConfig (Principle VII).
import type { GradingConfig } from './config';

/** Score of a sentence completed with no replays and no revealed words. */
export const MAX_SENTENCE_SCORE = 100;

export interface SentenceOutcome {
  outcome: 'completed' | 'skipped' | 'revealed';
  replays: number;
  revealedWords: number;
}

function assertCount(name: string, value: number): void {
  if (!Number.isInteger(value) || value < 0) {
    throw new RangeError(`${name} must be a whole number ≥ 0, got ${value}`);
  }
}

/**
 * `max(min, 100 − replayPenalty × replays − revealPenalty × revealedWords)`, rounded to a whole
 * number; 0 when the sentence was skipped or fully revealed ("show full sentence").
 */
export function sentenceScore(a: SentenceOutcome, config: GradingConfig): number {
  assertCount('replays', a.replays);
  assertCount('revealedWords', a.revealedWords);
  if (a.outcome !== 'completed') return 0;
  const { replayPenalty, revealPenalty, min } = config.score;
  const raw = MAX_SENTENCE_SCORE - replayPenalty * a.replays - revealPenalty * a.revealedWords;
  return Math.round(Math.max(min, raw));
}
