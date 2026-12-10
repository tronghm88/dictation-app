import { describe, expect, it } from 'vitest';
import { defaultGradingConfig, mergeGradingConfig } from '../src';

describe('GradingConfig', () => {
  it('has the documented defaults (data-model.md §7)', () => {
    expect(defaultGradingConfig.hint.replaysPerLevel).toEqual([5, 3, 3, 3]);
    expect(defaultGradingConfig.score).toEqual({ replayPenalty: 3, revealPenalty: 10, min: 10 });
    expect(defaultGradingConfig.nearMiss).toEqual({
      minWordLen: 3,
      shortWordMaxLen: 5,
      shortMaxDistance: 1,
      longMaxDistance: 2,
    });
  });

  it('merges user overrides without changing the defaults', () => {
    const merged = mergeGradingConfig({ score: { replayPenalty: 5 }, hint: { replaysPerLevel: [2, 2, 2, 2] } });
    expect(merged.score).toEqual({ replayPenalty: 5, revealPenalty: 10, min: 10 });
    expect(merged.hint.replaysPerLevel).toEqual([2, 2, 2, 2]);
    expect(defaultGradingConfig.score.replayPenalty).toBe(3);
  });
});
