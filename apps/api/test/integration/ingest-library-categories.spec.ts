import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { uuidv7 } from 'uuidv7';
import {
  createDeviceToken,
  createTestApp,
  createUser,
  disconnectTestPrisma,
  libraryAccountIdForTest,
  loginAs,
  testPrisma,
  truncateAll,
} from './setup';

/** Spec 006 T014: `GET /ingest/library/categories` (contracts/ingest-api-delta.md §1, research R1). */
describe('GET /ingest/library/categories', () => {
  let app: INestApplication;
  const prisma = testPrisma();

  beforeAll(async () => {
    app = await createTestApp();
  });
  afterAll(async () => {
    await app.close();
    await disconnectTestPrisma();
  });
  beforeEach(async () => {
    await truncateAll();
  });

  const list = (token: string) =>
    request(app.getHttpServer())
      .get('/api/ingest/library/categories')
      .set('Authorization', `Bearer ${token}`)
      .set('X-Ingest-Contract', '1');

  async function device(servesLibrary: boolean) {
    const owner = await createUser(`operator${uuidv7()}@example.com`);
    const d = await createDeviceToken(owner.id);
    await prisma.device.update({ where: { id: d.deviceId }, data: { servesLibrary } });
    return d;
  }

  it('lists the categories in position order with the number of library lessons that are not removed', async () => {
    const libraryId = await libraryAccountIdForTest();
    const travel = uuidv7();
    const business = uuidv7();
    await prisma.libraryCategory.createMany({
      data: [
        { id: travel, name: 'Travel', position: 2 },
        { id: business, name: 'Business', position: 1 },
      ],
    });
    const lesson = (categoryId: string, removedAt: Date | null) => ({
      id: uuidv7(),
      userId: libraryId,
      youtubeId: uuidv7().replace(/-/g, '').slice(-11),
      origin: 'admin_link' as const,
      categoryId,
      removedAt,
    });
    await prisma.video.createMany({
      data: [lesson(business, null), lesson(business, null), lesson(business, new Date()), lesson(travel, new Date())],
    });

    const d = await device(true);
    const res = await list(d.token);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      items: [
        { id: business, name: 'Business', position: 1, lessonCount: 2 },
        { id: travel, name: 'Travel', position: 2, lessonCount: 0 },
      ],
    });
  });

  it('answers an empty list when there is no category', async () => {
    const d = await device(true);
    expect((await list(d.token)).body).toEqual({ items: [] });
  });

  it('refuses a device that does not serve the library with 403 not_library_device', async () => {
    const d = await device(false);
    const res = await list(d.token);
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('not_library_device');
  });

  it('refuses a request without a device token, and a learner token', async () => {
    expect((await request(app.getHttpServer()).get('/api/ingest/library/categories').set('X-Ingest-Contract', '1')).status).toBe(401);
    const { accessToken } = await loginAs(app, 'learner@example.com');
    expect((await list(accessToken)).status).toBe(401);
  });
});
