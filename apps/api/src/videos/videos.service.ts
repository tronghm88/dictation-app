import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  type Cefr,
  Prisma,
  type JobType,
  type QuizTry,
  type SuggestionStatus,
  type Video,
} from '@prisma/client';
import { uuidv7 } from 'uuidv7';
import { AUDIO_STORE, type AudioStore, AudioStoreUnavailable } from '../audio/audio-store';
import { type AudioUrlDto, audioPlayLink } from '../audio/audio-link';
import type { AppConfig } from '../common/config/config';
import { APP_CONFIG } from '../common/config/config.module';
import { loadViewer, readableVideoWhere, type Viewer } from '../common/db/lesson-access';
import { PrismaService } from '../common/db/prisma.service';
import { ProblemException } from '../common/http/problem';
import { userScoped } from '../common/db/user-scoped';
import { CLOCK, type Clock } from '../common/time/clock';
import { quotaDayDate } from '../common/time/quota-day';
import { type LevelEstimateSummary, levelEstimateSummary } from '../ingest/level-estimate-check';
import { dictationStarted } from '../practice/dictation-started';
import { type QuizAnswers, scoreTry } from '../quiz/scoring';
import { QuotaService, releaseQuotaUse } from './quota.service';

/** `Video` of the public contract; a lesson built from a YouTube video or an audio file (spec 002). */
export interface VideoDto {
  id: string;
  source: Video['source'];
  /** null for audio lessons */
  youtubeId: string | null;
  title: string | null;
  durationS: number | null;
  status: Video['status'];
  lastError: string | null;
  createdAt: string;
  /** spec 004 FR-005: `library` for every lesson not owned by the viewer (also one moved from them) */
  origin: 'mine' | 'library';
  /** spec 004 FR-030a: only own lessons can be corrected */
  canCorrect: boolean;
  /** spec 004: machine code of the failure (`too_long`, …) when `failed` */
  errorCode: string | null;
  /** spec 004 FR-028: set while queued or processing */
  progress: VideoProgress | null;
  /** spec 004 FR-028a: true only while queued and the lesson is mine */
  cancellable: boolean;
  /** spec 004 FR-033, FR-038: library lessons only */
  category: { id: string; name: string } | null;
  /** spec 004 FR-033, FR-042: the admin-confirmed level of a library lesson; null for own lessons */
  level: Cefr | null;
  /** spec 004 FR-043: own lessons only (an AI estimate); never sent for library lessons */
  levelEstimate: LevelEstimateSummary | null;
  /** spec 004 FR-034, FR-038: library lessons only, else [] */
  tags: string[];
  /** fast 20261226-062710: the viewer's own category of an own lesson */
  myCategoryId: string | null;
  /** spec 004 FR-017: own lessons only; the latest library suggestion of this lesson */
  suggestion: { status: SuggestionStatus } | null;
}

/**
 * A lesson row with the relations the public `Video` needs (spec 004). Both are optional: a
 * caller that did not load them gets `category: null` / `suggestion: null`.
 */
export type VideoRow = Video & {
  category?: { id: string; name: string } | null;
  /** The viewer's suggestions of this lesson, newest first (only the first is used). */
  suggestions?: Array<{ status: SuggestionStatus }>;
};

/** Prisma `include` for `VideoRow`; the suggestions are scoped to the viewer (Principle III). */
export function videoRowInclude(viewerId: string) {
  return {
    category: { select: { id: true, name: true } },
    suggestions: {
      where: { userId: viewerId },
      select: { status: true },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 1,
    },
  } satisfies Prisma.VideoInclude;
}

/** `waiting` while the job is queued, else the stage the worker reported (research R8). */
export interface VideoProgress {
  stage: string;
  /** 1 = next to be claimed; null while processing */
  queuePosition: number | null;
  /** Today's worker cap is used up (research R7) */
  capReached: boolean;
}

/** `LessonPractice` of the public contract: the state of both exercises (spec 007 FR-034). */
export interface LessonPracticeDto {
  dictation: 'not_started' | 'in_progress' | 'done';
  quiz: 'unavailable' | 'not_started' | 'in_progress' | 'done';
  /** Final score of the latest submitted try; null without one, or with no counted question. */
  quizScore: number | null;
}

/** Job-derived fields of a lesson (spec 004 research R8). */
export interface LessonState {
  errorCode: string | null;
  progress: VideoProgress | null;
  cancellable: boolean;
}

const NO_LESSON_STATE: LessonState = { errorCode: null, progress: null, cancellable: false };

/** Stage shown while processing before the worker reported its first stage. */
const FIRST_STAGE = 'checking';

/** The public `Video` as seen by `viewerId` (origin and correct rights depend on the viewer). */
export function toVideoDto(v: VideoRow, viewerId: string, state: LessonState = NO_LESSON_STATE): VideoDto {
  const mine = v.userId === viewerId;
  const suggestion = mine ? v.suggestions?.[0] : undefined;
  return {
    id: v.id,
    source: v.source,
    youtubeId: v.youtubeId,
    title: v.title,
    durationS: v.durationS,
    status: v.status,
    lastError: v.lastError,
    createdAt: v.createdAt.toISOString(),
    origin: mine ? 'mine' : 'library',
    canCorrect: mine,
    errorCode: state.errorCode,
    progress: state.progress,
    cancellable: state.cancellable,
    category: !mine && v.category ? { id: v.category.id, name: v.category.name } : null,
    myCategoryId: mine ? v.learnerCategoryId : null,
    level: mine ? null : v.cefrLevel,
    tags: mine ? [] : v.tags,
    suggestion: suggestion ? { status: suggestion.status } : null,
    levelEstimate: mine ? levelEstimateSummary(v.levelEstimate) : null,
  };
}

/** `AudioUrl` of the public contract: a short-lived play link (a bearer credential; never logged). */
export type { AudioUrlDto };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** `GET /videos?origin=`: own lessons only, or readable library lessons only. */
export type VideoOriginFilter = 'mine' | 'library';

/**
 * `GET /videos` library filters (spec 004 FR-035, FR-036). They apply to library lessons only;
 * every given filter must match (tags: all of them). A library lesson without a category or level
 * is left out as soon as that filter is set.
 */
export interface LibraryListFilter {
  /** A category id, or `none` for library lessons without a category (fast 20261214-203557) */
  categoryId?: string;
  level?: Cefr;
  /** Normalised tags */
  tags?: string[];
}

/** `LibraryFilters` of the public contract: values used by readable library lessons. */
export interface LibraryFiltersDto {
  categories: Array<{ id: string; name: string }>;
  levels: Cefr[];
  tags: string[];
}

/** `LibraryCategories` of the public contract (fast 20261214-203557). */
export interface LibraryCategoriesDto {
  categories: Array<{ id: string; name: string; lessonCount: number }>;
  uncategorizedCount: number;
}

const CEFR_ORDER: readonly Cefr[] = ['A1', 'A2', 'B1', 'B2', 'C1', 'C2'];

/** Job types that prepare a lesson (not `estimate_level`). */
const LESSON_JOB_TYPES: JobType[] = ['transcribe', 'transcribe_audio'];

/** A learner upload already in the store, ready to be queued (`addUpload`). */
export interface AudioUploadIn {
  /** lower-case hex SHA-256 of the original file */
  sha256: string;
  /** `uploads/{uuid}` (older uploads: `uploads/{userId}/{uuid}`) */
  uploadKey: string;
  title: string;
  sourceName: string | null;
}

const duplicateAudio = (videoId: string): ProblemException =>
  new ProblemException(409, {
    code: 'duplicate_audio',
    detail: 'You already have this audio as a lesson.',
    videoId,
  });

const notFound = (): ProblemException => new ProblemException(404, { code: 'not_found', detail: 'Lesson not found' });
const alreadyStarted = (): ProblemException =>
  new ProblemException(409, {
    code: 'already_started',
    detail: 'The worker has already started this lesson; it can be deleted when it is ready or failed.',
  });

/**
 * The learner's videos (F-01..F-03). Writes are scoped by the learner's id; reads go through
 * `readableVideoWhere` (spec 004 research R2).
 */
@Injectable()
export class VideosService {
  private readonly logger = new Logger(VideosService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly quota: QuotaService,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(AUDIO_STORE) private readonly store: AudioStore,
  ) {}

  /**
   * Adds a video and queues one `transcribe` job. If the learner already has this video, the
   * existing video is returned and no job is created (F-02), whatever its status.
   */
  async add(userId: string, youtubeId: string): Promise<{ video: Video; created: boolean }> {
    const existing = await userScoped(this.prisma.video, userId).findFirst({ where: { youtubeId } });
    if (existing) return { video: existing, created: false };
    try {
      const video = await this.prisma.$transaction(async (tx) => {
        // spec 003 FR-043: at most N videos waiting (queued or processing) per learner, so one
        // learner cannot fill the shared worker. The advisory lock serialises parallel adds of
        // the same learner until commit.
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${userId}))`;
        const limit = this.config.defaults.videos.maxWaitingPerUser;
        const waiting = await userScoped(tx.video, userId).count({ where: { status: { in: ['queued', 'processing'] } } });
        if (waiting >= limit) {
          throw new ProblemException(409, {
            code: 'too_many_waiting',
            detail: `At most ${limit} videos can wait for preparation. Try again when one is ready.`,
            limit,
          });
        }
        const v = await userScoped(tx.video, userId).create({ data: { id: uuidv7(), youtubeId, status: 'queued' } });
        await userScoped(tx.job, userId).create({ data: { id: uuidv7(), type: 'transcribe', refId: v.id } });
        // spec 004 FR-022: daily quota; a refusal rolls back the lesson and its job
        await this.quota.assertAndUse(tx, userId, v.id);
        return v;
      });
      return { video, created: true };
    } catch (err) {
      // Two parallel adds of the same video: the unique (user_id, youtube_id) keeps one.
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        const video = await userScoped(this.prisma.video, userId).findFirst({ where: { youtubeId } });
        if (video) return { video, created: false };
      }
      throw err;
    }
  }

  /**
   * Checks of `POST /videos/audio` that run before the body is read (spec 002 FR-014): the daily
   * quota (`409 quota_reached`, read-only) and the 003 waiting limit (`409 too_many_waiting`).
   * `addUpload` repeats both in its transaction.
   */
  async precheckUpload(userId: string): Promise<void> {
    await this.quota.check(userId);
    await this.assertWaitingLimit(this.prisma, userId);
  }

  /**
   * Queues a learner upload that is already in the store under `upload.uploadKey` (spec 002 US5,
   * 004 research R10): in one transaction the duplicate check (`409 duplicate_audio` with the
   * learner's existing `videoId`), the waiting limit, the `videos` row (`source=audio`,
   * `status=queued`, `upload_key`), one `transcribe_audio` job and the quota use. Any refusal
   * rolls everything back; the caller then deletes the stored object.
   */
  async addUpload(userId: string, upload: AudioUploadIn): Promise<Video> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${userId}))`;
        const duplicate = await userScoped(tx.video, userId).findFirst({
          where: { audioSha256: upload.sha256 },
          select: { id: true },
        });
        if (duplicate) throw duplicateAudio(duplicate.id);
        await this.assertWaitingLimit(tx, userId);
        const v = await userScoped(tx.video, userId).create({
          data: {
            id: uuidv7(),
            source: 'audio',
            status: 'queued',
            audioSha256: upload.sha256,
            uploadKey: upload.uploadKey,
            title: upload.title,
            sourceName: upload.sourceName,
          },
        });
        await userScoped(tx.job, userId).create({ data: { id: uuidv7(), type: 'transcribe_audio', refId: v.id } });
        await this.quota.assertAndUse(tx, userId, v.id);
        return v;
      });
    } catch (err) {
      // A parallel upload of the same content: the unique (user_id, audio_sha256) keeps one.
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        const winner = await userScoped(this.prisma.video, userId).findFirst({
          where: { audioSha256: upload.sha256 },
          select: { id: true },
        });
        if (winner) throw duplicateAudio(winner.id);
      }
      throw err;
    }
  }

  /** spec 003 FR-043 for uploads: at most N lessons waiting (queued or processing) per learner. */
  private async assertWaitingLimit(db: Prisma.TransactionClient, userId: string): Promise<void> {
    const limit = this.config.defaults.videos.maxWaitingPerUser;
    const waiting = await userScoped(db.video, userId).count({ where: { status: { in: ['queued', 'processing'] } } });
    if (waiting >= limit) {
      throw new ProblemException(409, {
        code: 'too_many_waiting',
        detail: `At most ${limit} videos can wait for preparation. Try again when one is ready.`,
        limit,
      });
    }
  }

  /**
   * Own lessons and the library lessons the learner may read (spec 004 research R2), newest
   * first; `origin` keeps only one of the two groups.
   */
  async list(userId: string, origin?: VideoOriginFilter, filter: LibraryListFilter = {}): Promise<VideoRow[]> {
    const viewer = await loadViewer(this.prisma, userId);
    const only: Prisma.VideoWhereInput[] =
      origin === 'mine' ? [{ userId: viewer.userId }] : origin === 'library' ? [{ userId: { not: viewer.userId } }] : [];
    const library: Prisma.VideoWhereInput = {
      userId: { not: viewer.userId },
      ...(filter.categoryId ? { categoryId: filter.categoryId === 'none' ? null : filter.categoryId } : {}),
      ...(filter.level ? { cefrLevel: filter.level } : {}),
      ...(filter.tags && filter.tags.length > 0 ? { tags: { hasEvery: filter.tags } } : {}),
    };
    const filtered = Object.keys(library).length > 1 ? [{ OR: [{ userId: viewer.userId }, library] }] : [];
    // Learners see a library lesson only once it is ready (fast 20261214-203557); own lessons in
    // every status.
    const readyLibrary: Prisma.VideoWhereInput = { OR: [{ userId: viewer.userId }, { status: 'ready' }] };
    return this.prisma.video.findMany({
      where: { AND: [readableVideoWhere(viewer, this.config), readyLibrary, ...only, ...filtered] },
      include: videoRowInclude(viewer.userId),
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
  }

  /**
   * The learner's state of both exercises on `videos` (spec 007 FR-034), with a fixed number of
   * queries for the whole list. Null while the quiz is off: the lists then look as before. A
   * submitted try means `done`, also during a retake; an open try on a replaced quiz is ignored.
   * `videos` must already be readable by `userId` (list).
   */
  async practice(userId: string, videos: Video[]): Promise<Map<string, LessonPracticeDto> | null> {
    const { enabled, minQuestions } = this.config.quiz;
    if (!enabled) return null;
    const videoIds = videos.map((v) => v.id);
    const where = { videoId: { in: videoIds } };
    const [started, completions, tries, quizzes] = await Promise.all([
      dictationStarted(this.prisma, userId, videoIds),
      userScoped(this.prisma.lessonCompletion, userId).findMany({ where, select: { videoId: true } }) as Promise<
        Array<{ videoId: string }>
      >,
      userScoped(this.prisma.quizTry, userId).findMany({
        where,
        orderBy: { number: 'desc' },
        include: { quiz: { select: { retiredAt: true } } },
      }) as Promise<Array<QuizTry & { quiz: { retiredAt: Date | null } }>>,
      this.prisma.quiz.findMany({
        where: { ...where, retiredAt: null },
        select: {
          videoId: true,
          _count: { select: { questions: { where: { supersededAt: null, removedAt: null } } } },
        },
      }),
    ]);
    const completed = new Set(completions.map((c) => c.videoId));
    const startable = new Set(quizzes.filter((q) => q._count.questions >= minQuestions).map((q) => q.videoId));
    const open = new Set(tries.filter((t) => !t.submittedAt && !t.quiz.retiredAt).map((t) => t.videoId));
    const latest = new Map<string, QuizTry>();
    for (const t of tries) if (t.submittedAt && !latest.has(t.videoId)) latest.set(t.videoId, t);
    const questions = await this.prisma.quizQuestion.findMany({
      where: { id: { in: [...latest.values()].flatMap((t) => t.questionIds) } },
      select: { id: true, answerIdx: true, removedAt: true },
    });
    const byId = new Map(questions.map((q) => [q.id, q]));
    const finalScore = (t: QuizTry): number | null =>
      scoreTry(
        t.questionIds.flatMap((id) => {
          const q = byId.get(id);
          return q ? [{ id, answerIdx: q.answerIdx, removed: q.removedAt !== null }] : [];
        }),
        {},
        (t.answers ?? {}) as QuizAnswers,
      ).finalScore;

    return new Map(
      videos.map((v) => {
        const submitted = latest.get(v.id);
        let quiz: LessonPracticeDto['quiz'] = 'unavailable';
        if (submitted) quiz = 'done';
        else if (open.has(v.id)) quiz = 'in_progress';
        else if (v.status === 'ready' && v.quizState === 'ready' && startable.has(v.id)) quiz = 'not_started';
        const dictation = completed.has(v.id) ? 'done' : started.has(v.id) ? 'in_progress' : 'not_started';
        return [v.id, { dictation, quiz, quizScore: submitted ? finalScore(submitted) : null }];
      }),
    );
  }

  /**
   * `GET /library/filters` (spec 004 FR-035): categories (by position), levels (A1…C2) and tags
   * (alphabetical) used by the library lessons the learner may read. `404 not_found` when the
   * learner cannot see the library (switch off or no access).
   */
  async libraryFilters(userId: string): Promise<LibraryFiltersDto> {
    const viewer = await loadViewer(this.prisma, userId);
    if (!this.config.library.enabled || !viewer.libraryAccess) {
      throw new ProblemException(404, { code: 'not_found', detail: 'The library is not available' });
    }
    const where: Prisma.VideoWhereInput = { AND: [readableVideoWhere(viewer, this.config), { userId: viewer.libraryId }] };
    const [categories, levels, tags] = await Promise.all([
      this.prisma.libraryCategory.findMany({
        where: { videos: { some: where } },
        select: { id: true, name: true },
        orderBy: [{ position: 'asc' }, { createdAt: 'asc' }],
      }),
      this.prisma.video.findMany({
        where: { AND: [where, { cefrLevel: { not: null } }] },
        distinct: ['cefrLevel'],
        select: { cefrLevel: true },
      }),
      this.prisma.$queryRaw<Array<{ tag: string }>>`
        SELECT DISTINCT t AS tag FROM videos v, unnest(v.tags) AS t
        WHERE v.user_id = ${viewer.libraryId}::uuid AND v.removed_at IS NULL
        ORDER BY t`,
    ]);
    const used = new Set(levels.map((l) => l.cefrLevel));
    return {
      categories,
      levels: CEFR_ORDER.filter((l) => used.has(l)),
      tags: tags.map((t) => t.tag),
    };
  }

  /**
   * `GET /library/categories` (fast 20261214-203557): categories in the admin's order with the
   * number of ready library lessons the learner may read; empty categories are left out.
   * `404 not_found` when the learner cannot see the library.
   */
  async libraryCategories(userId: string): Promise<LibraryCategoriesDto> {
    const viewer = await loadViewer(this.prisma, userId);
    if (!this.config.library.enabled || !viewer.libraryAccess) {
      throw new ProblemException(404, { code: 'not_found', detail: 'The library is not available' });
    }
    const ready: Prisma.VideoWhereInput = {
      AND: [readableVideoWhere(viewer, this.config), { userId: viewer.libraryId, status: 'ready' }],
    };
    const [categories, uncategorizedCount] = await Promise.all([
      this.prisma.libraryCategory.findMany({
        where: { videos: { some: ready } },
        select: { id: true, name: true, _count: { select: { videos: { where: ready } } } },
        orderBy: [{ position: 'asc' }, { createdAt: 'asc' }],
      }),
      this.prisma.video.count({ where: { AND: [ready, { categoryId: null }] } }),
    ]);
    return {
      categories: categories.map((c) => ({ id: c.id, name: c.name, lessonCount: c._count.videos })),
      uncategorizedCount,
    };
  }

  /**
   * `POST /videos/{id}/suggest` (spec 004 FR-014, FR-018): suggests an own lesson for the
   * library. Needs library access and the library switched on, else 404 (as for any lesson that
   * is not the learner's own). `409 not_ready` unless ready; `409 already_suggested` while one is
   * pending (also a parallel request: partial unique index); `409 already_in_library` when the
   * library has this YouTube video or audio content.
   */
  async suggest(userId: string, id: string): Promise<{ status: 'pending' }> {
    const viewer = await loadViewer(this.prisma, userId);
    if (!this.config.library.enabled || !viewer.libraryAccess || !UUID.test(id)) throw notFound();
    const video = await userScoped(this.prisma.video, viewer.userId).findFirst({
      where: { id },
      select: { id: true, status: true, youtubeId: true, audioSha256: true },
    });
    if (!video) throw notFound();
    if (video.status !== 'ready') {
      throw new ProblemException(409, { code: 'not_ready', detail: 'Only a ready lesson can be suggested.' });
    }
    if (await this.inLibrary(viewer, video)) {
      throw new ProblemException(409, { code: 'already_in_library', detail: 'This video is already in the library.' });
    }
    const alreadySuggested = (): ProblemException =>
      new ProblemException(409, { code: 'already_suggested', detail: 'This lesson is already waiting for review.' });
    const pending = await userScoped(this.prisma.librarySuggestion, viewer.userId).count({
      where: { videoId: video.id, status: 'pending' },
    });
    if (pending > 0) throw alreadySuggested();
    try {
      await userScoped(this.prisma.librarySuggestion, viewer.userId).create({
        data: { id: uuidv7(), videoId: video.id, status: 'pending' },
      });
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') throw alreadySuggested();
      throw err;
    }
    return { status: 'pending' };
  }

  /** The library (also a removed lesson: its unique keys still hold) has this video / audio content. */
  private async inLibrary(
    viewer: Viewer,
    video: { youtubeId: string | null; audioSha256: string | null },
  ): Promise<boolean> {
    const same: Prisma.VideoWhereInput[] = [
      ...(video.youtubeId ? [{ youtubeId: video.youtubeId }] : []),
      ...(video.audioSha256 ? [{ audioSha256: video.audioSha256 }] : []),
    ];
    if (same.length === 0) return false;
    const n = await userScoped(this.prisma.video, viewer.libraryId).count({ where: { OR: same } });
    return n > 0;
  }

  /**
   * Play link of an audio lesson the learner may read (spec 002 FR-024b; spec 004 research R2:
   * own, readable library, moved from the learner). 404 when not readable, 409 `not_audio` for a
   * YouTube lesson, 502/503 from the store.
   */
  async audioUrl(userId: string, videoId: string): Promise<AudioUrlDto> {
    const viewer = await loadViewer(this.prisma, userId);
    const video = UUID.test(videoId)
      ? await this.prisma.video.findFirst({
          where: { AND: [{ id: videoId }, readableVideoWhere(viewer, this.config)] },
          select: { source: true, audioKey: true },
        })
      : null;
    if (!video) throw new ProblemException(404, { code: 'video_not_found', detail: 'Video not found' });
    return audioPlayLink(this.store, this.config.defaults.audio.urlTtlS, video);
  }

  /**
   * Progress, cancel flag and error code of `videos` (research R8), from each lesson's latest
   * preparation job. `queuePosition` = 1 + queued jobs of active accounts (library included)
   * ordered before it by `(created_at, id)`, the order the shared worker claims in.
   * `videos` must already be readable by `userId` (list / add).
   */
  async lessonStates(userId: string, videos: Video[]): Promise<Map<string, LessonState>> {
    const states = new Map<string, LessonState>();
    const pending = videos.filter((v) => v.status !== 'ready');
    if (pending.length === 0) return states;
    const ids = pending.map((v) => v.id);
    const owners = [...new Set(pending.map((v) => v.userId))];
    const capDay = quotaDayDate(this.clock.now(), this.config.quota.timeZone);
    const [jobs, cap] = await Promise.all([
      this.prisma.$queryRaw<
        Array<{ refId: string; status: string; stage: string | null; errorCode: string | null; position: bigint | null }>
      >`
        SELECT DISTINCT ON (j.ref_id) j.ref_id::text AS "refId", j.status::text AS status, j.stage,
               j.error_code AS "errorCode",
               CASE WHEN j.status = 'queued' THEN (
                 SELECT count(*) FROM jobs q
                 JOIN users u ON u.id = q.user_id AND u.status = 'active'
                 WHERE q.status = 'queued' AND (q.created_at, q.id) < (j.created_at, j.id)
               ) + 1 END AS position
        FROM jobs j
        WHERE j.ref_id = ANY(${ids}::uuid[]) AND j.user_id = ANY(${owners}::uuid[])
          AND j.type = ANY(${LESSON_JOB_TYPES}::job_type[])
        ORDER BY j.ref_id, j.created_at DESC, j.id DESC`,
      this.prisma.workerDayCount.findUnique({ where: { day: capDay }, select: { claimed: true } }),
    ]);
    const dailyCap = this.config.worker.dailyJobCap; // null = no cap (fast 20261225-121500)
    const capReached = dailyCap !== null && (cap?.claimed ?? 0) >= dailyCap;
    const byVideo = new Map(jobs.map((j) => [j.refId, j]));
    for (const v of pending) {
      const job = byVideo.get(v.id);
      let progress: VideoProgress | null = null;
      if (v.status === 'queued') {
        progress = { stage: 'waiting', queuePosition: job?.position != null ? Number(job.position) : null, capReached };
      } else if (v.status === 'processing') {
        progress = { stage: job?.stage ?? FIRST_STAGE, queuePosition: null, capReached };
      }
      states.set(v.id, {
        errorCode: v.status === 'failed' ? (job?.errorCode ?? null) : null,
        progress,
        cancellable: v.status === 'queued' && v.userId === userId,
      });
    }
    return states;
  }

  /**
   * `DELETE /videos/{id}` (contracts/public-api-delta.md), own lessons only (library: 404).
   * - `queued` → cancel: the job row is locked `FOR UPDATE` (the claim skips locked rows), the
   *   lesson and its job are deleted only while the job is still queued, the quota use is
   *   released, then the uploaded original is deleted (best effort). A claim that won → 409.
   * - `processing` → `409 already_started`.
   * - `ready` / `failed` → the stored audio first (`deleteAudioObject`), then the row and its
   *   cascades; the quota is not given back (spec 004 clarification Q3).
   */
  async delete(userId: string, id: string): Promise<void> {
    if (!UUID.test(id)) throw notFound();
    const video = await userScoped(this.prisma.video, userId).findFirst({ where: { id } });
    if (!video) throw notFound();
    if (video.status === 'processing') throw alreadyStarted();
    if (video.status === 'queued') return this.cancel(userId, video);

    await this.deleteAudioObject(video);
    await this.prisma.$transaction(async (tx) => {
      await userScoped(tx.job, userId).deleteMany({ where: { refId: video.id } });
      await userScoped(tx.video, userId).deleteMany({ where: { id: video.id } });
    });
  }

  private async cancel(userId: string, video: Video): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const jobs = await tx.$queryRaw<Array<{ status: string }>>`
        SELECT status::text AS status FROM jobs
        WHERE ref_id = ${video.id}::uuid AND user_id = ${userId}::uuid
        FOR UPDATE`;
      if (jobs.some((j) => j.status !== 'queued')) throw alreadyStarted();
      const current = await userScoped(tx.video, userId).findFirst({ where: { id: video.id }, select: { status: true } });
      if (!current) throw notFound();
      if (current.status !== 'queued') throw alreadyStarted();
      await releaseQuotaUse(tx, userId, video.id);
      await userScoped(tx.job, userId).deleteMany({ where: { refId: video.id } });
      await userScoped(tx.video, userId).deleteMany({ where: { id: video.id } });
    });
    if (video.uploadKey) {
      // The lesson is gone; a store error leaves an orphan original but must not undo the cancel.
      await this.store.delete(video.uploadKey).catch((err: unknown) => {
        this.logger.warn(`Cancel: the uploaded original could not be deleted (${errorName(err)})`);
      });
    }
  }

  /**
   * Deletes the stored audio of a ready/failed audio lesson before its row (spec 002 FR-027,
   * Principle I): the playback file and a leftover original upload. If the store cannot be
   * reached → `502 audio_store_unavailable` and the row is kept, so the learner can try again.
   * YouTube lessons have nothing stored.
   */
  private async deleteAudioObject(video: Video): Promise<void> {
    if (video.source !== 'audio') return;
    const keys = [video.audioKey, video.uploadKey].filter((k): k is string => k !== null);
    try {
      for (const key of keys) await this.store.delete(key);
    } catch (err) {
      if (!(err instanceof AudioStoreUnavailable)) throw err;
      throw new ProblemException(502, {
        code: 'audio_store_unavailable',
        detail: 'The audio could not be deleted right now. Nothing was changed; try again later.',
      });
    }
  }
}

function errorName(err: unknown): string {
  return err instanceof Error ? err.name : 'unknown error';
}
