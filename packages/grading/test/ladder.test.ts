import { describe, expect, it } from 'vitest';
import { defaultGradingConfig, hintLevelForReplays, mergeGradingConfig } from '../src';

describe('hintLevelForReplays (H-01, H-02)', () => {
  it.each([
    [0, 0],
    [1, 0],
    [2, 1],
    [3, 1],
    [4, 2],
    [5, 2],
    [6, 3],
    [7, 3],
    [8, 4],
    [9, 4],
    [100, 4],
  ])('with [2,2,2,2], %d replays give level %d', (replays, level) => {
    expect(hintLevelForReplays(replays, defaultGradingConfig)).toBe(level);
  });

  it('maps the default thresholds 2 / 4 / 6 / 8 to levels 1 / 2 / 3 / 4 (#20261223-102117)', () => {
    expect(defaultGradingConfig.hint.replaysPerLevel).toEqual([2, 2, 2, 2]);
    expect([2, 4, 6, 8].map((r) => hintLevelForReplays(r, defaultGradingConfig))).toEqual([1, 2, 3, 4]);
    expect([1, 3, 5, 7].map((r) => hintLevelForReplays(r, defaultGradingConfig))).toEqual([0, 1, 2, 3]);
  });

  it('uses the replays per level from the config', () => {
    const config = mergeGradingConfig({ hint: { replaysPerLevel: [2, 1, 4, 1] } });
    // cumulative thresholds 2 / 3 / 7 / 8
    expect([0, 1, 2, 3, 6, 7, 8, 9].map((r) => hintLevelForReplays(r, config))).toEqual([0, 0, 1, 2, 2, 3, 4, 4]);
  });

  it('opens several levels at once when a step is 0', () => {
    const config = mergeGradingConfig({ hint: { replaysPerLevel: [0, 0, 3, 3] } });
    expect(hintLevelForReplays(0, config)).toBe(2);
    expect(hintLevelForReplays(3, config)).toBe(3);
  });

  it('rejects negative or non-integer replay counts', () => {
    expect(() => hintLevelForReplays(-1, defaultGradingConfig)).toThrow(RangeError);
    expect(() => hintLevelForReplays(2.5, defaultGradingConfig)).toThrow(RangeError);
    expect(() => hintLevelForReplays(Number.NaN, defaultGradingConfig)).toThrow(RangeError);
  });
});
