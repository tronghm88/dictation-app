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
 * Learners' own lesson categories (fast 20261226-062710, spec 004 FR-038i to FR-038k): managing
 * them, putting own lessons into them, and that nobody else can see or use them.
 */
describe("learners' own categories (fast 20261226-062710)", () => {
  let app: INestApplication;
  const prisma = testPrisma();
  const http = () => request(app.getHttpServer());
  const auth = (token: string) => `Bearer ${token}`;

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

  const listCategories = (token: string) => http().get('/api/me/categories').set('Authorization', auth(token));
  const addCategory = (token: string, name: unknown) =>
    http().post('/api/me/categories').set('Authorization', auth(token)).send({ name });
  const rename = (token: string, id: string, name: string) =>
    http().patch(`/api/me/categories/${id}`).set('Authorization', auth(token)).send({ name });
  const remove = (token: string, id: string) =>
    http().delete(`/api/me/categories/${id}`).set('Authorization', auth(token));
  const setCategory = (token: string, videoId: string, categoryId: string | null) =>
    http().put(`/api/videos/${videoId}/category`).set('Authorization', auth(token)).send({ categoryId });
  const videos = async (token: string) =>
    (await http().get('/api/videos').set('Authorization', auth(token)).expect(200)).body as Array<{
      id: string;
      myCategoryId: string | null;
      category: unknown;
      tags: string[];
    }>;
  const myCategoryOf = async (token: string, videoId: string) =>
    (await videos(token)).find((v) => v.id === videoId)?.myCategoryId;

  const newCategory = async (token: string, name: string): Promise<string> =>
    (await addCategory(token, name).expect(201)).body.id as string;
  const ownLesson = async (userId: string, youtubeId: string): Promise<string> =>
    (await seedFixtureLesson(prisma, userId, youtubeId)).videoId;

  it('adds, renames and lists categories in the order they were made', async () => {
    const a = await loginAs(app, 'a@example.com');

    const created = await addCategory(a.accessToken, '  Work ');
    expect(created.status).toBe(201);
    expectMatchesContract(created, 'POST', '/me/categories');
    expect(created.body.name).toBe('Work');
    await addCategory(a.accessToken, 'Travel').expect(201);

    const lesson = await ownLesson(a.userId, 'ownVideo001');
    await setCategory(a.accessToken, lesson, created.body.id as string).expect(204);

    const renamed = await rename(a.accessToken, created.body.id as string, 'Job');
    expect(renamed.status).toBe(200);
    expectMatchesContract(renamed, 'PATCH', '/me/categories/{id}');

    const res = await listCategories(a.accessToken);
    expect(res.status).toBe(200);
    expectMatchesContract(res, 'GET', '/me/categories');
    expect(res.body.categories.map((c: { name: string }) => c.name)).toEqual(['Job', 'Travel']);
    expect(await myCategoryOf(a.accessToken, lesson)).toBe(created.body.id);
  });

  it('refuses an empty, too long or duplicate name and saves nothing', async () => {
    const a = await loginAs(app, 'a@example.com');
    await newCategory(a.accessToken, 'Work');
    const travel = await newCategory(a.accessToken, 'Travel');

    const same = await addCategory(a.accessToken, ' work ');
    expect(same.status).toBe(409);
    expect(same.body.code).toBe('category_exists');
    expectMatchesContract(same, 'POST', '/me/categories');
    expect((await rename(a.accessToken, travel, 'WORK')).body.code).toBe('category_exists');
    for (const name of ['', '   ', 'x'.repeat(61), 5]) {
      expect((await addCategory(a.accessToken, name)).status).toBe(422);
    }
    expect(await prisma.learnerCategory.count()).toBe(2);
    // 60 characters is allowed, and two learners may use the same name
    await addCategory(a.accessToken, 'x'.repeat(60)).expect(201);
    const b = await loginAs(app, 'b@example.com');
    await addCategory(b.accessToken, 'Work').expect(201);
  });

  it('allows at most 50 categories', async () => {
    const a = await loginAs(app, 'a@example.com');
    await prisma.learnerCategory.createMany({
      data: Array.from({ length: 49 }, (_, i) => ({ id: uuidv7(), userId: a.userId, name: `C${i}` })),
    });
    await addCategory(a.accessToken, 'fiftieth').expect(201);

    const res = await addCategory(a.accessToken, 'one more');
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('category_limit');
    expectMatchesContract(res, 'POST', '/me/categories');
  });

  it('deleting a category keeps its lessons, without a category', async () => {
    const a = await loginAs(app, 'a@example.com');
    const work = await newCategory(a.accessToken, 'Work');
    const one = await ownLesson(a.userId, 'ownVideo001');
    const two = await ownLesson(a.userId, 'ownVideo002');
    await setCategory(a.accessToken, one, work).expect(204);
    await setCategory(a.accessToken, two, work).expect(204);

    await remove(a.accessToken, work).expect(204);

    expect((await listCategories(a.accessToken)).body.categories).toEqual([]);
    expect((await videos(a.accessToken)).map((v) => v.myCategoryId)).toEqual([null, null]);
  });

  it('moves a lesson between categories and out of them', async () => {
    const a = await loginAs(app, 'a@example.com');
    const work = await newCategory(a.accessToken, 'Work');
    const travel = await newCategory(a.accessToken, 'Travel');
    const lesson = await ownLesson(a.userId, 'ownVideo001');
    // any status, not only ready
    await prisma.video.update({ where: { id: lesson }, data: { status: 'queued' } });

    await setCategory(a.accessToken, lesson, work).expect(204);
    await setCategory(a.accessToken, lesson, travel).expect(204);
    expect(await myCategoryOf(a.accessToken, lesson)).toBe(travel);

    await setCategory(a.accessToken, lesson, null).expect(204);
    expect(await myCategoryOf(a.accessToken, lesson)).toBeNull();
  });

  it('keeps categories and lessons private: another learner gets 404 and nothing changes', async () => {
    const a = await loginAs(app, 'a@example.com');
    const b = await loginAs(app, 'b@example.com');
    const work = await newCategory(a.accessToken, 'Work');
    const lessonA = await ownLesson(a.userId, 'ownVideo001');
    const lessonB = await ownLesson(b.userId, 'ownVideo002');
    await setCategory(a.accessToken, lessonA, work).expect(204);

    expect((await listCategories(b.accessToken)).body.categories).toEqual([]);
    await rename(b.accessToken, work, 'Mine now').expect(404);
    await remove(b.accessToken, work).expect(404);
    await setCategory(b.accessToken, lessonB, work).expect(404);
    await setCategory(b.accessToken, lessonA, null).expect(404);
    await setCategory(a.accessToken, lessonA, uuidv7()).expect(404);
    await setCategory(a.accessToken, 'not-a-uuid', work).expect(404);
    await rename(a.accessToken, 'not-a-uuid', 'x').expect(404);

    expect(await myCategoryOf(a.accessToken, lessonA)).toBe(work);
    expect(await myCategoryOf(b.accessToken, lessonB)).toBeNull();
    expect((await listCategories(a.accessToken)).body.categories).toEqual([{ id: work, name: 'Work' }]);
  });

  it('needs a signed-in learner', async () => {
    await http().get('/api/me/categories').expect(401);
    await http().post('/api/me/categories').send({ name: 'x' }).expect(401);
    await http().put(`/api/videos/${uuidv7()}/category`).send({ categoryId: null }).expect(401);
  });

  it('refuses a library lesson, and an own lesson gets no library data', async () => {
    const a = await loginAs(app, 'a@example.com');
    await prisma.user.update({ where: { id: a.userId }, data: { libraryAccess: true } });
    const work = await newCategory(a.accessToken, 'Work');
    const library = await ownLesson(await libraryAccountIdForTest(), 'libVideo001');
    await setCategory(a.accessToken, library, work).expect(404);

    const own = await ownLesson(a.userId, 'ownVideo001');
    await setCategory(a.accessToken, own, work).expect(204);
    const list = await videos(a.accessToken);
    expect(list.find((v) => v.id === own)).toMatchObject({ myCategoryId: work, category: null, tags: [] });
    expect(list.find((v) => v.id === library)?.myCategoryId).toBeNull();
    const browse = await http().get('/api/library/categories').set('Authorization', auth(a.accessToken)).expect(200);
    expect(browse.body).toEqual({ categories: [], uncategorizedCount: 1 });
  });

  it('a lesson moved to the library loses the category, also after it is returned', async () => {
    await createAdmin();
    const cookie = await adminLogin(app);
    const a = await loginAs(app, 'a@example.com');
    const work = await newCategory(a.accessToken, 'Work');
    const lesson = await ownLesson(a.userId, 'ownVideo001');
    await setCategory(a.accessToken, lesson, work).expect(204);
    const admin = (url: string, body: object) =>
      http().post(url).set('Origin', TEST_ORIGIN).set('Cookie', cookie).send(body);

    await admin('/api/admin/library/move', { userId: a.userId, videoIds: [lesson] }).expect(200);
    expect((await prisma.video.findUniqueOrThrow({ where: { id: lesson } })).learnerCategoryId).toBeNull();
    await admin(`/api/admin/library/${lesson}/remove`, { mode: 'return' }).expect(200);

    expect(await myCategoryOf(a.accessToken, lesson)).toBeNull();
    expect((await listCategories(a.accessToken)).body.categories).toEqual([{ id: work, name: 'Work' }]);
  });
});
