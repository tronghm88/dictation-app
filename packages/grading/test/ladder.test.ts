import { describe, expect, it } from 'vitest';
import { defaultGradingConfig, hintLevelForReplays, mergeGradingConfig } from '../src';

describe('hintLevelForReplays (H-01, H-02)', () => {
  it.each([
    [0, 0],
    [4, 0],
    [5, 1],
    [7, 1],
    [8, 2],
    [10, 2],
    [11, 3],
    [13, 3],
    [14, 4],
    [15, 4],
    [100, 4],
  ])('with [5,3,3,3], %d replays give level %d', (replays, level) => {
    expect(hintLevelForReplays(replays, defaultGradingConfig)).toBe(level);
  });

  it('maps the test thresholds 5 / 8 / 11 / 14 to levels 1 / 2 / 3 / 4', () => {
    expect([5, 8, 11, 14].map((r) => hintLevelForReplays(r, defaultGradingConfig))).toEqual([1, 2, 3, 4]);
    expect([4, 7, 10, 13].map((r) => hintLevelForReplays(r, defaultGradingConfig))).toEqual([0, 1, 2, 3]);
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
