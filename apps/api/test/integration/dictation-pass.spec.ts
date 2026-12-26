import { uuidv7 } from 'uuidv7';
import { seedFixtureLesson } from '../../prisma/seed-fixture-lesson';
import { dictationPassState } from '../../src/practice/dictation-pass';
import { createUser, disconnectTestPrisma, testPrisma, truncateAll } from './setup';

/** Spec 010 T003: the learner's dictation state of many lessons, in the current pass. */
describe('dictationPassState', () => {
  const prisma = testPrisma();

  afterAll(async () => {
    await disconnectTestPrisma();
  });
  beforeEach(async () => {
    await truncateAll();
  });

  async function setup(email = 'a@example.com') {
    const { id: userId } = await createUser(email);
    const { videoId, segmentIds } = await seedFixtureLesson(prisma, userId);
    const session = await prisma.practiceSession.create({ data: { id: uuidv7(), userId, videoId } });
    const attempt = (segmentId: string, status: 'in_progress' | 'completed' | 'skipped', startedAt: string, endedAt?: string) =>
      prisma.segmentAttempt.create({
        data: {
          id: uuidv7(),
          sessionId: session.id,
          segmentId,
          status,
          startedAt: new Date(startedAt),
          endedAt: endedAt ? new Date(endedAt) : null,
        },
      });
    return { userId, videoId, segmentIds, attempt };
  }

  const state = async (userId: string, videoId: string) => (await dictationPassState(prisma, userId, [videoId])).get(videoId)!;

  it('a lesson without attempts is not started, also when a position is saved', async () => {
    const { userId, videoId, segmentIds } = await setup();
    await prisma.lessonProgress.create({ data: { userId, videoId, currentSegmentIdx: 3 } });
    expect(await state(userId, videoId)).toEqual({ done: 0, total: segmentIds.length, started: false, lastAt: null });
  });

  it('counts finished sentences; the latest attempt of a sentence decides', async () => {
    const { userId, videoId, segmentIds, attempt } = await setup();
    await attempt(segmentIds[0]!, 'completed', '2026-12-01T01:00:00Z', '2026-12-01T01:01:00Z');
    await attempt(segmentIds[1]!, 'skipped', '2026-12-01T01:02:00Z', '2026-12-01T01:03:00Z');
    await attempt(segmentIds[1]!, 'in_progress', '2026-12-01T01:04:00Z');
    await attempt(segmentIds[2]!, 'in_progress', '2026-12-01T01:05:00Z');
    expect(await state(userId, videoId)).toEqual({
      done: 1,
      total: segmentIds.length,
      started: true,
      lastAt: new Date('2026-12-01T01:05:00Z'),
    });
  });

  it('is complete when every active sentence is finished; a retired sentence does not count', async () => {
    const { userId, videoId, segmentIds, attempt } = await setup();
    for (const id of segmentIds.slice(1)) await attempt(id, 'completed', '2026-12-01T01:00:00Z', '2026-12-01T01:01:00Z');
    await prisma.segment.update({ where: { id: segmentIds[0]! }, data: { retiredAt: new Date() } });
    const got = await state(userId, videoId);
    expect([got.done, got.total]).toEqual([segmentIds.length - 1, segmentIds.length - 1]);
  });

  it('work on a sentence that is not finished yet is the last work (saved progress)', async () => {
    const { userId, videoId, segmentIds, attempt } = await setup();
    const open = await attempt(segmentIds[0]!, 'in_progress', '2026-12-01T01:00:00Z');
    await prisma.segmentAttempt.update({ where: { id: open.id }, data: { progressAt: new Date('2026-12-03T09:00:00Z') } });
    expect((await state(userId, videoId)).lastAt).toEqual(new Date('2026-12-03T09:00:00Z'));
  });

  it('a restart begins a new pass: nothing done, still started, and the restart is the last work', async () => {
    const { userId, videoId, segmentIds, attempt } = await setup();
    for (const id of segmentIds) await attempt(id, 'completed', '2026-12-01T01:00:00Z', '2026-12-01T01:01:00Z');
    await prisma.lessonProgress.create({
      data: { userId, videoId, currentSegmentIdx: 0, passStartedAt: new Date('2026-12-02T00:00:00Z') },
    });
    expect(await state(userId, videoId)).toEqual({
      done: 0,
      total: segmentIds.length,
      started: true,
      lastAt: new Date('2026-12-02T00:00:00Z'),
    });
  });

  it('reads many lessons at once and never another learner’s attempts', async () => {
    const a = await setup();
    const b = await setup('b@example.com');
    await b.attempt(b.segmentIds[0]!, 'completed', '2026-12-01T01:00:00Z', '2026-12-01T01:01:00Z');
    const map = await dictationPassState(prisma, a.userId, [a.videoId, b.videoId]);
    expect(map.get(a.videoId)).toMatchObject({ done: 0, started: false });
    expect(map.get(b.videoId)).toMatchObject({ done: 0, started: false, lastAt: null });
    expect((await dictationPassState(prisma, a.userId, [])).size).toBe(0);
  });
});
