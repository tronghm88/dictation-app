// Hint ladder (H-01, H-02; contracts/grading-lib.md). Thresholds come from GradingConfig (Principle VII).
import type { GradingConfig } from './config';

export type HintLevel = 0 | 1 | 2 | 3 | 4;

/**
 * Hint level unlocked by the number of replays of the current sentence (the first play does not
 * count, H-01). `replaysPerLevel` holds the replays needed for each next level, so with
 * `[5, 3, 3, 3]` the cumulative thresholds are 5 / 8 / 11 / 14: 0–4 → 0, 5–7 → 1, 8–10 → 2,
 * 11–13 → 3, ≥ 14 → 4.
 */
export function hintLevelForReplays(replays: number, config: GradingConfig): HintLevel {
  if (!Number.isInteger(replays) || replays < 0) {
    throw new RangeError(`replays must be a whole number ≥ 0, got ${replays}`);
  }
  let level = 0;
  let threshold = 0;
  for (const step of config.hint.replaysPerLevel) {
    threshold += step;
    if (replays < threshold) break;
    level++;
  }
  return level as HintLevel;
}
