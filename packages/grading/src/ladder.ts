// Hint ladder (H-01, H-02; contracts/grading-lib.md). Thresholds come from GradingConfig (Principle VII).
import type { GradingConfig } from './config';

export type HintLevel = 0 | 1 | 2 | 3 | 4;

/**
 * Hint level unlocked by a count of the current sentence: its replays (the first play does not
 * count, H-01) or, separately, its wrong checks (#20261223-102117). `replaysPerLevel` holds the
 * count needed for each next level, so with the default `[2, 2, 2, 2]` the cumulative thresholds
 * are 2 / 4 / 6 / 8: 0–1 → 0, 2–3 → 1, 4–5 → 2, 6–7 → 3, ≥ 8 → 4.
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
