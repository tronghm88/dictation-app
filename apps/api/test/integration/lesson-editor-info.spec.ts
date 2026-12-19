import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { uuidv7 } from 'uuidv7';
import { seedFixtureLesson } from '../../prisma/seed-fixture-lesson';
import { ProblemException } from '../../src/common/http/problem';
import type { EditorActor } from '../../src/lesson-editor/editor-types';
import { LessonEditorService } from '../../src/lesson-editor/lesson-editor.service';
import { expectMatchesContract } from '../contract/openapi-validator';
import { auth, moderator, seedLibraryLesson } from './editor-fixture';
import { createAdmin, createTestApp, disconnectTestPrisma, loginAs, testPrisma, truncateAll } from './setup';

/**
 * Spec 005 T068, T070 (US3, FR-012, FR-013, contracts/editor-api.md `PUT {base}/info`): title,
 * confirmed level, category and tags of a library lesson, with the tag rules of spec 004 (moved
 * from the removed `PUT /admin/library/{id}/meta`). Saving the info never touches the timeline.
 */
describe('PUT /moderation/lessons/{videoId}/info (spec 005 US3)', () => {
  let app: INestApplication;
  const prisma = testPrisma();

  beforeAll(async () => {
    app = await createTestApp({ LIBRARY_ENABLED: 'true' });
  });
  afterAll(async () => {
    await app.close();
    await disconnectTestPrisma();
  });
  beforeEach(async () => {
    await truncateAll();
  });

  const putInfo = (token: string, videoId: string, body: object) =>
    request(app.getHttpServer()).put(`/api/moderation/lessons/${videoId}/info`).set('Authorization', auth(token)).send(body);

  async function category(name: string, position = 1): Promise<string> {
    return (await prisma.libraryCategory.create({ data: { id: uuidv7(), name, position } })).id;
  }

  const infoAudit = () => prisma.auditEvent.findMany({ where: { kind: 'lesson_info_set' }, orderBy: { id: 'asc' } });
  const body = (o: Record<string, unknown> = {}) => ({
    baseUpdatedAt: null,
    title: 'Ted Talk – Habits',
    cefrLevel: null,
    categoryId: null,
    tags: [],
    ...o,
  });

  describe('moderator', () => {
    it('saves title, level, category and tags; audit lesson_info_set with old and new values; timeline untouched', async () => {
      const mod = await moderator(app, prisma);
      const lesson = await seedLibraryLesson(prisma);
      const business = await category('Business');
      const before = await prisma.video.findUniqueOrThrow({ where: { id: lesson.videoId } });
      await prisma.video.update({ where: { id: lesson.videoId }, data: { cefrLevel: 'B1' } });
      const segmentsBefore = await prisma.segment.findMany({ where: { videoId: lesson.videoId }, orderBy: { idx: 'asc' } });

      const res = await putInfo(
        mod.accessToken,
        lesson.videoId,
        body({ title: '  Ted Talk – Habits ', cefrLevel: 'B2', categoryId: business, tags: [' Job  Interview', 'TRAVEL', 'travel'] }),
      );
      expect(res.status).toBe(200);
      expectMatchesContract(res, 'PUT', '/moderation/lessons/{videoId}/info');
      expect(res.body).toMatchObject({
        id: lesson.videoId,
        title: 'Ted Talk – Habits',
        cefrLevel: 'B2',
        categoryId: business,
        tags: ['job interview', 'travel'],
        infoUpdatedAt: expect.any(String),
      });
      const after = await prisma.video.findUniqueOrThrow({ where: { id: lesson.videoId } });
      expect(after).toMatchObject({
        title: 'Ted Talk – Habits',
        cefrLevel: 'B2',
        categoryId: business,
        tags: ['job interview', 'travel'],
        timelineVersion: 0,
        timelineSavedAt: null,
      });
      expect(after.infoUpdatedAt?.toISOString()).toBe(res.body.infoUpdatedAt);
      expect(await prisma.segment.findMany({ where: { videoId: lesson.videoId }, orderBy: { idx: 'asc' } })).toEqual(segmentsBefore);
      expect(await prisma.timelineVersion.count()).toBe(0);

      const audit = await infoAudit();
      expect(audit).toHaveLength(1);
      expect(audit[0]).toMatchObject({ actorUserId: mod.userId, adminId: null, outcome: 'success' });
      expect(audit[0]!.detail).toEqual({
        videoId: lesson.videoId,
        changes: {
          title: [before.title, 'Ted Talk – Habits'],
          cefrLevel: ['B1', 'B2'],
          categoryId: [null, business],
          tags: [[], ['job interview', 'travel']],
        },
      });

      // the next save from the loaded state changes only the level: the audit row has only the level
      const next = await putInfo(
        mod.accessToken,
        lesson.videoId,
        body({ baseUpdatedAt: res.body.infoUpdatedAt, cefrLevel: 'C1', categoryId: business, tags: ['job interview', 'travel'] }),
      );
      expect(next.status).toBe(200);
      expect((await infoAudit())[1]!.detail).toEqual({ videoId: lesson.videoId, changes: { cefrLevel: ['B2', 'C1'] } });
    });

    it('409 info_conflict when someone saved since baseUpdatedAt; nothing written', async () => {
      const mod = await moderator(app, prisma);
      const lesson = await seedLibraryLesson(prisma);
      const first = await putInfo(mod.accessToken, lesson.videoId, body({ title: 'First' }));
      expect(first.status).toBe(200);

      const stale = await putInfo(mod.accessToken, lesson.videoId, body({ title: 'Second' }));
      expect(stale.status).toBe(409);
      expectMatchesContract(stale, 'PUT', '/moderation/lessons/{videoId}/info');
      expect(stale.body).toMatchObject({ code: 'info_conflict', savedAt: first.body.infoUpdatedAt });
      const older = await putInfo(mod.accessToken, lesson.videoId, body({ baseUpdatedAt: '2026-01-01T00:00:00.000Z', title: 'Third' }));
      expect(older.status).toBe(409);
      expect((await prisma.video.findUniqueOrThrow({ where: { id: lesson.videoId } })).title).toBe('First');
      expect(await infoAudit()).toHaveLength(1);
    });

    it('422 invalid_title for an empty or too long title; 200 characters is fine', async () => {
      const mod = await moderator(app, prisma);
      const lesson = await seedLibraryLesson(prisma);
      const title = (await prisma.video.findUniqueOrThrow({ where: { id: lesson.videoId } })).title;
      for (const bad of ['', '   ', 'x'.repeat(201)]) {
        const res = await putInfo(mod.accessToken, lesson.videoId, body({ title: bad }));
        expect(res.status).toBe(422);
        expectMatchesContract(res, 'PUT', '/moderation/lessons/{videoId}/info');
        expect(res.body.code).toBe('invalid_title');
      }
      expect((await prisma.video.findUniqueOrThrow({ where: { id: lesson.videoId } })).title).toBe(title);
      expect(await infoAudit()).toHaveLength(0);
      const ok = await putInfo(mod.accessToken, lesson.videoId, body({ title: ` ${'x'.repeat(200)} ` }));
      expect(ok.status).toBe(200);
      expect(ok.body.title).toBe('x'.repeat(200));
    });

    it('422 validation_error for a body of another shape; 403 for a learner without the role', async () => {
      const mod = await moderator(app, prisma);
      const lesson = await seedLibraryLesson(prisma);
      for (const bad of [{ title: 'x' }, body({ cefrLevel: 'D1' }), body({ extra: 1 }), body({ tags: 'x' })]) {
        const res = await putInfo(mod.accessToken, lesson.videoId, bad);
        expect(res.status).toBe(422);
        expect(res.body.code).toBe('validation_error');
      }
      const learner = await loginAs(app, 'learner@example.com');
      expect((await putInfo(learner.accessToken, lesson.videoId, body())).status).toBe(403);
    });

    it('404 for a learner’s own lesson, a removed lesson and an unknown id', async () => {
      const mod = await moderator(app, prisma);
      const own = await seedFixtureLesson(prisma, mod.userId, 'ownVideo001');
      const removed = await seedLibraryLesson(prisma);
      await prisma.video.update({ where: { id: removed.videoId }, data: { removedAt: new Date() } });
      for (const id of [own.videoId, removed.videoId, uuidv7(), 'nope']) {
        const res = await putInfo(mod.accessToken, id, body());
        expect(res.status).toBe(404);
        expect(res.body.code).toBe('not_found');
      }
      expect(await infoAudit()).toHaveLength(0);
    });
  });

  /**
   * The admin actor (spec 004 cases moved from `PUT /admin/library/{id}/meta`, T070). The admin
   * HTTP route `PUT /admin/library/{videoId}/editor/info` comes with US5; here the service is
   * called directly with an admin actor.
   */
  describe('admin actor', () => {
    let editor: LessonEditorService;
    let actor: EditorActor;
    beforeEach(async () => {
      editor = app.get(LessonEditorService);
      actor = { kind: 'admin', adminId: (await createAdmin()).id, ip: '127.0.0.1' };
    });

    async function saved(videoId: string, o: Record<string, unknown>) {
      const v = await prisma.video.findUniqueOrThrow({ where: { id: videoId } });
      return editor.saveInfo(actor, videoId, {
        baseUpdatedAt: v.infoUpdatedAt?.toISOString() ?? null,
        title: v.title ?? 'Lesson',
        cefrLevel: v.cefrLevel,
        categoryId: v.categoryId,
        tags: v.tags,
        ...o,
      });
    }

    async function codeOf(p: Promise<unknown>): Promise<{ status: number; code: unknown }> {
      try {
        await p;
      } catch (err) {
        if (!(err instanceof ProblemException)) throw err;
        return { status: err.getStatus(), code: err.problem.code };
      }
      throw new Error('expected a problem');
    }

    it('sets category, level and normalised tags; one audit row with the changed fields; none when nothing changed', async () => {
      const lesson = await seedLibraryLesson(prisma);
      const id = lesson.videoId;
      const business = await category('Business');

      const out = await saved(id, { categoryId: business, cefrLevel: 'B1', tags: ['  Job   Interview ', 'job interview', 'TRAVEL'] });
      expect(out).toMatchObject({ id, categoryId: business, cefrLevel: 'B1', tags: ['job interview', 'travel'] });
      expect(await prisma.video.findUniqueOrThrow({ where: { id } })).toMatchObject({
        categoryId: business,
        cefrLevel: 'B1',
        tags: ['job interview', 'travel'],
      });
      // only the level changes
      await saved(id, { cefrLevel: 'B2', tags: ['Job Interview', 'travel'] });
      // nothing changes: no audit row
      await saved(id, {});
      // clear everything
      await saved(id, { categoryId: null, cefrLevel: null, tags: [] });

      const audit = await infoAudit();
      expect(audit.map((a) => a.detail)).toEqual([
        { videoId: id, changes: { cefrLevel: [null, 'B1'], categoryId: [null, business], tags: [[], ['job interview', 'travel']] } },
        { videoId: id, changes: { cefrLevel: ['B1', 'B2'] } },
        { videoId: id, changes: { cefrLevel: ['B2', null], categoryId: [business, null], tags: [['job interview', 'travel'], []] } },
      ]);
      expect(audit.every((a) => a.adminId !== null && a.actorUserId === null)).toBe(true);
      expect(await prisma.auditEvent.count({ where: { kind: 'library_meta_set' } })).toBe(0);
    });

    it('refuses more than 10 tags or a tag over 40 characters (422 invalid_tags)', async () => {
      const { videoId: id } = await seedLibraryLesson(prisma);
      const eleven = Array.from({ length: 11 }, (_, i) => `tag ${i}`);
      expect(await codeOf(saved(id, { tags: eleven }))).toEqual({ status: 422, code: 'invalid_tags' });
      expect(await codeOf(saved(id, { tags: ['x'.repeat(41)] }))).toEqual({ status: 422, code: 'invalid_tags' });
      expect(await codeOf(saved(id, { tags: ['   '] }))).toEqual({ status: 422, code: 'invalid_tags' });
      // 11 tags that are 10 after removing duplicates are fine; 40 characters is fine
      const dupes = [...eleven.slice(0, 9), 'x'.repeat(40), 'X'.repeat(40)];
      expect((await saved(id, { tags: dupes })).tags).toHaveLength(10);
      expect(await infoAudit()).toHaveLength(1);
    });

    it('404 category_not_found for an unknown category and 404 not_found for a learner’s own lesson', async () => {
      const { videoId: id } = await seedLibraryLesson(prisma);
      expect(await codeOf(saved(id, { categoryId: uuidv7() }))).toEqual({ status: 404, code: 'category_not_found' });

      const learner = await loginAs(app, 'a@example.com');
      const own = await seedFixtureLesson(prisma, learner.userId, 'ownVideo001');
      expect(await codeOf(saved(own.videoId, { cefrLevel: 'B1', tags: ['x'] }))).toEqual({ status: 404, code: 'not_found' });
      expect(await prisma.video.findUniqueOrThrow({ where: { id: own.videoId } })).toMatchObject({ cefrLevel: null, tags: [] });
      expect(await infoAudit()).toHaveLength(0);
    });

    it.todo('PUT /admin/library/{videoId}/editor/info answers like the moderator route (admin session; US5, T081)');
  });
});
