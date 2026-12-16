/**
 * Insights that depend only on numbers (FR-066a, research R12): pure functions of the report
 * input with the thresholds of `defaults.reports`. A value that is null (no data) never gives an
 * insight.
 */
import type { WordErrorType } from '@prisma/client';
import type { ServerDefaults } from '../../common/config/config';
import { dayToDate } from '../../common/time/local-day';
import type { ReportInput, RuleInsight } from '../report-types';
import type { RuleCode } from './catalog';

type ReportDefaults = ServerDefaults['reports'];
type Params = RuleInsight['params'];
type Rule = (input: ReportInput, config: ReportDefaults) => Params | null;

/** Pairs named in one sentence; the report input keeps all of them. */
const MAX_SHOWN_PAIRS = 5;

/** 0–1 (4 decimals) → percentage with 1 decimal, rounded like the statistics page: 0.5005 is 50.1. */
const percent = (share: number): number => Math.round(Math.round(share * 10_000) / 10) / 10;
/** The inputs have 4 decimals; without this, 0.85 - 0.8 is below 0.05. */
const difference = (a: number, b: number): number => Math.round((a - b) * 10_000) / 10_000;

const accuracyChange =
  (applies: (change: number, threshold: number) => boolean): Rule =>
  ({ current, previous }, { insightThresholds }) => {
    const now = current.avgFirstSubmitAccuracy;
    const before = previous?.avgFirstSubmitAccuracy ?? null;
    if (now === null || before === null) return null;
    return applies(difference(now, before), insightThresholds.accuracyDelta) ? { before: percent(before), now: percent(now) } : null;
  };

/** The type has at least this share of all word errors; one single mistake is not a habit. */
const errorShare =
  (errorType: WordErrorType, threshold: 'functionWordShare' | 'inflectionShare' | 'boundaryShare'): Rule =>
  ({ current }, { insightThresholds, minPairCount }) => {
    const found = current.errorTypes.find((e) => e.errorType === errorType);
    if (!found || found.count < minPairCount || found.share < insightThresholds[threshold]) return null;
    return { count: found.count, percent: percent(found.share) };
  };

const RULES: Record<RuleCode, Rule> = {
  SENTENCES_COMPLETED: ({ current: { completed, avgScore } }) =>
    completed > 0 && avgScore !== null ? { count: completed, score: avgScore } : null,
  NO_REPEATED_MISTAKES: ({ current, errorPairs }, { minPairCount }) =>
    // a sentence without stored word errors may hold a repeated mistake
    current.avgFirstSubmitAccuracy !== null && errorPairs.length === 0 && current.unclassified === 0 ? { count: minPairCount } : null,
  CONSISTENT_STUDY: ({ qualifiedDays, periodStart, periodEnd }, { insightThresholds }) => {
    if (qualifiedDays === null) return null;
    // the same rate for a month: 5 days a week are 23 days of a 31-day month
    const days = (dayToDate(periodEnd).getTime() - dayToDate(periodStart).getTime()) / 86_400_000 + 1;
    return qualifiedDays * 7 >= insightThresholds.consistentDaysPerWeek * days ? { count: qualifiedDays } : null;
  },

  REPEATED_MISTAKES: ({ errorPairs }) => (errorPairs.length > 0 ? { shown: Math.min(errorPairs.length, MAX_SHOWN_PAIRS) } : null),
  MISSES_FUNCTION_WORDS: errorShare('missing_function_word', 'functionWordShare'),
  ENDING_ERRORS: errorShare('inflection', 'inflectionShare'),
  WORD_BOUNDARY_ERRORS: errorShare('word_boundary', 'boundaryShare'),
  FAST_SPEECH_HARDER: ({ current: { speech } }, { insightThresholds: t }) => {
    if (Math.min(speech.fast.sentences, speech.normal.sentences) < t.fastSpeechMinSentences) return null;
    const fast = speech.fast.accuracy;
    const normal = speech.normal.accuracy;
    if (fast === null || normal === null || difference(normal, fast) < t.fastSpeechDelta) return null;
    return { fast: percent(fast), normal: percent(normal), rate: t.fastSpeechRate };
  },

  ACCURACY_IMPROVED: accuracyChange((change, threshold) => change >= threshold),
  ACCURACY_DROPPED: accuracyChange((change, threshold) => change <= -threshold),
  ACCURACY_STEADY: accuracyChange((change, threshold) => Math.abs(change) < threshold),

  PRACTICE_SENTENCES: ({ hardestSegmentIds }) => (hardestSegmentIds.length > 0 ? { count: hardestSegmentIds.length } : null),
};

/** The rule insights of a report, in catalogue order (= the order they are shown in). */
export function ruleInsights(input: ReportInput, defaults: Pick<ServerDefaults, 'reports'>): RuleInsight[] {
  return Object.entries(RULES).flatMap(([code, rule]) => {
    const params = rule(input, defaults.reports);
    return params ? [{ code, params }] : [];
  });
}
