import ingestSchemaJson from '@dictation/contracts/schemas/ingest.schema.json';
import type { Cefr, Prisma, QuizQuestionType, QuizState } from '@prisma/client';
import { uuidv7 } from 'uuidv7';
import type { AppConfig, QuizConfig } from '../common/config/config';
import { activeSegmentWhere } from '../common/db/active-segments';
import { userScoped } from '../common/db/user-scoped';
import { ProblemException } from '../common/http/problem';
import { validateBody } from '../common/http/validate';
import { levelEstimateSummary } from '../ingest/level-estimate-check';

/**
 * Listening quizzes from the worker (spec 007, contracts/ingest-api-delta.md). The worker is
 * untrusted (Principle II): the api checks every question again and copies the evidence text and
 * times from its own sentences. A bad question is dropped; an unreadable quiz is ignored. Neither
 * ever rejects a lesson (FR-014). Quiz, question and option text is never logged.
 */

/** `quiz` of a job payload and of the audio lookup answer (ingest `QuizSettings`). */
export type QuizSettings = Pick<
  QuizConfig,
  | 'enabled'
  | 'minQuestions'
  | 'maxQuestions'
  | 'minDurationS'
  | 'countByDuration'
  | 'levelDelta'
  | 'maxWords'
  | 'guessRuns'
>;

/** One active sentence of a lesson (ingest `QuizSentence`): `text` is the corrected text. */
export interface QuizSentence {
  idx: number;
  start: number;
  end: number;
  text: string;
}

/** `quiz_questions.evidence`: a copy of the sentences that prove the answer. */
export interface EvidenceSentence {
  text: string;
  start: number;
  end: number;
}

export interface CheckedQuestion {
  type: QuizQuestionType;
  text: string;
  options: string[];
  answerIdx: number;
  evidence: EvidenceSentence[];
}

export interface CheckedQuiz {
  level: Cefr;
  promptVersion: string;
  model: string;
  questions: CheckedQuestion[];
}

export type QuestionLimits = Pick<QuizConfig, 'minQuestions' | 'maxQuestions'>;

/**
 * `ready`: stored. `unavailable`: too few good questions. `kept`: too few, but an older quiz
 * stays. `ignored`: unreadable, nothing written.
 */
export type StoreQuizOutcome = 'ready' | 'unavailable' | 'kept' | 'ignored';

const def = (name: keyof typeof ingestSchemaJson.$defs): object => ({
  $defs: ingestSchemaJson.$defs,
  $ref: `#/$defs/${name}`,
});
const QUIZ_RESULT_SCHEMA = def('QuizResult');
const QUIZ_QUESTION_SCHEMA = def('QuizQuestionIn');
/** `maxItems` of `QuizResult.questions`: checked here, as the questions are validated one by one. */
const MAX_SENT_QUESTIONS = ingestSchemaJson.$defs.QuizResult.properties.questions.maxItems;

/** The job payload settings, from configuration: the `QuizSettings` fields only. */
export function quizSettings(config: Pick<AppConfig, 'quiz'>): QuizSettings {
  const { enabled, minQuestions, maxQuestions, minDurationS, countByDuration, levelDelta, maxWords, guessRuns } =
    config.quiz;
  return { enabled, minQuestions, maxQuestions, minDurationS, countByDuration, levelDelta, maxWords, guessRuns };
}

/** The level a quiz is written for (FR-008): the confirmed level, else the estimate, else null. */
export function quizLevel(video: { cefrLevel: Cefr | null; levelEstimate: Prisma.JsonValue | null }): Cefr | null {
  return video.cefrLevel ?? levelEstimateSummary(video.levelEstimate)?.level ?? null;
}

/**
 * Splits `quiz` off a worker body, so the rest can be validated on its own and an invalid quiz
 * never rejects the lesson. Other bodies are returned unchanged.
 */
export function splitQuiz(body: unknown): { rest: unknown; quiz: unknown } {
  if (body === null || typeof body !== 'object' || Array.isArray(body) || !('quiz' in body)) {
    return { rest: body, quiz: undefined };
  }
  const { quiz, ...rest } = body as Record<string, unknown>;
  return { rest, quiz };
}

function matches(schema: object, value: unknown): boolean {
  try {
    validateBody(schema, value, 422);
    return true;
  } catch (err) {
    if (err instanceof ProblemException) return false;
    throw err;
  }
}

/**
 * Worker text without what the database cannot store (NUL, lone surrogates) and without other
 * control characters, so one bad character cannot make the whole lesson transaction fail.
 */
export function cleanText(text: string): string {
  // eslint-disable-next-line no-control-regex -- removing control characters is the point
  return text.replace(/\p{Surrogate}/gu, '').replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ').trim();
}

/** The quiz without its questions, or null when it does not match `QuizResult`. */
function checkEnvelope(raw: unknown): { quiz: Omit<CheckedQuiz, 'questions'>; questions: unknown[] } | null {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const { questions } = raw as { questions?: unknown };
  if (!Array.isArray(questions) || questions.length > MAX_SENT_QUESTIONS) return null;
  if (!matches(QUIZ_RESULT_SCHEMA, { ...raw, questions: [] })) return null;
  const { level, promptVersion, model } = raw as CheckedQuiz;
  const quiz = { level, promptVersion: cleanText(promptVersion), model: cleanText(model) };
  return quiz.promptVersion && quiz.model ? { quiz, questions } : null;
}

/** Whether `raw` is a readable quiz; single questions may still be dropped. */
export function isReadableQuiz(raw: unknown): boolean {
  return checkEnvelope(raw) !== null;
}

function checkQuestion(raw: unknown, sentences: ReadonlyMap<number, QuizSentence>): CheckedQuestion | null {
  if (!matches(QUIZ_QUESTION_SCHEMA, raw)) return null;
  const q = raw as { type: QuizQuestionType; text: string; options: string[]; answerIdx: number; evidence: number[] };
  const text = cleanText(q.text);
  const options = q.options.map(cleanText);
  if (!text || options.some((o) => !o)) return null;
  if (new Set(options.map((o) => o.toLowerCase())).size !== options.length) return null;
  const found = [...new Set(q.evidence)].map((idx) => sentences.get(idx));
  if (found.some((s) => !s)) return null;
  const evidence = (found as QuizSentence[])
    .sort((a, b) => a.start - b.start)
    .map((s) => ({ text: s.text, start: s.start, end: s.end }));
  return { type: q.type, text, options, answerIdx: q.answerIdx, evidence };
}

/**
 * The quiz of `raw` with only the questions that pass the checks, at most `maxQuestions`, ordered
 * by their first evidence time (FR-009); null when `raw` is not a readable quiz. `sentences` are
 * the lesson's active sentences.
 */
export function checkQuiz(raw: unknown, sentences: readonly QuizSentence[], maxQuestions: number): CheckedQuiz | null {
  const envelope = checkEnvelope(raw);
  if (!envelope) return null;
  const byIdx = new Map(sentences.map((s) => [s.idx, s]));
  const seen = new Set<string>();
  const questions: CheckedQuestion[] = [];
  for (const item of envelope.questions) {
    if (questions.length >= maxQuestions) break;
    const question = checkQuestion(item, byIdx);
    const key = question?.text.toLowerCase();
    if (!question || seen.has(key!)) continue;
    seen.add(key!);
    questions.push(question);
  }
  // stable sort: questions on the same sentence keep the worker's order
  questions.sort((a, b) => a.evidence[0]!.start - b.evidence[0]!.start);
  return { ...envelope.quiz, questions };
}

/** The lesson's active sentences in order, `editedText ?? text`; scoped by the lesson's owner. */
export async function quizSentences(
  tx: Pick<Prisma.TransactionClient, 'segment'>,
  userId: string,
  videoId: string,
): Promise<QuizSentence[]> {
  const rows = await tx.segment.findMany({
    where: { video: { id: videoId, userId }, ...activeSegmentWhere },
    orderBy: { idx: 'asc' },
    select: { idx: true, start: true, end: true, text: true, editedText: true },
  });
  return rows.map((s) => ({ idx: s.idx, start: s.start, end: s.end, text: s.editedText ?? s.text }));
}

/**
 * `quiz_state` when no new quiz arrives (too few questions, or the job failed for good): `ready`
 * while an older quiz is active, else `unavailable`. `videos.status` never changes.
 */
export async function settleQuizState(
  tx: Prisma.TransactionClient,
  userId: string,
  videoId: string,
): Promise<QuizState> {
  const active = await tx.quiz.count({ where: { videoId, retiredAt: null, video: { userId } } });
  const quizState: QuizState = active > 0 ? 'ready' : 'unavailable';
  await userScoped(tx.video, userId).updateMany({ where: { id: videoId, removedAt: null }, data: { quizState } });
  return quizState;
}

/**
 * Stores a quiz result of the worker inside the caller's transaction, after the sentences it
 * refers to. A new quiz retires the active one. Tries are left as they are: every call on an open
 * try of a retired quiz answers `quiz_changed` (data-model §5), and the learner's next start drops
 * it; submitted tries stay. `videoId` must belong to `userId` (Principle III).
 *
 * Locks the lesson row (`FOR UPDATE`): starting a try locks it too (`QuizService.start`), so no
 * open try is created on a quiz that is being retired.
 */
export async function storeQuiz(
  tx: Prisma.TransactionClient,
  userId: string,
  videoId: string,
  result: unknown,
  limits: QuestionLimits,
): Promise<StoreQuizOutcome> {
  const [video] = await tx.$queryRaw<Array<{ timelineVersion: number }>>`
    SELECT timeline_version AS "timelineVersion" FROM videos
    WHERE id = ${videoId}::uuid AND user_id = ${userId}::uuid FOR UPDATE`;
  if (!video) return 'ignored';
  const quiz = checkQuiz(result, await quizSentences(tx, userId, videoId), limits.maxQuestions);
  if (!quiz) return 'ignored';

  if (quiz.questions.length < limits.minQuestions) {
    return (await settleQuizState(tx, userId, videoId)) === 'ready' ? 'kept' : 'unavailable';
  }

  await tx.quiz.updateMany({ where: { videoId, retiredAt: null }, data: { retiredAt: new Date() } });
  const quizId = uuidv7();
  const { level, promptVersion, model } = quiz;
  await tx.quiz.create({
    data: { id: quizId, videoId, level, promptVersion, model, timelineVersion: video.timelineVersion },
  });
  await tx.quizQuestion.createMany({
    data: quiz.questions.map((q, position) => ({
      id: uuidv7(),
      quizId,
      position,
      type: q.type,
      text: q.text,
      options: q.options,
      answerIdx: q.answerIdx,
      evidence: q.evidence as unknown as Prisma.InputJsonValue,
    })),
  });
  await userScoped(tx.video, userId).updateMany({ where: { id: videoId }, data: { quizState: 'ready' } });
  return 'ready';
}

/** The id of the lesson's queued or processing `create_quiz` job, or null. */
export async function openQuizJob(db: Prisma.TransactionClient, ownerId: string, videoId: string): Promise<string | null> {
  const job = (await userScoped(db.job, ownerId).findFirst({
    where: { refId: videoId, type: 'create_quiz', status: { in: ['queued', 'processing'] } },
    select: { id: true },
  })) as { id: string } | null;
  return job?.id ?? null;
}

/**
 * Queues a `create_quiz` job on request (FR-037, FR-038), unless one is open. The caller holds the
 * lesson row lock, so two requests make one job. A lesson without a quiz becomes `queued`; one
 * with a quiz stays `ready` and keeps it until the new one arrives (data-model §2).
 */
export async function queueQuizJob(
  tx: Prisma.TransactionClient,
  ownerId: string,
  videoId: string,
): Promise<{ jobId: string; created: boolean }> {
  const open = await openQuizJob(tx, ownerId, videoId);
  if (open) return { jobId: open, created: false };
  const jobId = uuidv7();
  await userScoped(tx.job, ownerId).create({ data: { id: jobId, type: 'create_quiz', refId: videoId } });
  await userScoped(tx.video, ownerId).updateMany({
    where: { id: videoId, OR: [{ quizState: null }, { quizState: 'unavailable' }] },
    data: { quizState: 'queued' },
  });
  return { jobId, created: true };
}

/**
 * Removes every version of a question (data-model §4), so it also leaves the scores of tries that
 * saw another version. Returns how many rows were still there.
 */
export async function removeQuestion(
  tx: Prisma.TransactionClient,
  quizId: string,
  position: number,
  at: Date,
): Promise<number> {
  const { count } = await tx.quizQuestion.updateMany({
    where: { quizId, position, removedAt: null },
    data: { removedAt: at },
  });
  return count;
}
