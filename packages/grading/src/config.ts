// Learning-logic defaults (data-model.md §7, Principle VII). Callers merge user settings on top.

export interface GradingConfig {
  hint: {
    /**
     * Replays (and, separately, wrong checks) needed for each next level; cumulative thresholds
     * 2/4/6/8 with the default (#20261223-102117; was 5/8/11/14).
     */
    replaysPerLevel: [number, number, number, number];
  };
  score: { replayPenalty: number; revealPenalty: number; min: number };
  nearMiss: {
    /** Shorter expected words are never near-misses: "in" for "on" is another word, not a typo. */
    minWordLen: number;
    shortWordMaxLen: number;
    shortMaxDistance: number;
    longMaxDistance: number;
  };
}

export const defaultGradingConfig: GradingConfig = Object.freeze({
  hint: { replaysPerLevel: [2, 2, 2, 2] },
  score: { replayPenalty: 3, revealPenalty: 10, min: 10 },
  nearMiss: { minWordLen: 3, shortWordMaxLen: 5, shortMaxDistance: 1, longMaxDistance: 2 },
}) as GradingConfig;

export type DeepPartial<T> = { [K in keyof T]?: T[K] extends readonly unknown[] ? T[K] : DeepPartial<T[K]> };

/** Returns a new config with `overrides` (e.g. from `users.settings`) merged over `base`. */
export function mergeGradingConfig(
  overrides: DeepPartial<GradingConfig> | undefined,
  base: GradingConfig = defaultGradingConfig,
): GradingConfig {
  return {
    hint: { ...base.hint, ...overrides?.hint } as GradingConfig['hint'],
    score: { ...base.score, ...overrides?.score },
    nearMiss: { ...base.nearMiss, ...overrides?.nearMiss },
  };
}
