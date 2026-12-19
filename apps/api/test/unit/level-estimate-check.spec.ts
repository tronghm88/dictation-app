import {
  checkLevelEstimate,
  computeLevelMetrics,
  levelEstimateSummary,
  occursIn,
  roundHalfEven,
  splitLevelEstimate,
} from '../../src/ingest/level-estimate-check';

/** Spec 004 T078: the api re-check of the worker's level estimate (research R12, Principle II). */
const valid = {
  level: 'B1',
  confidence: 'medium',
  reasons: ['Tốc độ nói vừa phải.'],
  hardWords: ['call into question'],
  metrics: { wpm: 150, meanWords: 10.5, unclearShare: 0.1, words: 400 },
  promptVersion: 'level-v1',
  model: 'm',
};

describe('level estimate check', () => {
  it('hard words: case-insensitive, whole words, any whitespace (same rule as the worker)', () => {
    const text = "They call into   question the plan. It's state-of-the-art work_flow.";
    expect(occursIn('Call Into Question', text)).toBe(true);
    expect(occursIn('call into question', text)).toBe(true);
    expect(occursIn('state-of-the-art', text)).toBe(true);
    expect(occursIn('all into', text)).toBe(false); // part of "call"
    expect(occursIn('work', text)).toBe(false); // \w includes "_"
    expect(occursIn('s', text)).toBe(false); // "It's": the apostrophe counts as part of the word
    expect(occursIn('   ', text)).toBe(false);
    expect(occursIn('plan.', text)).toBe(true); // regex characters are escaped
    expect(occursIn('pla.', text)).toBe(false);
  });

  it('keeps a valid estimate and drops any invalid one', () => {
    const sentences = ['Critics call into question', 'the whole plan.'];
    expect(checkLevelEstimate(valid, sentences)).toEqual(valid);
    // sentences are joined with single spaces: a phrase across two sentences is found
    expect(checkLevelEstimate({ ...valid, hardWords: ['question the whole'] }, sentences)).not.toBeNull();
    // FR-040: a hard word not in the text is removed; the estimate is kept
    expect(checkLevelEstimate({ ...valid, hardWords: ['spaceship', 'call into question'] }, sentences)).toEqual({
      ...valid,
      hardWords: ['call into question'],
    });
    expect(checkLevelEstimate({ ...valid, hardWords: ['spaceship'] }, sentences)?.hardWords).toEqual([]);
    expect(checkLevelEstimate({ ...valid, level: 'D1' }, sentences)).toBeNull();
    expect(checkLevelEstimate({ ...valid, confidence: 'sure' }, sentences)).toBeNull();
    expect(checkLevelEstimate({ ...valid, reasons: [] }, sentences)).toBeNull();
    expect(checkLevelEstimate({ ...valid, reasons: ['x'.repeat(201)] }, sentences)).toBeNull();
    expect(checkLevelEstimate({ ...valid, metrics: { ...valid.metrics, unclearShare: 2 } }, sentences)).toBeNull();
    expect(checkLevelEstimate({ ...valid, extra: true }, sentences)).toBeNull();
    expect(checkLevelEstimate(undefined, sentences)).toBeNull();
    expect(checkLevelEstimate('B1', sentences)).toBeNull();
  });

  it('splits levelEstimate off a body without changing it', () => {
    const body = { a: 1, levelEstimate: valid };
    expect(splitLevelEstimate(body)).toEqual({ rest: { a: 1 }, levelEstimate: valid });
    expect(body).toHaveProperty('levelEstimate');
    expect(splitLevelEstimate({ a: 1 })).toEqual({ rest: { a: 1 }, levelEstimate: undefined });
    expect(splitLevelEstimate(null)).toEqual({ rest: null, levelEstimate: undefined });
  });

  it('metrics use the worker formulas (level_metrics.py)', () => {
    const words = [
      { start: 1, end: 1.5 },
      { start: 1.6, end: 2 },
      { start: 5, end: 5.5 },
      { start: 5.6, end: 6 },
      { start: 6.1, end: 7 },
    ];
    const sentences = [
      { wordFrom: 0, wordTo: 1, lowConfidenceWordIdx: [] },
      { wordFrom: 2, wordTo: 4, lowConfidenceWordIdx: [1] },
    ];
    // 5 words in 6 s → 50 wpm; (2 + 3) / 2 = 2.5 words per sentence; 1 of 2 sentences unclear
    expect(computeLevelMetrics(sentences, words)).toEqual({ wpm: 50, meanWords: 2.5, unclearShare: 0.5, words: 5 });
    expect(computeLevelMetrics([], [])).toEqual({ wpm: 0, meanWords: 0, unclearShare: 0, words: 0 });
    expect(computeLevelMetrics(sentences, [{ start: 2, end: 2 }])).toMatchObject({ wpm: 0, words: 1 });
    // a sentence written by the lesson editor counts its own words (spec 005 R4): (2 + 4) / 2 = 3
    const edited = [sentences[0]!, { ...sentences[1]!, wordCount: 4 }];
    expect(computeLevelMetrics(edited, words)).toMatchObject({ meanWords: 3, words: 5 });
  });

  it('rounds like Python round(): exact halves to the even neighbour', () => {
    expect(roundHalfEven(1 / 8, 3)).toBe(0.125);
    expect(roundHalfEven(0.125, 2)).toBe(0.12);
    expect(roundHalfEven(0.375, 2)).toBe(0.38);
    expect(roundHalfEven(2.5, 0)).toBe(2);
    expect(roundHalfEven(3.5, 0)).toBe(4);
    expect(roundHalfEven(12.34, 1)).toBe(12.3);
    expect(roundHalfEven(12.36, 1)).toBe(12.4);
  });

  it('the learner summary has no audit fields; unreadable stored data → null', () => {
    expect(levelEstimateSummary({ ...valid, createdAt: '2026-12-13T00:00:00Z' })).toEqual({
      level: 'B1',
      confidence: 'medium',
      reasons: ['Tốc độ nói vừa phải.'],
      hardWords: ['call into question'],
    });
    expect(levelEstimateSummary(null)).toBeNull();
    expect(levelEstimateSummary({ level: 'Z9' })).toBeNull();
    expect(levelEstimateSummary([1, 2])).toBeNull();
  });
});
