import { INSIGHT_CATALOG } from '../../src/reports/insights/catalog';
import { ruleInsights } from '../../src/reports/insights/rules';
import { AI_PAIR_CODES, type ReportInput } from '../../src/reports/report-types';
import { defaults, reportInput } from './report-fakes';

type Config = Parameters<typeof ruleInsights>[1];
const run = (input: ReportInput, config: Config = defaults) => ruleInsights(input, config);
const codes = (input: ReportInput, config: Config = defaults) => run(input, config).map((i) => i.code);
const find = (input: ReportInput, code: string) => run(input).find((i) => i.code === code);
/** The defaults with other thresholds. */
const withThresholds = (t: Partial<(typeof defaults)['reports']['insightThresholds']>): Config => ({
  reports: { ...defaults.reports, insightThresholds: { ...defaults.reports.insightThresholds, ...t } },
});

/** Spec 001 T110: rule insights at, below and above each threshold (FR-066a, research R12). */
describe('rule insights', () => {
  it('gives nothing when there is no data', () => {
    expect(run(reportInput())).toEqual([]);
    expect(run(reportInput({ scope: 'lesson', qualifiedDays: null }))).toEqual([]);
  });

  describe('accuracy compared with the period before', () => {
    const compare = (before: number | null, now: number | null) =>
      reportInput(
        { previous: { sentences: 5, avgScore: 50, avgFirstSubmitAccuracy: before, errorTotal: 1 } },
        { avgFirstSubmitAccuracy: now },
      );
    it.each([
      [0.6, 0.65, 'ACCURACY_IMPROVED'], // exactly 5 points
      [0.8, 0.85, 'ACCURACY_IMPROVED'], // 0.04999… as a floating-point number
      [0.6, 0.9, 'ACCURACY_IMPROVED'],
      [0.6, 0.6499, 'ACCURACY_STEADY'],
      [0.6, 0.6, 'ACCURACY_STEADY'],
      [0.65, 0.6001, 'ACCURACY_STEADY'],
      [0.65, 0.6, 'ACCURACY_DROPPED'],
      [0.9, 0.2, 'ACCURACY_DROPPED'],
    ])('%d → %d gives %s', (before, now, code) => {
      expect(codes(compare(before, now)).filter((c) => c.startsWith('ACCURACY'))).toEqual([code]);
    });
    it('keeps both values as percentages', () => {
      expect(find(compare(0.6667, 0.8), 'ACCURACY_IMPROVED')?.params).toEqual({ before: 66.7, now: 80 });
    });
    it('needs both values', () => {
      for (const input of [compare(null, 0.9), compare(0.9, null), reportInput({}, { avgFirstSubmitAccuracy: 0.9 })]) {
        expect(codes(input).filter((c) => c.startsWith('ACCURACY'))).toEqual([]);
      }
    });
    it('uses the configured threshold', () => {
      expect(codes(compare(0.6, 0.65), withThresholds({ accuracyDelta: 0.1 }))).toContain('ACCURACY_STEADY');
    });
  });

  describe.each([
    ['MISSES_FUNCTION_WORDS', 'missing_function_word', 20, { functionWordShare: 0.5 }],
    ['ENDING_ERRORS', 'inflection', 15, { inflectionShare: 0.5 }],
    ['WORD_BOUNDARY_ERRORS', 'word_boundary', 10, { boundaryShare: 0.5 }],
  ] as const)('%s', (code, errorType, percent, higher) => {
    const share = (count: number, total = 100) =>
      reportInput({}, { errorTotal: total, errorTypes: [{ errorType, count, share: count / total }] });
    it('needs the threshold share', () => {
      expect(codes(share(percent - 1))).not.toContain(code);
      expect(find(share(percent), code)?.params).toEqual({ count: percent, percent });
      expect(codes(share(percent + 1))).toContain(code);
      expect(codes(share(percent), withThresholds(higher))).not.toContain(code);
    });
    it('does not call a single mistake a habit', () => {
      expect(codes(share(1, 1))).not.toContain(code);
      expect(codes(share(defaults.reports.minPairCount, defaults.reports.minPairCount))).toContain(code);
    });
  });

  describe('FAST_SPEECH_HARDER', () => {
    const speech = (normal: number | null, fast: number | null) =>
      reportInput({}, { speech: { normal: { sentences: 4, accuracy: normal }, fast: { sentences: 4, accuracy: fast } } });
    it('needs the difference of the threshold', () => {
      expect(codes(speech(0.8, 0.6501))).not.toContain('FAST_SPEECH_HARDER');
      expect(find(speech(0.8, 0.65), 'FAST_SPEECH_HARDER')?.params).toEqual({ fast: 65, normal: 80, rate: 3 });
      expect(codes(speech(0.8, 0.3))).toContain('FAST_SPEECH_HARDER');
      expect(codes(speech(0.3, 0.8))).not.toContain('FAST_SPEECH_HARDER');
    });
    it('needs at least 3 sentences of each kind', () => {
      const counts = (normal: number, fast: number) =>
        reportInput({}, { speech: { normal: { sentences: normal, accuracy: 0.9 }, fast: { sentences: fast, accuracy: 0.1 } } });
      expect(codes(counts(3, 3))).toContain('FAST_SPEECH_HARDER');
      expect(codes(counts(2, 9))).not.toContain('FAST_SPEECH_HARDER');
      expect(codes(counts(9, 2))).not.toContain('FAST_SPEECH_HARDER');
    });
    it('needs both kinds of sentences', () => {
      expect(codes(speech(0.8, null))).not.toContain('FAST_SPEECH_HARDER');
      expect(codes(speech(null, 0))).not.toContain('FAST_SPEECH_HARDER');
    });
  });

  it('rounds a share like the statistics page', () => {
    const input = reportInput({}, { errorTotal: 1999, errorTypes: [{ errorType: 'inflection', count: 1000, share: 0.5005 }] });
    expect(find(input, 'ENDING_ERRORS')?.params).toEqual({ count: 1000, percent: 50.1 });
  });

  it('PRACTICE_SENTENCES counts the hard sentences', () => {
    expect(codes(reportInput())).not.toContain('PRACTICE_SENTENCES');
    expect(find(reportInput({ hardestSegmentIds: ['a'] }), 'PRACTICE_SENTENCES')?.params).toEqual({ count: 1 });
  });

  describe('CONSISTENT_STUDY', () => {
    it('needs 5 study days in a week', () => {
      expect(codes(reportInput({ qualifiedDays: 4 }))).not.toContain('CONSISTENT_STUDY');
      expect(find(reportInput({ qualifiedDays: 5 }), 'CONSISTENT_STUDY')?.params).toEqual({ count: 5 });
      expect(codes(reportInput({ qualifiedDays: 7 }))).toContain('CONSISTENT_STUDY');
    });
    it('needs the same rate in a month (31 days: 23)', () => {
      const month = (qualifiedDays: number) =>
        reportInput({ scope: 'month', periodStart: '2026-12-01', periodEnd: '2026-12-31', qualifiedDays });
      expect(codes(month(22))).not.toContain('CONSISTENT_STUDY');
      expect(codes(month(23))).toContain('CONSISTENT_STUDY');
    });
    it('is never given for a lesson', () => {
      expect(codes(reportInput({ scope: 'lesson', qualifiedDays: null }))).not.toContain('CONSISTENT_STUDY');
    });
  });

  describe('added codes', () => {
    const pair = (ref: number) => ({ ref, expected: `w${ref}`, typed: `x${ref}`, errorType: 'spelling' as const, count: 2 });
    it('REPEATED_MISTAKES names how many of the repeated pairs are shown', () => {
      expect(find(reportInput({ errorPairs: [pair(1)] }), 'REPEATED_MISTAKES')?.params).toEqual({ shown: 1 });
      expect(find(reportInput({ errorPairs: [1, 2, 3, 4, 5, 6].map(pair) }), 'REPEATED_MISTAKES')?.params).toEqual({ shown: 5 });
    });
    it('NO_REPEATED_MISTAKES needs a checked sentence and no repeated pair', () => {
      expect(find(reportInput({}, { avgFirstSubmitAccuracy: 0.7 }), 'NO_REPEATED_MISTAKES')?.params).toEqual({ count: 2 });
      expect(codes(reportInput({ errorPairs: [pair(1)] }, { avgFirstSubmitAccuracy: 0.7 }))).not.toContain('NO_REPEATED_MISTAKES');
      expect(codes(reportInput())).not.toContain('NO_REPEATED_MISTAKES');
      // practice from before word errors were stored
      expect(codes(reportInput({}, { avgFirstSubmitAccuracy: 0.7, unclassified: 1 }))).not.toContain('NO_REPEATED_MISTAKES');
    });
    it('SENTENCES_COMPLETED needs a completed sentence and a score', () => {
      expect(find(reportInput({}, { completed: 1, avgScore: 84.5 }), 'SENTENCES_COMPLETED')?.params).toEqual({ count: 1, score: 84.5 });
      expect(codes(reportInput({}, { completed: 0, avgScore: 0 }))).not.toContain('SENTENCES_COMPLETED');
    });
  });

  it('fills every section of a normal report and gives only catalogue codes with their params', () => {
    const list = run(
      reportInput(
        {
          previous: { sentences: 5, avgScore: 50, avgFirstSubmitAccuracy: 0.5, errorTotal: 1 },
          errorPairs: [{ ref: 1, expected: 'there', typed: 'their', errorType: 'spelling', count: 5 }],
          hardestSegmentIds: ['a'],
        },
        { completed: 9, avgScore: 70, avgFirstSubmitAccuracy: 0.6 },
      ),
    );
    expect([...new Set(list.map((i) => INSIGHT_CATALOG[i.code as keyof typeof INSIGHT_CATALOG].section))]).toEqual([
      'strengths',
      'mistakes',
      'comparison',
      'recommendations',
    ]);
    for (const { code, params } of list) {
      const entry = INSIGHT_CATALOG[code as keyof typeof INSIGHT_CATALOG];
      expect(entry.source).toBe('rule');
      expect(Object.keys(params).sort()).toEqual([...entry.params].sort());
    }
  });

  it('the catalogue has the AI codes', () => {
    const ai = Object.entries(INSIGHT_CATALOG).filter(([, e]) => e.source === 'ai').map(([code]) => code);
    expect(ai).toEqual([...AI_PAIR_CODES, 'SUGGEST_VIDEO_TYPE']);
  });
});
