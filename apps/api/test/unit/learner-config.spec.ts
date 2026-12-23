import { SERVER_DEFAULTS } from '../../src/common/config/config';
import { effectiveLearnerConfig } from '../../src/common/config/learner-config';

describe('effectiveLearnerConfig (data-model.md §7, Principle VII)', () => {
  const defaults = {
    // #20261223-102117: default 2 / 2 / 2 / 2 (was 5 / 3 / 3 / 3)
    hint: { replaysPerLevel: [2, 2, 2, 2] },
    score: { replayPenalty: 3, revealPenalty: 10, min: 10 },
    nearMiss: { minWordLen: 3, shortWordMaxLen: 5, shortMaxDistance: 1, longMaxDistance: 2 },
    player: { padMs: 200, minRangeS: 0.5 },
  };

  it('returns the defaults for empty or missing settings', () => {
    expect(effectiveLearnerConfig({}, SERVER_DEFAULTS)).toEqual(defaults);
    expect(effectiveLearnerConfig(null, SERVER_DEFAULTS)).toEqual(defaults);
    expect(effectiveLearnerConfig({ locale: 'en' }, SERVER_DEFAULTS)).toEqual(defaults);
  });

  it('merges valid learner overrides key by key', () => {
    const c = effectiveLearnerConfig(
      { hint: { replaysPerLevel: [3, 3, 3, 3] }, score: { replayPenalty: 5 }, player: { padMs: 150 } },
      SERVER_DEFAULTS,
    );
    expect(c.hint.replaysPerLevel).toEqual([3, 3, 3, 3]);
    expect(c.score).toEqual({ replayPenalty: 5, revealPenalty: 10, min: 10 });
    expect(c.player).toEqual({ padMs: 150, minRangeS: 0.5 });
  });

  it('ignores invalid values and unknown keys', () => {
    const c = effectiveLearnerConfig(
      {
        hint: { replaysPerLevel: [1, 2, 3] },
        score: { replayPenalty: -1, min: 'x', extra: 1 },
        nearMiss: { shortMaxDistance: 1.5 },
        player: { padMs: null },
      },
      SERVER_DEFAULTS,
    );
    expect(c).toEqual(defaults);
  });

  it('does not share arrays with the defaults', () => {
    const c = effectiveLearnerConfig({}, SERVER_DEFAULTS);
    c.hint.replaysPerLevel[0] = 99;
    expect(effectiveLearnerConfig({}, SERVER_DEFAULTS).hint.replaysPerLevel[0]).toBe(2);
  });
});
