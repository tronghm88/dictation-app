// Practice state of the current sentence (T076, FR-032a, FR-032b, research R11).
// - Counts replays (the first play is not counted, H-01), range replays and checks.
// - Saves counts with PATCH /attempts/{id}: at most one call per 2 s, and at once on page hide.
//   The typed text is never saved while practising (clarification Q3).
// - Grades locally on Enter with @dictation/grading (FR-034), then finishes the attempt.
// - Resumes the open attempt, continuing its saved time and replayed ranges; redo starts a new
//   attempt with counts at 0.
// - Hint ladder (US3, T088): full and slow replays unlock levels with `hintLevelForReplays`
//   (range replays do not count, owner decision); wrong checks unlock levels with the same steps,
//   counted separately: the level is the higher of the two (#20261223-102117); words can be
//   revealed from level 1; "show full
//   sentence" at level 4 finishes with outcome `revealed`. Every unlocked level and revealed word
//   is recorded in `hintsUsed` (FR-048). Revealed words are ORIGINAL word indexes of the expected
//   text (`displayWords`); saved indexes outside the sentence (old token indexes, words removed by
//   a correction) are dropped, so they are not shown, saved or scored.
import { useCallback, useEffect, useLayoutEffect, useState, useSyncExternalStore } from 'react';
import {
  checkAnswer,
  displayWords,
  hintLevelForReplays,
  normalizeTokens,
  sentenceScore,
} from '@dictation/grading';
import type { GradingConfig } from '@dictation/grading';
import { isApiError, problemCode, problemMember } from '../../api';
import type { ApiClient, AttemptProgress, AttemptProgressUpdate, TimeRange } from '../../api';
import { expectedText, isDone } from './lessonModel';
import type { Segment, SegmentStatus } from './lessonModel';

/** Minimum time between two progress saves (research R11). */
export const SAVE_INTERVAL_MS = 2000;

export const SAVE_PROGRESS_ERROR =
  'Không lưu được tiến độ. Bạn vẫn có thể tiếp tục làm câu này; ứng dụng sẽ thử lưu lại.';
export const SAVE_RESULT_ERROR = 'Không lưu được kết quả câu này. Hãy kiểm tra kết nối rồi thử lại.';

/** contracts/ui-text.md (spec 005 FR-032): shown while the lesson reloads after `409 lesson_updated`. */
export const LESSON_UPDATED = 'Bài học vừa được cập nhật. Đang tải lại…';

/**
 * `409 lesson_updated` (spec 005 FR-032): a moderator saved the timeline since the lesson was
 * loaded, or the sentence was retired. The page reloads the lesson.
 */
export function isLessonUpdated(err: unknown): boolean {
  return (
    isApiError(err) &&
    err.status === 409 &&
    (problemCode(err) === 'lesson_updated' || problemMember(err, 'code') === 'lesson_updated')
  );
}

/** `{ timelineVersion }` when the lesson has one, else nothing (an older api). */
const versionField = (v: number | null | undefined): { timelineVersion?: number } =>
  typeof v === 'number' ? { timelineVersion: v } : {};

/** Array limits of the PATCH /attempts body. */
const MAX_RANGES = 500;
const MAX_HINTS_USED = 500;

/** One `hintsUsed` item: an unlocked level, or a word revealed at a level (api accepts only these keys). */
interface HintUse {
  level: number;
  wordIdx?: number;
  at: string;
}

/** Saved `hintsUsed` from the api; items without a level or time are not ours and are dropped. */
function toHintUses(saved: AttemptProgress['hintsUsed']): HintUse[] {
  return (saved ?? []).flatMap((h) =>
    h.level === undefined || h.at === undefined
      ? []
      : [{ level: h.level, at: h.at, ...(h.wordIdx === undefined ? {} : { wordIdx: h.wordIdx }) }],
  );
}

type Outcome = 'completed' | 'skipped' | 'revealed';
type HintLevel = 0 | 1 | 2 | 3 | 4;
/** `hint`: incorrect, and the wrong check opened a new hint level (#20261223-102117). */
export type CheckOutcome = 'empty' | 'incorrect' | 'hint' | 'correct' | 'done';
export type PlayKind = 'full' | 'slow';

export interface AttemptView {
  /** Loading the in-progress attempt of this sentence (resume). */
  loading: boolean;
  status: SegmentStatus;
  replaysFull: number;
  replaysPartial: number;
  submits: number;
  hintLevel: number;
  revealedWordIdx: number[];
  /** Local score at once, then the score computed by the api. */
  score: number | null;
  saveError: string | null;
  /** The outcome the api saved for this sentence since it was opened here (auto-advance). */
  savedOutcome: Outcome | null;
}

export interface UseAttemptOptions {
  api: ApiClient;
  segment: Segment;
  /** Latest status of the sentence when it was opened. */
  status: SegmentStatus;
  /** The open attempt from `GET /videos/{id}/lesson` when it belongs to this sentence. */
  initial: AttemptProgress | null;
  /** Saved score of the finished sentence (`segmentScore` of the lesson), shown after reload. */
  initialScore?: number | null;
  ensureSession(): Promise<string>;
  /** Forgets an ended session, so the next attempt opens a new one. */
  resetSession?(): void;
  grading: GradingConfig;
  onStatusChange(segmentId: string, status: SegmentStatus): void;
  onLessonCompleted?(): void;
  /** The sentence score changed (local score, then the api's; null on redo). */
  onScoreChange?(segmentId: string, score: number | null): void;
  /**
   * An attempt call got 404 `video_not_found`: the lesson was removed or library access was
   * turned off (spec 004 US5). Saving stops; the page leaves the lesson.
   */
  onNotFound?(): void;
  /** `Lesson.timelineVersion`, sent with every attempt call (spec 005 FR-032). */
  timelineVersion?: number | null;
  /**
   * An attempt call got `409 lesson_updated` (spec 005 FR-032): the sentences changed. Saving
   * stops; the page reloads the lesson (the typed text is not kept, spec 001).
   */
  onLessonUpdated?(): void;
}

export interface UseAttemptResult extends AttemptView {
  /** Counts a play; returns the hint level after it (higher when a level just unlocked). */
  registerPlay(kind: PlayKind): number;
  registerRangePlay(range: TimeRange): void;
  check(text: string): CheckOutcome;
  skip(): void;
  /** Shows one word of the sentence (level ≥ 1, H-08); the index is an original word index (`displayWords`). */
  revealWord(wordIdx: number): void;
  /** "Xem cả câu" (level 4): finishes with outcome `revealed` and score 0. */
  showFullSentence(): void;
  redo(): void;
  retrySave(): void;
}

type Deps = Omit<UseAttemptOptions, 'status' | 'initial' | 'initialScore'>;

const clampLevel = (n: number): HintLevel => Math.min(4, Math.max(0, Math.trunc(n))) as HintLevel;

/** Number of original words of the expected answer: the range of `revealedWordIdx`. */
const wordCount = (segment: Segment): number => displayWords(expectedText(segment)).length;

/** Distinct revealed word indexes that are words of the sentence. */
const inSentence = (idx: readonly number[], count: number): number[] =>
  [...new Set(idx)].filter((i) => Number.isInteger(i) && i >= 0 && i < count);

/** Holds the attempt outside React so timers and network calls always see the latest values. */
class AttemptStore {
  private view: AttemptView;
  private readonly listeners = new Set<() => void>();
  private attemptId: string | null = null;
  private creating: Promise<string | null> | null = null;
  private firstPlayed: boolean;
  private partialRanges: TimeRange[] = [];
  private hintsUsed: HintUse[] = [];
  /** Time already saved for this attempt (resume), added to the time spent on this device. */
  private savedTimeMs = 0;
  private firstSubmitText: string | null = null;
  private dirty = false;
  private lastSentAt = Number.NEGATIVE_INFINITY;
  private timer: ReturnType<typeof setTimeout> | null = null;
  /** No more progress saves: the attempt is finished here or on another device. */
  private closed = false;
  private pendingOutcome: Outcome | null = null;
  private openedAt = Date.now();
  /**
   * The api answered 404 (the lesson is gone) or 409 `lesson_updated` (the lesson reloads):
   * nothing is saved or retried any more.
   */
  private removed = false;

  constructor(
    public deps: Deps,
    status: SegmentStatus,
    initial: AttemptProgress | null,
    initialScore: number | null = null,
  ) {
    const resume = initial?.id && initial.status === 'in_progress' && initial.segmentId === deps.segment.id;
    this.view = {
      loading: !resume && status === 'in_progress',
      status: resume ? 'in_progress' : status,
      replaysFull: resume ? (initial.replaysFull ?? 0) : 0,
      replaysPartial: resume ? (initial.replaysPartial ?? 0) : 0,
      submits: resume ? (initial.submits ?? 0) : 0,
      hintLevel: resume ? this.levelFor(initial.replaysFull ?? 0, initial.submits ?? 0, initial.hintLevel ?? 0) : 0,
      revealedWordIdx: resume ? inSentence(initial.revealedWordIdx ?? [], wordCount(deps.segment)) : [],
      score: !resume && isDone(status) ? initialScore : null,
      saveError: null,
      savedOutcome: null,
    };
    if (resume) {
      this.attemptId = initial.id ?? null;
      this.partialRanges = (initial.partialRanges ?? []).slice(0, MAX_RANGES);
      this.hintsUsed = toHintUses(initial.hintsUsed).slice(0, MAX_HINTS_USED);
      this.savedTimeMs = Math.max(0, initial.timeSpentMs ?? 0);
    }
    // A resumed sentence was already heard, so its next play is a replay.
    this.firstPlayed = status === 'in_progress' || Boolean(resume);
  }

  /**
   * The saved level, or the level of the replay count or of the wrong-check count when higher
   * (levels never go down). The two counts are not added together (#20261223-102117).
   */
  private levelFor(replays: number, checks: number, saved: number): HintLevel {
    const count = (n: number) => (Number.isInteger(n) && n >= 0 ? n : 0);
    return Math.max(
      clampLevel(saved),
      hintLevelForReplays(count(replays), this.deps.grading),
      hintLevelForReplays(count(checks), this.deps.grading),
    ) as HintLevel;
  }

  setDeps(deps: Deps) {
    this.deps = deps;
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = () => this.view;

  private set(patch: Partial<AttemptView>) {
    this.view = { ...this.view, ...patch };
    for (const l of this.listeners) l();
  }

  /** Starts loading the in-progress attempt (resume on another device or sentence). */
  start() {
    if (this.view.loading) void this.ensureAttempt();
  }

  /**
   * True (and the page is told once) when `err` is a 404 (the lesson is gone) or a `409
   * lesson_updated` (the lesson changed and reloads, spec 005 FR-032).
   */
  private goneOn(err: unknown): boolean {
    const updated = isLessonUpdated(err);
    if (!updated && !(isApiError(err) && err.status === 404)) return false;
    this.closed = true;
    this.clearTimer();
    this.pendingOutcome = null;
    if (!this.removed) {
      this.removed = true;
      if (updated) this.deps.onLessonUpdated?.();
      else this.deps.onNotFound?.();
    }
    return true;
  }

  private ensureAttempt(): Promise<string | null> {
    if (this.attemptId) return Promise.resolve(this.attemptId);
    if (this.removed) return Promise.resolve(null);
    this.creating ??= (async () => {
      try {
        const { api, segment, ensureSession, resetSession } = this.deps;
        const create = async () =>
          api.postWithStatus('/attempts', {
            body: {
              sessionId: await ensureSession(),
              segmentId: segment.id,
              ...versionField(this.deps.timelineVersion),
            },
          });
        let response;
        try {
          response = await create();
        } catch (err) {
          // 409 session_ended: the session was closed (page hide, other tab); open a new one once.
          if (!(isApiError(err) && err.status === 409 && resetSession) || isLessonUpdated(err)) throw err;
          resetSession();
          response = await create();
        }
        const { body } = response;
        if (!body.id) throw new Error('Attempt without id');
        this.attemptId = body.id;
        this.merge(body);
        return body.id;
      } catch (err) {
        if (this.goneOn(err)) this.set({ loading: false });
        else this.set({ loading: false, saveError: SAVE_PROGRESS_ERROR });
        return null;
      } finally {
        this.creating = null;
      }
    })();
    return this.creating;
  }

  /**
   * Adds the server counts to the local ones (local counts started at 0 for this attempt). Saved
   * ranges come first and the saved time is added, so the next save continues them (FR-032b).
   */
  private merge(server: AttemptProgress) {
    const v = this.view;
    this.partialRanges = [...(server.partialRanges ?? []), ...this.partialRanges].slice(0, MAX_RANGES);
    this.hintsUsed = [...toHintUses(server.hintsUsed), ...this.hintsUsed].slice(0, MAX_HINTS_USED);
    this.savedTimeMs = Math.max(0, server.timeSpentMs ?? 0);
    // the first check was made earlier, so this page's one is not it
    if ((server.submits ?? 0) > 0) this.firstSubmitText = null;
    const hadLocal = v.replaysFull + v.replaysPartial + v.submits + v.revealedWordIdx.length > 0;
    const wasNone = v.status === 'none';
    const replaysFull = v.replaysFull + (server.replaysFull ?? 0);
    const submits = v.submits + (server.submits ?? 0);
    this.set({
      loading: false,
      status: isDone(v.status) ? v.status : 'in_progress',
      replaysFull,
      replaysPartial: v.replaysPartial + (server.replaysPartial ?? 0),
      submits,
      hintLevel: Math.max(v.hintLevel, this.levelFor(replaysFull, submits, server.hintLevel ?? 0)),
      revealedWordIdx: inSentence(
        [...(server.revealedWordIdx ?? []), ...v.revealedWordIdx],
        wordCount(this.deps.segment),
      ),
      saveError: v.saveError === SAVE_PROGRESS_ERROR ? null : v.saveError,
    });
    if (wasNone) this.deps.onStatusChange(this.deps.segment.id, 'in_progress');
    if (hadLocal && !this.closed) {
      this.dirty = true;
      this.schedule();
    }
  }

  /** Progress body (contract `AttemptProgressUpdate`; `hintsUsed` items are `HintUse`). */
  private progress(): Required<AttemptProgressUpdate> {
    const v = this.view;
    return {
      hintsUsed: this.hintsUsed.map((h) => ({ ...h })),
      replaysFull: v.replaysFull,
      replaysPartial: v.replaysPartial,
      partialRanges: [...this.partialRanges],
      submits: v.submits,
      hintLevel: v.hintLevel,
      revealedWordIdx: this.revealed(),
      timeSpentMs: this.savedTimeMs + Math.max(0, Date.now() - this.openedAt),
    };
  }

  /** Revealed word indexes still inside the sentence (the answer may have been corrected since). */
  private revealed(): number[] {
    return inSentence(this.view.revealedWordIdx, wordCount(this.deps.segment));
  }

  /** The first interaction makes a new sentence "in progress" at once (outline status). */
  private touch() {
    if (this.view.status !== 'none') return;
    this.set({ status: 'in_progress' });
    this.deps.onStatusChange(this.deps.segment.id, 'in_progress');
  }

  private markDirty() {
    this.touch();
    if (this.closed) return;
    this.dirty = true;
    if (this.attemptId) this.schedule();
    else void this.ensureAttempt();
  }

  private schedule() {
    if (this.timer !== null) return;
    const delay = Math.max(0, this.lastSentAt + SAVE_INTERVAL_MS - Date.now());
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.flush(false);
    }, delay);
  }

  private clearTimer() {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
  }

  /** Sends the counts now when something changed. `keepalive` is used on page hide. */
  async flush(keepalive: boolean) {
    this.clearTimer();
    const id = this.attemptId;
    if (!this.dirty || this.closed || !id) return;
    this.dirty = false;
    this.lastSentAt = Date.now();
    try {
      await this.deps.api.patch('/attempts/{id}', {
        params: { id },
        body: { ...this.progress(), ...versionField(this.deps.timelineVersion) },
        keepalive,
      });
      if (this.view.saveError === SAVE_PROGRESS_ERROR) this.set({ saveError: null });
    } catch (err) {
      if (this.goneOn(err)) return;
      if (isApiError(err) && err.status === 409) {
        // Finished on another device: nothing more to save for this attempt.
        this.closed = true;
        return;
      }
      this.dirty = true;
      this.set({ saveError: SAVE_PROGRESS_ERROR });
      if (!keepalive) this.schedule();
    }
  }

  /** Stops the timer and saves pending counts (sentence change, page hide, unmount). */
  detach() {
    void this.flush(true);
  }

  private async finish(outcome: Outcome) {
    this.closed = true;
    this.clearTimer();
    this.pendingOutcome = null;
    const id = await this.ensureAttempt();
    if (this.removed) return;
    if (!id) {
      this.pendingOutcome = outcome;
      this.set({ saveError: SAVE_RESULT_ERROR });
      return;
    }
    try {
      const result = await this.deps.api.post('/attempts/{id}/finish', {
        params: { id },
        body: {
          outcome,
          firstSubmitText: this.firstSubmitText,
          finalProgress: this.progress(),
          ...versionField(this.deps.timelineVersion),
        },
      });
      this.setScore(result.score ?? this.view.score);
      this.set({ saveError: null, savedOutcome: outcome });
      if (result.lessonCompleted) this.deps.onLessonCompleted?.();
    } catch (err) {
      if (this.goneOn(err)) return;
      this.pendingOutcome = outcome;
      this.set({ saveError: SAVE_RESULT_ERROR });
    }
  }

  private setScore(score: number | null) {
    const changed = score !== this.view.score;
    this.set({ score });
    if (changed) this.deps.onScoreChange?.(this.deps.segment.id, score);
  }

  private recordHint(use: Omit<HintUse, 'at'>) {
    if (this.hintsUsed.length < MAX_HINTS_USED) this.hintsUsed.push({ ...use, at: new Date().toISOString() });
  }

  registerPlay(_kind: PlayKind): number {
    // Listening again to a finished sentence changes nothing.
    if (isDone(this.view.status)) return this.view.hintLevel;
    if (!this.firstPlayed) {
      this.firstPlayed = true;
      this.touch();
      void this.ensureAttempt();
      return this.view.hintLevel;
    }
    const replaysFull = this.view.replaysFull + 1;
    const before = this.view.hintLevel;
    const hintLevel = Math.max(before, this.levelFor(replaysFull, this.view.submits, 0));
    for (let level = before + 1; level <= hintLevel; level++) this.recordHint({ level });
    this.set({ replaysFull, hintLevel });
    this.markDirty();
    return hintLevel;
  }

  registerRangePlay(range: TimeRange) {
    if (isDone(this.view.status)) return;
    if (!this.firstPlayed) {
      this.firstPlayed = true;
      this.touch();
      void this.ensureAttempt();
      return;
    }
    // The api accepts at most 500 ranges; later ones are counted but not listed.
    if (this.partialRanges.length < MAX_RANGES)
      this.partialRanges.push({ fromS: range.fromS, toS: range.toS });
    this.set({ replaysPartial: this.view.replaysPartial + 1 });
    this.markDirty();
  }

  check(text: string): CheckOutcome {
    const v = this.view;
    if (isDone(v.status)) return 'done';
    if (normalizeTokens(text).length === 0) return 'empty';
    // only the very first check: after a reload the attempt continues with its earlier checks
    if (v.submits === 0) this.firstSubmitText = text;
    const { segment, grading } = this.deps;
    const result = checkAnswer({
      expected: expectedText(segment),
      typed: text,
      hintLevel: clampLevel(v.hintLevel),
      revealedWordIdx: this.revealed(),
      config: grading,
    });
    const submits = v.submits + 1;
    if (!result.isExactMatch) {
      // A wrong check counts toward the hint ladder, apart from the replays (#20261223-102117).
      const before = v.hintLevel;
      const hintLevel = Math.max(before, this.levelFor(v.replaysFull, submits, 0));
      for (let level = before + 1; level <= hintLevel; level++) this.recordHint({ level });
      this.set({ submits, hintLevel });
      this.markDirty();
      return hintLevel > before ? 'hint' : 'incorrect';
    }
    const score = sentenceScore(
      { outcome: 'completed', replays: v.replaysFull, revealedWords: this.revealed().length },
      grading,
    );
    this.set({ submits, status: 'completed' });
    this.setScore(score);
    this.deps.onStatusChange(segment.id, 'completed');
    void this.finish('completed');
    return 'correct';
  }

  revealWord(wordIdx: number) {
    const v = this.view;
    if (isDone(v.status) || v.hintLevel < 1) return;
    const count = wordCount(this.deps.segment);
    if (!Number.isInteger(wordIdx) || wordIdx < 0 || wordIdx >= count) return;
    if (v.revealedWordIdx.includes(wordIdx)) return;
    this.recordHint({ level: v.hintLevel, wordIdx });
    this.set({ revealedWordIdx: [...v.revealedWordIdx, wordIdx] });
    this.markDirty();
  }

  showFullSentence() {
    if (isDone(this.view.status) || this.view.hintLevel < 4) return;
    this.set({ status: 'revealed' });
    this.setScore(0);
    this.deps.onStatusChange(this.deps.segment.id, 'revealed');
    void this.finish('revealed');
  }

  skip() {
    if (isDone(this.view.status)) return;
    this.set({ status: 'skipped' });
    this.setScore(0);
    this.deps.onStatusChange(this.deps.segment.id, 'skipped');
    void this.finish('skipped');
  }

  redo() {
    if (!isDone(this.view.status) || this.removed) return;
    this.clearTimer();
    this.attemptId = null;
    this.creating = null;
    this.firstPlayed = false;
    this.partialRanges = [];
    this.hintsUsed = [];
    this.savedTimeMs = 0;
    this.firstSubmitText = null;
    this.dirty = false;
    this.closed = false;
    this.pendingOutcome = null;
    this.lastSentAt = Number.NEGATIVE_INFINITY;
    this.openedAt = Date.now();
    this.set({
      loading: false,
      status: 'in_progress',
      replaysFull: 0,
      replaysPartial: 0,
      submits: 0,
      hintLevel: 0,
      revealedWordIdx: [],
      saveError: null,
      savedOutcome: null,
    });
    this.setScore(null);
    this.deps.onStatusChange(this.deps.segment.id, 'in_progress');
    void this.ensureAttempt();
  }

  retrySave() {
    if (this.removed) return;
    if (this.pendingOutcome) {
      void this.finish(this.pendingOutcome);
      return;
    }
    if (!this.attemptId) {
      void this.ensureAttempt();
      return;
    }
    this.dirty = true;
    void this.flush(false);
  }
}

/** State and actions for the sentence being practised. Mount one per sentence (use a `key`). */
export function useAttempt(options: UseAttemptOptions): UseAttemptResult {
  const { status, initial, initialScore, ...deps } = options;
  const [store] = useState(() => new AttemptStore(deps, status, initial, initialScore ?? null));
  const view = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);

  useLayoutEffect(() => {
    store.setDeps(deps);
  });

  useEffect(() => {
    store.start();
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') store.detach();
    };
    const onPageHide = () => store.detach();
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', onPageHide);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', onPageHide);
      store.detach();
    };
  }, [store]);

  return {
    ...view,
    registerPlay: useCallback((kind: PlayKind) => store.registerPlay(kind), [store]),
    registerRangePlay: useCallback((range: TimeRange) => store.registerRangePlay(range), [store]),
    check: useCallback((text: string) => store.check(text), [store]),
    skip: useCallback(() => store.skip(), [store]),
    revealWord: useCallback((wordIdx: number) => store.revealWord(wordIdx), [store]),
    showFullSentence: useCallback(() => store.showFullSentence(), [store]),
    redo: useCallback(() => store.redo(), [store]),
    retrySave: useCallback(() => store.retrySave(), [store]),
  };
}

class SessionStore {
  private current: Promise<string> | null = null;

  constructor(
    private readonly api: ApiClient,
    private readonly videoId: string,
  ) {}

  ensure = (): Promise<string> => {
    this.current ??= this.api.post('/sessions', { body: { videoId: this.videoId } }).then((r) => {
      if (!r.id) throw new Error('Session without id');
      return r.id;
    });
    const pending = this.current;
    pending.catch(() => {
      if (this.current === pending) this.current = null;
    });
    return pending;
  };

  /** Forgets the current session without ending it (it is already ended on the server). */
  reset = () => {
    this.current = null;
  };

  end() {
    const pending = this.current;
    this.current = null;
    pending
      ?.then((id) => this.api.post('/sessions/{id}/end', { params: { id }, keepalive: true }))
      .catch(() => {
        // The server closes stale sessions; nothing to show here.
      });
  }
}

/**
 * One practice session per open lesson, created on the first attempt and ended on page hide or
 * when the lesson closes. A later attempt opens a new session (for example after bfcache).
 */
export function useLessonSession(
  api: ApiClient,
  videoId: string,
): { ensureSession(): Promise<string>; resetSession(): void } {
  const [store] = useState(() => new SessionStore(api, videoId));
  useEffect(() => {
    const onPageHide = () => store.end();
    window.addEventListener('pagehide', onPageHide);
    return () => {
      window.removeEventListener('pagehide', onPageHide);
      store.end();
    };
  }, [store]);
  return { ensureSession: store.ensure, resetSession: store.reset };
}

/**
 * Saves the current sentence of the lesson (F-18, last write wins across devices). `onNotFound`
 * is called on 404: the lesson is gone, for example a removed library lesson (spec 004 US5).
 * `timelineVersion` is sent with each save; `onLessonUpdated` is called on `409 lesson_updated`
 * (spec 005 FR-032).
 */
export function useLessonProgress(
  api: ApiClient,
  videoId: string,
  onNotFound?: () => void,
  timelineVersion?: number | null,
  onLessonUpdated?: () => void,
) {
  const [error, setError] = useState<string | null>(null);
  const save = useCallback(
    (currentSegmentIdx: number) => {
      api
        .put('/progress/{videoId}', {
          params: { videoId },
          body: { currentSegmentIdx, ...versionField(timelineVersion) },
        })
        .then(() => setError(null))
        .catch((err: unknown) => {
          if (onLessonUpdated && isLessonUpdated(err)) onLessonUpdated();
          else if (onNotFound && isApiError(err) && err.status === 404) onNotFound();
          else setError('Không lưu được vị trí câu đang học.');
        });
    },
    [api, videoId, onNotFound, timelineVersion, onLessonUpdated],
  );
  return { saveCurrent: save, progressError: error };
}
