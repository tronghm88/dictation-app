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
  testPrisma,
  truncateAll,
} from './setup';

/** Spec 004 T057 (US6, FR-032, FR-037): library categories managed by the admin. */
describe('admin categories (spec 004 US6)', () => {
  let app: INestApplication;
  let cookie: string;
  const prisma = testPrisma();
  const http = () => request(app.getHttpServer());
  const send = (method: 'post' | 'patch' | 'put' | 'delete', path: string, body?: object) => {
    const req = http()[method](`/api/admin${path}`).set('Origin', TEST_ORIGIN).set('Cookie', cookie);
    return body ? req.send(body) : req;
  };
  const list = () => http().get('/api/admin/categories').set('Cookie', cookie);
  const add = (name: string) => send('post', '/categories', { name });

  beforeAll(async () => {
    app = await createTestApp();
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

  it('adds categories at the end, trimmed; a name is unique without letter case', async () => {
    const business = await add('  Business ');
    expect(business.status).toBe(201);
    expectMatchesContract(business, 'POST', '/admin/categories');
    expect(business.body).toMatchObject({ name: 'Business', position: 1, lessonCount: 0 });
    const travel = await add('Travel');
    expect(travel.body.position).toBe(2);

    const dup = await add('business');
    expect(dup.status).toBe(409);
    expectMatchesContract(dup, 'POST', '/admin/categories');
    expect(dup.body.code).toBe('category_exists');
    expect((await add('   ')).status).toBe(422);
    expect((await add('x'.repeat(61))).status).toBe(422);

    const res = await list();
    expect(res.status).toBe(200);
    expectMatchesContract(res, 'GET', '/admin/categories');
    expect(res.body.items.map((c: { name: string }) => c.name)).toEqual(['Business', 'Travel']);

    const audit = await prisma.auditEvent.findMany({ where: { kind: 'category_add' }, orderBy: { id: 'asc' } });
    expect(audit.map((a) => a.detail)).toEqual([
      { categoryId: business.body.id, name: 'Business' },
      { categoryId: travel.body.id, name: 'Travel' },
    ]);
  });

  it('renames; another category\'s name (any case) is refused; audit has before and after', async () => {
    const business = await add('Business');
    await add('Travel');
    const res = await send('patch', `/categories/${business.body.id}`, { name: 'Business English' });
    expect(res.status).toBe(200);
    expectMatchesContract(res, 'PATCH', '/admin/categories/{id}');
    expect(res.body).toMatchObject({ id: business.body.id, name: 'Business English' });

    const clash = await send('patch', `/categories/${business.body.id}`, { name: 'TRAVEL' });
    expect(clash.status).toBe(409);
    expect(clash.body.code).toBe('category_exists');
    // a new letter case of its own name is a rename
    expect((await send('patch', `/categories/${business.body.id}`, { name: 'business english' })).status).toBe(200);
    expect((await send('patch', `/categories/${uuidv7()}`, { name: 'X' })).status).toBe(404);

    const audit = await prisma.auditEvent.findMany({ where: { kind: 'category_rename' }, orderBy: { id: 'asc' } });
    expect(audit.map((a) => a.detail)).toEqual([
      { categoryId: business.body.id, before: 'Business', after: 'Business English' },
      { categoryId: business.body.id, before: 'Business English', after: 'business english' },
    ]);
  });

  it('reorders with the full set of ids only (422 order_mismatch otherwise)', async () => {
    const a = (await add('A')).body.id as string;
    const b = (await add('B')).body.id as string;
    const c = (await add('C')).body.id as string;

    const res = await send('put', '/categories/order', { ids: [c, a, b] });
    expect(res.status).toBe(200);
    expectMatchesContract(res, 'PUT', '/admin/categories/order');
    expect(res.body.items.map((x: { id: string; position: number }) => [x.id, x.position])).toEqual([
      [c, 1],
      [a, 2],
      [b, 3],
    ]);

    for (const ids of [[c, a], [c, a, b, uuidv7()], [c, a, a]]) {
      const bad = await send('put', '/categories/order', { ids });
      expect(bad.status).toBe(422);
      expectMatchesContract(bad, 'PUT', '/admin/categories/order');
      expect(bad.body.code).toBe('order_mismatch');
    }
    expect((await list()).body.items.map((x: { id: string }) => x.id)).toEqual([c, a, b]);

    const audit = await prisma.auditEvent.findMany({ where: { kind: 'category_reorder' } });
    expect(audit).toHaveLength(1);
    expect(audit[0]!.detail).toEqual({ categoryIds: [c, a, b] });
  });

  it('deletes an unused category (204); a used one is refused with lessonCount', async () => {
    const libraryId = await libraryAccountIdForTest();
    const used = (await add('Business')).body.id as string;
    const unused = (await add('Travel')).body.id as string;
    for (const yt of ['libVideo001', 'libVideo002', 'libVideo003']) {
      const v = await seedFixtureLesson(prisma, libraryId, yt);
      await prisma.video.update({ where: { id: v.videoId }, data: { categoryId: used, origin: 'admin_link' } });
    }
    const removed = await seedFixtureLesson(prisma, libraryId, 'libVideo004');
    await prisma.video.update({
      where: { id: removed.videoId },
      data: { categoryId: unused, origin: 'admin_link', removedAt: new Date() },
    });

    const counts = await list();
    expect(counts.body.items.map((x: { name: string; lessonCount: number }) => [x.name, x.lessonCount])).toEqual([
      ['Business', 3],
      ['Travel', 0],
    ]);

    const inUse = await send('delete', `/categories/${used}`);
    expect(inUse.status).toBe(409);
    expectMatchesContract(inUse, 'DELETE', '/admin/categories/{id}');
    expect(inUse.body).toMatchObject({ code: 'category_in_use', lessonCount: 3 });

    const ok = await send('delete', `/categories/${unused}`);
    expect(ok.status).toBe(204);
    expect(await prisma.libraryCategory.count({ where: { id: unused } })).toBe(0);
    // a removed library lesson does not block the delete; its category is cleared
    expect((await prisma.video.findUniqueOrThrow({ where: { id: removed.videoId } })).categoryId).toBeNull();
    expect((await send('delete', `/categories/${unused}`)).status).toBe(404);

    const audit = await prisma.auditEvent.findMany({ where: { kind: 'category_remove' } });
    expect(audit).toHaveLength(1);
    expect(audit[0]!.detail).toEqual({ categoryId: unused });
  });

  it('spec 006 T065: refused with category_in_use_by_import while an unfinished import uses it; allowed after it is finished', async () => {
    const id = (await add('Playlist topic')).body.id as string;
    const userId = await libraryAccountIdForTest();
    const importId = uuidv7();
    await prisma.playlistImport.create({
      data: {
        id: importId,
        userId,
        sourceKind: 'playlist',
        sourceId: 'PLabcdefghijklmnop',
        sourceUrl: 'https://www.youtube.com/playlist?list=PLabcdefghijklmnop',
        categoryId: id,
        state: 'listing',
        createdByAdminId: uuidv7(),
      },
    });
    for (const state of ['listing', 'awaiting_confirmation', 'queued', 'running', 'paused'] as const) {
      await prisma.playlistImport.update({ where: { id: importId }, data: { state } });
      const res = await send('delete', `/categories/${id}`);
      expect([state, res.status]).toEqual([state, 409]);
      expectMatchesContract(res, 'DELETE', '/admin/categories/{id}');
      expect(res.body).toMatchObject({ code: 'category_in_use_by_import', importId });
    }
    for (const state of ['done', 'cancelled', 'list_failed'] as const) {
      const other = (await add(`Finished ${state}`)).body.id as string;
      const finishedId = uuidv7();
      await prisma.playlistImport.create({
        data: {
          id: finishedId,
          userId,
          sourceKind: 'channel',
          sourceId: `@finished_${state}`,
          sourceUrl: `https://www.youtube.com/@finished_${state}/videos`,
          categoryId: other,
          state,
          createdByAdminId: uuidv7(),
        },
      });
      expect([state, (await send('delete', `/categories/${other}`)).status]).toEqual([state, 204]);
      expect(await prisma.libraryCategory.count({ where: { id: other } })).toBe(0);
      // the finished import stays as history, without its category
      const kept = await prisma.playlistImport.findUnique({ where: { id: finishedId } });
      expect([state, kept?.categoryId]).toEqual([state, null]);
    }
    expect(await prisma.libraryCategory.count({ where: { id } })).toBe(1);
    const list = await http().get('/api/admin/playlist-imports').set('Cookie', cookie);
    expect(list.status).toBe(200);
    expectMatchesContract(list, 'GET', '/admin/playlist-imports');
    const withoutCategory = (list.body.items as Array<{ category: unknown }>).filter((i) => i.category === null);
    expect(withoutCategory).toHaveLength(3);
  });

  it('spec 006: an import that is not finished can never lose its category (database check)', async () => {
    const id = (await add('Checked topic')).body.id as string;
    const importId = uuidv7();
    await prisma.playlistImport.create({
      data: {
        id: importId,
        userId: await libraryAccountIdForTest(),
        sourceKind: 'playlist',
        sourceId: 'PLcheckedcheckedcheck',
        sourceUrl: 'https://www.youtube.com/playlist?list=PLcheckedcheckedcheck',
        categoryId: id,
        state: 'queued',
        createdByAdminId: uuidv7(),
      },
    });
    await expect(prisma.playlistImport.update({ where: { id: importId }, data: { categoryId: null } })).rejects.toThrow();
    await expect(prisma.libraryCategory.delete({ where: { id } })).rejects.toThrow();
    expect((await prisma.playlistImport.findUnique({ where: { id: importId } }))?.categoryId).toBe(id);
  });

  it('needs the admin session and the Origin check for changes', async () => {
    expect((await http().get('/api/admin/categories')).status).toBe(401);
    const noOrigin = await http().post('/api/admin/categories').set('Cookie', cookie).send({ name: 'X' });
    expect(noOrigin.status).toBe(403);
    expect(await prisma.libraryCategory.count()).toBe(0);
  });
});
