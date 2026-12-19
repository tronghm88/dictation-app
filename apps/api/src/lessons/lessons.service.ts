import { vocabStillMatches } from '@dictation/grading';
import { mapPosition, type Sentence } from '@dictation/timeline';
import { Inject, Injectable } from '@nestjs/common';
import type { Prisma, Segment, SegmentReportKind } from '@prisma/client';
import { uuidv7 } from 'uuidv7';
import type { AppConfig } from '../common/config/config';
import { APP_CONFIG } from '../common/config/config.module';
import { effectiveLearnerConfig, type LearnerConfig } from '../common/config/learner-config';
import { activeSegmentSql, activeSegmentWhere } from '../common/db/active-segments';
import { libraryAccountId, loadViewer, readableVideoWhere } from '../common/db/lesson-access';
import { PrismaService } from '../common/db/prisma.service';
import { requireUserId, userScoped } from '../common/db/user-scoped';
import { ProblemException } from '../common/http/problem';
import { type AttemptProgressDto, toAttemptProgress } from '../practice/attempt-progress';
import { toVideoDto, type VideoDto, videoRowInclude } from '../videos/videos.service';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface VocabItemDto {
  id: string;
  type: string;
  text: string;
  lemma: string;
  wordFrom: number;
  wordTo: number;
  pos: string;
  meaningEn: string;
  meaningVi: string;
  cefr: string | null;
}

/** `LessonSegment` of the public contract. No word timings (clarification Q4). */
export interface LessonSegmentDto {
  id: string;
  idx: number;
  start: number;
  end: number;
  text: string;
  editedText: string | null;
  translationVi: string | null;
  lowConfidenceWordIdx: number[];
  properNouns: string[];
  vocab: VocabItemDto[];
}

export type SegmentStatus = 'none' | 'in_progress' | 'completed' | 'skipped' | 'revealed';

export interface LessonDto {
  video: VideoDto;
  segments: LessonSegmentDto[];
  progress: { currentSegmentIdx: number; openAttempt: AttemptProgressDto | null };
  segmentStatus: Array<{ segmentId: string; status: SegmentStatus }>;
  /** Per segment in idx order: score of the latest finished attempt of the current pass, else null. */
  segmentScore: Array<number | null>;
  config: LearnerConfig;
  /** The lesson's timeline version (spec 005 R8); sent back with attempt and progress calls. */
  timelineVersion: number;
}

type VocabRow = VocabItemDto & { segmentId: string };

const segmentNotFound = () => new ProblemException(404, { code: 'segment_not_found', detail: 'Sentence not found' });

/**
 * Lesson content (research R15) and sentence corrections and reports (F-15, F-16). Segments and
 * vocabulary have no `user_id`; they are reached only through a video the learner may read
 * (`readableVideoWhere`, spec 004 research R2: own lessons and readable library lessons).
 * Corrections stay on the learner's own lessons (Principle III).
 */
@Injectable()
export class LessonsService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  async getLesson(userId: string, videoId: string): Promise<LessonDto> {
    const video = UUID.test(videoId)
      ? await this.prisma.video.findFirst({
          where: { AND: [{ id: videoId }, await this.readable(userId)] },
          include: videoRowInclude(requireUserId(userId)),
        })
      : null;
    if (!video) throw new ProblemException(404, { code: 'video_not_found', detail: 'Video not found' });
    if (video.status !== 'ready') {
      throw new ProblemException(409, { code: 'video_not_ready', detail: 'This video is not ready for practice yet' });
    }

    const [segments, vocab, progress, perSegment, user] = await Promise.all([
      this.prisma.segment.findMany({ where: { videoId: video.id, ...activeSegmentWhere }, orderBy: { idx: 'asc' } }),
      this.vocabRows(video.id),
      userScoped(this.prisma.lessonProgress, userId).findFirst({ where: { videoId: video.id } }),
      this.passResults(userId, video.id),
      this.prisma.user.findUniqueOrThrow({ where: { id: requireUserId(userId) }, select: { settings: true } }),
    ]);

    const currentSegmentIdx = progress
      ? await this.remapPosition(userId, video.id, video.timelineVersion, progress, segments)
      : 0;
    const current = segments.find((s) => s.idx === currentSegmentIdx);
    // Only an attempt of the current pass is resumed; one left in progress before a restart is not.
    const passStartedAt = progress?.passStartedAt ?? null;
    const open = current
      ? await this.prisma.segmentAttempt.findFirst({
          where: {
            segmentId: current.id,
            status: 'in_progress',
            session: { userId: requireUserId(userId) },
            ...(passStartedAt ? { startedAt: { gte: passStartedAt } } : {}),
          },
          orderBy: [{ startedAt: 'desc' }, { id: 'desc' }],
        })
      : null;

    const vocabBySegment = new Map<string, VocabRow[]>();
    for (const v of vocab) vocabBySegment.set(v.segmentId, [...(vocabBySegment.get(v.segmentId) ?? []), v]);
    return {
      video: toVideoDto(video, userId),
      segments: segments.map((s) => toLessonSegment(s, vocabBySegment.get(s.id) ?? [])),
      progress: { currentSegmentIdx, openAttempt: open ? toAttemptProgress(open) : null },
      segmentStatus: segments.map((s) => ({ segmentId: s.id, status: perSegment.get(s.id)?.status ?? 'none' })),
      segmentScore: segments.map((s) => perSegment.get(s.id)?.score ?? null),
      config: effectiveLearnerConfig(user.settings, this.config.defaults),
      timelineVersion: video.timelineVersion,
    };
  }

  /**
   * Lazy remap of the learner's position after timeline saves (spec 005 FR-030, research R8). When
   * the stored position belongs to an older version, the start time of that sentence is taken from
   * the version's `timeline_versions.snapshot` (version 0's snapshot when the row is missing) and
   * mapped with `mapPosition` to the active sentences, in one step however many versions behind.
   * The write is scoped by the learner's `user_id` and by the version it read, so it never
   * overwrites a newer position stored meanwhile. Returns the position to show.
   */
  private async remapPosition(
    userId: string,
    videoId: string,
    currentVersion: number,
    progress: { currentSegmentIdx: number; timelineVersion: number },
    active: ReadonlyArray<{ start: number; end: number }>,
  ): Promise<number> {
    if (progress.timelineVersion >= currentVersion) return progress.currentSegmentIdx;
    const snapshots = await this.prisma.timelineVersion.findMany({
      where: { videoId, version: { in: [0, progress.timelineVersion] } },
      select: { version: true, snapshot: true },
    });
    const snapshot =
      snapshots.find((s) => s.version === progress.timelineVersion) ?? snapshots.find((s) => s.version === 0);
    const old = snapshotSentences(snapshot?.snapshot);
    const next = active.map((s) => ({ start: s.start, end: s.end, words: [] }));
    const idx =
      old.length > 0
        ? mapPosition(old, next, progress.currentSegmentIdx)
        : Math.min(progress.currentSegmentIdx, Math.max(active.length - 1, 0));
    await userScoped(this.prisma.lessonProgress, userId).updateMany({
      where: { videoId, timelineVersion: progress.timelineVersion },
      data: { currentSegmentIdx: idx, timelineVersion: currentVersion },
    });
    return idx;
  }

  /** Lessons the learner may read (spec 004 research R2). */
  private async readable(userId: string): Promise<Prisma.VideoWhereInput> {
    return readableVideoWhere(await loadViewer(this.prisma, userId), this.config);
  }

  /** An active segment of a lesson the learner may read (read, report), or 404 (retired: spec 005 R3). */
  private async readableSegment(userId: string, segmentId: string): Promise<Segment> {
    const segment = UUID.test(segmentId)
      ? await this.prisma.segment.findFirst({
          where: { id: segmentId, ...activeSegmentWhere, video: await this.readable(userId) },
        })
      : null;
    if (!segment) throw segmentNotFound();
    return segment;
  }

  /**
   * The learner's own segment (correct). A segment of a library lesson the learner may read →
   * `403 library_read_only` (spec 004 research R5, FR-030a); any other segment → 404.
   */
  private async ownSegment(userId: string, segmentId: string): Promise<Segment> {
    const segment = UUID.test(segmentId)
      ? await this.prisma.segment.findFirst({
          where: { id: segmentId, ...activeSegmentWhere, video: { userId: requireUserId(userId) } },
        })
      : null;
    if (segment) return segment;
    await this.readableSegment(userId, segmentId); // 404 when the learner cannot read it either
    throw new ProblemException(403, {
      code: 'library_read_only',
      detail: 'Library lessons cannot be corrected. Report the sentence instead.',
    });
  }

  /**
   * Stores (or with `null` removes) the learner's correction of the expected answer (FR-030).
   * The segment belongs to the learner's own copy of the video, so no other learner is affected.
   */
  async correctSegment(userId: string, segmentId: string, editedText: string | null): Promise<LessonSegmentDto> {
    const segment = await this.ownSegment(userId, segmentId);
    const updated = await this.prisma.segment.update({ where: { id: segment.id }, data: { editedText } });
    return toLessonSegment(updated, await this.vocabRows(segment.videoId, segment.id));
  }

  async reportSegment(userId: string, segmentId: string, kind: SegmentReportKind, note: string | null): Promise<void> {
    const segment = await this.readableSegment(userId, segmentId);
    const libraryId = await libraryAccountId(this.prisma);
    // spec 005 data-model §5: the lesson, whether it is a library lesson, and the sentence as it
    // was at report time. The share lock keeps a parallel move to the library (which updates the
    // row FOR UPDATE) from changing the owner between the read and the insert (security M1).
    await this.prisma.$transaction(async (tx) => {
      const [owner] = await tx.$queryRaw<Array<{ userId: string }>>`
        SELECT user_id::text AS "userId" FROM videos WHERE id = ${segment.videoId}::uuid FOR SHARE`;
      await userScoped(tx.segmentReport, userId).create({
        data: {
          id: uuidv7(),
          segmentId: segment.id,
          kind,
          note,
          videoId: segment.videoId,
          onLibrary: owner?.userId === libraryId,
          snapshotText: segment.editedText ?? segment.text,
          snapshotStart: segment.start,
          snapshotEnd: segment.end,
        },
      });
    });
  }

  /**
   * Vocabulary of the active sentences of a video (or one segment); `word_range` is int4range,
   * read with lower/upper. Items of retired sentences are kept for notebook links, not shown.
   */
  private vocabRows(videoId: string, segmentId?: string): Promise<VocabRow[]> {
    return this.prisma.$queryRaw<VocabRow[]>`
      SELECT v.id::text, v.segment_id::text AS "segmentId", v.type::text, v.text, v.lemma,
             lower(v.word_range) AS "wordFrom", upper(v.word_range) - 1 AS "wordTo", v.pos,
             v.meaning_en AS "meaningEn", v.meaning_vi AS "meaningVi", v.cefr::text
      FROM vocab_items v JOIN segments g ON g.id = v.segment_id
      WHERE g.video_id = ${videoId}::uuid AND ${activeSegmentSql('g')}
        AND (${segmentId ?? null}::uuid IS NULL OR g.id = ${segmentId ?? null}::uuid)
      ORDER BY g.idx, lower(v.word_range), v.id`;
  }

  /**
   * Per segment, from the learner's attempts of the current pass (started at or after
   * `lesson_progress.pass_started_at`; all attempts when it is null): the status of the latest
   * attempt (lesson outline) and the score of the latest finished attempt.
   */
  private async passResults(
    userId: string,
    videoId: string,
  ): Promise<Map<string, { status: SegmentStatus; score: number | null }>> {
    const rows = await this.prisma.$queryRaw<Array<{ segmentId: string; status: SegmentStatus; score: number | null }>>`
      WITH pass AS (
        SELECT a.segment_id, a.status, a.score, a.started_at, a.id
        FROM segment_attempts a
        JOIN practice_sessions s ON s.id = a.session_id
        JOIN segments g ON g.id = a.segment_id
        LEFT JOIN lesson_progress p ON p.user_id = s.user_id AND p.video_id = g.video_id
        WHERE s.user_id = ${requireUserId(userId)}::uuid AND g.video_id = ${videoId}::uuid
          AND (p.pass_started_at IS NULL OR a.started_at >= p.pass_started_at)
      )
      SELECT latest.segment_id::text AS "segmentId", latest.status::text AS status, finished.score::int AS score
      FROM (
        SELECT DISTINCT ON (segment_id) segment_id, status FROM pass ORDER BY segment_id, started_at DESC, id DESC
      ) latest
      LEFT JOIN (
        SELECT DISTINCT ON (segment_id) segment_id, score FROM pass
        WHERE status <> 'in_progress' ORDER BY segment_id, started_at DESC, id DESC
      ) finished ON finished.segment_id = latest.segment_id`;
    return new Map(rows.map((r) => [r.segmentId, { status: r.status, score: r.score }]));
  }
}

/** Start and end of each sentence of a `timeline_versions.snapshot` (`[{start, end, words}]`). */
function snapshotSentences(json: Prisma.JsonValue | undefined): Sentence[] {
  if (!Array.isArray(json)) return [];
  return json.flatMap((s) => {
    const o = s as { start?: unknown; end?: unknown } | null;
    return o && typeof o.start === 'number' && typeof o.end === 'number' ? [{ start: o.start, end: o.end, words: [] }] : [];
  });
}

/**
 * `vocab` = the segment's items. They are filtered by `vocabStillMatches` when the learner
 * corrected the answer (FR-030a).
 */
function toLessonSegment(s: Segment, vocab: readonly VocabRow[]): LessonSegmentDto {
  const items = vocab
    .filter((v) => s.editedText === null || vocabStillMatches(v.text, s.editedText))
    .map(({ segmentId: _segmentId, ...item }) => item);
  return {
    id: s.id,
    idx: s.idx,
    start: s.start,
    end: s.end,
    text: s.text,
    editedText: s.editedText,
    translationVi: s.translationVi,
    lowConfidenceWordIdx: s.lowConfidenceWordIdx,
    properNouns: s.properNouns,
    vocab: items,
  };
}
