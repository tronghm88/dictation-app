import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { uuidv7 } from 'uuidv7';
import { seedFixtureLesson } from '../../prisma/seed-fixture-lesson';
import { SegmentReportsService } from '../../src/lesson-editor/reports.service';
import { expectMatchesContract } from '../contract/openapi-validator';
import { auth, getLesson, moderator, replaceSentence, type EditorSentenceDto } from './editor-fixture';
import {
  TEST_ORIGIN,
  adminLogin,
  createAdmin,
  createTestApp,
  disconnectTestPrisma,
  libraryAccountIdForTest,
  loginAs,
  testPrisma,
  truncateAll,
} from './setup';

/**
 * Spec 005 T072 (US4, FR-033–FR-037, research R9, contracts/editor-api.md "Reports"): wrong-answer
 * reports on library lessons for moderators (and, through the same service, the admin).
 */
describe('moderation reports (spec 005 US4)', () => {
  let app: INestApplication;
  let appOff: INestApplication;
  const prisma = testPrisma();
  const http = () => request(app.getHttpServer());

  beforeAll(async () => {
    app = await createTestApp({ LIBRARY_ENABLED: 'true' });
    appOff = await createTestApp({ LIBRARY_ENABLED: 'false' });
  });
  afterAll(async () => {
    await app.close();
    await appOff.close();
    await disconnectTestPrisma();
  });
  beforeEach(async () => {
    await truncateAll();
  });

  /** A ready library lesson; `youtubeId` must differ per lesson. */
  async function libraryLesson(youtubeId: string, title?: string) {
    const lesson = await seedFixtureLesson(prisma, await libraryAccountIdForTest(prisma), youtubeId);
    await prisma.video.update({
      where: { id: lesson.videoId },
      data: { origin: 'admin_link', ...(title ? { title } : {}) },
    });
    return lesson;
  }

  /** A learner with library access and an optional name. */
  async function reporter(email: string, displayName: string | null = null) {
    const me = await loginAs(app, email);
    await prisma.user.update({ where: { id: me.userId }, data: { libraryAccess: true, displayName } });
    return me;
  }

  /** `POST /segments/{id}/report` through the learner api. */
  async function report(token: string, segmentId: string, note?: string) {
    const res = await http()
      .post(`/api/segments/${segmentId}/report`)
      .set('Authorization', auth(token))
      .send({ kind: 'wrong_answer', ...(note ? { note } : {}) });
    expect(res.status).toBe(204);
  }

  /** A report row written directly, so its time can be set. */
  async function reportAt(
    userId: string,
    videoId: string,
    segmentId: string,
    createdAt: string,
    text = 'snap',
  ) {
    const id = uuidv7();
    await prisma.segmentReport.create({
      data: {
        id,
        userId,
        segmentId,
        videoId,
        kind: 'wrong_answer',
        createdAt: new Date(createdAt),
        onLibrary: true,
        snapshotText: text,
        snapshotStart: 1,
        snapshotEnd: 2,
      },
    });
    return id;
  }

  const list = (token: string, query: Record<string, string | number> = {}) =>
    http().get('/api/moderation/reports').query(query).set('Authorization', auth(token));
  const setStatus = (token: string, reportId: string, body: unknown) =>
    http()
      .put(`/api/moderation/reports/${reportId}/status`)
      .set('Authorization', auth(token))
      .send(body as object);

  it('report creation stores video_id and the sentence snapshot (T073)', async () => {
    const lesson = await libraryLesson('libLesson01');
    const a = await reporter('a@example.com');
    await prisma.segment.update({
      where: { id: lesson.segmentIds[3]! },
      data: { editedText: 'Edited words.' },
    });
    await report(a.accessToken, lesson.segmentIds[3]!, 'Wrong word');
    const segment = await prisma.segment.findUniqueOrThrow({ where: { id: lesson.segmentIds[3]! } });
    const row = await prisma.segmentReport.findFirstOrThrow();
    expect(row).toMatchObject({
      videoId: lesson.videoId,
      snapshotText: 'Edited words.',
      status: 'open',
      note: 'Wrong word',
    });
    expect(row.snapshotStart).toBeCloseTo(segment.start, 5);
    expect(row.snapshotEnd).toBeCloseTo(segment.end, 5);
  });

  it('lists library reports grouped by sentence, newest first, with reporterLabel only (contract)', async () => {
    const mod = await moderator(app, prisma);
    const l1 = await libraryLesson('libLesson01', 'Lesson one');
    const l2 = await libraryLesson('libLesson02', 'Lesson two');
    const l3 = await libraryLesson('libLesson03', 'Lesson three');
    const minh = await reporter('minh@example.com', 'Minh');
    const anna = await reporter('anna@gmail.com');
    // 5 open reports on 3 lessons; 2 on the same sentence of lesson 1
    await reportAt(minh.userId, l1.videoId, l1.segmentIds[2]!, '2026-12-01T10:00:00Z', 'old text');
    const newest = await reportAt(
      anna.userId,
      l1.videoId,
      l1.segmentIds[2]!,
      '2026-12-05T10:00:00Z',
      'new text',
    );
    await reportAt(minh.userId, l2.videoId, l2.segmentIds[0]!, '2026-12-04T10:00:00Z');
    await reportAt(anna.userId, l3.videoId, l3.segmentIds[4]!, '2026-12-03T10:00:00Z');
    await reportAt(anna.userId, l3.videoId, l3.segmentIds[5]!, '2026-12-02T10:00:00Z');

    const res = await list(mod.accessToken);
    expect(res.status).toBe(200);
    expectMatchesContract(res, 'get', '/moderation/reports');
    expect(res.body.total).toBe(4);
    expect(res.body.page).toBe(1);
    const items = res.body.items as Array<
      Record<string, unknown> & { reports: Array<Record<string, unknown>> }
    >;
    expect(items.map((g) => [g.segmentId, g.count])).toEqual([
      [l1.segmentIds[2], 2],
      [l2.segmentIds[0], 1],
      [l3.segmentIds[4], 1],
      [l3.segmentIds[5], 1],
    ]);
    expect(items[0]).toMatchObject({
      videoId: l1.videoId,
      videoTitle: 'Lesson one',
      idx: 2,
      retired: false,
      snapshotText: 'new text',
      snapshotStart: 1,
      latestAt: '2026-12-05T10:00:00.000Z',
    });
    expect(items[0]!.reports.map((r) => [r.id, r.reporterLabel])).toEqual([
      [newest, 'a***@gmail.com'],
      [expect.any(String), 'Minh'],
    ]);
    // FR-034: no full email and no user id anywhere in a moderator answer
    const text = JSON.stringify(res.body);
    for (const leak of ['anna@gmail.com', 'minh@example.com', minh.userId, anna.userId])
      expect(text).not.toContain(leak);
    for (const r of items.flatMap((g) => g.reports)) {
      expect(Object.keys(r).sort()).toEqual(
        [
          'createdAt',
          'id',
          'kind',
          'note',
          'reporterLabel',
          'status',
          'statusChangedAt',
          'statusNote',
        ].sort(),
      );
    }

    // filter by lesson
    const one = await list(mod.accessToken, { videoId: l3.videoId });
    expect(one.status).toBe(200);
    expect(one.body.items.map((g: { segmentId: string }) => g.segmentId)).toEqual([
      l3.segmentIds[4],
      l3.segmentIds[5],
    ]);
    expect(one.body.total).toBe(2);
  });

  it('excludes reports on learners own lessons (FR-037) and on removed library lessons', async () => {
    const mod = await moderator(app, prisma);
    const owner = await reporter('owner@example.com');
    const own = await seedFixtureLesson(prisma, owner.userId, 'ownLesson01');
    await report(owner.accessToken, own.segmentIds[1]!);
    const removed = await libraryLesson('libLesson09');
    await reportAt(owner.userId, removed.videoId, removed.segmentIds[0]!, '2026-12-01T10:00:00Z');
    await prisma.video.update({ where: { id: removed.videoId }, data: { removedAt: new Date() } });

    const res = await list(mod.accessToken);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ items: [], page: 1, total: 0 });
    const own2 = await list(mod.accessToken, { videoId: own.videoId });
    expect(own2.body.items).toEqual([]);

    const ownReport = await prisma.segmentReport.findFirstOrThrow({ where: { videoId: own.videoId } });
    const put = await setStatus(mod.accessToken, ownReport.id, { status: 'resolved', note: null });
    expect(put.status).toBe(404);
    expect(put.body.code).toBe('not_found');
    expect((await prisma.segmentReport.findUniqueOrThrow({ where: { id: ownReport.id } })).status).toBe(
      'open',
    );
  });

  it('reports made on a learner own lesson stay hidden after the admin moves it to the library (M1, FR-037)', async () => {
    const mod = await moderator(app, prisma);
    await createAdmin();
    const cookie = await adminLogin(app);
    const admin = {
      get: (path: string) => http().get(path).set('Cookie', cookie),
      move: (userId: string, videoIds: string[]) =>
        http()
          .post('/api/admin/library/move')
          .set('Origin', TEST_ORIGIN)
          .set('Cookie', cookie)
          .send({ userId, videoIds }),
      setStatus: (reportId: string) =>
        http()
          .put(`/api/admin/reports/${reportId}/status`)
          .set('Origin', TEST_ORIGIN)
          .set('Cookie', cookie)
          .send({ status: 'resolved', note: null }),
    };
    const owner = await reporter('owner@example.com', 'Owner Name');
    const own = await seedFixtureLesson(prisma, owner.userId, 'ownLesson01');
    await report(owner.accessToken, own.segmentIds[1]!, 'my private note');
    const ownReport = await prisma.segmentReport.findFirstOrThrow({ where: { videoId: own.videoId } });
    expect(ownReport.onLibrary).toBe(false);

    const moved = await admin.move(owner.userId, [own.videoId]);
    expect(moved.status).toBe(200);
    expect((await prisma.video.findUniqueOrThrow({ where: { id: own.videoId } })).userId).toBe(
      await libraryAccountIdForTest(prisma),
    );

    // moderator: list, count, editor counts, the library list and the status change
    const modList = await list(mod.accessToken);
    expect(modList.body).toEqual({ items: [], page: 1, total: 0 });
    expect((await list(mod.accessToken, { videoId: own.videoId })).body.total).toBe(0);
    const modCount = await http().get('/api/moderation/reports/count').set('Authorization', auth(mod.accessToken));
    expect(modCount.body).toEqual({ open: 0, byVideo: {} });
    const modEditor = await getLesson(app, mod.accessToken, own.videoId);
    expect(modEditor.status).toBe(200);
    const modSentences = modEditor.body.timeline.sentences as EditorSentenceDto[];
    expect(modSentences.every((s) => s.openReports === 0)).toBe(true);
    const library = await http()
      .get('/api/videos')
      .query({ origin: 'library' })
      .set('Authorization', auth(mod.accessToken));
    expect(library.body.find((v: { id: string }) => v.id === own.videoId)).toMatchObject({ openReports: 0 });
    const put = await setStatus(mod.accessToken, ownReport.id, { status: 'resolved', note: null });
    expect(put.status).toBe(404);
    expect(JSON.stringify([modList.body, modEditor.body])).not.toContain('my private note');

    // admin: the same set
    const adminList = await admin.get('/api/admin/reports');
    expect(adminList.status).toBe(200);
    expect(adminList.body.total).toBe(0);
    expect((await admin.get('/api/admin/reports/count')).body).toEqual({ open: 0, byVideo: {} });
    const adminEditor = await admin.get(`/api/admin/library/${own.videoId}/editor`);
    expect(adminEditor.status).toBe(200);
    expect(
      (adminEditor.body.timeline.sentences as EditorSentenceDto[]).every((s) => s.openReports === 0),
    ).toBe(true);
    expect((await admin.setStatus(ownReport.id)).status).toBe(404);
    expect((await prisma.segmentReport.findUniqueOrThrow({ where: { id: ownReport.id } })).status).toBe('open');

    // a report made after the move is a library report and is shown
    const other = await reporter('other@example.com', 'Other');
    await report(other.accessToken, own.segmentIds[2]!, 'after the move');
    const after = await list(mod.accessToken);
    expect(after.body.total).toBe(1);
    expect(after.body.items[0].reports.map((r: { note: string }) => r.note)).toEqual(['after the move']);
    expect(
      (await http().get('/api/moderation/reports/count').set('Authorization', auth(mod.accessToken))).body,
    ).toEqual({ open: 1, byVideo: { [own.videoId]: 1 } });
    const editorAfter = (await getLesson(app, mod.accessToken, own.videoId)).body.timeline
      .sentences as EditorSentenceDto[];
    expect(editorAfter.map((s) => s.openReports)).toEqual([0, 0, 1, 0, 0, 0, 0, 0, 0, 0]);
    expect((await admin.get('/api/admin/reports')).body.total).toBe(1);
  });

  it('filters by status (default open) and pages 50 groups at a time', async () => {
    const mod = await moderator(app, prisma);
    const a = await reporter('a@example.com');
    const lessons = [];
    for (let i = 0; i < 6; i += 1)
      lessons.push(await libraryLesson(`libLesson${String(i).padStart(2, '0')}`));
    // 60 open groups (6 lessons × 10 sentences), one older resolved report
    let t = Date.parse('2026-11-01T00:00:00Z');
    for (const l of lessons) {
      for (const s of l.segmentIds) {
        await reportAt(a.userId, l.videoId, s, new Date(t).toISOString());
        t += 60_000;
      }
    }
    const resolvedId = await reportAt(
      a.userId,
      lessons[0]!.videoId,
      lessons[0]!.segmentIds[0]!,
      '2026-10-01T00:00:00Z',
    );
    await prisma.segmentReport.update({ where: { id: resolvedId }, data: { status: 'resolved' } });

    const p1 = await list(mod.accessToken);
    expect(p1.body.total).toBe(60);
    expect(p1.body.items).toHaveLength(50);
    expect(p1.body.items[0].segmentId).toBe(lessons[5]!.segmentIds[9]);
    const p2 = await list(mod.accessToken, { page: 2 });
    expect(p2.status).toBe(200);
    expectMatchesContract(p2, 'get', '/moderation/reports');
    expect(p2.body.page).toBe(2);
    expect(p2.body.items).toHaveLength(10);
    // open groups do not contain the resolved report
    expect(p2.body.items.at(-1)).toMatchObject({ segmentId: lessons[0]!.segmentIds[0], count: 1 });

    const resolved = await list(mod.accessToken, { status: 'resolved' });
    expect(resolved.body.total).toBe(1);
    expect(resolved.body.items[0].reports.map((r: { id: string }) => r.id)).toEqual([resolvedId]);
    expect((await list(mod.accessToken, { status: 'dismissed' })).body.total).toBe(0);

    expect((await list(mod.accessToken, { status: 'closed' })).status).toBe(400);
    expect((await list(mod.accessToken, { page: 0 })).status).toBe(400);
    expect((await list(mod.accessToken, { videoId: 'nope' })).status).toBe(400);
  });

  it('a retired sentence shows its snapshot and retired: true', async () => {
    const mod = await moderator(app, prisma);
    const a = await reporter('a@example.com');
    const lesson = await libraryLesson('libLesson01');
    await report(a.accessToken, lesson.segmentIds[4]!, 'typo');
    const before = await prisma.segment.findUniqueOrThrow({ where: { id: lesson.segmentIds[4]! } });
    await replaceSentence(prisma, lesson.videoId, 4, [
      { w: 'Replaced', start: before.start, end: before.end, score: null },
    ]);

    const res = await list(mod.accessToken);
    expect(res.status).toBe(200);
    expectMatchesContract(res, 'get', '/moderation/reports');
    expect(res.body.items).toHaveLength(1);
    expect(res.body.items[0]).toMatchObject({
      segmentId: lesson.segmentIds[4],
      idx: 4,
      retired: true,
      snapshotText: before.editedText ?? before.text,
    });
    expect(res.body.items[0].snapshotStart).toBeCloseTo(before.start, 5);
  });

  it('sets the status with a note, reopens, saves who and when, and writes audit rows (FR-036)', async () => {
    const mod = await moderator(app, prisma, 'mod@example.com', 'Mod');
    const a = await reporter('a@example.com');
    const lesson = await libraryLesson('libLesson01');
    await report(a.accessToken, lesson.segmentIds[1]!);
    const { id } = await prisma.segmentReport.findFirstOrThrow();

    const res = await setStatus(mod.accessToken, id, { status: 'resolved', note: 'Fixed the word' });
    expect(res.status).toBe(200);
    expectMatchesContract(res, 'put', '/moderation/reports/{reportId}/status');
    expect(res.body).toMatchObject({
      id,
      status: 'resolved',
      statusNote: 'Fixed the word',
      reporterLabel: 'a***@example.com',
    });
    expect(res.body.statusChangedAt).toEqual(expect.any(String));
    expect(JSON.stringify(res.body)).not.toContain('a@example.com');
    const row = await prisma.segmentReport.findUniqueOrThrow({ where: { id } });
    expect(row).toMatchObject({
      status: 'resolved',
      statusChangedByUserId: mod.userId,
      statusChangedByAdminId: null,
    });
    expect((await list(mod.accessToken)).body.items).toEqual([]);

    const reopen = await setStatus(mod.accessToken, id, { status: 'open', note: null });
    expect(reopen.status).toBe(200);
    expect(reopen.body).toMatchObject({ status: 'open', statusNote: null });
    expect((await list(mod.accessToken)).body.total).toBe(1);

    const dismissed = await setStatus(mod.accessToken, id, { status: 'dismissed', note: 'x'.repeat(500) });
    expect(dismissed.status).toBe(200);

    const audits = await prisma.auditEvent.findMany({
      where: { kind: 'report_status_set' },
      orderBy: [{ at: 'asc' }, { id: 'asc' }],
    });
    expect(audits.map((e) => [e.actorUserId, e.adminId, e.detail])).toEqual([
      [mod.userId, null, { reportId: id, videoId: lesson.videoId, from: 'open', to: 'resolved' }],
      [mod.userId, null, { reportId: id, videoId: lesson.videoId, from: 'resolved', to: 'open' }],
      [mod.userId, null, { reportId: id, videoId: lesson.videoId, from: 'open', to: 'dismissed' }],
    ]);
    // never the note or sentence text in the audit log
    expect(JSON.stringify(audits)).not.toContain('Fixed the word');
  });

  it('422 for a bad body or a note over 500; 404 for an unknown report', async () => {
    const mod = await moderator(app, prisma);
    const a = await reporter('a@example.com');
    const lesson = await libraryLesson('libLesson01');
    await report(a.accessToken, lesson.segmentIds[1]!);
    const { id } = await prisma.segmentReport.findFirstOrThrow();
    expect((await setStatus(mod.accessToken, id, { status: 'resolved', note: 'x'.repeat(501) })).status).toBe(
      422,
    );
    expect((await setStatus(mod.accessToken, id, { status: 'fixed', note: null })).status).toBe(422);
    expect((await setStatus(mod.accessToken, id, { status: 'resolved' })).status).toBe(422);
    expect((await setStatus(mod.accessToken, uuidv7(), { status: 'resolved', note: null })).status).toBe(404);
    expect((await setStatus(mod.accessToken, 'not-a-uuid', { status: 'resolved', note: null })).status).toBe(
      404,
    );
    expect(await prisma.auditEvent.count({ where: { kind: 'report_status_set' } })).toBe(0);
  });

  it('count: open reports in total and per library lesson with open reports only (contract)', async () => {
    const mod = await moderator(app, prisma);
    const a = await reporter('a@example.com');
    const l1 = await libraryLesson('libLesson01');
    const l2 = await libraryLesson('libLesson02');
    const l3 = await libraryLesson('libLesson03');
    await report(a.accessToken, l1.segmentIds[0]!);
    await report(a.accessToken, l1.segmentIds[1]!);
    await report(a.accessToken, l2.segmentIds[0]!);
    await report(a.accessToken, l3.segmentIds[0]!);
    await prisma.segmentReport.updateMany({ where: { videoId: l3.videoId }, data: { status: 'dismissed' } });
    const own = await seedFixtureLesson(prisma, a.userId, 'ownLesson01');
    await report(a.accessToken, own.segmentIds[0]!);

    const res = await http().get('/api/moderation/reports/count').set('Authorization', auth(mod.accessToken));
    expect(res.status).toBe(200);
    expectMatchesContract(res, 'get', '/moderation/reports/count');
    expect(res.body).toEqual({ open: 3, byVideo: { [l1.videoId]: 2, [l2.videoId]: 1 } });
  });

  it('the admin variant adds reporterName and reporterEmail (FR-034)', async () => {
    const admin = await createAdmin();
    const a = await reporter('anna@gmail.com', 'Anna');
    const b = await reporter('bo@example.com');
    const lesson = await libraryLesson('libLesson01');
    await report(a.accessToken, lesson.segmentIds[1]!);
    await report(b.accessToken, lesson.segmentIds[1]!);
    const service = app.get(SegmentReportsService);

    const page = await service.list('admin', {});
    expect(page.items[0]!.reports.map((r) => [r.reporterLabel, r.reporterName, r.reporterEmail])).toEqual([
      ['b***@example.com', null, 'bo@example.com'],
      ['Anna', 'Anna', 'anna@gmail.com'],
    ]);
    const id = page.items[0]!.reports[0]!.id;
    const updated = await service.setStatus({ kind: 'admin', adminId: admin.id }, id, {
      status: 'resolved',
      note: null,
    });
    expect(updated).toMatchObject({ status: 'resolved', reporterEmail: 'bo@example.com' });
    const row = await prisma.segmentReport.findUniqueOrThrow({ where: { id } });
    expect(row).toMatchObject({ statusChangedByAdminId: admin.id, statusChangedByUserId: null });
    const audit = await prisma.auditEvent.findFirstOrThrow({ where: { kind: 'report_status_set' } });
    expect(audit).toMatchObject({ adminId: admin.id, actorUserId: null });
  });

  it('403 for learners, 404 when the library is off', async () => {
    const learner = await loginAs(app, 'learner@example.com');
    for (const res of [
      await list(learner.accessToken),
      await http().get('/api/moderation/reports/count').set('Authorization', auth(learner.accessToken)),
      await setStatus(learner.accessToken, uuidv7(), { status: 'resolved', note: null }),
    ]) {
      expect(res.status).toBe(403);
      expect(res.body.code).toBe('not_moderator');
    }
    const mod = await moderator(appOff, prisma, 'mod-off@example.com');
    const off = await request(appOff.getHttpServer())
      .get('/api/moderation/reports')
      .set('Authorization', auth(mod.accessToken));
    expect(off.status).toBe(404);
    expect((await http().get('/api/moderation/reports')).status).toBe(401);
  });

  it('library list items carry openReports for moderators only (FR-009)', async () => {
    const mod = await moderator(app, prisma);
    const a = await reporter('a@example.com');
    const l1 = await libraryLesson('libLesson01');
    const l2 = await libraryLesson('libLesson02');
    await report(a.accessToken, l1.segmentIds[0]!);
    await report(a.accessToken, l1.segmentIds[1]!);
    await seedFixtureLesson(prisma, mod.userId, 'modOwnLes01');

    const videos = async (token: string, query: Record<string, string> = {}) => {
      const res = await http().get('/api/videos').query(query).set('Authorization', auth(token));
      expect(res.status).toBe(200);
      expectMatchesContract(res, 'get', '/videos');
      return res.body as Array<{ id: string; origin: string; openReports?: number }>;
    };
    const forMod = await videos(mod.accessToken);
    const byId = new Map(forMod.map((v) => [v.id, v]));
    expect(byId.get(l1.videoId)!.openReports).toBe(2);
    expect(byId.get(l2.videoId)!.openReports).toBe(0);
    // own lessons never get the field
    for (const v of forMod.filter((x) => x.origin === 'mine')) expect(v).not.toHaveProperty('openReports');
    expect((await videos(mod.accessToken, { origin: 'library' })).map((v) => v.openReports).sort()).toEqual([
      0, 2,
    ]);

    for (const v of await videos(a.accessToken, { origin: 'library' }))
      expect(v).not.toHaveProperty('openReports');
  });
});
