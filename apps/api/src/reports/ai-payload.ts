import type { ReportInput } from './report-types';

/** What the AI may see of a report: aggregates and repeated word pairs (FR-065b). */
export type AiPayload = Pick<
  ReportInput,
  'scope' | 'periodStart' | 'periodEnd' | 'current' | 'previous' | 'qualifiedDays' | 'errorPairs'
>;

/** Letters, with a single `'`, `-` or space between them. */
const WORDS = /^\p{L}+(?:[' -]\p{L}+)*$/u;
const MAX_WORD_LENGTH = 40;

/**
 * False for mixed text such as a password, a long number or a very long word. Emails are stopped
 * earlier (`firstCheckErrors`), because stored words are already split at `@` and `.`. A number
 * below a million is stored as words and may be sent.
 */
const isSendable = (word: string): boolean => word.length <= MAX_WORD_LENGTH && WORDS.test(word);

/**
 * Every field is copied by name on purpose: a field added to `reports.input` later is not sent
 * until somebody adds it here. `hardestSegmentIds` is left out (no ids, FR-065b).
 */
export function buildAiPayload(input: ReportInput): AiPayload {
  const { current, previous } = input;
  return {
    scope: input.scope,
    periodStart: input.periodStart,
    periodEnd: input.periodEnd,
    current: {
      sentences: current.sentences,
      completed: current.completed,
      skipped: current.skipped,
      revealed: current.revealed,
      avgScore: current.avgScore,
      avgFirstSubmitAccuracy: current.avgFirstSubmitAccuracy,
      errorTotal: current.errorTotal,
      unclassified: current.unclassified,
      errorTypes: current.errorTypes.map(({ errorType, count, share }) => ({ errorType, count, share })),
      speech: {
        normal: { sentences: current.speech.normal.sentences, accuracy: current.speech.normal.accuracy },
        fast: { sentences: current.speech.fast.sentences, accuracy: current.speech.fast.accuracy },
      },
    },
    previous: previous && {
      sentences: previous.sentences,
      avgScore: previous.avgScore,
      avgFirstSubmitAccuracy: previous.avgFirstSubmitAccuracy,
      errorTotal: previous.errorTotal,
    },
    qualifiedDays: input.qualifiedDays,
    errorPairs: input.errorPairs
      .filter((pair) => isSendable(pair.expected) && isSendable(pair.typed))
      .map(({ ref, expected, typed, errorType, count }) => ({ ref, expected, typed, errorType, count })),
  };
}

export const refsOf = (payload: AiPayload): number[] => payload.errorPairs.map((pair) => pair.ref);

export const hasPracticeData = (payload: AiPayload): boolean => payload.current.sentences > 0;
