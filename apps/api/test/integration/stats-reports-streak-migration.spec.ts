import { readFileSync } from 'node:fs';
import path from 'node:path';
import { uuidv7 } from 'uuidv7';
import { seedFixtureLesson } from '../../prisma/seed-fixture-lesson';
import { createUser, disconnectTestPrisma, testPrisma, truncateAll } from './setup';

/** Spec 001 T115, T129: the `stats_reports_streak` migration and its backfill of old practice. */
describe('migration stats_reports_streak', () => {
  const prisma = testPrisma();
  const sql = readFileSync(
    path.resolve(__dirname, '../../prisma/migrations/20261216090000_stats_reports_streak/migration.sql'),
    'utf8',
  );
  const backfill = async () => {
    for (const statement of sql.slice(sql.indexOf('-- Backfill')).split(/;\s*\n/)) {
      if (statement.trim()) await prisma.$executeRawUnsafe(statement);
    }
  };

  beforeEach(async () => {
    await truncateAll();
  });
  afterAll(async () => {
    await disconnectTestPrisma();
  });

  async function practise(userId: string, videoId: string, segmentIds: string[], endedAt: Date) {
    const sessionId = uuidv7();
    await prisma.practiceSession.create({ data: { id: sessionId, userId, videoId } });
    await prisma.segmentAttempt.createMany({
      data: segmentIds.map((segmentId) => ({ id: uuidv7(), sessionId, segmentId, status: 'completed' as const, score: 100, endedAt })),
    });
  }

  it('records an already completed lesson on the local day of its last sentence; redo days add sentences only', async () => {
    const { id: userId } = await createUser();
    const { videoId, segmentIds } = await seedFixtureLesson(prisma, userId);
    await practise(userId, videoId, segmentIds.slice(1), new Date('2026-12-01T03:00:00Z'));
    // 17:30 UTC = 00:30 the next day in Asia/Ho_Chi_Minh
    await practise(userId, videoId, segmentIds.slice(0, 1), new Date('2026-12-02T17:30:00Z'));
    await practise(userId, videoId, segmentIds.slice(0, 2), new Date('2026-12-10T03:00:00Z'));
    await backfill();

    const done = await prisma.lessonCompletion.findMany();
    expect(done).toEqual([
      { userId, videoId, completedAt: new Date('2026-12-02T17:30:00Z'), localDate: new Date('2026-12-03T00:00:00Z') },
    ]);
    const days = await prisma.dailyActivity.findMany({ orderBy: { date: 'asc' } });
    expect(days.map((d) => [d.date.toISOString().slice(0, 10), d.lessonsCompleted, d.sentencesDone, d.qualified])).toEqual([
      ['2026-12-01', 0, segmentIds.length - 1, false],
      ['2026-12-03', 1, 1, true],
      ['2026-12-10', 0, 2, false],
    ]);
  });

  it('does not record a lesson with an unfinished sentence', async () => {
    const { id: userId } = await createUser();
    const { videoId, segmentIds } = await seedFixtureLesson(prisma, userId);
    await practise(userId, videoId, segmentIds.slice(1), new Date('2026-12-01T03:00:00Z'));
    await backfill();
    expect(await prisma.lessonCompletion.count()).toBe(0);
  });

  it('allows one week report per start day although ref_id is null', async () => {
    const { id: userId } = await createUser();
    const create = () =>
      prisma.report.create({
        data: {
          id: uuidv7(),
          userId,
          scope: 'week',
          periodStart: new Date('2026-12-07'),
          periodEnd: new Date('2026-12-13'),
          input: {},
          ruleInsights: [],
          aiStatus: 'disabled',
        },
      });
    await create();
    await expect(create()).rejects.toMatchObject({ code: 'P2002' });
  });
});
