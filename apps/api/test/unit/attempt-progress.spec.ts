import type { SegmentAttempt } from '@prisma/client';
import { mergeProgress, type StoredProgress, toAttemptProgress } from '../../src/practice/attempt-progress';

describe('mergeProgress (FR-032b: saved progress only grows within an attempt)', () => {
  const stored: StoredProgress = {
    replaysFull: 9,
    replaysPartial: 2,
    partialRanges: [{ fromS: 1, toS: 2 }],
    submits: 3,
    hintLevel: 2,
    revealedWordIdx: [1, 4],
    hintsUsed: [{ level: 1 }],
    timeSpentMs: 5000,
  };

  it('keeps stored values for fields the update does not send', () => {
    expect(mergeProgress(stored, {})).toEqual(stored);
  });

  it('takes higher counts and the union of revealed words, sorted', () => {
    const m = mergeProgress(stored, { replaysFull: 11, submits: 1, hintLevel: 3, revealedWordIdx: [0, 4], timeSpentMs: 7000 });
    expect(m).toMatchObject({ replaysFull: 11, submits: 3, hintLevel: 3, revealedWordIdx: [0, 1, 4], timeSpentMs: 7000 });
  });

  it('never lowers counts from a late save', () => {
    const m = mergeProgress(stored, { replaysFull: 4, replaysPartial: 0, hintLevel: 1, timeSpentMs: 10 });
    expect(m).toMatchObject({ replaysFull: 9, replaysPartial: 2, hintLevel: 2, timeSpentMs: 5000 });
  });

  it('replaces lists only with a list at least as long', () => {
    const longer = [
      { fromS: 1, toS: 2 },
      { fromS: 1.5, toS: 2.5 },
    ];
    expect(mergeProgress(stored, { partialRanges: longer }).partialRanges).toEqual(longer);
    expect(mergeProgress(stored, { partialRanges: [] }).partialRanges).toEqual(stored.partialRanges);
    expect(mergeProgress(stored, { hintsUsed: [{ level: 1 }, { level: 2 }] }).hintsUsed).toHaveLength(2);
  });
});

describe('toAttemptProgress (FR-032b: resume continues time and ranges)', () => {
  const row: SegmentAttempt = {
    id: '01900000-0000-7000-8000-000000000001',
    sessionId: '01900000-0000-7000-8000-000000000002',
    segmentId: '01900000-0000-7000-8000-000000000003',
    status: 'in_progress',
    replaysFull: 9,
    replaysPartial: 2,
    partialRanges: [{ fromS: 1, toS: 2 }],
    submits: 3,
    hintLevel: 2,
    revealedWordIdx: [1],
    hintsUsed: [{ level: 1 }],
    timeSpentMs: 42000,
    firstSubmitAccuracy: null,
    score: null,
    startedAt: new Date('2026-12-08T10:00:00Z'),
    endedAt: null,
  };

  it('returns time spent, replayed ranges and hints used with the counts, and nothing else', () => {
    expect(toAttemptProgress(row)).toEqual({
      id: row.id,
      segmentId: row.segmentId,
      status: 'in_progress',
      replaysFull: 9,
      replaysPartial: 2,
      partialRanges: [{ fromS: 1, toS: 2 }],
      submits: 3,
      hintLevel: 2,
      revealedWordIdx: [1],
      hintsUsed: [{ level: 1 }],
      timeSpentMs: 42000,
    });
  });

  it('returns an empty range list for a stored value that is not a list', () => {
    expect(toAttemptProgress({ ...row, partialRanges: null as unknown as SegmentAttempt['partialRanges'] }).partialRanges).toEqual([]);
  });
});
