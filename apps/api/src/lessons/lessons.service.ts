import { vocabStillMatches } from '@dictation/grading';
import { Inject, Injectable } from '@nestjs/common';
import type { Segment, SegmentReportKind } from '@prisma/client';
import { uuidv7 } from 'uuidv7';
import type { AppConfig } from '../common/config/config';
import { APP_CONFIG } from '../common/config/config.module';
import { effectiveLearnerConfig, type LearnerConfig } from '../common/config/learner-config';
import { PrismaService } from '../common/db/prisma.service';
import { requireUserId, userScoped } from '../common/db/user-scoped';
import { ProblemException } from '../common/http/problem';
import { type AttemptProgressDto, toAttemptProgress } from '../practice/attempt-progress';
import { toVideoDto, type VideoDto } from '../videos/videos.service';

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
  config: LearnerConfig;
}

type VocabRow = VocabItemDto & { segmentId: string };

const segmentNotFound = () => new ProblemException(404, { code: 'segment_not_found', detail: 'Sentence not found' });

/**
 * Lesson content of the learner's own videos (research R15) and sentence corrections and
 * reports (F-15, F-16). Segments and vocabulary have no `user_id`; they are reached only through
 * a video that was first found with the learner's id (Principle III).
 */
@Injectable()
export class LessonsService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  async getLesson(userId: string, videoId: string): Promise<LessonDto> {
    const video = UUID.test(videoId) ? await userScoped(this.prisma.video, userId).findFirst({ where: { id: videoId } }) : null;
    if (!video) throw new ProblemException(404, { code: 'video_not_found', detail: 'Video not found' });
    if (video.status !== 'ready') {
      throw new ProblemException(409, { code: 'video_not_ready', detail: 'This video is not ready for practice yet' });
    }

    const [segments, vocab, progress, statuses, user] = await Promise.all([
      this.prisma.segment.findMany({ where: { videoId: video.id }, orderBy: { idx: 'asc' } }),
      this.vocabRows(video.id),
      userScoped(this.prisma.lessonProgress, userId).findFirst({ where: { videoId: video.id } }),
      this.latestStatuses(userId, video.id),
      this.prisma.user.findUniqueOrThrow({ where: { id: requireUserId(userId) }, select: { settings: true } }),
    ]);

    const currentSegmentIdx = progress?.currentSegmentIdx ?? 0;
    const current = segments.find((s) => s.idx === currentSegmentIdx);
    const open = current
      ? await this.prisma.segmentAttempt.findFirst({
          where: { segmentId: current.id, status: 'in_progress', session: { userId: requireUserId(userId) } },
          orderBy: [{ startedAt: 'desc' }, { id: 'desc' }],
        })
      : null;

    const vocabBySegment = new Map<string, VocabRow[]>();
    for (const v of vocab) vocabBySegment.set(v.segmentId, [...(vocabBySegment.get(v.segmentId) ?? []), v]);
    return {
      video: toVideoDto(video),
      segments: segments.map((s) => toLessonSegment(s, vocabBySegment.get(s.id) ?? [])),
      progress: { currentSegmentIdx, openAttempt: open ? toAttemptProgress(open) : null },
      segmentStatus: segments.map((s) => ({ segmentId: s.id, status: statuses.get(s.id) ?? 'none' })),
      config: effectiveLearnerConfig(user.settings, this.config.defaults),
    };
  }

  /** The learner's own segment, or 404 (also for another learner's segment). */
  private async ownSegment(userId: string, segmentId: string): Promise<Segment> {
    const segment = UUID.test(segmentId)
      ? await this.prisma.segment.findFirst({ where: { id: segmentId, video: { userId: requireUserId(userId) } } })
      : null;
    if (!segment) throw segmentNotFound();
    return segment;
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
    const segment = await this.ownSegment(userId, segmentId);
    await userScoped(this.prisma.segmentReport, userId).create({
      data: { id: uuidv7(), segmentId: segment.id, kind, note },
    });
  }

  /** Vocabulary of a video (or one segment); `word_range` is int4range, read with lower/upper. */
  private vocabRows(videoId: string, segmentId?: string): Promise<VocabRow[]> {
    return this.prisma.$queryRaw<VocabRow[]>`
      SELECT v.id::text, v.segment_id::text AS "segmentId", v.type::text, v.text, v.lemma,
             lower(v.word_range) AS "wordFrom", upper(v.word_range) - 1 AS "wordTo", v.pos,
             v.meaning_en AS "meaningEn", v.meaning_vi AS "meaningVi", v.cefr::text
      FROM vocab_items v JOIN segments g ON g.id = v.segment_id
      WHERE g.video_id = ${videoId}::uuid AND (${segmentId ?? null}::uuid IS NULL OR g.id = ${segmentId ?? null}::uuid)
      ORDER BY g.idx, lower(v.word_range), v.id`;
  }

  /** Status of the latest attempt per segment (for the lesson outline). */
  private async latestStatuses(userId: string, videoId: string): Promise<Map<string, SegmentStatus>> {
    const rows = await this.prisma.$queryRaw<Array<{ segmentId: string; status: SegmentStatus }>>`
      SELECT DISTINCT ON (a.segment_id) a.segment_id::text AS "segmentId", a.status::text AS status
      FROM segment_attempts a
      JOIN practice_sessions s ON s.id = a.session_id
      JOIN segments g ON g.id = a.segment_id
      WHERE s.user_id = ${requireUserId(userId)}::uuid AND g.video_id = ${videoId}::uuid
      ORDER BY a.segment_id, a.started_at DESC, a.id DESC`;
    return new Map(rows.map((r) => [r.segmentId, r.status]));
  }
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
