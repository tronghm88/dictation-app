import { Inject, Injectable } from '@nestjs/common';
import type { Cefr, LessonSource, LessonTab, Prisma, QuizQuestion, QuizQuestionType, QuizTry } from '@prisma/client';
import { uuidv7 } from 'uuidv7';
import type { AppConfig } from '../common/config/config';
import { APP_CONFIG } from '../common/config/config.module';
import { libraryAccountId, loadViewer, readableVideoWhere } from '../common/db/lesson-access';
import { PrismaService } from '../common/db/prisma.service';
import { userScoped } from '../common/db/user-scoped';
import { ProblemException } from '../common/http/problem';
import { CLOCK, type Clock } from '../common/time/clock';
import { levelEstimateSummary } from '../ingest/level-estimate-check';
import { dictationStarted } from '../practice/dictation-started';
import { type EvidenceSentence, quizSentences } from './quiz-store';
import { type QuizAnswers, scoreTry, type Scores } from './scoring';
import { type ShortPart, shortParts } from './short-parts';

/**
 * The learner side of the listening quiz (spec 007 contracts/learner-api.md). A lesson is opened
 * by the rule of every lesson read (`readableVideoWhere`); tries are practice data, every query on
 * them carries the learner's `user_id`, and another learner's try is 404 (constitution III).
 * Listens and short plays are counted under a row lock on the try (research R5, SC-008). No answer
 * before submit carries a correct option or evidence (FR-021). Lesson text is never logged.
 */

export interface QuestionDto {
  id: string;
  type: QuizQuestionType;
  text: string;
  options: string[];
}

export interface TryStateDto {
  id: string;
  number: number;
  answers: QuizAnswers;
  listensStarted: number;
  listensFinished: number;
  shortPlaysUsed: number;
  positionS: number;
  /** Empty until the last listen has finished. */
  shortParts: ShortPart[];
}

export interface ResultSummaryDto extends Scores {
  tryId: string;
  number: number;
  submittedAt: string;
}

export interface QuizDto {
  lesson: {
    videoId: string;
    title: string | null;
    source: LessonSource;
    youtubeId: string | null;
    durationS: number;
    level: Cefr | null;
    /** `level` is the AI estimate and must be shown as one (spec 004 FR-043). */
    levelIsEstimate: boolean;
  };
  state: 'ready' | 'preparing' | 'unavailable' | 'off';
  canRecreate: boolean;
  lastTab: LessonTab | null;
  hasDictationProgress: boolean;
  limits: { listens: number; shortPlays: number; fullSpeeds: number[]; laterSpeeds: number[] };
  questions: QuestionDto[];
  openTry: TryStateDto | null;
  results: { first: ResultSummaryDto | null; latest: ResultSummaryDto | null };
}

export interface ResultQuestionDto {
  id: string;
  text: string;
  options: string[];
  firstAnswer: number | null;
  finalAnswer: number | null;
  correct: number;
  evidence: EvidenceSentence[];
  removed: boolean;
  reported: boolean;
  reportable: boolean;
}

export interface TryResultDto extends Scores {
  tryId: string;
  number: number;
  listensUsed: number;
  shortPlaysUsed: number;
  submittedAt: string;
  questions: ResultQuestionDto[];
  transcript: EvidenceSentence[];
}

/** `PATCH /quiz-tries/{tryId}`, its shape already checked. `answers` values are not yet. */
export interface SaveTryInput {
  answers?: Record<string, unknown>;
  positionS?: number;
  listenEnded?: boolean;
}

/** The first listen is at normal speed (FR-019). */
const FULL_SPEEDS = [1];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A try with whether its quiz was replaced meanwhile. */
type TryRow = QuizTry & { quiz: { retiredAt: Date | null } };
const WITH_QUIZ = { quiz: { select: { retiredAt: true } } } satisfies Prisma.QuizTryInclude;

type Db = Prisma.TransactionClient;
type Readable = Prisma.VideoWhereInput;

const conflict = (code: string, detail: string, extra: Record<string, unknown> = {}): ProblemException =>
  new ProblemException(409, { code, detail, ...extra });
const tryNotFound = (): ProblemException =>
  new ProblemException(404, { code: 'quiz_try_not_found', detail: 'Quiz try not found' });
const invalid = (status: number, path: string, message: string): ProblemException =>
  new ProblemException(status, { code: 'validation_error', title: 'Invalid request body', errors: [{ path, message }] });

const answersOf = (value: Prisma.JsonValue): QuizAnswers => (value ?? {}) as QuizAnswers;

@Injectable()
export class QuizService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  /** The quiz tab's only read: the questions without answers, the open try and the results. */
  async read(userId: string, videoId: string): Promise<QuizDto> {
    const video = await this.readyLesson(userId, videoId);
    const [started, tabUse] = await Promise.all([
      dictationStarted(this.prisma, userId, [video.id]),
      userScoped(this.prisma.lessonTabUse, userId).findFirst({
        where: { videoId: video.id },
        select: { tab: true },
      }) as Promise<{ tab: LessonTab } | null>,
    ]);
    const { enabled, maxListens, maxShortPlays, laterSpeeds, maxRecreate } = this.config.quiz;
    // the estimate is used for an own lesson only: a library lesson never shows it (FR-042)
    const estimate =
      video.userId === userId && video.cefrLevel === null
        ? (levelEstimateSummary(video.levelEstimate)?.level ?? null)
        : null;
    const dto: QuizDto = {
      lesson: {
        videoId: video.id,
        title: video.title,
        source: video.source,
        youtubeId: video.youtubeId,
        durationS: video.durationS ?? 0,
        level: video.cefrLevel ?? estimate,
        levelIsEstimate: estimate !== null,
      },
      state: 'off',
      canRecreate: enabled && video.userId === userId && video.quizRecreateCount < maxRecreate,
      lastTab: tabUse?.tab ?? null,
      hasDictationProgress: started.has(video.id),
      limits: { listens: maxListens, shortPlays: maxShortPlays, fullSpeeds: FULL_SPEEDS, laterSpeeds },
      questions: [],
      openTry: null,
      results: { first: null, latest: null },
    };
    if (!enabled) return dto;

    dto.results = await this.results(userId, video.id);
    const open = await this.openTry(this.prisma, userId, video.id);
    if (open && !open.quiz.retiredAt) {
      const rows = await this.questionRows(this.prisma, open.questionIds);
      return {
        ...dto,
        state: 'ready',
        questions: rows.filter((q) => !q.removedAt).map(toQuestion),
        openTry: await this.tryState(this.prisma, open, video.userId),
      };
    }
    if (video.quizState === null || video.quizState === 'queued') return { ...dto, state: 'preparing' };
    const quiz = video.quizState === 'ready' ? await this.startableQuiz(this.prisma, video.id) : null;
    return quiz
      ? { ...dto, state: 'ready', questions: quiz.questions.map(toQuestion) }
      : { ...dto, state: 'unavailable' };
  }

  /** Remembers the tab the learner opened on this lesson (FR-032). */
  async setTab(userId: string, videoId: string, tab: LessonTab): Promise<void> {
    const video = await this.readyLesson(userId, videoId);
    const usedAt = this.clock.now();
    await this.prisma.lessonTabUse.upsert({
      where: { userId_videoId: { userId, videoId: video.id } },
      create: { userId, videoId: video.id, tab, usedAt },
      update: { tab, usedAt },
    });
  }

  /**
   * The open try, else a new one (which uses no listen). Locks the lesson row, so it waits while a
   * quiz is being replaced (`storeQuiz`) and two calls make one try. An open try of a replaced quiz
   * is dropped here.
   */
  async start(userId: string, videoId: string): Promise<TryStateDto> {
    const video = await this.readyLesson(userId, videoId);
    this.assertEnabled();
    return this.prisma.$transaction(async (tx) => {
      const [locked] = await tx.$queryRaw<Array<{ quizState: string | null }>>`
        SELECT quiz_state::text AS "quizState" FROM videos WHERE id = ${video.id}::uuid FOR NO KEY UPDATE`;
      const open = await this.openTry(tx, userId, video.id);
      if (open && !open.quiz.retiredAt) return this.tryState(tx, open, video.userId);

      const quiz = locked?.quizState === 'ready' ? await this.startableQuiz(tx, video.id) : null;
      if (!quiz) throw conflict('quiz_unavailable', 'No quiz can be started for this lesson');
      const tries = userScoped(tx.quizTry, userId);
      if (open) await tries.deleteMany({ where: { id: open.id } });
      const last = (await tries.findFirst({ where: { videoId: video.id }, orderBy: { number: 'desc' } })) as QuizTry | null;
      const created = (await tries.create({
        data: {
          id: uuidv7(),
          videoId: video.id,
          quizId: quiz.id,
          number: (last?.number ?? 0) + 1,
          questionIds: quiz.questions.map((q) => q.id),
          answers: {},
        },
      })) as QuizTry;
      return this.tryState(tx, created, video.userId);
    });
  }

  /** Resumes the unfinished listen (which uses nothing, FR-022), or starts the next one. */
  listen(userId: string, tryId: string): Promise<TryStateDto> {
    return this.change(userId, tryId, async (row) => {
      if (row.listensStarted > row.listensFinished) return null;
      if (row.listensStarted >= this.config.quiz.maxListens) {
        throw conflict('listen_limit', 'All listens of this try are used');
      }
      return {
        listensStarted: row.listensStarted + 1,
        positionS: 0,
        // the first answers are fixed when the second listen starts (FR-023)
        ...(row.listensStarted === 1 && row.firstAnswers === null ? { firstAnswers: answersOf(row.answers) } : {}),
      };
    });
  }

  /**
   * Saves answers and, inside a listen, the position (forward only) and its end. A repeated end of
   * a closed listen changes nothing. Sent answers are added to the stored ones. 422 only for a
   * question or option that is not of this try.
   */
  save(userId: string, tryId: string, input: SaveTryInput): Promise<TryStateDto> {
    return this.change(userId, tryId, async (row) => {
      const data: Prisma.QuizTryUpdateManyMutationInput = {};
      if (input.answers) {
        const known = new Set(row.questionIds);
        for (const [id, option] of Object.entries(input.answers)) {
          if (!known.has(id)) throw invalid(422, '/answers', 'unknown question');
          if (option !== 0 && option !== 1 && option !== 2) throw invalid(422, '/answers', 'unknown option');
        }
        data.answers = { ...answersOf(row.answers), ...(input.answers as QuizAnswers) };
      }
      if (row.listensStarted > row.listensFinished) {
        if (input.positionS !== undefined && input.positionS > row.positionS) data.positionS = input.positionS;
        if (input.listenEnded) {
          data.listensFinished = row.listensFinished + 1;
          data.positionS = 0;
        }
      }
      return Object.keys(data).length ? data : null;
    });
  }

  /** Uses one short play, after the last listen. `startS` must be a part of `shortParts`. */
  shortPlay(userId: string, tryId: string, startS: number): Promise<TryStateDto> {
    return this.change(userId, tryId, async (row, tx, ownerId) => {
      const { maxListens, maxShortPlays } = this.config.quiz;
      if (row.listensFinished < maxListens) {
        throw conflict('short_plays_locked', 'Short parts open after the last listen');
      }
      const parts = await this.shortParts(tx, ownerId, row.videoId);
      if (!parts.some((p) => p.startS === startS)) throw invalid(400, '/startS', 'not a short part of this lesson');
      if (row.shortPlaysUsed >= maxShortPlays) {
        throw conflict('short_play_limit', 'All short plays of this try are used');
      }
      return { shortPlaysUsed: row.shortPlaysUsed + 1 };
    });
  }

  /**
   * Fixes the answers. A second submit returns the same result and writes nothing. It does not
   * count for the streak or a completed lesson (FR-030).
   */
  async submit(userId: string, tryId: string, confirmBlank: boolean): Promise<TryResultDto> {
    this.assertEnabled();
    const readable = await this.readable(userId);
    return this.prisma.$transaction(async (tx) => {
      const { row, ownerId } = await this.lockTry(tx, userId, tryId, readable);
      if (row.submittedAt) return this.tryResult(tx, row, ownerId);
      if (row.quiz.retiredAt) throw quizChanged();
      if (row.listensFinished < 1) throw conflict('listen_not_finished', 'Finish one listen before you submit');
      const answers = answersOf(row.answers);
      const blank = (await this.questionRows(tx, row.questionIds))
        .filter((q) => !q.removedAt && answers[q.id] === undefined)
        .map((q) => q.id);
      if (blank.length && !confirmBlank) {
        throw conflict('blank_answers', 'Some questions have no answer', { questionIds: blank });
      }
      const data = {
        submittedAt: this.clock.now(),
        firstAnswers: row.firstAnswers === null ? answers : answersOf(row.firstAnswers),
      };
      await userScoped(tx.quizTry, userId).updateMany({ where: { id: row.id }, data });
      return this.tryResult(tx, { ...row, ...data }, ownerId);
    });
  }

  /** The result of a submitted try: the only answer with correct options and evidence. */
  async result(userId: string, tryId: string): Promise<TryResultDto> {
    this.assertEnabled();
    const { row, ownerId } = await this.loadTry(this.prisma, userId, tryId, await this.readable(userId));
    if (!row.submittedAt) throw conflict('try_not_submitted', 'This try is not submitted yet');
    return this.tryResult(this.prisma, row, ownerId);
  }

  /**
   * `QUIZ_ENABLED=false` withdraws the quizzes: no try can be started, changed or read, so no
   * question or answer leaves the api (the quiz read answers `off`). Stored tries are kept.
   */
  private assertEnabled(): void {
    if (!this.config.quiz.enabled) throw conflict('quiz_unavailable', 'Quizzes are not available');
  }

  /**
   * The lessons `userId` may read, as a filter. Built before a transaction starts: inside one it
   * would need a second connection while the first one waits for a lock.
   */
  private async readable(userId: string): Promise<Readable> {
    return readableVideoWhere(await loadViewer(this.prisma, userId), this.config);
  }

  /** 404 not readable, 409 not ready. */
  private async readyLesson(userId: string, videoId: string) {
    const video = UUID.test(videoId)
      ? await this.prisma.video.findFirst({
          where: { AND: [{ id: videoId }, await this.readable(userId)] },
          select: {
            id: true,
            userId: true,
            title: true,
            source: true,
            youtubeId: true,
            durationS: true,
            status: true,
            quizState: true,
            quizRecreateCount: true,
            cefrLevel: true,
            levelEstimate: true,
          },
        })
      : null;
    if (!video) throw new ProblemException(404, { code: 'video_not_found', detail: 'Video not found' });
    if (video.status !== 'ready') throw conflict('video_not_ready', 'This video is not ready for practice yet');
    return video;
  }

  /** The learner's own try on a lesson they may still read; 404 otherwise. */
  private async loadTry(db: Db, userId: string, tryId: string, readable: Readable) {
    const row = UUID.test(tryId)
      ? ((await userScoped(db.quizTry, userId).findFirst({ where: { id: tryId }, include: WITH_QUIZ })) as TryRow | null)
      : null;
    if (!row) throw tryNotFound();
    const video = await db.video.findFirst({
      where: { AND: [{ id: row.videoId }, readable] },
      select: { userId: true },
    });
    if (!video) throw tryNotFound();
    return { row, ownerId: video.userId };
  }

  /** `loadTry` under a row lock: parallel calls on one try wait for each other. */
  private async lockTry(tx: Db, userId: string, tryId: string, readable: Readable) {
    if (!UUID.test(tryId)) throw tryNotFound();
    await tx.$queryRaw`SELECT id::text FROM quiz_tries WHERE id = ${tryId}::uuid AND user_id = ${userId}::uuid FOR UPDATE`;
    return this.loadTry(tx, userId, tryId, readable);
  }

  /** One change of an open try under its lock; `apply` returns what to write, or null. */
  private async change(
    userId: string,
    tryId: string,
    apply: (row: TryRow, tx: Db, ownerId: string) => Promise<Prisma.QuizTryUpdateManyMutationInput | null>,
  ): Promise<TryStateDto> {
    this.assertEnabled();
    const readable = await this.readable(userId);
    return this.prisma.$transaction(async (tx) => {
      const { row, ownerId } = await this.lockTry(tx, userId, tryId, readable);
      if (row.submittedAt) throw conflict('try_submitted', 'This try is already submitted');
      if (row.quiz.retiredAt) throw quizChanged();
      const data = await apply(row, tx, ownerId);
      if (!data) return this.tryState(tx, row, ownerId);
      await userScoped(tx.quizTry, userId).updateMany({ where: { id: row.id }, data });
      return this.tryState(tx, (await this.loadTry(tx, userId, tryId, readable)).row, ownerId);
    });
  }

  private async openTry(db: Db, userId: string, videoId: string): Promise<TryRow | null> {
    return (await userScoped(db.quizTry, userId).findFirst({
      where: { videoId, submittedAt: null },
      include: WITH_QUIZ,
    })) as TryRow | null;
  }

  /** The active quiz when a new try may start on it: at least the minimum of questions left. */
  private async startableQuiz(db: Db, videoId: string) {
    const quiz = await db.quiz.findFirst({
      where: { videoId, retiredAt: null },
      include: { questions: { where: { supersededAt: null, removedAt: null }, orderBy: { position: 'asc' } } },
    });
    return quiz && quiz.questions.length >= this.config.quiz.minQuestions ? quiz : null;
  }

  /** The questions of a try, in the try's order (also edited or removed versions). */
  private async questionRows(db: Db, ids: string[]): Promise<QuizQuestion[]> {
    const rows = await db.quizQuestion.findMany({ where: { id: { in: ids } } });
    const byId = new Map(rows.map((q) => [q.id, q]));
    return ids.flatMap((id) => byId.get(id) ?? []);
  }

  private async shortParts(db: Db, ownerId: string, videoId: string): Promise<ShortPart[]> {
    const { shortPartMinS, shortPartMaxS } = this.config.quiz;
    return shortParts(await quizSentences(db, ownerId, videoId), shortPartMinS, shortPartMaxS);
  }

  private async tryState(db: Db, row: QuizTry, ownerId: string): Promise<TryStateDto> {
    const last = row.listensFinished >= this.config.quiz.maxListens;
    return {
      id: row.id,
      number: row.number,
      answers: answersOf(row.answers),
      listensStarted: row.listensStarted,
      listensFinished: row.listensFinished,
      shortPlaysUsed: row.shortPlaysUsed,
      positionS: row.positionS,
      shortParts: last ? await this.shortParts(db, ownerId, row.videoId) : [],
    };
  }

  private scores(row: QuizTry, questions: QuizQuestion[]): Scores {
    return scoreTry(
      questions.map((q) => ({ id: q.id, answerIdx: q.answerIdx, removed: q.removedAt !== null })),
      answersOf(row.firstAnswers),
      answersOf(row.answers),
    );
  }

  /** The first and the latest submitted try, scored now (research R4). */
  private async results(userId: string, videoId: string): Promise<QuizDto['results']> {
    const tries = (await userScoped(this.prisma.quizTry, userId).findMany({
      where: { videoId, submittedAt: { not: null } },
      orderBy: { number: 'asc' },
    })) as QuizTry[];
    const summary = async (row: QuizTry | undefined): Promise<ResultSummaryDto | null> =>
      row
        ? {
            tryId: row.id,
            number: row.number,
            ...this.scores(row, await this.questionRows(this.prisma, row.questionIds)),
            submittedAt: row.submittedAt!.toISOString(),
          }
        : null;
    return { first: await summary(tries[0]), latest: await summary(tries[tries.length - 1]) };
  }

  private async tryResult(db: Db, row: QuizTry, ownerId: string): Promise<TryResultDto> {
    const questions = await this.questionRows(db, row.questionIds);
    const first = answersOf(row.firstAnswers);
    const final = answersOf(row.answers);
    const sentences = await quizSentences(db, ownerId, row.videoId);
    // only questions of library lessons can be reported (FR-039)
    const library = ownerId === (await libraryAccountId(this.prisma));
    const reports = (await userScoped(db.quizQuestionReport, row.userId).findMany({
      where: { questionId: { in: row.questionIds } },
      select: { questionId: true },
    })) as Array<{ questionId: string }>;
    const reported = new Set(reports.map((r) => r.questionId));
    return {
      tryId: row.id,
      number: row.number,
      ...this.scores(row, questions),
      listensUsed: row.listensStarted,
      shortPlaysUsed: row.shortPlaysUsed,
      submittedAt: row.submittedAt!.toISOString(),
      questions: questions.map((q) => ({
        id: q.id,
        text: q.text,
        options: q.options,
        firstAnswer: first[q.id] ?? null,
        finalAnswer: final[q.id] ?? null,
        correct: q.answerIdx,
        evidence: q.evidence as unknown as EvidenceSentence[],
        removed: q.removedAt !== null,
        reported: reported.has(q.id),
        reportable: library && q.removedAt === null,
      })),
      transcript: sentences.map(({ text, start, end }) => ({ text, start, end })),
    };
  }
}

function quizChanged(): ProblemException {
  return conflict('quiz_changed', 'The quiz was updated. Start again.');
}

/** A question before submit: these four fields only (FR-021). */
function toQuestion(q: QuizQuestion): QuestionDto {
  return { id: q.id, type: q.type, text: q.text, options: q.options };
}
