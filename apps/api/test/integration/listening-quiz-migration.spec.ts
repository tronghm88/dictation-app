import { readdirSync } from 'node:fs';
import path from 'node:path';
import { uuidv7 } from 'uuidv7';
import { createUser, disconnectTestPrisma, testPrisma, truncateAll } from './setup';

/**
 * Spec 007 T004: the `listening_quiz` migration (data-model §1–§7): existing videos have no quiz,
 * one active quiz per video, one open try per learner and video, `answer_idx` 0–2, and the quiz
 * data goes away with its lesson.
 */
describe('migration listening_quiz', () => {
  const prisma = testPrisma();
  const dir = path.resolve(__dirname, '../../prisma/migrations');
  const folder = readdirSync(dir).find((name) => name.endsWith('_listening_quiz'));

  let userId: string;
  let videoId: string;

  beforeEach(async () => {
    await truncateAll();
    userId = (await createUser()).id;
    videoId = await createVideo(userId, 'quizLesson1');
  });
  afterAll(async () => {
    await disconnectTestPrisma();
  });

  async function createVideo(owner: string, youtubeId: string): Promise<string> {
    const id = uuidv7();
    // raw SQL without the new columns, as a row that existed before the migration
    await prisma.$executeRaw`
      INSERT INTO videos (id, user_id, youtube_id, updated_at)
      VALUES (${id}::uuid, ${owner}::uuid, ${youtubeId}, now())`;
    return id;
  }

  const createQuiz = (video = videoId, retiredAt: Date | null = null) =>
    prisma.quiz.create({
      data: {
        id: uuidv7(),
        videoId: video,
        level: 'B1',
        promptVersion: 'quiz-v1',
        model: 'test-model',
        timelineVersion: 0,
        retiredAt,
      },
    });

  const createQuestion = (quizId: string, answerIdx: number, position = 0) =>
    prisma.quizQuestion.create({
      data: {
        id: uuidv7(),
        quizId,
        position,
        type: 'detail',
        text: 'Question?',
        options: ['one', 'two', 'three'],
        answerIdx,
        evidence: [{ text: 'Sentence.', start: 0, end: 1 }],
      },
    });

  const createTry = (quizId: string, number: number, submittedAt: Date | null = null, user = userId) =>
    prisma.quizTry.create({
      data: { id: uuidv7(), userId: user, videoId, quizId, number, questionIds: [uuidv7()], answers: {}, submittedAt },
    });

  it('exists after the playlist_import_keep_history migration', () => {
    expect(folder).toBeDefined();
    expect(folder! > '20261223140000_playlist_import_keep_history').toBe(true);
  });

  it('gives existing videos no quiz state and a recreate count of 0', async () => {
    const [row] = await prisma.$queryRaw<Array<{ quiz_state: string | null; quiz_recreate_count: number }>>`
      SELECT quiz_state::text, quiz_recreate_count FROM videos WHERE id = ${videoId}::uuid`;
    expect(row).toEqual({ quiz_state: null, quiz_recreate_count: 0 });
  });

  it('adds the new enums and enum values', async () => {
    const values = async (type: string) =>
      (
        await prisma.$queryRawUnsafe<Array<{ v: string }>>(`SELECT unnest(enum_range(NULL::"${type}"))::text AS v`)
      ).map((r) => r.v);
    expect(await values('quiz_state')).toEqual(['queued', 'ready', 'unavailable']);
    expect(await values('quiz_question_type')).toEqual(['main', 'detail', 'inference']);
    expect(await values('quiz_report_reason')).toEqual(['wrong_answer', 'unclear', 'not_in_audio', 'other']);
    expect(await values('quiz_report_status')).toEqual(['open', 'accepted', 'dismissed']);
    expect(await values('lesson_tab')).toEqual(['quiz', 'dictation', 'shadowing']); // 'shadowing': spec 008
    expect(await values('job_type')).toContain('create_quiz');
    expect(await values('audit_kind')).toEqual(
      expect.arrayContaining([
        'quiz_question_edit',
        'quiz_question_remove',
        'quiz_recreate_request',
        'quiz_report_status_set',
      ]),
    );
  });

  it('allows one active quiz per video; retired quizzes do not count', async () => {
    await createQuiz(videoId, new Date());
    await createQuiz();
    await expect(createQuiz()).rejects.toMatchObject({ code: 'P2002' });
    await expect(createQuiz(videoId, new Date())).resolves.toBeDefined();
    const other = await createVideo(userId, 'quizLesson2');
    await expect(createQuiz(other)).resolves.toBeDefined();
  });

  it('refuses an answer_idx outside 0–2', async () => {
    const quiz = await createQuiz();
    await expect(createQuestion(quiz.id, 3)).rejects.toThrow(/quiz_questions_answer_idx_check/);
    await expect(createQuestion(quiz.id, -1)).rejects.toThrow(/quiz_questions_answer_idx_check/);
    await expect(createQuestion(quiz.id, 0)).resolves.toBeDefined();
    await expect(createQuestion(quiz.id, 2, 1)).resolves.toBeDefined();
  });

  it('allows one open try per learner and video, and one row per try number', async () => {
    const quiz = await createQuiz();
    const first = await createTry(quiz.id, 1);
    expect(first).toMatchObject({
      listensStarted: 0,
      listensFinished: 0,
      shortPlaysUsed: 0,
      positionS: 0,
      firstAnswers: null,
      submittedAt: null,
    });
    await expect(createTry(quiz.id, 2)).rejects.toMatchObject({ code: 'P2002' });
    // another learner has their own open try
    const other = await createUser('other@example.com');
    await expect(createTry(quiz.id, 1, null, other.id)).resolves.toBeDefined();
    // once submitted, the next try may start
    await prisma.quizTry.update({ where: { id: first.id }, data: { submittedAt: new Date() } });
    await expect(createTry(quiz.id, 2)).resolves.toBeDefined();
    await expect(createTry(quiz.id, 1, new Date())).rejects.toMatchObject({ code: 'P2002' });
  });

  it('keeps one report per learner and question, and one tab row per learner and video', async () => {
    const quiz = await createQuiz();
    const question = await createQuestion(quiz.id, 1);
    const report = () =>
      prisma.quizQuestionReport.create({
        data: { id: uuidv7(), userId, videoId, questionId: question.id, reason: 'unclear' },
      });
    expect(await report()).toMatchObject({ status: 'open', note: null, statusChangedAt: null });
    await expect(report()).rejects.toMatchObject({ code: 'P2002' });

    const open = () => prisma.lessonTabUse.create({ data: { userId, videoId, tab: 'quiz' } });
    await open();
    await expect(open()).rejects.toMatchObject({ code: 'P2002' });
  });

  it('deletes the quiz data with the lesson', async () => {
    const quiz = await createQuiz();
    const question = await createQuestion(quiz.id, 1);
    await createTry(quiz.id, 1);
    await prisma.quizQuestionReport.create({
      data: { id: uuidv7(), userId, videoId, questionId: question.id, reason: 'other' },
    });
    await prisma.lessonTabUse.create({ data: { userId, videoId, tab: 'dictation' } });

    await prisma.$executeRaw`DELETE FROM videos WHERE id = ${videoId}::uuid`;

    expect(await prisma.quiz.count()).toBe(0);
    expect(await prisma.quizQuestion.count()).toBe(0);
    expect(await prisma.quizTry.count()).toBe(0);
    expect(await prisma.quizQuestionReport.count()).toBe(0);
    expect(await prisma.lessonTabUse.count()).toBe(0);
  });

  it('deletes a learner’s tries, reports and tab rows with the account, not the quiz', async () => {
    const quiz = await createQuiz();
    const question = await createQuestion(quiz.id, 1);
    const other = await createUser('other@example.com');
    await createTry(quiz.id, 1, null, other.id);
    await prisma.quizQuestionReport.create({
      data: { id: uuidv7(), userId: other.id, videoId, questionId: question.id, reason: 'wrong_answer' },
    });
    await prisma.lessonTabUse.create({ data: { userId: other.id, videoId, tab: 'quiz' } });

    await prisma.user.delete({ where: { id: other.id } });

    expect(await prisma.quizTry.count()).toBe(0);
    expect(await prisma.quizQuestionReport.count()).toBe(0);
    expect(await prisma.lessonTabUse.count()).toBe(0);
    expect(await prisma.quiz.count()).toBe(1);
  });
});
