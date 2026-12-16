import type { PracticeAggregates } from '../stats/aggregates';

/** Shapes stored in `reports.input`, `rule_insights` and `ai_insights` (data-model.md §5). */

export type ReportScopeName = 'lesson' | 'week' | 'month';

/** A repeated mistake; `ref` is its number inside this report (1, 2, …), used by the AI. */
export type ReportErrorPair = PracticeAggregates['errorPairs'][number] & { ref: number };

/**
 * Everything a report is computed from (FR-065). It holds no sentence, no title and no account
 * data. `hardestSegmentIds` are used to show the sentences and are never sent to the AI.
 */
export interface ReportInput {
  version: 1;
  scope: ReportScopeName;
  periodStart: string;
  periodEnd: string;
  current: Omit<PracticeAggregates, 'errorPairs' | 'hardestSegmentIds'>;
  /**
   * The week or month before; for a lesson report the learner's previously completed lesson.
   * null when it has no practice.
   */
  previous: Pick<PracticeAggregates, 'sentences' | 'avgScore' | 'avgFirstSubmitAccuracy' | 'errorTotal'> | null;
  /** Study days in the period; null for a lesson report. */
  qualifiedDays: number | null;
  errorPairs: ReportErrorPair[];
  hardestSegmentIds: string[];
}

export interface RuleInsight {
  code: string;
  params: Record<string, string | number>;
}

export const AI_PAIR_CODES = ['CONFUSES_SOUND_ALIKE', 'LINKING_SOUND_ERRORS'] as const;
export const AI_VIDEO_TYPES = ['slower_speech', 'clear_accent', 'conversation', 'lecture', 'news'] as const;

/** Validated AI insight (FR-066b): codes, references to `errorPairs[].ref` and enum values only. */
export type AiInsight =
  | { code: (typeof AI_PAIR_CODES)[number]; pairRefs: number[] }
  | { code: 'SUGGEST_VIDEO_TYPE'; value: (typeof AI_VIDEO_TYPES)[number] };

export const PROMPT_VERSION = 'report-v1';
