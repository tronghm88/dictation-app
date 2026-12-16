import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { uuidv7 } from 'uuidv7';
import { seedFixtureLesson } from '../../prisma/seed-fixture-lesson';
import { expectMatchesContract } from '../contract/openapi-validator';
import {
  createTestApp,
  disconnectTestPrisma,
  libraryAccountIdForTest,
  loginAs,
  testPrisma,
  truncateAll,
} from './setup';

/**
 * Fast change 20261214-203557 (spec 004 US6, library-discovery): a learner browses the library
 * by category (`GET /library/categories`), opens a category (`GET /videos?origin=library&categoryId=`,
 * `none` for lessons without a category), and sees only ready library lessons.
 */
describe('library discovery by category (fast 20261214-203557)', () => {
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

  type Status = 'queued' | 'processing' | 'ready' | 'failed';

  async function libraryLesson(youtubeId: string, data: { categoryId?: string; status?: Status } = {}): Promise<string> {
    const v = await seedFixtureLesson(prisma, await libraryAccountIdForTest(), youtubeId);
    await prisma.video.update({
      where: { id: v.videoId },
      data: { origin: 'admin_link', categoryId: data.categoryId ?? null, status: data.status ?? 'ready' },
    });
    return v.videoId;
  }

  async function category(name: string, position: number): Promise<string> {
    return (await prisma.libraryCategory.create({ data: { id: uuidv7(), name, position } })).id;
  }

  async function arrange() {
    const learner = await loginAs(app, 'a@example.com');
    await prisma.user.update({ where: { id: learner.userId }, data: { libraryAccess: true } });
    const travel = await category('Travel', 2);
    const business = await category('Business English', 1);
    const waitingOnly = await category('Waiting only', 3);
    await category('Empty', 4);
    const b1 = await libraryLesson('libVideo001', { categoryId: business });
    const b2 = await libraryLesson('libVideo002', { categoryId: business });
    const t1 = await libraryLesson('libVideo003', { categoryId: travel });
    const queued = await libraryLesson('libVideo004', { categoryId: business, status: 'queued' });
    const processing = await libraryLesson('libVideo005', { categoryId: waitingOnly, status: 'processing' });
    const failed = await libraryLesson('libVideo006', { status: 'failed' });
    const bare = await libraryLesson('libVideo007');
    const removed = await libraryLesson('libVideo008', { categoryId: travel });
    await prisma.video.update({ where: { id: removed }, data: { removedAt: new Date() } });
    const own = (await seedFixtureLesson(prisma, learner.userId, 'ownVideo001')).videoId;
    const ownQueued = (await seedFixtureLesson(prisma, learner.userId, 'ownVideo002')).videoId;
    await prisma.video.update({ where: { id: ownQueued }, data: { status: 'queued' } });
    return { learner, business, travel, b1, b2, t1, queued, processing, failed, bare, own, ownQueued };
  }

  const ids = (body: Array<{ id: string }>) => body.map((v) => v.id).sort();

  it('GET /library/categories lists categories in admin order with ready-lesson counts; empty ones hidden', async () => {
    const s = await arrange();
    const res = await http().get('/api/library/categories').set('Authorization', auth(s.learner.accessToken));
    expect(res.status).toBe(200);
    expectMatchesContract(res, 'GET', '/library/categories');
    expect(res.body).toEqual({
      categories: [
        { id: s.business, name: 'Business English', lessonCount: 2 },
        { id: s.travel, name: 'Travel', lessonCount: 1 },
      ],
      uncategorizedCount: 1,
    });
  });

  it('GET /library/categories answers 404 without library access', async () => {
    const s = await arrange();
    await prisma.user.update({ where: { id: s.learner.userId }, data: { libraryAccess: false } });
    const res = await http().get('/api/library/categories').set('Authorization', auth(s.learner.accessToken));
    expect(res.status).toBe(404);
    expectMatchesContract(res, 'GET', '/library/categories');
  });

  it('GET /library/categories answers 404 while the library is switched off', async () => {
    const off = await createTestApp();
    try {
      const learner = await loginAs(off, 'off@example.com');
      await prisma.user.update({ where: { id: learner.userId }, data: { libraryAccess: true } });
      const res = await request(off.getHttpServer())
        .get('/api/library/categories')
        .set('Authorization', auth(learner.accessToken));
      expect(res.status).toBe(404);
    } finally {
      await off.close();
    }
  });

  it('GET /videos?origin=library&categoryId lists the ready lessons of one category; none = no category', async () => {
    const s = await arrange();
    const list = (query: Record<string, string>) =>
      http().get('/api/videos').query(query).set('Authorization', auth(s.learner.accessToken));

    const business = await list({ origin: 'library', categoryId: s.business });
    expect(business.status).toBe(200);
    expectMatchesContract(business, 'GET', '/videos');
    expect(ids(business.body)).toEqual([s.b1, s.b2].sort());

    const none = await list({ origin: 'library', categoryId: 'none' });
    expect(none.status).toBe(200);
    expectMatchesContract(none, 'GET', '/videos');
    expect(ids(none.body)).toEqual([s.bare]);
  });

  it('GET /videos shows library lessons only when ready; own lessons in every status', async () => {
    const s = await arrange();
    const list = (query: Record<string, string>) =>
      http().get('/api/videos').query(query).set('Authorization', auth(s.learner.accessToken));

    const all = await list({});
    expect(ids(all.body)).toEqual([s.b1, s.b2, s.t1, s.bare, s.own, s.ownQueued].sort());
    const library = await list({ origin: 'library' });
    expect(ids(library.body)).toEqual([s.b1, s.b2, s.t1, s.bare].sort());
    for (const hidden of [s.queued, s.processing, s.failed]) {
      expect(ids(all.body)).not.toContain(hidden);
    }
  });
});
