import type { INestApplication } from '@nestjs/common';
import { deleteSentence, type Sentence } from '@dictation/timeline';
import request from 'supertest';
import { uuidv7 } from 'uuidv7';
import { seedFixtureLesson } from '../../prisma/seed-fixture-lesson';
import { SERVER_DEFAULTS } from '../../src/common/config/config';
import { expectMatchesContract } from '../contract/openapi-validator';
import { asInput, auth, type EditorSentenceDto, moderator, type SentenceIn, seedLibraryLesson } from './editor-fixture';
import { FakeAudioStore } from './fake-audio-store';
import {
  adminLogin,
  createAdmin,
  createTestApp,
  disconnectTestPrisma,
  libraryAccountIdForTest,
  loginAs,
  TEST_ORIGIN,
  testPrisma,
  truncateAll,
} from './setup';

/**
 * Spec 005 T079 (US5, FR-025–FR-028, research R2, R11, contracts/editor-api.md): the admin edits
 * library lessons without the moderator role, with the admin session cookie only. The routes work
 * with `LIBRARY_ENABLED=false`; admin reports show the full email; only the admin restores an
 * older version (a new version with `restoredFrom`, audit `timeline_restore`). Also the admin
 * audio link of the editor (`GET /admin/library/{videoId}/audio`).
 */
describe('admin lesson editor (spec 005 US5)', () => {
  const store = new FakeAudioStore();
  let app: INestApplication; // LIBRARY_ENABLED=true (learners read the library)
  let appOff: INestApplication; // LIBRARY_ENABLED=false
  const prisma = testPrisma();
  let cookie: string;
  let adminId: string;

  beforeAll(async () => {
    app = await createTestApp({ LIBRARY_ENABLED: 'true' }, { audioStore: store });
    appOff = await createTestApp({ LIBRARY_ENABLED: 'false' }, { audioStore: store });
  });
  afterAll(async () => {
    await app.close();
    await appOff.close();
    await disconnectTestPrisma();
  });
  beforeEach(async () => {
    await truncateAll();
    store.reset();
    adminId = (await createAdmin()).id;
    cookie = await adminLogin(app);
  });

  const editorPath = (videoId: string) => `/api/admin/library/${videoId}/editor`;
  const adminGet = (path: string, on = appOff) => request(on.getHttpServer()).get(path).set('Cookie', cookie);
  const adminPut = (path: string, body: object, on = appOff) =>
    request(on.getHttpServer()).put(path).set('Cookie', cookie).set('Origin', TEST_ORIGIN).send(body);
  const adminPost = (path: string, body: object, on = appOff) =>
    request(on.getHttpServer()).post(path).set('Cookie', cookie).set('Origin', TEST_ORIGIN).send(body);

  /** Loads the lesson as the admin and saves `edit(current sentences)`; returns the new version. */
  async function adminSave(videoId: string, edit: (s: Sentence[]) => Sentence[], on = appOff): Promise<number> {
    const loaded = await adminGet(editorPath(videoId), on);
    expect(loaded.status).toBe(200);
    const sentences = asInput(loaded.body.timeline.sentences as EditorSentenceDto[]);
    const res = await adminPut(
      `${editorPath(videoId)}/timeline`,
      { baseVersion: loaded.body.timeline.version, sentences: edit(sentences as Sentence[]) as SentenceIn[] },
      on,
    );
    expect(res.status).toBe(200);
    return res.body.version as number;
  }

  const restore = (videoId: string, body: object, on = appOff) => adminPost(`${editorPath(videoId)}/restore`, body, on);

  /** Content of a sentence list without ids: times and word texts. */
  const content = (list: ReadonlyArray<{ start: number; end: number; words: Array<{ w: string; start: number; end: number }> }>) =>
    list.map((s) => ({ start: s.start, end: s.end, words: s.words.map((w) => [w.w, w.start, w.end]) }));

  describe('editor routes with LIBRARY_ENABLED=false', () => {
    it('loads, saves the info and the timeline, and lists the history; savedBy is "Admin" (FR-034a); audit with admin_id', async () => {
      const lesson = await seedLibraryLesson(prisma);
      const id = lesson.videoId;

      const loaded = await adminGet(editorPath(id));
      expect(loaded.status).toBe(200);
      expectMatchesContract(loaded, 'GET', '/admin/library/{videoId}/editor');
      expect(loaded.body.timeline).toMatchObject({ version: 0, savedAt: null, savedBy: null });
      expect(loaded.body.timeline.sentences).toHaveLength(10);

      const info = await adminPut(`${editorPath(id)}/info`, {
        baseUpdatedAt: null,
        title: ' Admin title ',
        cefrLevel: 'B2',
        categoryId: null,
        tags: ['Travel'],
      });
      expect(info.status).toBe(200);
      expectMatchesContract(info, 'PUT', '/admin/library/{videoId}/editor/info');
      expect(info.body).toMatchObject({ id, title: 'Admin title', cefrLevel: 'B2', tags: ['travel'] });

      const sentences = asInput(loaded.body.timeline.sentences as EditorSentenceDto[]);
      const saved = await adminPut(`${editorPath(id)}/timeline`, {
        baseVersion: 0,
        sentences: deleteSentence(sentences as Sentence[], 3),
      });
      expect(saved.status).toBe(200);
      expectMatchesContract(saved, 'PUT', '/admin/library/{videoId}/editor/timeline');
      expect(saved.body).toMatchObject({ version: 1, summary: { unchanged: 9, retired: 1, added: 0 } });

      const again = await adminGet(editorPath(id));
      expect(again.body.timeline).toMatchObject({ version: 1, savedBy: 'Admin' });

      const history = await adminGet(`${editorPath(id)}/history`);
      expect(history.status).toBe(200);
      expectMatchesContract(history, 'GET', '/admin/library/{videoId}/editor/history');
      expect(history.body.versions).toMatchObject([
        { version: 1, savedBy: 'Admin', restoredFrom: null, sentencesBefore: 10, sentencesAfter: 9 },
        { version: 0, savedBy: null, restoredFrom: null },
      ]);

      const audit = await prisma.auditEvent.findMany({
        where: { kind: { in: ['lesson_info_set', 'timeline_save'] } },
        orderBy: { id: 'asc' },
      });
      expect(audit.map((a) => [a.kind, a.adminId, a.actorUserId])).toEqual([
        ['lesson_info_set', adminId, null],
        ['timeline_save', adminId, null],
      ]);
    });

    it('a moderator sees "Admin", the admin sees the moderator email; 404 for a learner’s own lesson', async () => {
      const mod = await moderator(app, prisma, 'mod@example.com', 'Minh');
      const lesson = await seedLibraryLesson(prisma);
      await adminSave(lesson.videoId, (s) => deleteSentence(s, 0), app);
      const asMod = await request(app.getHttpServer())
        .get(`/api/moderation/lessons/${lesson.videoId}`)
        .set('Authorization', auth(mod.accessToken));
      expect(asMod.body.timeline.savedBy).toBe('Admin');

      const loaded = await request(app.getHttpServer())
        .get(`/api/moderation/lessons/${lesson.videoId}`)
        .set('Authorization', auth(mod.accessToken));
      const modSave = await request(app.getHttpServer())
        .put(`/api/moderation/lessons/${lesson.videoId}/timeline`)
        .set('Authorization', auth(mod.accessToken))
        .send({ baseVersion: 1, sentences: deleteSentence(asInput(loaded.body.timeline.sentences) as Sentence[], 0) });
      expect(modSave.status).toBe(200);
      expect((await adminGet(editorPath(lesson.videoId))).body.timeline.savedBy).toBe('mod@example.com');

      const learner = await loginAs(app, 'a@example.com');
      const own = await seedFixtureLesson(prisma, learner.userId, 'ownVideo001');
      for (const id of [own.videoId, uuidv7(), 'not-a-uuid']) {
        const res = await adminGet(editorPath(id));
        expect({ id, status: res.status, code: res.body.code }).toEqual({ id, status: 404, code: 'not_found' });
      }
    });
  });

  describe('restore (FR-027, research R11)', () => {
    it('saves the snapshot of an older version as a new version with restoredFrom; audit timeline_restore; enrich job', async () => {
      const lesson = await seedLibraryLesson(prisma);
      const id = lesson.videoId;
      const original = (await adminGet(editorPath(id))).body.timeline.sentences as EditorSentenceDto[];
      expect(await adminSave(id, (s) => deleteSentence(s, 3))).toBe(1);
      expect(await adminSave(id, (s) => deleteSentence(s, 5))).toBe(2);
      await prisma.job.deleteMany({ where: { type: 'enrich_sentences' } });

      const res = await restore(id, { version: 0, baseVersion: 2 });
      expect(res.status).toBe(200);
      expectMatchesContract(res, 'POST', '/admin/library/{videoId}/editor/restore');
      expect(res.body).toMatchObject({ version: 3, summary: { unchanged: 8, changed: 0, added: 2, retired: 0 } });
      const restored = res.body.sentences as EditorSentenceDto[];
      expect(content(restored)).toEqual(content(original));
      // unchanged rows keep their ids; the two restored sentences are new rows
      const kept = original.filter((_, i) => i !== 3 && i !== 6).map((s) => s.id);
      expect(restored.filter((s) => kept.includes(s.id))).toHaveLength(8);
      // the words keep their stored scores (the snapshot is not client input)
      expect(restored[3]!.words.map((w) => w.score)).toEqual(original[3]!.words.map((w) => w.score));
      expect(restored[3]!.words.every((w) => w.score !== null)).toBe(true);

      const history = await adminGet(`${editorPath(id)}/history`);
      expect(history.body.versions[0]).toMatchObject({
        version: 3,
        restoredFrom: 0,
        savedBy: 'Admin',
        sentencesBefore: 8,
        sentencesAfter: 10,
      });
      expect(await prisma.video.findUniqueOrThrow({ where: { id } })).toMatchObject({
        timelineVersion: 3,
        timelineSavedByAdminId: adminId,
        timelineSavedByUserId: null,
      });

      const audit = await prisma.auditEvent.findMany({ where: { kind: 'timeline_restore' } });
      expect(audit).toHaveLength(1);
      expect(audit[0]).toMatchObject({ adminId, actorUserId: null, outcome: 'success' });
      expect(audit[0]!.detail).toEqual({
        videoId: id,
        fromVersion: 2,
        toVersion: 3,
        summary: { unchanged: 8, changed: 0, added: 2, retired: 0, splits: 0, merges: 0, deletes: 0, wordEdits: 0 },
        restoredFrom: 0,
      });
      expect(await prisma.auditEvent.count({ where: { kind: 'timeline_save' } })).toBe(2);
      expect(await prisma.job.count({ where: { type: 'enrich_sentences', refId: id } })).toBe(1);
    });

    it('restoring a later version works too, and restoring the current version changes nothing but the version', async () => {
      const { videoId: id } = await seedLibraryLesson(prisma);
      await adminSave(id, (s) => deleteSentence(s, 3));
      const v1 = (await adminGet(editorPath(id))).body.timeline.sentences as EditorSentenceDto[];
      await adminSave(id, (s) => deleteSentence(s, 0));

      const back = await restore(id, { version: 1, baseVersion: 2 });
      expect(back.status).toBe(200);
      expect(content(back.body.sentences)).toEqual(content(v1));

      const same = await restore(id, { version: 3, baseVersion: 3 });
      expect(same.status).toBe(200);
      expect(same.body).toMatchObject({ version: 4, summary: { unchanged: 9, changed: 0, added: 0, retired: 0 } });
      const history = await adminGet(`${editorPath(id)}/history`);
      expect(history.body.versions.map((v: { version: number; restoredFrom: number | null }) => [v.version, v.restoredFrom])).toEqual([
        [4, 3],
        [3, 1],
        [2, null],
        [1, null],
        [0, null],
      ]);
    });

    it('409 timeline_conflict on a stale baseVersion, 404 for an unknown version or lesson, 422 for a bad body; nothing written', async () => {
      const { videoId: id } = await seedLibraryLesson(prisma);
      // never edited: there is no version 0 yet
      const none = await restore(id, { version: 0, baseVersion: 0 });
      expect({ status: none.status, code: none.body.code }).toEqual({ status: 404, code: 'not_found' });

      await adminSave(id, (s) => deleteSentence(s, 3));
      const stale = await restore(id, { version: 0, baseVersion: 0 });
      expect(stale.status).toBe(409);
      expectMatchesContract(stale, 'POST', '/admin/library/{videoId}/editor/restore');
      expect(stale.body).toMatchObject({ code: 'timeline_conflict', savedBy: 'Admin' });

      const unknown = await restore(id, { version: 7, baseVersion: 1 });
      expect({ status: unknown.status, code: unknown.body.code }).toEqual({ status: 404, code: 'not_found' });
      const noLesson = await restore(uuidv7(), { version: 0, baseVersion: 1 });
      expect(noLesson.status).toBe(404);

      for (const body of [{}, { version: -1, baseVersion: 1 }, { version: 0 }, { version: 0, baseVersion: 1, extra: true }]) {
        const res = await restore(id, body);
        expect({ body, status: res.status }).toEqual({ body, status: 422 });
      }
      expect(await prisma.video.findUniqueOrThrow({ where: { id } })).toMatchObject({ timelineVersion: 1 });
      expect(await prisma.timelineVersion.count({ where: { videoId: id } })).toBe(2);
      expect(await prisma.auditEvent.count({ where: { kind: 'timeline_restore' } })).toBe(0);
    });

    it('learners are remapped on their next open after a restore (US6 rules); a stale client gets 409 lesson_updated', async () => {
      const lesson = await seedLibraryLesson(prisma);
      const ids = lesson.segmentIds;
      const anna = await loginAs(app, 'anna@example.com');
      await prisma.user.update({ where: { id: anna.userId }, data: { libraryAccess: true } });
      const lessonOf = () =>
        request(app.getHttpServer()).get(`/api/videos/${lesson.videoId}/lesson`).set('Authorization', auth(anna.accessToken));
      const putProgress = (body: object) =>
        request(app.getHttpServer())
          .put(`/api/progress/${lesson.videoId}`)
          .set('Authorization', auth(anna.accessToken))
          .send(body);
      expect((await putProgress({ currentSegmentIdx: 7, timelineVersion: 0 })).status).toBe(204);

      // delete sentences 3 and 5: old sentence 7 is now number 5
      await adminSave(lesson.videoId, (s) => deleteSentence(deleteSentence(s, 5), 3), app);
      const v1 = await lessonOf();
      expect(v1.body).toMatchObject({ timelineVersion: 1, progress: { currentSegmentIdx: 5 } });
      expect(v1.body.segments[5].id).toBe(ids[7]);

      const res = await restore(lesson.videoId, { version: 0, baseVersion: 1 }, app);
      expect(res.status).toBe(200);
      // the stored progress is not touched by the restore
      expect(
        await prisma.lessonProgress.findUniqueOrThrow({
          where: { userId_videoId: { userId: anna.userId, videoId: lesson.videoId } },
        }),
      ).toMatchObject({ currentSegmentIdx: 5, timelineVersion: 1 });
      const stale = await putProgress({ currentSegmentIdx: 6, timelineVersion: 1 });
      expect(stale.status).toBe(409);
      expect(stale.body).toMatchObject({ code: 'lesson_updated', timelineVersion: 2 });

      const v2 = await lessonOf();
      expect(v2.status).toBe(200);
      expectMatchesContract(v2, 'GET', '/videos/{id}/lesson');
      expect(v2.body).toMatchObject({ timelineVersion: 2, progress: { currentSegmentIdx: 7 } });
      const segments = v2.body.segments as Array<{ id: string }>;
      expect(segments).toHaveLength(10);
      expect(segments[7]!.id).toBe(ids[7]); // the same spoken sentence
      expect(segments[3]!.id).not.toBe(ids[3]); // restored as a new row
    });
  });

  describe('admin reports (FR-033–FR-037)', () => {
    async function reportRow(userId: string, videoId: string, segmentId: string, createdAt: string) {
      const id = uuidv7();
      await prisma.segmentReport.create({
        data: {
          id,
          userId,
          segmentId,
          videoId,
          kind: 'wrong_answer',
        onLibrary: true,
          createdAt: new Date(createdAt),
          snapshotText: 'snap',
          snapshotStart: 1,
          snapshotEnd: 2,
        },
      });
      return id;
    }

    it('lists reports with reporterName and the full reporterEmail, counts them and sets a status (LIBRARY_ENABLED=false)', async () => {
      const lesson = await seedLibraryLesson(prisma);
      const anna = await loginAs(app, 'anna.long@example.com');
      await prisma.user.update({ where: { id: anna.userId }, data: { displayName: 'Anna' } });
      const ben = await loginAs(app, 'ben.smith@example.com');
      const r1 = await reportRow(anna.userId, lesson.videoId, lesson.segmentIds[2]!, '2026-12-19T08:00:00Z');
      await reportRow(ben.userId, lesson.videoId, lesson.segmentIds[2]!, '2026-12-19T09:00:00Z');

      const list = await adminGet('/api/admin/reports');
      expect(list.status).toBe(200);
      expectMatchesContract(list, 'GET', '/admin/reports');
      expect(list.body.total).toBe(1);
      const reports = list.body.items[0].reports as Array<Record<string, unknown>>;
      expect(reports.map((r) => [r.reporterName, r.reporterEmail, r.reporterLabel])).toEqual([
        [null, 'ben.smith@example.com', 'b***@example.com'],
        ['Anna', 'anna.long@example.com', 'Anna'],
      ]);

      const count = await adminGet('/api/admin/reports/count');
      expect(count.status).toBe(200);
      expectMatchesContract(count, 'GET', '/admin/reports/count');
      expect(count.body).toEqual({ open: 2, byVideo: { [lesson.videoId]: 2 } });

      const set = await adminPut(`/api/admin/reports/${r1}/status`, { status: 'resolved', note: 'Fixed the words' });
      expect(set.status).toBe(200);
      expectMatchesContract(set, 'PUT', '/admin/reports/{reportId}/status');
      expect(set.body).toMatchObject({ id: r1, status: 'resolved', reporterEmail: 'anna.long@example.com' });
      const audit = await prisma.auditEvent.findMany({ where: { kind: 'report_status_set' } });
      expect(audit).toHaveLength(1);
      expect(audit[0]).toMatchObject({ adminId, actorUserId: null });
      expect((await adminGet('/api/admin/reports/count')).body.open).toBe(1);

      const missing = await adminPut(`/api/admin/reports/${uuidv7()}/status`, { status: 'resolved', note: null });
      expect(missing.status).toBe(404);
    });
  });

  describe('admin audio link (GET /admin/library/{videoId}/audio)', () => {
    async function audioLesson(userId: string, extra: Record<string, unknown> = {}) {
      const id = uuidv7();
      const key = `audio/${uuidv7()}.m4a`;
      await prisma.video.create({
        data: {
          id,
          userId,
          source: 'audio',
          status: 'ready',
          title: 'Audio lesson',
          audioSha256: id.replace(/-/g, '').padEnd(64, '0'),
          audioKey: key,
          origin: 'folder_import',
          ...extra,
        },
      });
      store.put(key, 1000);
      return { id, key };
    }

    it('gives a short-lived link of a library audio lesson with Cache-Control: no-store, also with the library off', async () => {
      const lesson = await audioLesson(await libraryAccountIdForTest(prisma));
      const res = await adminGet(`/api/admin/library/${lesson.id}/audio`);
      expect(res.status).toBe(200);
      expectMatchesContract(res, 'GET', '/admin/library/{videoId}/audio');
      expect(res.headers['cache-control']).toBe('no-store');
      expect(res.body.url).toMatch(/^https:\/\/fake-audio-store\.test\/get\//);
      expect(store.calls).toEqual([{ method: 'presignGet', key: lesson.key, ttlS: SERVER_DEFAULTS.audio.urlTtlS }]);
    });

    it('404 for a learner’s own, a removed or an unknown lesson; 409 not_audio for a YouTube lesson; never a store call', async () => {
      const learner = await loginAs(app, 'a@example.com');
      const own = await audioLesson(learner.userId, { origin: 'learner' });
      const removed = await audioLesson(await libraryAccountIdForTest(prisma), { removedAt: new Date() });
      for (const id of [own.id, removed.id, uuidv7(), 'not-a-uuid']) {
        const res = await adminGet(`/api/admin/library/${id}/audio`);
        expect({ id, status: res.status, code: res.body.code }).toEqual({ id, status: 404, code: 'not_found' });
      }
      const youtube = await seedLibraryLesson(prisma);
      const res = await adminGet(`/api/admin/library/${youtube.videoId}/audio`);
      expect({ status: res.status, code: res.body.code }).toEqual({ status: 409, code: 'not_audio' });
      expect(store.calls).toEqual([]);
    });

    it('502 audio_store_unavailable when the store fails', async () => {
      const lesson = await audioLesson(await libraryAccountIdForTest(prisma));
      store.fail('presignGet');
      const res = await adminGet(`/api/admin/library/${lesson.id}/audio`);
      expect({ status: res.status, code: res.body.code }).toEqual({ status: 502, code: 'audio_store_unavailable' });
    });
  });

  describe('route families stay apart (constitution III)', () => {
    it('a learner token (even a moderator’s) is refused on every admin editor, report and audio route', async () => {
      const mod = await moderator(app, prisma);
      const lesson = await seedLibraryLesson(prisma);
      const id = lesson.videoId;
      const http = () => request(app.getHttpServer());
      const bearer = auth(mod.accessToken);
      const calls = [
        http().get(`/api/admin/library/${id}/editor`).set('Authorization', bearer),
        http().put(`/api/admin/library/${id}/editor/info`).set('Origin', TEST_ORIGIN).set('Authorization', bearer).send({}),
        http().put(`/api/admin/library/${id}/editor/timeline`).set('Origin', TEST_ORIGIN).set('Authorization', bearer).send({}),
        http().get(`/api/admin/library/${id}/editor/history`).set('Authorization', bearer),
        http()
          .post(`/api/admin/library/${id}/editor/restore`)
          .set('Origin', TEST_ORIGIN)
          .set('Authorization', bearer)
          .send({ version: 0, baseVersion: 0 }),
        http().get(`/api/admin/library/${id}/audio`).set('Authorization', bearer),
        http().get('/api/admin/reports').set('Authorization', bearer),
        http().get('/api/admin/reports/count').set('Authorization', bearer),
        http().put(`/api/admin/reports/${uuidv7()}/status`).set('Origin', TEST_ORIGIN).set('Authorization', bearer).send({}),
      ];
      for (const call of calls) {
        const res = await call;
        expect(res.status).toBe(401);
        expect(res.body.code).toBe('admin_session_required');
      }
    });

    it('the admin cookie is refused on /moderation/*; there is no moderator restore route; changes need the web Origin', async () => {
      const lesson = await seedLibraryLesson(prisma);
      const id = lesson.videoId;
      const http = () => request(app.getHttpServer());
      for (const res of [
        await http().get(`/api/moderation/lessons/${id}`).set('Cookie', cookie),
        await http().get(`/api/moderation/lessons/${id}/history`).set('Cookie', cookie),
        await http().get('/api/moderation/reports').set('Cookie', cookie),
        await http().get('/api/moderation/reports/count').set('Cookie', cookie),
      ]) {
        expect(res.status).toBe(401);
      }

      const mod = await moderator(app, prisma);
      const modRestore = await http()
        .post(`/api/moderation/lessons/${id}/restore`)
        .set('Authorization', auth(mod.accessToken))
        .send({ version: 0, baseVersion: 0 });
      expect(modRestore.status).toBe(404);

      const foreign = await request(appOff.getHttpServer())
        .put(`${editorPath(id)}/info`)
        .set('Cookie', cookie)
        .set('Origin', 'https://evil.example')
        .send({ baseUpdatedAt: null, title: 'X', cefrLevel: null, categoryId: null, tags: [] });
      expect(foreign.status).toBe(403);
      expect(await prisma.auditEvent.count({ where: { kind: 'lesson_info_set' } })).toBe(0);
    });
  });
});
