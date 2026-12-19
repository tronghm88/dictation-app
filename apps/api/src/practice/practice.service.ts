import { checkAnswer, displayWords, sentenceScore } from '@dictation/grading';
import { Inject, Injectable, Logger } from '@nestjs/common';
import type { Prisma, SegmentAttempt, VideoStatus } from '@prisma/client';
import { uuidv7 } from 'uuidv7';
import type { AppConfig } from '../common/config/config';
import { APP_CONFIG } from '../common/config/config.module';
import { effectiveLearnerConfig } from '../common/config/learner-config';
import { activeSegmentSql, activeSegmentWhere } from '../common/db/active-segments';
import { loadViewer, readableVideoWhere } from '../common/db/lesson-access';
import { PrismaService } from '../common/db/prisma.service';
import { requireUserId, userScoped } from '../common/db/user-scoped';
import { ProblemException } from '../common/http/problem';
import { CLOCK, type Clock } from '../common/time/clock';
import { userTimeZone } from '../common/time/local-day';
import { ReportsService } from '../reports/reports.service';
import { type ActivityContext, addDailyActivity, recordFirstCompletion } from '../streak/daily-activity';
import {
  type HintUse,
  mergeProgress,
  type ProgressUpdate,
  type StoredProgress,
  type TimeRange,
} from './attempt-progress';
import { firstCheckErrors } from './first-check-errors';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type Outcome = 'completed' | 'skipped' | 'revealed';

export interface FinishInput {
  outcome: Outcome;
  /** Typed text of the first check: used once for accuracy and word errors; never stored as a whole. */
  firstSubmitText?: string | null;
  finalProgress?: ProgressUpdate;
  /** The lesson version the client loaded (spec 005 FR-032); absent from old clients. */
  timelineVersion?: number;
}

export interface AttemptResultDto {
  score: number;
  firstSubmitAccuracy: number | null;
  lessonCompleted: boolean;
}

const notFound = (what: 'session' | 'attempt' | 'video') =>
  new ProblemException(404, { code: `${what}_not_found`, detail: `${what[0]!.toUpperCase()}${what.slice(1)} not found` });

/**
 * Number of original words of the expected text: `revealedWordIdx` indexes these words
 * (`displayWords`, owner decision 2026-12-10), not normalised tokens.
 */
const wordCount = (segment: { text: string; editedText: string | null }): number =>
  displayWords(segment.editedText ?? segment.text).length;

/** 422 when a sent revealed word index is not a word of the expected text. */
function assertRevealedInRange(update: ProgressUpdate | undefined, count: number): void {
  const bad = update?.revealedWordIdx?.find((i) => i >= count);
  if (bad === undefined) return;
  throw new ProblemException(422, {
    code: 'revealed_word_out_of_range',
    detail: `Revealed word index ${bad} is outside the sentence (${count} words)`,
  });
}

/** Accuracy is stored as `real`; 4 decimals keep the stored and the returned value equal. */
const round4 = (n: number): number => Math.round(n * 10_000) / 10_000;

/**
 * Practice sessions, sentence attempts and lesson position (research R11). Sessions and
 * progress carry `user_id`; attempts belong to the user through their session, so every attempt
 * query joins the session and filters by its `user_id` (Principle III).
 */
@Injectable()
export class PracticeService {
  private readonly logger = new Logger(PracticeService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(CLOCK) private readonly clock: Clock,
    private readonly reports: ReportsService,
  ) {}

  /** A lesson the learner may read (spec 004 research R2), or null. */
  private async readableVideo(
    userId: string,
    videoId: string,
  ): Promise<{ id: string; status: VideoStatus; timelineVersion: number } | null> {
    if (!UUID.test(videoId)) return null;
    const viewer = await loadViewer(this.prisma, userId);
    return this.prisma.video.findFirst({
      where: { AND: [{ id: videoId }, readableVideoWhere(viewer, this.config)] },
      select: { id: true, status: true, timelineVersion: true },
    });
  }

  /**
   * 404 when the learner may no longer read the lesson (library access or the library switched
   * off, lesson removed; security review L4). Attempts belong to the learner's own session, but
   * they grade against the lesson's text, so they must not outlive read access.
   */
  private async assertReadable(userId: string, videoId: string): Promise<void> {
    if (!(await this.readableVideo(userId, videoId))) throw notFound('video');
  }

  /** A ready lesson the learner may read (own or readable library lesson), or 404 / 409. */
  private async readyVideo(userId: string, videoId: string): Promise<{ id: string; timelineVersion: number }> {
    const video = await this.readableVideo(userId, videoId);
    if (!video) throw notFound('video');
    if (video.status !== 'ready') {
      throw new ProblemException(409, { code: 'video_not_ready', detail: 'This video is not ready for practice yet' });
    }
    return { id: video.id, timelineVersion: video.timelineVersion };
  }

  async startSession(userId: string, videoId: string): Promise<{ id: string }> {
    const video = await this.readyVideo(userId, videoId);
    const session = await userScoped(this.prisma.practiceSession, userId).create({
      data: { id: uuidv7(), videoId: video.id },
      select: { id: true },
    });
    return { id: session.id };
  }

  /** Sets `ended_at` once; ending an ended session again changes nothing. */
  async endSession(userId: string, sessionId: string): Promise<void> {
    if (!UUID.test(sessionId)) throw notFound('session');
    const sessions = userScoped(this.prisma.practiceSession, userId);
    const { count } = await sessions.updateMany({ where: { id: sessionId, endedAt: null }, data: { endedAt: new Date() } });
    if (count === 0 && (await sessions.count({ where: { id: sessionId } })) === 0) throw notFound('session');
  }

  /**
   * Returns the in-progress attempt of the sentence if there is one (resume, FR-032b), from any
   * session of the learner; otherwise creates a new one (first try or redo, FR-032a). The segment
   * row is locked so parallel calls create at most one in-progress attempt per pass.
   * Only an attempt of the current pass is resumed: one left in progress before the last
   * "restart lesson" stays as it is and a new attempt is created (FR-032a).
   * A sentence retired by the lesson editor, or a sent `timelineVersion` that is not the lesson's
   * → `409 lesson_updated` with the lesson's current `timelineVersion`, so the page reloads the
   * lesson (spec 005 FR-032, research R3).
   */
  async startAttempt(
    userId: string,
    sessionId: string,
    segmentId: string,
    timelineVersion?: number,
  ): Promise<{ attempt: SegmentAttempt; created: boolean }> {
    const session = await userScoped(this.prisma.practiceSession, userId).findFirst({ where: { id: sessionId } });
    if (!session) throw notFound('session');
    if (session.endedAt) {
      throw new ProblemException(409, { code: 'session_ended', detail: 'This practice session has ended; start a new one' });
    }
    await this.assertReadable(userId, session.videoId);
    return this.prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<Array<{ id: string; retired: boolean }>>`
        SELECT id::text, retired_at IS NOT NULL AS retired
        FROM segments WHERE id = ${segmentId}::uuid AND video_id = ${session.videoId}::uuid FOR UPDATE`;
      if (locked.length === 0) {
        throw new ProblemException(422, {
          code: 'segment_not_in_lesson',
          detail: 'The sentence does not belong to the video of this session',
        });
      }
      if (locked[0]!.retired) throw lessonUpdated(await lessonVersion(tx, session.videoId));
      await assertCurrentVersion(tx, session.videoId, timelineVersion);
      const progress = await tx.lessonProgress.findUnique({
        where: { userId_videoId: { userId: requireUserId(userId), videoId: session.videoId } },
        select: { passStartedAt: true },
      });
      const passStartedAt = progress?.passStartedAt ?? null;
      const open = await tx.segmentAttempt.findFirst({
        where: {
          segmentId,
          status: 'in_progress',
          session: { userId: requireUserId(userId) },
          ...(passStartedAt ? { startedAt: { gte: passStartedAt } } : {}),
        },
        orderBy: [{ startedAt: 'desc' }, { id: 'desc' }],
      });
      if (open) return { attempt: open, created: false };
      // Same clock as `pass_started_at` (restartLesson), so pass membership is a plain comparison.
      const attempt = await tx.segmentAttempt.create({ data: { id: uuidv7(), sessionId, segmentId, startedAt: new Date() } });
      return { attempt, created: true };
    });
  }

  /** Locks the learner's attempt row (FOR UPDATE) and returns it, or throws 404. */
  private async lockAttempt(tx: Prisma.TransactionClient, userId: string, attemptId: string): Promise<SegmentAttempt> {
    if (!UUID.test(attemptId)) throw notFound('attempt');
    const rows = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT a.id::text FROM segment_attempts a JOIN practice_sessions s ON s.id = a.session_id
      WHERE a.id = ${attemptId}::uuid AND s.user_id = ${requireUserId(userId)}::uuid
      FOR UPDATE OF a`;
    if (rows.length === 0) throw notFound('attempt');
    return tx.segmentAttempt.findUniqueOrThrow({ where: { id: attemptId } });
  }

  private static stored(a: SegmentAttempt): StoredProgress {
    return {
      replaysFull: a.replaysFull,
      replaysPartial: a.replaysPartial,
      partialRanges: a.partialRanges as unknown as TimeRange[],
      submits: a.submits,
      hintLevel: a.hintLevel,
      revealedWordIdx: a.revealedWordIdx,
      hintsUsed: a.hintsUsed as unknown as HintUse[],
      timeSpentMs: a.timeSpentMs,
    };
  }

  private static progressData(p: StoredProgress): Prisma.SegmentAttemptUpdateInput {
    return {
      ...p,
      partialRanges: p.partialRanges as unknown as Prisma.InputJsonValue,
      hintsUsed: p.hintsUsed as unknown as Prisma.InputJsonValue,
    };
  }

  /**
   * Debounced progress save. 409 when the attempt is already finished, `409 lesson_updated` when
   * the sent `timelineVersion` is not the lesson's (spec 005 FR-032).
   */
  async saveProgress(userId: string, attemptId: string, update: ProgressUpdate, timelineVersion?: number): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const attempt = await this.lockAttempt(tx, userId, attemptId);
      if (attempt.status !== 'in_progress') throw attemptFinished();
      const segment = await tx.segment.findUniqueOrThrow({
        where: { id: attempt.segmentId },
        select: { text: true, editedText: true, videoId: true },
      });
      await this.assertReadable(userId, segment.videoId);
      await assertCurrentVersion(tx, segment.videoId, timelineVersion);
      const count = wordCount(segment);
      assertRevealedInRange(update, count);
      const merged = mergeProgress(PracticeService.stored(attempt), update, count);
      await tx.segmentAttempt.update({ where: { id: attempt.id }, data: PracticeService.progressData(merged) });
    });
  }

  /**
   * Ends an attempt with `outcome` and computes its score and first-check accuracy with
   * `@dictation/grading` against `coalesce(edited_text, text)` and the learner's effective
   * config. A repeated call with the same outcome (client retry) returns the stored result.
   * In the same transaction it stores the word errors of the first check (FR-061), adds the
   * sentence to the local day and records the first completion of the lesson (FR-072). The lesson
   * report is created after the commit, so a report error never undoes or fails practice (FR-069).
   */
  async finish(userId: string, attemptId: string, input: FinishInput): Promise<AttemptResultDto> {
    const { result, firstCompletionOf } = await this.finishInTransaction(userId, attemptId, input);
    if (firstCompletionOf) {
      await this.reports.lessonCompleted(userId, firstCompletionOf).catch((err: unknown) => {
        this.logger.error(`Lesson report failed: ${err instanceof Error ? err.name : 'unknown error'}`);
      });
    }
    return result;
  }

  private finishInTransaction(
    userId: string,
    attemptId: string,
    input: FinishInput,
  ): Promise<{ result: AttemptResultDto; firstCompletionOf: string | null }> {
    return this.prisma.$transaction(async (tx) => {
      const attempt = await this.lockAttempt(tx, userId, attemptId);
      const segment = await tx.segment.findUniqueOrThrow({
        where: { id: attempt.segmentId },
        select: { text: true, editedText: true, videoId: true },
      });
      await this.assertReadable(userId, segment.videoId);

      if (attempt.status !== 'in_progress') {
        if (attempt.status !== input.outcome) throw attemptFinished();
        const result = {
          score: attempt.score ?? 0,
          firstSubmitAccuracy: attempt.firstSubmitAccuracy === null ? null : round4(attempt.firstSubmitAccuracy),
          lessonCompleted: await this.lessonCompleted(tx, userId, segment.videoId),
        };
        return { result, firstCompletionOf: null };
      }
      // a repeated finish (above) returns its stored result; a new one needs the current lesson
      await assertCurrentVersion(tx, segment.videoId, input.timelineVersion);

      const user = await tx.user.findUniqueOrThrow({ where: { id: requireUserId(userId) }, select: { settings: true, timezone: true } });
      const config = effectiveLearnerConfig(user.settings, this.config.defaults);
      const count = wordCount(segment);
      assertRevealedInRange(input.finalProgress, count);
      const progress = mergeProgress(PracticeService.stored(attempt), input.finalProgress ?? {}, count);
      // Partial (time-range) replays are not counted in the score (H-01, H-11).
      const score = sentenceScore(
        { outcome: input.outcome, replays: progress.replaysFull, revealedWords: progress.revealedWordIdx.length },
        config,
      );
      const firstSubmitAccuracy =
        typeof input.firstSubmitText === 'string'
          ? round4(
              checkAnswer({
                expected: segment.editedText ?? segment.text,
                typed: input.firstSubmitText,
                hintLevel: 0,
                revealedWordIdx: [],
                config,
              }).accuracy,
            )
          : null;

      // Parallel finishes of one learner wait here, so the last one sees every sentence and has the
      // latest instant: the completion and its report then include all of them.
      await tx.$executeRaw`SELECT 1 FROM users WHERE id = ${requireUserId(userId)}::uuid FOR NO KEY UPDATE`;
      // one instant for the sentence, its day and the completion: the lesson report ends at it
      const now = this.clock.now();
      await tx.segmentAttempt.update({
        where: { id: attempt.id },
        data: {
          ...PracticeService.progressData(progress),
          status: input.outcome,
          score,
          firstSubmitAccuracy,
          endedAt: now,
        },
      });
      if (typeof input.firstSubmitText === 'string') {
        const errors = firstCheckErrors(segment.editedText ?? segment.text, input.firstSubmitText);
        await tx.wordError.createMany({ data: errors.map((e) => ({ id: uuidv7(), attemptId: attempt.id, ...e })) });
      }

      const activity: ActivityContext = {
        now,
        timeZone: userTimeZone(user.timezone, this.config.quota.timeZone),
        streak: this.config.defaults.streak,
      };
      await addDailyActivity(tx, userId, { sentencesDone: 1 }, activity);
      const lessonCompleted = await this.lessonCompleted(tx, userId, segment.videoId);
      const first = lessonCompleted && (await recordFirstCompletion(tx, userId, segment.videoId, activity));
      return { result: { score, firstSubmitAccuracy, lessonCompleted }, firstCompletionOf: first ? segment.videoId : null };
    });
  }

  /**
   * True when, in the current pass (attempts started at or after `pass_started_at`; all when it
   * is null), the latest attempt of every active sentence of the lesson is finished (completed,
   * skipped or revealed) — FR-072. Retired sentences do not count (spec 005 R3).
   */
  private async lessonCompleted(tx: Prisma.TransactionClient, userId: string, videoId: string): Promise<boolean> {
    const uid = requireUserId(userId);
    const rows = await tx.$queryRaw<Array<{ done: boolean | null }>>`
      SELECT bool_and(latest.status IS NOT NULL AND latest.status <> 'in_progress') AS done
      FROM segments g
      LEFT JOIN lesson_progress p ON p.user_id = ${uid}::uuid AND p.video_id = g.video_id
      LEFT JOIN LATERAL (
        SELECT a.status FROM segment_attempts a JOIN practice_sessions s ON s.id = a.session_id
        WHERE a.segment_id = g.id AND s.user_id = ${uid}::uuid
          AND (p.pass_started_at IS NULL OR a.started_at >= p.pass_started_at)
        ORDER BY a.started_at DESC, a.id DESC LIMIT 1
      ) latest ON true
      WHERE g.video_id = ${videoId}::uuid AND ${activeSegmentSql('g')}`;
    return rows[0]?.done === true;
  }

  /**
   * Restart lesson (FR-032a, US2 scenario 10): starts a new pass at sentence 0. No attempt is
   * changed or deleted; the lesson view, scores and completion then use only attempts started at
   * or after `pass_started_at`.
   */
  async restartLesson(userId: string, videoId: string): Promise<void> {
    const video = await this.readyVideo(userId, videoId);
    const id = requireUserId(userId);
    const passStartedAt = new Date();
    const { timelineVersion } = video; // sentence 0 of the current timeline (spec 005 R8)
    await this.prisma.lessonProgress.upsert({
      where: { userId_videoId: { userId: id, videoId: video.id } },
      create: { userId: id, videoId: video.id, currentSegmentIdx: 0, passStartedAt, timelineVersion },
      update: { currentSegmentIdx: 0, passStartedAt, timelineVersion },
    });
  }

  /**
   * Saves the current sentence (F-18). Last write wins across devices (FR-032). The row stores the
   * lesson's current `timeline_version` (the version the index belongs to, spec 005 R8); a sent
   * `timelineVersion` that is not the current one → `409 lesson_updated`, nothing written.
   */
  async saveLessonProgress(
    userId: string,
    videoId: string,
    currentSegmentIdx: number,
    sentVersion?: number,
  ): Promise<void> {
    const id = requireUserId(userId);
    const video = await this.readableVideo(id, videoId);
    if (!video) throw notFound('video');
    if (sentVersion !== undefined && sentVersion !== video.timelineVersion) throw lessonUpdated(video.timelineVersion);
    const { timelineVersion } = video;
    const exists = await this.prisma.segment.count({
      where: { videoId: video.id, idx: currentSegmentIdx, ...activeSegmentWhere },
    });
    if (exists === 0) {
      throw new ProblemException(422, { code: 'segment_idx_out_of_range', detail: 'The lesson has no sentence with this index' });
    }
    await this.prisma.lessonProgress.upsert({
      where: { userId_videoId: { userId: id, videoId: video.id } },
      create: { userId: id, videoId: video.id, currentSegmentIdx, timelineVersion },
      update: { currentSegmentIdx, timelineVersion },
    });
  }
}

/** The lesson's current timeline version. */
async function lessonVersion(tx: Prisma.TransactionClient, videoId: string): Promise<number> {
  const video = await tx.video.findUniqueOrThrow({ where: { id: videoId }, select: { timelineVersion: true } });
  return video.timelineVersion;
}

/** `409 lesson_updated` when the client sent a version that is not the lesson's (old clients send none). */
async function assertCurrentVersion(tx: Prisma.TransactionClient, videoId: string, sent: number | undefined): Promise<void> {
  if (sent === undefined) return;
  const current = await lessonVersion(tx, videoId);
  if (sent !== current) throw lessonUpdated(current);
}

/** The lesson's timeline changed (spec 005 FR-032): the client reloads the lesson. */
function lessonUpdated(timelineVersion: number): ProblemException {
  return new ProblemException(409, {
    code: 'lesson_updated',
    detail: 'The lesson was updated; reload it',
    timelineVersion,
  });
}

function attemptFinished(): ProblemException {
  return new ProblemException(409, { code: 'attempt_finished', detail: 'This attempt is already finished' });
}
