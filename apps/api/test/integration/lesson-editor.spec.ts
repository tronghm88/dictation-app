import type { INestApplication } from '@nestjs/common';
import { uuidv7 } from 'uuidv7';
import { FIXTURE_SEGMENTS, seedFixtureLesson } from '../../prisma/seed-fixture-lesson';
import { expectMatchesContract } from '../contract/openapi-validator';
import {
  type EditorSentenceDto,
  getLesson,
  moderator,
  replaceSentence,
  seedLibraryLesson,
} from './editor-fixture';
import { createAdmin, createTestApp, disconnectTestPrisma, loginAs, testPrisma, truncateAll } from './setup';

/**
 * Spec 005 T037 (US2, contracts/editor-api.md `GET {base}`): a library lesson in the editor, with
 * word timings, open report counts, the editor config and who saved last.
 */
describe('GET /moderation/lessons/{videoId} (spec 005 US2)', () => {
  let app: INestApplication;
  const prisma = testPrisma();

  beforeAll(async () => {
    app = await createTestApp({ LIBRARY_ENABLED: 'true', EDITOR_GAP_S: '4' });
  });
  afterAll(async () => {
    await app.close();
    await disconnectTestPrisma();
  });
  beforeEach(async () => {
    await truncateAll();
  });

  async function report(userId: string, videoId: string, segmentId: string, status: 'open' | 'resolved' = 'open') {
    await prisma.segmentReport.create({
      data: {
        id: uuidv7(),
        userId,
        segmentId,
        videoId,
        kind: 'wrong_answer',
        onLibrary: true,
        status,
        snapshotText: 'x',
        snapshotStart: 0,
        snapshotEnd: 1,
      },
    });
  }

  it('answers the lesson with words from words.data, open report counts and the config (contract)', async () => {
    const mod = await moderator(app, prisma);
    const lesson = await seedLibraryLesson(prisma);
    const learner = await loginAs(app, 'learner@example.com');
    await report(learner.userId, lesson.videoId, lesson.segmentIds[2]!);
    await report(mod.userId, lesson.videoId, lesson.segmentIds[2]!);
    await report(learner.userId, lesson.videoId, lesson.segmentIds[3]!, 'resolved');
    await prisma.video.update({
      where: { id: lesson.videoId },
      data: {
        cefrLevel: 'B1',
        tags: ['travel'],
        levelEstimate: { level: 'B2', confidence: 'low', reasons: ['Long sentences.'], hardWords: [] },
      },
    });

    const res = await getLesson(app, mod.accessToken, lesson.videoId);
    expect(res.status).toBe(200);
    expectMatchesContract(res, 'GET', '/moderation/lessons/{videoId}');
    expect(res.body.video).toEqual({
      id: lesson.videoId,
      source: 'youtube',
      youtubeId: 'fixtureLes1',
      durationS: 32.2,
      title: expect.any(String),
      cefrLevel: 'B1',
      categoryId: null,
      tags: ['travel'],
      levelEstimate: { level: 'B2', reasons: ['Long sentences.'] },
      infoUpdatedAt: null,
    });
    expect(res.body.timeline).toMatchObject({ version: 0, savedAt: null, savedBy: null });
    expect(res.body.config).toEqual({
      longSentenceS: 15,
      longSentenceWords: 25,
      silenceS: 2,
      gapS: 4,
      nudgeS: 0.1,
      minWordS: 0.05,
    });
    const sentences = res.body.timeline.sentences as EditorSentenceDto[];
    expect(sentences.map((s) => s.id)).toEqual(lesson.segmentIds);
    expect(sentences.map((s) => s.idx)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
    sentences.forEach((s, i) => {
      const fixture = FIXTURE_SEGMENTS[i]!;
      expect(s.start).toBe(fixture.start);
      expect(s.end).toBe(fixture.end);
      expect(s.words.map((w) => w.w).join(' ')).toBe(fixture.text);
      expect(s.translationPending).toBe(false);
    });
    expect(sentences[1]!.words[1]).toEqual({ w: 'Whitman', start: expect.any(Number), end: expect.any(Number), score: 0.3 });
    expect(sentences[1]!.words[0]!.score).toBe(0.95);
    expect(sentences.map((s) => s.openReports)).toEqual([0, 0, 2, 0, 0, 0, 0, 0, 0, 0]);
  });

  it('takes the words of an edited sentence from segments.words and lists active sentences only', async () => {
    const mod = await moderator(app, prisma);
    const lesson = await seedLibraryLesson(prisma);
    const words = [
      { w: 'I', start: 0.5, end: 0.8, score: 0.9 },
      { w: 'am', start: 0.8, end: 1.1, score: null },
      { w: 'twenty.', start: 1.1, end: 1.8, score: null },
    ];
    const { retiredId, newId } = await replaceSentence(prisma, lesson.videoId, 0, words);
    await prisma.video.update({ where: { id: lesson.videoId }, data: { timelineVersion: 1 } });

    const res = await getLesson(app, mod.accessToken, lesson.videoId);
    expect(res.status).toBe(200);
    expectMatchesContract(res, 'GET', '/moderation/lessons/{videoId}');
    const sentences = res.body.timeline.sentences as EditorSentenceDto[];
    expect(sentences).toHaveLength(10);
    expect(sentences[0]).toMatchObject({ id: newId, idx: 0, words, translationPending: true });
    expect(JSON.stringify(res.body)).not.toContain(retiredId);
    expect(res.body.timeline.version).toBe(1);
  });

  it('shows who saved last: the name, "Moderator" without one, or "Admin"', async () => {
    const mod = await moderator(app, prisma);
    const lesson = await seedLibraryLesson(prisma);
    const minh = await moderator(app, prisma, 'minh@example.com', 'Minh');
    const noName = await moderator(app, prisma, 'noname@example.com');
    const admin = await createAdmin();
    const savedAt = new Date('2026-12-19T10:00:00Z');
    const savedBy = async (data: { timelineSavedByUserId?: string | null; timelineSavedByAdminId?: string | null }) => {
      await prisma.video.update({
        where: { id: lesson.videoId },
        data: { timelineVersion: 1, timelineSavedAt: savedAt, timelineSavedByUserId: null, timelineSavedByAdminId: null, ...data },
      });
      const res = await getLesson(app, mod.accessToken, lesson.videoId);
      expect(res.status).toBe(200);
      expect(res.body.timeline.savedAt).toBe(savedAt.toISOString());
      return res.body.timeline.savedBy as string;
    };
    expect(await savedBy({ timelineSavedByUserId: minh.userId })).toBe('Minh');
    expect(await savedBy({ timelineSavedByUserId: noName.userId })).toBe('Moderator');
    expect(await savedBy({ timelineSavedByAdminId: admin.id })).toBe('Admin');
    // never an email for a moderator viewer
    expect(await savedBy({ timelineSavedByUserId: uuidv7() })).toBe('Moderator');
  });

  it('404 for any lesson that is not a ready, not removed library lesson', async () => {
    const mod = await moderator(app, prisma);
    const learner = await loginAs(app, 'learner@example.com');
    const own = await seedFixtureLesson(prisma, mod.userId);
    const others = await seedFixtureLesson(prisma, learner.userId);
    const removed = await seedLibraryLesson(prisma);
    await prisma.video.update({ where: { id: removed.videoId }, data: { removedAt: new Date() } });
    const notReady = await seedFixtureLesson(prisma, (await prisma.user.findFirstOrThrow({ where: { kind: 'library' } })).id, 'notReady123');
    await prisma.video.update({ where: { id: notReady.videoId }, data: { status: 'processing' } });

    for (const id of [own.videoId, others.videoId, removed.videoId, notReady.videoId, uuidv7(), 'not-a-uuid']) {
      const res = await getLesson(app, mod.accessToken, id);
      expect(res.status).toBe(404);
      expect(res.body.code).toBe('not_found');
    }
  });

  it('403 not_moderator for a learner without the role, even one with library access', async () => {
    const learner = await loginAs(app, 'learner@example.com');
    await prisma.user.update({ where: { id: learner.userId }, data: { libraryAccess: true } });
    const lesson = await seedLibraryLesson(prisma);
    const res = await getLesson(app, learner.accessToken, lesson.videoId);
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('not_moderator');
  });
});
