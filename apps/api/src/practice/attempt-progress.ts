import type { SegmentAttempt } from '@prisma/client';

export interface TimeRange {
  fromS: number;
  toS: number;
}

/**
 * `AttemptProgress` of the public contract. Never contains typed text (clarification Q3).
 * `partialRanges`, `hintsUsed` and `timeSpentMs` are returned so a resumed attempt continues them (FR-032b).
 */
export interface AttemptProgressDto {
  id: string;
  segmentId: string;
  status: SegmentAttempt['status'];
  replaysFull: number;
  replaysPartial: number;
  partialRanges: TimeRange[];
  submits: number;
  hintLevel: number;
  revealedWordIdx: number[];
  hintsUsed: HintUse[];
  timeSpentMs: number;
}

export function toAttemptProgress(a: SegmentAttempt): AttemptProgressDto {
  return {
    id: a.id,
    segmentId: a.segmentId,
    status: a.status,
    replaysFull: a.replaysFull,
    replaysPartial: a.replaysPartial,
    partialRanges: Array.isArray(a.partialRanges) ? (a.partialRanges as unknown as TimeRange[]) : [],
    submits: a.submits,
    hintLevel: a.hintLevel,
    revealedWordIdx: a.revealedWordIdx,
    hintsUsed: Array.isArray(a.hintsUsed) ? (a.hintsUsed as unknown as HintUse[]) : [],
    timeSpentMs: a.timeSpentMs,
  };
}

export interface HintUse {
  level?: number;
  wordIdx?: number;
  at?: string;
}

/** `AttemptProgressUpdate` of the public contract (all fields optional). */
export interface ProgressUpdate {
  replaysFull?: number;
  replaysPartial?: number;
  partialRanges?: TimeRange[];
  submits?: number;
  hintLevel?: number;
  revealedWordIdx?: number[];
  hintsUsed?: HintUse[];
  timeSpentMs?: number;
}

export type StoredProgress = Required<ProgressUpdate>;

/**
 * Merges a saved progress update into the stored progress. Within one attempt every value only
 * grows (counts, hint level, time spent, revealed words, replayed ranges, hints used), so a late
 * or repeated save — for example from a tab left open on another computer — never undoes newer
 * progress: counts take the maximum, revealed words the union, and lists the longer one.
 * `revealedWordIdx` are indexes of the original words of the expected text
 * (`displayWords(coalesce(editedText, text))`); indexes `>= wordCount` (for example token
 * indexes saved before 2026-12-10, or words removed by a correction) are dropped.
 */
export function mergeProgress(current: StoredProgress, update: ProgressUpdate, wordCount: number): StoredProgress {
  const max = (a: number, b: number | undefined) => (b === undefined ? a : Math.max(a, b));
  const longer = <T>(a: T[], b: T[] | undefined) => (b !== undefined && b.length >= a.length ? b : a);
  return {
    replaysFull: max(current.replaysFull, update.replaysFull),
    replaysPartial: max(current.replaysPartial, update.replaysPartial),
    submits: max(current.submits, update.submits),
    hintLevel: max(current.hintLevel, update.hintLevel),
    timeSpentMs: max(current.timeSpentMs, update.timeSpentMs),
    revealedWordIdx: [...new Set([...current.revealedWordIdx, ...(update.revealedWordIdx ?? [])])]
      .filter((i) => i >= 0 && i < wordCount)
      .sort((a, b) => a - b),
    partialRanges: longer(current.partialRanges, update.partialRanges),
    hintsUsed: longer(current.hintsUsed, update.hintsUsed),
  };
}
