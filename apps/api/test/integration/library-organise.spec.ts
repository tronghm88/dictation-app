import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { uuidv7 } from 'uuidv7';
import { seedFixtureLesson } from '../../prisma/seed-fixture-lesson';
import { expectMatchesContract } from '../contract/openapi-validator';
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
 * Spec 004 T058 (US6, FR-033 to FR-038): category, confirmed level and tags of library lessons;
 * tag suggestions for the admin; learner filters in `GET /videos` and `GET /library/filters`.
 */
describe('organise and filter the library (spec 004 US6)', () => {
  let app: INestApplication;
  let cookie: string;
  const prisma = testPrisma();
  const http = () => request(app.getHttpServer());
  const auth = (token: string) => `Bearer ${token}`;
  const putMeta = (id: string, body: object) =>
    http().put(`/api/admin/library/${id}/meta`).set('Origin', TEST_ORIGIN).set('Cookie', cookie).send(body);
  const tagsFor = (prefix?: string) =>
    http()
      .get('/api/admin/tags')
      .query(prefix === undefined ? {} : { prefix })
      .set('Cookie', cookie);

  beforeAll(async () => {
    app = await createTestApp({ LIBRARY_ENABLED: 'true' });
  });
  afterAll(async () => {
    await app.close();
    await disconnectTestPrisma();
  });
  beforeEach(async () => {
    await truncateAll();
    await createAdmin();
    cookie = await adminLogin(app);
  });

  async function libraryLesson(youtubeId: string): Promise<string> {
    const v = await seedFixtureLesson(prisma, await libraryAccountIdForTest(), youtubeId);
    await prisma.video.update({ where: { id: v.videoId }, data: { origin: 'admin_link' } });
    return v.videoId;
  }

  async function category(name: string, position: number): Promise<string> {
    return (await prisma.libraryCategory.create({ data: { id: uuidv7(), name, position } })).id;
  }

  describe('PUT /admin/library/{id}/meta', () => {
    it('sets category, level and normalised tags; one audit row with the changed fields', async () => {
      const id = await libraryLesson('libVideo001');
      const business = await category('Business', 1);

      const res = await putMeta(id, {
        categoryId: business,
        cefrLevel: 'B1',
        tags: ['  Job   Interview ', 'job interview', 'TRAVEL'],
      });
      expect(res.status).toBe(200);
      expectMatchesContract(res, 'PUT', '/admin/library/{id}/meta');
      expect(res.body).toMatchObject({
        id,
        category: { id: business, name: 'Business' },
        cefrLevel: 'B1',
        tags: ['job interview', 'travel'],
      });
      expect(await prisma.video.findUniqueOrThrow({ where: { id } })).toMatchObject({
        categoryId: business,
        cefrLevel: 'B1',
        tags: ['job interview', 'travel'],
      });

      // only the level changes: the audit row has only the level
      expect((await putMeta(id, { categoryId: business, cefrLevel: 'B2', tags: ['Job Interview', 'travel'] })).status).toBe(200);
      // nothing changes: no audit row
      expect((await putMeta(id, { categoryId: business, cefrLevel: 'B2', tags: ['job interview', 'travel'] })).status).toBe(200);
      // clear everything
      expect((await putMeta(id, { categoryId: null, cefrLevel: null, tags: [] })).status).toBe(200);

      const audit = await prisma.auditEvent.findMany({ where: { kind: 'library_meta_set' }, orderBy: { id: 'asc' } });
      expect(audit.map((a) => a.detail)).toEqual([
        { videoId: id, categoryId: business, cefrLevel: 'B1', tags: ['job interview', 'travel'] },
        { videoId: id, cefrLevel: 'B2' },
        { videoId: id, categoryId: null, cefrLevel: null, tags: [] },
      ]);
      expect(audit.every((a) => a.adminId !== null)).toBe(true);
    });

    it('refuses more than 10 tags or a tag over 40 characters (422 invalid_tags)', async () => {
      const id = await libraryLesson('libVideo001');
      const eleven = Array.from({ length: 11 }, (_, i) => `tag ${i}`);
      const tooMany = await putMeta(id, { categoryId: null, cefrLevel: null, tags: eleven });
      expect(tooMany.status).toBe(422);
      expectMatchesContract(tooMany, 'PUT', '/admin/library/{id}/meta');
      expect(tooMany.body.code).toBe('invalid_tags');
      const tooLong = await putMeta(id, { categoryId: null, cefrLevel: null, tags: ['x'.repeat(41)] });
      expect(tooLong.body.code).toBe('invalid_tags');
      const empty = await putMeta(id, { categoryId: null, cefrLevel: null, tags: ['   '] });
      expect(empty.body.code).toBe('invalid_tags');
      // 11 tags that are 10 after removing duplicates are fine; 40 characters is fine
      const dupes = [...eleven.slice(0, 9), 'x'.repeat(40), 'X'.repeat(40)];
      expect((await putMeta(id, { categoryId: null, cefrLevel: null, tags: dupes })).status).toBe(200);
      expect(await prisma.auditEvent.count({ where: { kind: 'library_meta_set' } })).toBe(1);
    });

    it('answers 404 category_not_found for an unknown category and 404 for a learner\'s own lesson', async () => {
      const id = await libraryLesson('libVideo001');
      const unknown = await putMeta(id, { categoryId: uuidv7(), cefrLevel: null, tags: [] });
      expect(unknown.status).toBe(404);
      expectMatchesContract(unknown, 'PUT', '/admin/library/{id}/meta');
      expect(unknown.body.code).toBe('category_not_found');

      const learner = await loginAs(app, 'a@example.com');
      const own = await seedFixtureLesson(prisma, learner.userId, 'ownVideo001');
      const res = await putMeta(own.videoId, { categoryId: null, cefrLevel: 'B1', tags: ['x'] });
      expect(res.status).toBe(404);
      expect(res.body.code).toBe('not_found');
      expect(await prisma.video.findUniqueOrThrow({ where: { id: own.videoId } })).toMatchObject({ cefrLevel: null, tags: [] });
      expect(await prisma.auditEvent.count({ where: { kind: 'library_meta_set' } })).toBe(0);
    });
  });

  it('GET /admin/tags suggests library tags by normalised prefix, at most 20', async () => {
    const a = await libraryLesson('libVideo001');
    const b = await libraryLesson('libVideo002');
    const removed = await libraryLesson('libVideo003');
    await prisma.video.update({ where: { id: a }, data: { tags: ['job interview', 'jobs', 'travel'] } });
    await prisma.video.update({ where: { id: b }, data: { tags: ['job interview', ...Array.from({ length: 25 }, (_, i) => `t${String(i).padStart(2, '0')}`)] } });
    await prisma.video.update({ where: { id: removed }, data: { tags: ['job removed'], removedAt: new Date() } });
    const learner = await loginAs(app, 'a@example.com');
    const own = await seedFixtureLesson(prisma, learner.userId, 'ownVideo001');
    await prisma.video.update({ where: { id: own.videoId }, data: { tags: ['job own'] } });

    const res = await tagsFor(' JOB');
    expect(res.status).toBe(200);
    expectMatchesContract(res, 'GET', '/admin/tags');
    expect(res.body).toEqual({ items: ['job interview', 'jobs'] });

    const all = await tagsFor();
    expect(all.body.items).toHaveLength(20);
    expect(all.body.items[0]).toBe('job interview');
    expect((await tagsFor('%')).body.items).toEqual([]);
    expect((await http().get('/api/admin/tags')).status).toBe(401);
  });

  describe('learner filters', () => {
    async function arrange() {
      const learner = await loginAs(app, 'a@example.com');
      await prisma.user.update({ where: { id: learner.userId }, data: { libraryAccess: true } });
      const travel = await category('Travel', 2);
      const business = await category('Business English', 1);
      await category('Unused', 3);
      const match = await libraryLesson('libVideo001');
      const otherLevel = await libraryLesson('libVideo002');
      const bare = await libraryLesson('libVideo003');
      const travelLesson = await libraryLesson('libVideo004');
      const removed = await libraryLesson('libVideo005');
      await prisma.video.update({ where: { id: match }, data: { categoryId: business, cefrLevel: 'B1', tags: ['interview', 'office'] } });
      await prisma.video.update({ where: { id: otherLevel }, data: { categoryId: business, cefrLevel: 'B2', tags: ['interview'] } });
      await prisma.video.update({ where: { id: travelLesson }, data: { categoryId: travel, cefrLevel: 'A2', tags: ['airport'] } });
      await prisma.video.update({
        where: { id: removed },
        data: { categoryId: travel, cefrLevel: 'C2', tags: ['gone'], removedAt: new Date() },
      });
      const own = (await seedFixtureLesson(prisma, learner.userId, 'ownVideo001')).videoId;
      return { learner, business, travel, match, otherLevel, bare, travelLesson, own };
    }

    const list = (token: string, query: Record<string, string | string[]>) =>
      http().get('/api/videos').query(query).set('Authorization', auth(token));
    const ids = (body: Array<{ id: string }>) => body.map((v) => v.id).sort();

    it('GET /videos?categoryId&level&tag&tag shows only library lessons that match all', async () => {
      const s = await arrange();
      const t = s.learner.accessToken;

      const byCategory = await list(t, { origin: 'library', categoryId: s.business });
      expect(byCategory.status).toBe(200);
      expectMatchesContract(byCategory, 'GET', '/videos');
      expect(ids(byCategory.body)).toEqual([s.match, s.otherLevel].sort());

      const both = await list(t, { origin: 'library', categoryId: s.business, level: 'B1' });
      expect(ids(both.body)).toEqual([s.match]);
      expect(both.body[0]).toMatchObject({
        origin: 'library',
        category: { id: s.business, name: 'Business English' },
        level: 'B1',
        tags: ['interview', 'office'],
        suggestion: null,
      });

      expect(ids((await list(t, { origin: 'library', tag: 'interview' })).body)).toEqual([s.match, s.otherLevel].sort());
      expect(ids((await list(t, { origin: 'library', tag: ['Interview ', 'office'] })).body)).toEqual([s.match]);
      expect(ids((await list(t, { origin: 'library', tag: ['interview', 'airport'] })).body)).toEqual([]);
      expect(ids((await list(t, { origin: 'library', level: 'A2' })).body)).toEqual([s.travelLesson]);

      // without category/level filters the lesson without them is listed ("Uncategorized")
      const all = await list(t, { origin: 'library' });
      expect(ids(all.body)).toEqual([s.match, s.otherLevel, s.bare, s.travelLesson].sort());
      expect(all.body.find((v: { id: string }) => v.id === s.bare)).toMatchObject({ category: null, level: null, tags: [] });

      // filters apply to library lessons only; own lessons have no category or tags (FR-038)
      const mixed = await list(t, { categoryId: s.business, level: 'B1' });
      expect(ids(mixed.body)).toEqual([s.match, s.own].sort());
      expect(mixed.body.find((v: { id: string }) => v.id === s.own)).toMatchObject({
        origin: 'mine',
        category: null,
        level: null,
        tags: [],
      });

      expect((await list(t, { level: 'D1' })).status).toBe(422);
      expect((await list(t, { categoryId: 'nope' })).status).toBe(422);
      expect((await list(t, { tag: 'x'.repeat(41) })).status).toBe(422);
    });

    it('GET /library/filters lists only values used by readable library lessons; 404 without access', async () => {
      const s = await arrange();
      const res = await http().get('/api/library/filters').set('Authorization', auth(s.learner.accessToken));
      expect(res.status).toBe(200);
      expectMatchesContract(res, 'GET', '/library/filters');
      expect(res.body).toEqual({
        categories: [
          { id: s.business, name: 'Business English' },
          { id: s.travel, name: 'Travel' },
        ],
        levels: ['A2', 'B1', 'B2'],
        tags: ['airport', 'interview', 'office'],
      });

      await prisma.user.update({ where: { id: s.learner.userId }, data: { libraryAccess: false } });
      const denied = await http().get('/api/library/filters').set('Authorization', auth(s.learner.accessToken));
      expect(denied.status).toBe(404);
      expectMatchesContract(denied, 'GET', '/library/filters');
    });
  });

  describe('PUT /admin/library/category (fast 20261216-212457)', () => {
    const putCategory = (body: object) =>
      http().put('/api/admin/library/category').set('Origin', TEST_ORIGIN).set('Cookie', cookie).send(body);
    const metaOf = (id: string) =>
      prisma.video.findUniqueOrThrow({ where: { id }, select: { categoryId: true, cefrLevel: true, tags: true } });
    const metaAudit = () => prisma.auditEvent.findMany({ where: { kind: 'library_meta_set' }, orderBy: { id: 'asc' } });

    async function audioLesson(): Promise<string> {
      const id = await libraryLesson('libVideo009');
      await prisma.video.update({
        where: { id },
        data: { source: 'audio', youtubeId: null, audioSha256: 'c'.repeat(64), audioKey: `audio/${uuidv7()}.m4a` },
      });
      return id;
    }

    it('sets the category of a YouTube and an audio lesson; level and tags stay; one audit row per changed lesson', async () => {
      const video = await libraryLesson('libVideo001');
      const audio = await audioLesson();
      const already = await libraryLesson('libVideo002');
      const other = await libraryLesson('libVideo003');
      const business = await category('Business', 1);
      await prisma.video.update({ where: { id: video }, data: { cefrLevel: 'B1', tags: ['office'] } });
      await prisma.video.update({ where: { id: already }, data: { categoryId: business } });

      const res = await putCategory({ videoIds: [video, audio, already], categoryId: business });
      expect(res.status).toBe(200);
      expectMatchesContract(res, 'PUT', '/admin/library/category');
      expect(res.body).toEqual({ updated: 2 });
      expect(await metaOf(video)).toEqual({ categoryId: business, cefrLevel: 'B1', tags: ['office'] });
      expect((await metaOf(audio)).categoryId).toBe(business);
      expect((await metaOf(other)).categoryId).toBeNull();
      const audit = await metaAudit();
      expect(audit).toHaveLength(2);
      expect(audit.map((a) => a.detail)).toEqual(
        expect.arrayContaining([
          { videoId: video, categoryId: business },
          { videoId: audio, categoryId: business },
        ]),
      );
      expect(audit.every((a) => a.adminId !== null)).toBe(true);

      const cleared = await putCategory({ videoIds: [video, audio], categoryId: null });
      expect(cleared.body).toEqual({ updated: 2 });
      expect(await metaOf(video)).toEqual({ categoryId: null, cefrLevel: 'B1', tags: ['office'] });
    });

    it('changes nothing when one lesson is a learner’s own, removed or unknown, or the category is unknown', async () => {
      const good = await libraryLesson('libVideo001');
      const business = await category('Business', 1);
      const removed = await libraryLesson('libVideo002');
      await prisma.video.update({ where: { id: removed }, data: { removedAt: new Date() } });
      const learner = await loginAs(app, 'anna@example.com');
      const own = (await seedFixtureLesson(prisma, learner.userId, 'ownVideo001')).videoId;

      for (const bad of [own, removed, uuidv7()]) {
        const res = await putCategory({ videoIds: [good, bad], categoryId: business });
        expect(res.status).toBe(404);
        expect(res.body.code).toBe('not_found');
      }
      const noCategory = await putCategory({ videoIds: [good], categoryId: uuidv7() });
      expect(noCategory.status).toBe(404);
      expectMatchesContract(noCategory, 'PUT', '/admin/library/category');
      expect(noCategory.body.code).toBe('category_not_found');
      expect((await metaOf(good)).categoryId).toBeNull();
      expect(await metaAudit()).toHaveLength(0);
    });

    it('validates the body (422) and needs an admin session (401)', async () => {
      const id = await libraryLesson('libVideo001');
      for (const body of [
        { videoIds: [], categoryId: null },
        { videoIds: [id] },
        { videoIds: ['nope'], categoryId: null },
        { videoIds: Array.from({ length: 101 }, () => uuidv7()), categoryId: null },
      ]) {
        expect((await putCategory(body)).status).toBe(422);
      }
      const anonymous = await http()
        .put('/api/admin/library/category')
        .set('Origin', TEST_ORIGIN)
        .send({ videoIds: [id], categoryId: null });
      expect(anonymous.status).toBe(401);
    });
  });

  it('GET /library/filters answers 404 while the library is switched off', async () => {
    const off = await createTestApp();
    try {
      const learner = await loginAs(off, 'off@example.com');
      await prisma.user.update({ where: { id: learner.userId }, data: { libraryAccess: true } });
      const res = await request(off.getHttpServer()).get('/api/library/filters').set('Authorization', auth(learner.accessToken));
      expect(res.status).toBe(404);
    } finally {
      await off.close();
    }
  });
});
