/**
 * The fixed insight catalogue (research R12): every code a report can show, who chooses it, its
 * section (FR-066) and the parameters its templates may use. A new kind of insight needs an entry
 * here and a template in each file of `../i18n/`.
 */
export type InsightSource = 'rule' | 'ai';
export type InsightSection = 'strengths' | 'mistakes' | 'comparison' | 'recommendations';

interface CatalogEntry {
  source: InsightSource;
  section: InsightSection;
  /** Rule codes: the keys of `RuleInsight.params`. AI codes: the fields of `AiInsight`. */
  params: readonly string[];
}

export const INSIGHT_CATALOG = {
  // not in the R12 table; a report without good news or without repeated words would miss a part of FR-066
  SENTENCES_COMPLETED: { source: 'rule', section: 'strengths', params: ['count', 'score'] },
  NO_REPEATED_MISTAKES: { source: 'rule', section: 'strengths', params: ['count'] },
  CONSISTENT_STUDY: { source: 'rule', section: 'strengths', params: ['count'] },

  // the repeated pairs themselves, shown also when the AI is off (not in the R12 table)
  REPEATED_MISTAKES: { source: 'rule', section: 'mistakes', params: ['shown'] },
  MISSES_FUNCTION_WORDS: { source: 'rule', section: 'mistakes', params: ['count', 'percent'] },
  ENDING_ERRORS: { source: 'rule', section: 'mistakes', params: ['count', 'percent'] },
  WORD_BOUNDARY_ERRORS: { source: 'rule', section: 'mistakes', params: ['count', 'percent'] },
  FAST_SPEECH_HARDER: { source: 'rule', section: 'mistakes', params: ['fast', 'normal', 'rate'] },

  ACCURACY_IMPROVED: { source: 'rule', section: 'comparison', params: ['before', 'now'] },
  ACCURACY_DROPPED: { source: 'rule', section: 'comparison', params: ['before', 'now'] },
  // a change below the threshold is also a comparison (not in the R12 table)
  ACCURACY_STEADY: { source: 'rule', section: 'comparison', params: ['before', 'now'] },

  PRACTICE_SENTENCES: { source: 'rule', section: 'recommendations', params: ['count'] },

  CONFUSES_SOUND_ALIKE: { source: 'ai', section: 'mistakes', params: ['pairRefs'] },
  LINKING_SOUND_ERRORS: { source: 'ai', section: 'mistakes', params: ['pairRefs'] },
  SUGGEST_VIDEO_TYPE: { source: 'ai', section: 'recommendations', params: ['value'] },
} as const satisfies Record<string, CatalogEntry>;

export type InsightCode = keyof typeof INSIGHT_CATALOG;

export type RuleCode = {
  [C in InsightCode]: (typeof INSIGHT_CATALOG)[C]['source'] extends 'rule' ? C : never;
}[InsightCode];

export const isInsightCode = (code: string): code is InsightCode => Object.hasOwn(INSIGHT_CATALOG, code);
