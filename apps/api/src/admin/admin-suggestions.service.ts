import { Inject, Injectable, Logger } from '@nestjs/common';
import { type LessonSource, Prisma, type SuggestionStatus } from '@prisma/client';
import { uuidv7 } from 'uuidv7';
import { AUDIO_STORE, type AudioStore, newAudioKey } from '../audio/audio-store';
import { storeCall } from '../audio/store-call';
import { auditDetail, AuditService } from '../audit/audit.service';
import { maskEmail } from '../auth/email';
import { activeSegmentSql, activeSegmentWhere } from '../common/db/active-segments';
import { libraryAccountId } from '../common/db/lesson-access';
import { PrismaService } from '../common/db/prisma.service';
import { ProblemException } from '../common/http/problem';
import { normaliseTags } from '../library/tags';
import { categoryExists, categoryNotFound, type LibraryMetaInput } from './admin-library.service';

/** `AdminSuggestion` of the admin contract (spec 004 FR-015, FR-047). */
export interface AdminSuggestionDto {
  id: string;
  status: SuggestionStatus;
  createdAt: string;
  /** Masked email of the suggesting learner (`ne***@example.com`). */
  learner: string;
  lesson: { id: string; title: string | null; source: LessonSource; durationS: number | null };
  /** Estimate of the suggested lesson, shown as the suggested level (FR-047). */
  levelEstimate: Prisma.JsonValue | null;
}

export interface AdminSuggestionDetailDto extends AdminSuggestionDto {
  sentences: Array<{ idx: number; text: string; translationVi: string | null }>;
}

export interface AdminSuggestionPageDto {
  items: AdminSuggestionDto[];
  pendingCount: number;
}

export interface ApproveResultDto {
  libraryVideoId: string;
  /** Other pending suggestions of the same video rejected with this approval (FR-018). */
  autoRejected: number;
}

interface Actor {
  adminId: string;
  ip?: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const SUGGESTION_SELECT = {
  id: true,
  status: true,
  createdAt: true,
  user: { select: { email: true } },
  video: { select: { id: true, title: true, source: true, durationS: true, levelEstimate: true } },
} satisfies Prisma.LibrarySuggestionSelect;

type SuggestionRow = Prisma.LibrarySuggestionGetPayload<{ select: typeof SUGGESTION_SELECT }>;

const notFound = (): ProblemException => new ProblemException(404, { code: 'not_found', detail: 'Suggestion not found' });
const statusChanged = (status: SuggestionStatus | null): ProblemException =>
  new ProblemException(409, {
    code: 'status_changed',
    detail: 'This suggestion was already decided. Reload the list.',
    currentStatus: status,
  });
const alreadyInLibrary = (videoId: string | null): ProblemException =>
  new ProblemException(409, {
    code: 'already_in_library',
    detail: 'This video is already in the library. The suggestion was rejected.',
    ...(videoId ? { videoId } : {}),
  });

/** The learner's lesson as locked for an approval. */
interface SourceLesson {
  id: string;
  userId: string;
  status: string;
  source: LessonSource;
  youtubeId: string | null;
  audioSha256: string | null;
  audioKey: string | null;
}

type Decision =
  | { kind: 'approved'; libraryVideoId: string; videoId: string; autoRejectedIds: string[] }
  | { kind: 'in_library'; libraryVideoId: string | null; videoId: string };

/**
 * Learner suggestions for the library (spec 004 US4, research R4). Admins see the suggested
 * lesson's content (amended Principle III) and the learner only as a masked email, never their
 * practice data. Decisions lock the suggestion row, so two admins (or a double click) cannot both
 * decide: the loser gets `409 status_changed`.
 */
@Injectable()
export class AdminSuggestionsService {
  private readonly logger = new Logger(AdminSuggestionsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    @Inject(AUDIO_STORE) private readonly store: AudioStore,
  ) {}

  /** Newest first; `status` filters (the admin page asks for `pending`). */
  async list(status?: SuggestionStatus): Promise<AdminSuggestionPageDto> {
    const [rows, pendingCount] = await Promise.all([
      this.prisma.librarySuggestion.findMany({
        where: status ? { status } : {},
        select: SUGGESTION_SELECT,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      }),
      this.prisma.librarySuggestion.count({ where: { status: 'pending' } }),
    ]);
    return { items: rows.map(toDto), pendingCount };
  }

  /** One suggestion with the sentences the library copy would get (active ones, `edited_text` folded in). */
  async get(id: string): Promise<AdminSuggestionDetailDto> {
    const row = UUID.test(id)
      ? await this.prisma.librarySuggestion.findUnique({ where: { id }, select: SUGGESTION_SELECT })
      : null;
    if (!row) throw notFound();
    const segments = await this.prisma.segment.findMany({
      where: { videoId: row.video.id, ...activeSegmentWhere },
      orderBy: { idx: 'asc' },
      select: { idx: true, text: true, editedText: true, translationVi: true },
    });
    return {
      ...toDto(row),
      sentences: segments.map((s) => ({ idx: s.idx, text: s.editedText ?? s.text, translationVi: s.translationVi })),
    };
  }

  /**
   * Approves a pending suggestion (FR-016, FR-018, research R4). One transaction:
   * 1. lock the suggestion (`409 status_changed` unless pending) and the learner's lesson;
   * 2. if the library already has this video / audio content → the suggestion is rejected
   *    automatically and the answer is `409 already_in_library`;
   * 3. copy the `videos` row (new id, library owner, `origin = suggestion`, category/level/tags of
   *    the form), its words, segments (`edited_text` folded into `text`) and vocabulary with
   *    `INSERT … SELECT`; an audio lesson's playback file is copied in the store before commit
   *    (and the copy is deleted when the transaction fails);
   * 4. mark it approved and reject other pending suggestions of the same video.
   * The learner's own lesson and progress are not touched.
   */
  async approve(id: string, meta: LibraryMetaInput, actor: Actor): Promise<ApproveResultDto> {
    if (!UUID.test(id)) throw notFound();
    const tags = normaliseTags(meta.tags);
    if (meta.categoryId !== null && !(await categoryExists(this.prisma, meta.categoryId))) throw categoryNotFound();
    const libraryId = await libraryAccountId(this.prisma);

    let copiedKey: string | null = null;
    let decision: Decision;
    try {
      decision = await this.prisma.$transaction(
        async (tx): Promise<Decision> => {
          const video = await this.lockPending(tx, id);
          const existing = await tx.video.findFirst({
            where: { userId: libraryId, ...sameContent(video) },
            select: { id: true },
          });
          if (existing) {
            await this.decide(tx, id, 'rejected', actor, { autoRejected: true });
            return { kind: 'in_library', libraryVideoId: existing.id, videoId: video.id };
          }
          if (video.status !== 'ready') {
            throw new ProblemException(409, { code: 'not_ready', detail: 'The suggested lesson is not ready.' });
          }

          const libraryVideoId = uuidv7();
          if (video.source === 'audio' && video.audioKey) {
            const fromKey = video.audioKey;
            const toKey = newAudioKey();
            copiedKey = toKey;
            await storeCall(() => this.store.copy(fromKey, toKey));
          }
          await copyLesson(tx, video.id, libraryVideoId, libraryId, copiedKey, {
            categoryId: meta.categoryId,
            cefrLevel: meta.cefrLevel,
            tags,
          });
          await this.decide(tx, id, 'approved', actor, { libraryVideoId });
          const autoRejectedIds = await this.rejectOthers(tx, id, video, libraryId, actor);
          return { kind: 'approved', libraryVideoId, videoId: video.id, autoRejectedIds };
        },
        { timeout: 60_000 },
      );
    } catch (err) {
      await this.deleteOrphan(copiedKey);
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2003') throw categoryNotFound();
      // a parallel approval of the same video won the library's unique (user_id, youtube_id / audio_sha256)
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') return this.rejectAsInLibrary(id, actor);
      throw err;
    }

    if (decision.kind === 'in_library') {
      await this.audit.record({
        kind: 'suggestion_reject',
        outcome: 'already_in_library',
        adminId: actor.adminId,
        ip: actor.ip,
        detail: auditDetail.suggestionReject(id, decision.videoId),
      });
      throw alreadyInLibrary(decision.libraryVideoId);
    }
    await this.audit.record({
      kind: 'suggestion_approve',
      outcome: 'success',
      adminId: actor.adminId,
      ip: actor.ip,
      detail: auditDetail.suggestionApprove(id, decision.videoId, decision.libraryVideoId, decision.autoRejectedIds),
    });
    return { libraryVideoId: decision.libraryVideoId, autoRejected: decision.autoRejectedIds.length };
  }

  /** Rejects a pending suggestion (FR-017) → 200; `409 status_changed` when already decided. */
  async reject(id: string, actor: Actor): Promise<void> {
    if (!UUID.test(id)) throw notFound();
    const videoId = await this.prisma.$transaction(async (tx) => {
      const video = await this.lockPending(tx, id);
      await this.decide(tx, id, 'rejected', actor, {});
      return video.id;
    });
    await this.audit.record({
      kind: 'suggestion_reject',
      outcome: 'success',
      adminId: actor.adminId,
      ip: actor.ip,
      detail: auditDetail.suggestionReject(id, videoId),
    });
  }

  /** Locks the suggestion and its lesson; 404 unknown, `409 status_changed` unless pending. */
  private async lockPending(tx: Prisma.TransactionClient, id: string): Promise<SourceLesson> {
    const rows = await tx.$queryRaw<Array<{ status: SuggestionStatus; videoId: string; userId: string }>>`
      SELECT status::text AS status, video_id::text AS "videoId", user_id::text AS "userId"
      FROM library_suggestions WHERE id = ${id}::uuid FOR UPDATE`;
    const s = rows[0];
    if (!s) throw notFound();
    if (s.status !== 'pending') throw statusChanged(s.status);
    const lessons = await tx.$queryRaw<SourceLesson[]>`
      SELECT id::text AS id, user_id::text AS "userId", status::text AS status, source::text AS source,
             youtube_id AS "youtubeId", audio_sha256 AS "audioSha256", audio_key AS "audioKey"
      FROM videos WHERE id = ${s.videoId}::uuid AND user_id = ${s.userId}::uuid FOR SHARE`;
    const lesson = lessons[0];
    if (!lesson) throw notFound();
    return lesson;
  }

  private async decide(
    tx: Prisma.TransactionClient,
    id: string,
    status: 'approved' | 'rejected',
    actor: Actor,
    extra: { libraryVideoId?: string; autoRejected?: boolean },
  ): Promise<void> {
    await tx.librarySuggestion.update({
      where: { id },
      data: {
        status,
        decidedAt: new Date(),
        decidedByAdminId: actor.adminId,
        ...(extra.libraryVideoId ? { libraryVideoId: extra.libraryVideoId } : {}),
        ...(extra.autoRejected ? { autoRejected: true } : {}),
      },
    });
  }

  /** Other pending suggestions of the same YouTube video / audio content (FR-018). */
  private async rejectOthers(
    tx: Prisma.TransactionClient,
    id: string,
    video: SourceLesson,
    libraryId: string,
    actor: Actor,
  ): Promise<string[]> {
    const others = await tx.librarySuggestion.findMany({
      where: {
        id: { not: id },
        status: 'pending',
        video: { userId: { not: libraryId }, ...sameContent(video) },
      },
      select: { id: true },
    });
    const ids = others.map((o) => o.id);
    if (ids.length > 0) {
      await tx.librarySuggestion.updateMany({
        where: { id: { in: ids }, status: 'pending' },
        data: { status: 'rejected', autoRejected: true, decidedAt: new Date(), decidedByAdminId: actor.adminId },
      });
    }
    return ids;
  }

  /** After a lost race on the library's unique keys: reject this suggestion and answer 409. */
  private async rejectAsInLibrary(id: string, actor: Actor): Promise<never> {
    const libraryId = await libraryAccountId(this.prisma);
    const decided = await this.prisma.$transaction(async (tx) => {
      const video = await this.lockPending(tx, id);
      const existing = await tx.video.findFirst({ where: { userId: libraryId, ...sameContent(video) }, select: { id: true } });
      await this.decide(tx, id, 'rejected', actor, { autoRejected: true });
      return { videoId: video.id, libraryVideoId: existing?.id ?? null };
    });
    await this.audit.record({
      kind: 'suggestion_reject',
      outcome: 'already_in_library',
      adminId: actor.adminId,
      ip: actor.ip,
      detail: auditDetail.suggestionReject(id, decided.videoId),
    });
    throw alreadyInLibrary(decided.libraryVideoId);
  }

  /** Best effort: the copy is not referenced by any row when the transaction failed. */
  private async deleteOrphan(key: string | null): Promise<void> {
    if (!key) return;
    await this.store.delete(key).catch((err: unknown) => {
      this.logger.warn(`Approve: an orphan audio copy could not be deleted (${err instanceof Error ? err.name : 'unknown error'})`);
    });
  }
}

/** The same YouTube video, or the same audio content. */
function sameContent(video: Pick<SourceLesson, 'source' | 'youtubeId' | 'audioSha256'>): Prisma.VideoWhereInput {
  if (video.source === 'youtube' && video.youtubeId) return { youtubeId: video.youtubeId };
  if (video.audioSha256) return { audioSha256: video.audioSha256 };
  return { id: { in: [] } };
}

/**
 * Copies one lesson into the library with `INSERT … SELECT` (research R4): the `videos` row, the
 * words, the segments (`edited_text` folded into `text`) and the vocabulary, all with new ids
 * (uuidv7, mapped by segment `idx` and by vocabulary id). Learners' practice rows are not copied.
 * Only active sentences and their vocabulary are copied, with their editor `words` (spec 005 R3,
 * R4); the copy starts at `timeline_version` 0 like a new lesson. The active quiz and its active
 * questions are copied too (spec 007 data-model §8).
 */
async function copyLesson(
  tx: Prisma.TransactionClient,
  fromId: string,
  toId: string,
  libraryId: string,
  audioKey: string | null,
  meta: LibraryMetaInput,
): Promise<void> {
  await tx.$executeRaw`
    INSERT INTO videos (id, user_id, source, youtube_id, audio_sha256, audio_key, audio_bytes, title, duration_s,
                        status, pipeline_version, origin, category_id, cefr_level, tags, level_estimate,
                        quiz_state, created_at, updated_at)
    SELECT ${toId}::uuid, ${libraryId}::uuid, source, youtube_id, audio_sha256, ${audioKey}::text, audio_bytes, title,
           duration_s, 'ready', pipeline_version, 'suggestion', ${meta.categoryId}::uuid, ${meta.cefrLevel}::cefr,
           ${meta.tags}::text[], level_estimate,
           -- the copy has no quiz job: left as NULL, the sweeper queues one
           NULLIF(quiz_state, 'queued'), now(), now()
    FROM videos WHERE id = ${fromId}::uuid`;
  await copyQuiz(tx, fromId, toId);
  await tx.$executeRaw`
    INSERT INTO words (video_id, data) SELECT ${toId}::uuid, data FROM words WHERE video_id = ${fromId}::uuid`;

  const segs = await tx.segment.findMany({ where: { videoId: fromId, ...activeSegmentWhere }, select: { idx: true } });
  if (segs.length > 0) {
    const idxs = segs.map((s) => s.idx);
    const ids = segs.map(() => uuidv7());
    await tx.$executeRaw`
      INSERT INTO segments (id, video_id, idx, start, "end", text, edited_text, translation_vi, word_from, word_to,
                            speech_rate, low_confidence_word_idx, proper_nouns, words, enrich_pending)
      SELECT m.id, ${toId}::uuid, s.idx, s.start, s."end", coalesce(s.edited_text, s.text), NULL, s.translation_vi,
             s.word_from, s.word_to, s.speech_rate, s.low_confidence_word_idx, s.proper_nouns, s.words, false
      FROM segments s JOIN unnest(${idxs}::int[], ${ids}::uuid[]) AS m(idx, id) ON m.idx = s.idx
      WHERE s.video_id = ${fromId}::uuid AND ${activeSegmentSql('s')}`;
  }

  const vocab = await tx.vocabItem.findMany({
    where: { segment: { videoId: fromId, ...activeSegmentWhere } },
    select: { id: true },
  });
  if (vocab.length > 0) {
    const oldIds = vocab.map((v) => v.id);
    const newIds = vocab.map(() => uuidv7());
    await tx.$executeRaw`
      INSERT INTO vocab_items (id, segment_id, type, text, lemma, word_range, pos, meaning_en, meaning_vi, cefr)
      SELECT m.new_id, ns.id, v.type, v.text, v.lemma, v.word_range, v.pos, v.meaning_en, v.meaning_vi, v.cefr
      FROM vocab_items v
      JOIN unnest(${oldIds}::uuid[], ${newIds}::uuid[]) AS m(old_id, new_id) ON m.old_id = v.id
      JOIN segments os ON os.id = v.segment_id AND ${activeSegmentSql('os')}
      JOIN segments ns ON ns.video_id = ${toId}::uuid AND ns.idx = os.idx`;
  }
}

/** The active quiz of a lesson and its active questions, with new ids; no tries, no reports. */
async function copyQuiz(tx: Prisma.TransactionClient, fromId: string, toId: string): Promise<void> {
  const quiz = await tx.quiz.findFirst({
    where: { videoId: fromId, retiredAt: null },
    include: { questions: { where: { supersededAt: null, removedAt: null }, orderBy: { position: 'asc' } } },
  });
  if (!quiz) return;
  const quizId = uuidv7();
  const { level, promptVersion, model } = quiz;
  await tx.quiz.create({ data: { id: quizId, videoId: toId, level, promptVersion, model, timelineVersion: 0 } });
  await tx.quizQuestion.createMany({
    data: quiz.questions.map((q) => ({
      id: uuidv7(),
      quizId,
      position: q.position,
      type: q.type,
      text: q.text,
      options: q.options,
      answerIdx: q.answerIdx,
      evidence: q.evidence as Prisma.InputJsonValue,
    })),
  });
}

function toDto(r: SuggestionRow): AdminSuggestionDto {
  return {
    id: r.id,
    status: r.status,
    createdAt: r.createdAt.toISOString(),
    learner: maskEmail(r.user.email),
    lesson: { id: r.video.id, title: r.video.title, source: r.video.source, durationS: r.video.durationS },
    levelEstimate: r.video.levelEstimate ?? null,
  };
}
