import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { seedFixtureLesson } from '../../prisma/seed-fixture-lesson';
import { loadViewer, readableVideoWhere } from '../../src/common/db/lesson-access';
import {
  createTestApp,
  createUser,
  disconnectTestPrisma,
  libraryAccountIdForTest,
  loginAs,
  testPrisma,
  truncateAll,
} from './setup';

/**
 * Spec 004 T007: isolation matrix (SC-002, SC-003, research R2). Every learner read of a lesson
 * goes through `readableVideoWhere`. `GET /videos/{id}/audio` joins this matrix when spec 002
 * T045 adds the route.
 */
describe('who may read a lesson (readableVideoWhere)', () => {
  let appOff: INestApplication; // LIBRARY_ENABLED=false (default)
  let appOn: INestApplication; // LIBRARY_ENABLED=true
  const prisma = testPrisma();

  beforeAll(async () => {
    appOff = await createTestApp();
    appOn = await createTestApp({ LIBRARY_ENABLED: 'true' });
  });
  afterAll(async () => {
    await appOff.close();
    await appOn.close();
    await disconnectTestPrisma();
  });
  beforeEach(async () => {
    await truncateAll();
  });

  type Owner = 'me' | 'other' | 'library' | 'removed' | 'movedFromMe';

  interface Lesson {
    videoId: string;
    segmentId: string;
    phrase: string;
    vocabItemId: string;
  }

  async function seed(owner: Owner, meId: string): Promise<Lesson> {
    const libraryId = await libraryAccountIdForTest();
    const ownerId = owner === 'me' ? meId : owner === 'other' ? (await createUser('other@example.com')).id : libraryId;
    const { videoId, segmentIds } = await seedFixtureLesson(prisma, ownerId);
    if (owner === 'library') await prisma.video.update({ where: { id: videoId }, data: { origin: 'admin_link' } });
    if (owner === 'removed') {
      await prisma.video.update({ where: { id: videoId }, data: { origin: 'admin_link', removedAt: new Date() } });
    }
    if (owner === 'movedFromMe') {
      await prisma.video.update({ where: { id: videoId }, data: { origin: 'moved', movedFromUserId: meId } });
    }
    const segment = await prisma.segment.findUniqueOrThrow({ where: { id: segmentIds[8]! } });
    const vocab = await prisma.vocabItem.findFirstOrThrow({ where: { segmentId: segment.id } });
    return { videoId, segmentId: segment.id, phrase: segment.text.split(/\s+/)[0]!, vocabItemId: vocab.id };
  }

  /** Runs every read route once and returns what the learner got (true = allowed). */
  async function reads(app: INestApplication, token: string, l: Lesson): Promise<Record<string, boolean | number>> {
    const http = () => request(app.getHttpServer());
    const auth = `Bearer ${token}`;
    const list = await http().get('/api/videos').set('Authorization', auth);
    const lesson = await http().get(`/api/videos/${l.videoId}/lesson`).set('Authorization', auth);
    const report = await http()
      .post(`/api/segments/${l.segmentId}/report`)
      .set('Authorization', auth)
      .send({ kind: 'wrong_answer' });
    const start = await http().post('/api/sessions').set('Authorization', auth).send({ videoId: l.videoId });
    const restart = await http().post(`/api/videos/${l.videoId}/restart`).set('Authorization', auth);
    const progress = await http()
      .put(`/api/progress/${l.videoId}`)
      .set('Authorization', auth)
      .send({ currentSegmentIdx: 0 });
    const fromVocab = await http().post('/api/notebook').set('Authorization', auth).send({ vocabItemId: l.vocabItemId });
    const fromSegment = await http()
      .post('/api/notebook')
      .set('Authorization', auth)
      .send({ segmentId: l.segmentId, text: l.phrase });
    const statuses = { lesson, report, start, restart, progress, fromVocab, fromSegment };
    for (const [route, res] of Object.entries(statuses)) {
      if (![200, 201, 204, 404].includes(res.status)) throw new Error(`${route}: unexpected ${res.status}`);
    }
    return {
      list: (list.body as Array<{ id: string }>).some((v) => v.id === l.videoId),
      ...Object.fromEntries(Object.entries(statuses).map(([route, res]) => [route, res.status !== 404])),
    };
  }

  const ALLOWED = {
    list: true,
    lesson: true,
    report: true,
    start: true,
    restart: true,
    progress: true,
    fromVocab: true,
    fromSegment: true,
  };
  const DENIED = Object.fromEntries(Object.keys(ALLOWED).map((k) => [k, false]));

  const cases: Array<[string, { owner: Owner; libraryOn: boolean; access: boolean; allowed: boolean }]> = [
    ['own lesson', { owner: 'me', libraryOn: false, access: false, allowed: true }],
    ['another learner’s lesson (library on, with access)', { owner: 'other', libraryOn: true, access: true, allowed: false }],
    ['library lesson, switch off (with access)', { owner: 'library', libraryOn: false, access: true, allowed: false }],
    ['library lesson, switch on, no access', { owner: 'library', libraryOn: true, access: false, allowed: false }],
    ['library lesson, switch on, with access', { owner: 'library', libraryOn: true, access: true, allowed: true }],
    ['removed library lesson (switch on, with access)', { owner: 'removed', libraryOn: true, access: true, allowed: false }],
    ['lesson moved from me, switch off, no access', { owner: 'movedFromMe', libraryOn: false, access: false, allowed: true }],
    ['lesson moved from me, switch on, no access', { owner: 'movedFromMe', libraryOn: true, access: false, allowed: true }],
  ];

  it.each(cases)('%s', async (_name, c) => {
    const app = c.libraryOn ? appOn : appOff;
    const { userId, accessToken } = await loginAs(app, 'me@example.com');
    if (c.access) await prisma.user.update({ where: { id: userId }, data: { libraryAccess: true } });
    const lesson = await seed(c.owner, userId);
    expect(await reads(app, accessToken, lesson)).toEqual(c.allowed ? ALLOWED : DENIED);
  });

  // spec 005 T030 (research R1, FR-006): the moderator role includes library access, only while
  // the account is active; the library switch still applies.
  const roleCases: Array<[string, { libraryOn: boolean; status: 'active' | 'disabled'; allowed: boolean }]> = [
    ['moderator without library_access, switch on', { libraryOn: true, status: 'active', allowed: true }],
    ['moderator without library_access, switch off', { libraryOn: false, status: 'active', allowed: false }],
    ['disabled moderator (flag kept), switch on', { libraryOn: true, status: 'disabled', allowed: false }],
  ];

  it.each(roleCases)('library lesson: %s', async (_name, c) => {
    const app = c.libraryOn ? appOn : appOff;
    const { userId, accessToken } = await loginAs(app, 'me@example.com');
    await prisma.user.update({ where: { id: userId }, data: { role: 'moderator', libraryAccess: false } });
    const lesson = await seed('library', userId);
    // a disabled account keeps a valid access token until it expires; the role must not count then
    if (c.status === 'disabled') await prisma.user.update({ where: { id: userId }, data: { status: 'disabled' } });
    expect(await reads(app, accessToken, lesson)).toEqual(c.allowed ? ALLOWED : DENIED);
  });

  it('loadViewer: isModerator = learner AND active AND role moderator; libraryAccess = learner AND (library_access OR isModerator)', async () => {
    const libraryId = await libraryAccountIdForTest();
    const { id } = await createUser('me@example.com');
    const set = (data: { role?: 'learner' | 'moderator'; libraryAccess?: boolean; status?: 'active' | 'pending' | 'disabled' }) =>
      prisma.user.update({ where: { id }, data });
    const view = async () => {
      const v = await loadViewer(prisma, id);
      return { isModerator: v.isModerator, libraryAccess: v.libraryAccess, libraryId: v.libraryId };
    };

    expect(await view()).toEqual({ isModerator: false, libraryAccess: false, libraryId });
    await set({ libraryAccess: true });
    expect(await view()).toEqual({ isModerator: false, libraryAccess: true, libraryId });
    await set({ libraryAccess: false, role: 'moderator' });
    expect(await view()).toEqual({ isModerator: true, libraryAccess: true, libraryId });
    await set({ status: 'disabled' });
    expect(await view()).toEqual({ isModerator: false, libraryAccess: false, libraryId });
    await set({ status: 'pending' });
    expect(await view()).toEqual({ isModerator: false, libraryAccess: false, libraryId });
    // the library account is never a viewer with rights
    const lib = await loadViewer(prisma, libraryId);
    expect([lib.isModerator, lib.libraryAccess]).toEqual([false, false]);
    // an unknown user has no rights
    const ghost = await loadViewer(prisma, '0193b6a0-0000-7000-8000-000000000000');
    expect([ghost.isModerator, ghost.libraryAccess]).toEqual([false, false]);
  });

  it('readableVideoWhere: the role opens library lessons only with the switch on', async () => {
    const libraryId = await libraryAccountIdForTest();
    const viewer = { userId: '0193b6a0-0000-7000-8000-000000000001', libraryId, libraryAccess: true, isModerator: true };
    const on = readableVideoWhere(viewer, { library: { enabled: true } });
    const off = readableVideoWhere(viewer, { library: { enabled: false } });
    expect(on.OR).toContainEqual({ userId: libraryId });
    expect(off.OR).not.toContainEqual({ userId: libraryId });
  });

  it('applies an access change at once (no new sign-in, SC-007)', async () => {
    const { userId, accessToken } = await loginAs(appOn, 'me@example.com');
    await prisma.user.update({ where: { id: userId }, data: { libraryAccess: true } });
    const lesson = await seed('library', userId);
    const lessonStatus = async () =>
      (await request(appOn.getHttpServer()).get(`/api/videos/${lesson.videoId}/lesson`).set('Authorization', `Bearer ${accessToken}`))
        .status;
    expect(await lessonStatus()).toBe(200);
    await prisma.user.update({ where: { id: userId }, data: { libraryAccess: false } });
    expect(await lessonStatus()).toBe(404);
  });

  it('keeps practice rows per learner on one library lesson', async () => {
    const a = await loginAs(appOn, 'a@example.com');
    const b = await loginAs(appOn, 'b@example.com');
    await prisma.user.updateMany({ where: { id: { in: [a.userId, b.userId] } }, data: { libraryAccess: true } });
    const lesson = await seed('library', a.userId);
    await reads(appOn, a.accessToken, lesson);
    expect(await prisma.practiceSession.count({ where: { videoId: lesson.videoId, userId: a.userId } })).toBe(1);
    expect(await prisma.practiceSession.count({ where: { videoId: lesson.videoId, userId: b.userId } })).toBe(0);
    expect(await prisma.notebookEntry.count({ where: { userId: b.userId } })).toBe(0);
    const bLesson = await request(appOn.getHttpServer())
      .get(`/api/videos/${lesson.videoId}/lesson`)
      .set('Authorization', `Bearer ${b.accessToken}`);
    expect(bLesson.status).toBe(200);
    expect(bLesson.body.progress).toEqual({ currentSegmentIdx: 0, openAttempt: null });
    expect((bLesson.body.segmentStatus as Array<{ status: string }>).every((s) => s.status === 'none')).toBe(true);
  });

  it('does not let a learner correct a library sentence (own lessons only)', async () => {
    const { userId, accessToken } = await loginAs(appOn, 'me@example.com');
    await prisma.user.update({ where: { id: userId }, data: { libraryAccess: true } });
    const lesson = await seed('library', userId);
    const res = await request(appOn.getHttpServer())
      .patch(`/api/segments/${lesson.segmentId}`)
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ editedText: 'changed words' });
    // spec 004 T029: a readable library sentence answers 403 library_read_only
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('library_read_only');
    expect((await prisma.segment.findUniqueOrThrow({ where: { id: lesson.segmentId } })).editedText).toBeNull();
  });
});
