import { describe, expect, it } from 'vitest';
import { defaultGradingConfig, mergeGradingConfig, sentenceScore } from '../src';

const completed = (replays: number, revealedWords = 0) =>
  sentenceScore({ outcome: 'completed', replays, revealedWords }, defaultGradingConfig);

describe('sentenceScore (H-11, FR-047)', () => {
  it('gives 100 for a completed sentence with no replays and no reveals', () => {
    expect(completed(0)).toBe(100);
  });

  it('takes 3 points per replay and 10 per revealed word', () => {
    expect(completed(1)).toBe(97);
    expect(completed(9, 1)).toBe(100 - 27 - 10);
    expect(completed(0, 3)).toBe(70);
  });

  it('never goes below the floor of 10 for a completed sentence', () => {
    expect(completed(30)).toBe(10);
    expect(completed(0, 9)).toBe(10);
    expect(completed(100, 100)).toBe(10);
    // exactly at the floor
    expect(completed(0, 9)).toBe(10);
    expect(completed(30, 0)).toBe(10);
  });

  it.each(['skipped', 'revealed'] as const)('gives 0 for %s, whatever the counts', (outcome) => {
    expect(sentenceScore({ outcome, replays: 0, revealedWords: 0 }, defaultGradingConfig)).toBe(0);
    expect(sentenceScore({ outcome, replays: 50, revealedWords: 5 }, defaultGradingConfig)).toBe(0);
  });

  it('uses the weights and floor from the config', () => {
    const config = mergeGradingConfig({ score: { replayPenalty: 5, revealPenalty: 20, min: 25 } });
    expect(sentenceScore({ outcome: 'completed', replays: 2, revealedWords: 1 }, config)).toBe(70);
    expect(sentenceScore({ outcome: 'completed', replays: 20, revealedWords: 0 }, config)).toBe(25);
  });

  it('rounds to a whole number when the weights are not whole numbers', () => {
    const config = mergeGradingConfig({ score: { replayPenalty: 2.5 } });
    expect(sentenceScore({ outcome: 'completed', replays: 3, revealedWords: 0 }, config)).toBe(93);
  });

  it('rejects negative or non-integer counts', () => {
    expect(() => completed(-1)).toThrow(RangeError);
    expect(() => completed(0, -1)).toThrow(RangeError);
    expect(() => completed(1.5)).toThrow(RangeError);
    expect(() => completed(Number.NaN)).toThrow(RangeError);
  });
});
