import en from '../../src/reports/i18n/en.json';
import vi from '../../src/reports/i18n/vi.json';
import { INSIGHT_CATALOG, type InsightCode } from '../../src/reports/insights/catalog';
import { renderInsights, type StoredReport } from '../../src/reports/render';
import { type Locale, localeOf } from '../../src/settings/locale';
import { AI_VIDEO_TYPES, type AiInsight, type RuleInsight } from '../../src/reports/report-types';
import { reportInput } from './report-fakes';

const files = { vi, en };
const pairs = [
  { ref: 1, expected: 'there', typed: 'their', errorType: 'spelling' as const, count: 5 },
  { ref: 2, expected: 'going to', typed: 'gonna', errorType: 'wrong_word' as const, count: 1 },
  { ref: 3, expected: 'x{count}', typed: '$&', errorType: 'wrong_word' as const, count: 2 },
];
const report = (ruleInsights: RuleInsight[], aiInsights: AiInsight[] | null = null, scope: 'lesson' | 'week' | 'month' = 'week'): StoredReport => ({
  input: reportInput({ errorPairs: pairs, scope }),
  ruleInsights,
  aiInsights,
});
const texts = (r: StoredReport, locale: Locale) => renderInsights(r, locale).map((i) => i.text);
const rule = (code: InsightCode, params: RuleInsight['params'], locale: Locale, scope?: 'lesson' | 'week' | 'month') =>
  texts(report([{ code, params }], null, scope), locale)[0];

/** Spec 001 T112: the text of a report comes from templates and stored values only (FR-066c). */
describe('report rendering', () => {
  describe.each(['vi', 'en'] as const)('templates in %s', (locale) => {
    it('has a template for every catalogue code and no other', () => {
      expect(Object.keys(files[locale].insights).sort()).toEqual(Object.keys(INSIGHT_CATALOG).sort());
      expect(Object.keys(files[locale].videoTypes).sort()).toEqual([...AI_VIDEO_TYPES].sort());
    });
    it.each(Object.entries(INSIGHT_CATALOG))('%s uses only values it has', (code, entry) => {
      const allowed =
        entry.source === 'rule' ? [...entry.params, 'previous', ...(code === 'REPEATED_MISTAKES' ? ['pairs'] : [])] : ['pairs', 'value'];
      const template = files[locale].insights[code as InsightCode];
      for (const text of typeof template === 'string' ? [template] : Object.values(template)) {
        for (const [, name] of text.matchAll(/\{(\w+)\}/g)) expect(allowed).toContain(name);
        // a digit in a template would be a number that does not come from the report (the score scale is fixed)
        expect(text.replace('/100', '')).not.toMatch(/\d/);
      }
    });
  });

  it('shows the repeated pairs with their counts from the input', () => {
    expect(rule('REPEATED_MISTAKES', { shown: 2 }, 'vi')).toContain('there → their (5 lần), going to → gonna (1 lần)');
    expect(rule('REPEATED_MISTAKES', { shown: 2 }, 'en')).toContain('there → their (5 times), going to → gonna (1 time)');
    expect(rule('REPEATED_MISTAKES', { shown: 2 }, 'en')).not.toContain('$&');
  });

  it('puts typed words in as they are', () => {
    expect(rule('REPEATED_MISTAKES', { shown: 3 }, 'en')).toContain('x{count} → $& (2 times)');
  });

  it('writes numbers the way of the language', () => {
    const params = { before: 66.7, now: 80 };
    expect(rule('ACCURACY_IMPROVED', params, 'vi')).toMatch(/66,7%.*80%/);
    expect(rule('ACCURACY_IMPROVED', params, 'en')).toMatch(/66\.7%.*80%/);
  });

  it('names the period it compares with', () => {
    const params = { before: 60, now: 80 };
    expect((['lesson', 'week', 'month'] as const).map((s) => /\(so với ([^)]+)\)/.exec(rule('ACCURACY_IMPROVED', params, 'vi', s)!)?.[1])).toEqual([
      'bài trước',
      'tuần trước',
      'tháng trước',
    ]);
    expect(rule('ACCURACY_DROPPED', params, 'en', 'month')).toContain('the month before');
  });

  it('has the right plural forms in English', () => {
    const counted: Array<[InsightCode, RuleInsight['params'], RegExp, RegExp]> = [
      ['SENTENCES_COMPLETED', { score: 90 }, /\b1 sentence\b/, /\b2 sentences\b/],
      ['CONSISTENT_STUDY', {}, /\b1 day\b/, /\b2 days\b/],
      ['MISSES_FUNCTION_WORDS', { percent: 20 }, /\b1 small word\b/, /\b2 small words\b/],
      ['ENDING_ERRORS', { percent: 20 }, /\b1 wrong word ending\b/, /\b2 wrong word endings\b/],
      ['WORD_BOUNDARY_ERRORS', { percent: 20 }, /\b1 time\b/, /\b2 times\b/],
      ['PRACTICE_SENTENCES', {}, /\b1 sentence\b/, /\b2 sentences\b/],
    ];
    for (const [code, params, one, other] of counted) {
      expect(rule(code, { ...params, count: 1 }, 'en')).toMatch(one);
      expect(rule(code, { ...params, count: 2 }, 'en')).toMatch(other);
    }
  });

  describe('AI insights', () => {
    it('looks the pairs up by ref and skips an unknown ref', () => {
      const ai: AiInsight[] = [
        { code: 'CONFUSES_SOUND_ALIKE', pairRefs: [1, 9, 1] },
        { code: 'LINKING_SOUND_ERRORS', pairRefs: [2] },
        { code: 'SUGGEST_VIDEO_TYPE', value: 'slower_speech' },
      ];
      const out = renderInsights(report([], ai), 'en');
      expect(out.map((i) => [i.code, i.source, i.section])).toEqual([
        ['CONFUSES_SOUND_ALIKE', 'ai', 'mistakes'],
        ['LINKING_SOUND_ERRORS', 'ai', 'mistakes'],
        ['SUGGEST_VIDEO_TYPE', 'ai', 'recommendations'],
      ]);
      expect(out[0]!.text.match(/→/g)).toHaveLength(1);
      expect(out[0]!.text).toContain('there → their (5 times)');
      expect(out[1]!.text).toContain('going to → gonna (1 time)');
      expect(out[2]!.text).toContain(en.videoTypes.slower_speech);
    });
    it('skips an insight that has no known pair, value or code', () => {
      const bad = [
        { code: 'CONFUSES_SOUND_ALIKE', pairRefs: [9] },
        { code: 'SUGGEST_VIDEO_TYPE', value: 'toString' },
        { code: 'SOMETHING_NEW', value: 'news' },
        { code: 'SENTENCES_COMPLETED', count: 5, score: 100 },
      ] as unknown as AiInsight[];
      expect(renderInsights(report([], bad), 'vi')).toEqual([]);
    });
  });

  it('skips a stored rule insight that it cannot fill', () => {
    expect(renderInsights(report([{ code: 'REMOVED_CODE', params: {} }, { code: 'PRACTICE_SENTENCES', params: {} }]), 'vi')).toEqual([]);
  });

  it('puts the sections in order, rule insights before AI insights', () => {
    const r = report(
      [
        { code: 'PRACTICE_SENTENCES', params: { count: 2 } },
        { code: 'REPEATED_MISTAKES', params: { shown: 1 } },
        { code: 'SENTENCES_COMPLETED', params: { count: 2, score: 90 } },
      ],
      [{ code: 'CONFUSES_SOUND_ALIKE', pairRefs: [1] }],
    );
    const order = ['SENTENCES_COMPLETED', 'REPEATED_MISTAKES', 'CONFUSES_SOUND_ALIKE', 'PRACTICE_SENTENCES'];
    expect(renderInsights(r, 'vi').map((i) => i.code)).toEqual(order);
    // the other language gives the same insights from the same stored report
    expect(renderInsights(r, 'en').map((i) => i.code)).toEqual(order);
    expect(texts(r, 'en')).not.toEqual(texts(r, 'vi'));
  });

  it('reads the language from the settings, Vietnamese by default', () => {
    expect([{ locale: 'en' }, { locale: 'vi' }, {}, { locale: 'fr' }, null].map(localeOf)).toEqual(['en', 'vi', 'vi', 'vi', 'vi']);
  });
});
