import { Inject, Injectable } from '@nestjs/common';
import type { Cefr, Prisma, QuizQuestion, QuizQuestionType } from '@prisma/client';
import { uuidv7 } from 'uuidv7';
import { auditDetail, AuditService } from '../audit/audit.service';
import type { AppConfig } from '../common/config/config';
import { APP_CONFIG } from '../common/config/config.module';
import { libraryAccountId, loadViewer, readableVideoWhere } from '../common/db/lesson-access';
import { PrismaService } from '../common/db/prisma.service';
import { userScoped } from '../common/db/user-scoped';
import { ProblemException } from '../common/http/problem';
import { validateBody } from '../common/http/validate';
import { CLOCK, type Clock } from '../common/time/clock';
import { editableLessonWhere, lessonNotFound, UUID } from '../lesson-editor/editor-data';
import type { EditorActor } from '../lesson-editor/editor-types';
import { cleanText, type EvidenceSentence, openQuizJob, queueQuizJob, removeQuestion } from './quiz-store';

/** `EditorQuizQuestion` of the public contract: an active question with its answer. */
export interface EditorQuizQuestionDto {
  id: string;
  type: QuizQuestionType;
  text: string;
  options: string[];
  answerIdx: number;
  evidence: EvidenceSentence[];
}

/** `EditorQuiz`. */
export interface EditorQuizDto {
  state: 'ready' | 'preparing' | 'unavailable' | 'off';
  outOfDate: boolean;
  levelDiffers: boolean;
  level: Cefr | null;
  promptVersion: string | null;
  model: string | null;
  jobOpen: boolean;
  questions: EditorQuizQuestionDto[];
}

/** `QuizQuestionEditRequest`. */
const EDIT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['text', 'options', 'answerIdx'],
  properties: {
    text: { type: 'string', minLength: 1, maxLength: 300 },
    options: { type: 'array', minItems: 3, maxItems: 3, items: { type: 'string', minLength: 1, maxLength: 200 } },
    answerIdx: { type: 'integer', minimum: 0, maximum: 2 },
  },
} as const;

interface EditInput {
  text: string;
  options: string[];
  answerIdx: number;
}

type Db = Prisma.TransactionClient;

const questionNotFound = (): ProblemException =>
  new ProblemException(404, { code: 'not_found', detail: 'This question does not exist.' });

const conflict = (code: string, detail: string): ProblemException => new ProblemException(409, { code, detail });

function actorOf(actor: EditorActor) {
  const ip = actor.ip ? { ip: actor.ip } : {};
  return actor.kind === 'admin' ? { adminId: actor.adminId, ...ip } : { actorUserId: actor.userId, ...ip };
}

/**
 * Changing quizzes (spec 007 US5, contracts/staff-api.md). Moderators and the admin work on
 * library lessons only (every other lesson is 404) and each change is audited; a learner may ask
 * for a new quiz of their own lesson. Nothing here reads a learner's tries (FR-043). Writes lock
 * the lesson row, so they wait for `storeQuiz` and for each other.
 */
@Injectable()
export class QuizEditorService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  /** The active quiz of a library lesson with answers and evidence, and the two notices. */
  async read(videoId: string): Promise<EditorQuizDto> {
    const libraryId = await libraryAccountId(this.prisma);
    const video = await this.libraryLesson(videoId, libraryId);
    const [quiz, job] = await Promise.all([
      this.prisma.quiz.findFirst({
        where: { videoId: video.id, retiredAt: null },
        include: { questions: { where: { supersededAt: null, removedAt: null }, orderBy: { position: 'asc' } } },
      }),
      openQuizJob(this.prisma, libraryId, video.id),
    ]);
    const { enabled, minQuestions } = this.config.quiz;
    let state: EditorQuizDto['state'] = 'off';
    if (enabled) {
      if (video.quizState === null || video.quizState === 'queued') state = 'preparing';
      else state = video.quizState === 'ready' && (quiz?.questions.length ?? 0) >= minQuestions ? 'ready' : 'unavailable';
    }
    return {
      state,
      outOfDate: quiz !== null && quiz.timelineVersion < video.timelineVersion,
      levelDiffers: quiz !== null && video.cefrLevel !== null && quiz.level !== video.cefrLevel,
      level: quiz?.level ?? null,
      promptVersion: quiz?.promptVersion ?? null,
      model: quiz?.model ?? null,
      jobOpen: job !== null,
      questions: quiz?.questions.map(toEditorQuestion) ?? [],
    };
  }

  /**
   * A new version of a question (type, position and evidence kept); the old row is superseded, so
   * submitted tries do not change (FR-038). `409 question_changed` when the id is not active.
   */
  async edit(actor: EditorActor, questionId: string, body: unknown): Promise<EditorQuizQuestionDto> {
    const input = checkEdit(body);
    const libraryId = await libraryAccountId(this.prisma);
    return this.prisma.$transaction(async (tx) => {
      const { videoId } = await this.lockQuestion(tx, questionId, libraryId);
      const old = await tx.quizQuestion.findUniqueOrThrow({
        where: { id: questionId },
        include: { quiz: { select: { retiredAt: true } } },
      });
      if (old.supersededAt || old.removedAt || old.quiz.retiredAt) {
        throw conflict('question_changed', 'This question was changed. Reload the quiz.');
      }
      await tx.quizQuestion.update({ where: { id: old.id }, data: { supersededAt: this.clock.now() } });
      const created = await tx.quizQuestion.create({
        data: {
          id: uuidv7(),
          quizId: old.quizId,
          position: old.position,
          type: old.type,
          ...input,
          evidence: old.evidence as Prisma.InputJsonValue,
        },
      });
      const fields = (['text', 'options', 'answerIdx'] as const).filter(
        (f) => JSON.stringify(input[f]) !== JSON.stringify(old[f]),
      );
      await this.audit.record(
        {
          kind: 'quiz_question_edit',
          outcome: 'success',
          ...actorOf(actor),
          detail: auditDetail.quizQuestionEdit(videoId, old.id, created.id, fields),
        },
        tx,
      );
      return toEditorQuestion(created);
    });
  }

  /** Removes a question, all versions. A repeat, or an older id, changes nothing. */
  async remove(actor: EditorActor, questionId: string): Promise<void> {
    const libraryId = await libraryAccountId(this.prisma);
    await this.prisma.$transaction(async (tx) => {
      const { videoId, quizId, position } = await this.lockQuestion(tx, questionId, libraryId);
      if ((await removeQuestion(tx, quizId, position, this.clock.now())) === 0) return;
      await this.audit.record(
        {
          kind: 'quiz_question_remove',
          outcome: 'success',
          ...actorOf(actor),
          detail: auditDetail.quizQuestionRemove(videoId, questionId),
        },
        tx,
      );
    });
  }

  /** Staff: a new quiz of a library lesson, without a limit; the open job when there is one. */
  async recreate(actor: EditorActor, videoId: string): Promise<{ jobId: string }> {
    const libraryId = await libraryAccountId(this.prisma);
    const video = await this.libraryLesson(videoId, libraryId);
    return this.prisma.$transaction(async (tx) => {
      await lockLesson(tx, video.id);
      const { jobId, created } = await queueQuizJob(tx, libraryId, video.id);
      if (created) {
        await this.audit.record(
          {
            kind: 'quiz_recreate_request',
            outcome: 'success',
            ...actorOf(actor),
            detail: auditDetail.quizRecreateRequest(video.id, jobId),
          },
          tx,
        );
      }
      return { jobId };
    });
  }

  /**
   * A learner asks for a new quiz of their own lesson, at most `QUIZ_MAX_RECREATE` times per
   * lesson (FR-037). It uses no lesson quota; the job counts toward the worker cap when claimed.
   * 404 not readable, `403 not_owner`, 409 `video_not_ready`, `quiz_unavailable` (quiz off),
   * `quiz_job_open` (also while the first quiz is being prepared), `recreate_limit`.
   */
  async recreateOwn(userId: string, videoId: string): Promise<void> {
    const viewer = await loadViewer(this.prisma, userId);
    const video = UUID.test(videoId)
      ? await this.prisma.video.findFirst({
          where: { AND: [{ id: videoId }, readableVideoWhere(viewer, this.config)] },
          select: { id: true, userId: true, status: true },
        })
      : null;
    if (!video) throw new ProblemException(404, { code: 'video_not_found', detail: 'Video not found' });
    if (video.userId !== userId) {
      throw new ProblemException(403, { code: 'not_owner', detail: 'Only your own lessons' });
    }
    if (video.status !== 'ready') throw conflict('video_not_ready', 'This video is not ready for practice yet');
    const { enabled, maxRecreate } = this.config.quiz;
    if (!enabled) throw conflict('quiz_unavailable', 'Quizzes are not available');
    await this.prisma.$transaction(async (tx) => {
      const lesson = await lockLesson(tx, video.id);
      if (lesson.quizState === null || lesson.quizState === 'queued' || (await openQuizJob(tx, userId, video.id))) {
        throw conflict('quiz_job_open', 'A quiz is already being created for this lesson');
      }
      if (lesson.recreateCount >= maxRecreate) {
        throw conflict('recreate_limit', 'No new quiz can be asked for this lesson any more');
      }
      await userScoped(tx.video, userId).updateMany({
        where: { id: video.id },
        data: { quizRecreateCount: { increment: 1 } },
      });
      await queueQuizJob(tx, userId, video.id);
    });
  }

  private async libraryLesson(videoId: string, libraryId: string) {
    const video = UUID.test(videoId)
      ? await this.prisma.video.findFirst({
          where: editableLessonWhere(videoId, libraryId),
          select: { id: true, quizState: true, timelineVersion: true, cefrLevel: true },
        })
      : null;
    if (!video) throw lessonNotFound();
    return video;
  }

  /** A question of a library lesson, with the lesson row locked; 404 otherwise. */
  private async lockQuestion(tx: Db, questionId: string, libraryId: string) {
    const question = UUID.test(questionId)
      ? await tx.quizQuestion.findFirst({
          where: { id: questionId, quiz: { video: { userId: libraryId, removedAt: null, status: 'ready' } } },
          select: { quizId: true, position: true, quiz: { select: { videoId: true } } },
        })
      : null;
    if (!question) throw questionNotFound();
    await lockLesson(tx, question.quiz.videoId);
    return { videoId: question.quiz.videoId, quizId: question.quizId, position: question.position };
  }
}

/** Locks the lesson row and returns its quiz fields as they are now. */
async function lockLesson(tx: Db, videoId: string): Promise<{ quizState: string | null; recreateCount: number }> {
  const [row] = await tx.$queryRaw<Array<{ quizState: string | null; recreateCount: number }>>`
    SELECT quiz_state::text AS "quizState", quiz_recreate_count AS "recreateCount"
    FROM videos WHERE id = ${videoId}::uuid FOR NO KEY UPDATE`;
  if (!row) throw lessonNotFound();
  return row;
}

/** The trimmed edit; 422 for a bad shape, an empty string or two equal options (case ignored). */
function checkEdit(body: unknown): EditInput {
  const raw = validateBody<EditInput>(EDIT_SCHEMA, body, 422);
  const input = { text: cleanText(raw.text), options: raw.options.map(cleanText), answerIdx: raw.answerIdx };
  const reason = !input.text
    ? { path: '/text', message: 'must not be empty' }
    : input.options.some((o) => !o)
      ? { path: '/options', message: 'must not be empty' }
      : new Set(input.options.map((o) => o.toLowerCase())).size !== input.options.length
        ? { path: '/options', message: 'must be different' }
        : null;
  if (reason) {
    throw new ProblemException(422, { code: 'validation_error', title: 'Invalid request body', errors: [reason] });
  }
  return input;
}

function toEditorQuestion(q: QuizQuestion): EditorQuizQuestionDto {
  return {
    id: q.id,
    type: q.type,
    text: q.text,
    options: q.options,
    answerIdx: q.answerIdx,
    evidence: q.evidence as unknown as EvidenceSentence[],
  };
}
