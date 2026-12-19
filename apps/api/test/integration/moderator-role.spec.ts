import { Controller, Get, type INestApplication, UseGuards } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { seedFixtureLesson } from '../../prisma/seed-fixture-lesson';
import { AppModule } from '../../src/app.module';
import { configureApp } from '../../src/app.setup';
import { JwtAuthGuard } from '../../src/auth/jwt-auth.guard';
import { ModeratorGuard } from '../../src/auth/moderator.guard';
import { expectMatchesContract } from '../contract/openapi-validator';
import {
  TEST_ORIGIN,
  adminLogin,
  createAdmin,
  disconnectTestPrisma,
  libraryAccountIdForTest,
  loginAs,
  setTestEnv,
  testPrisma,
  truncateAll,
} from './setup';

/**
 * A probe route behind the same guards as every `/moderation/*` route (research R2). The real
 * moderation routes arrive with US2/US4; the guard rules are checked here once.
 */
@Controller('moderation/probe')
@UseGuards(JwtAuthGuard, ModeratorGuard)
class ModerationProbeController {
  @Get()
  get(): { ok: true } {
    return { ok: true };
  }
}

async function createAppWithProbe(env: Record<string, string>): Promise<INestApplication> {
  setTestEnv(env);
  const moduleRef = await Test.createTestingModule({
    imports: [AppModule],
    controllers: [ModerationProbeController],
  }).compile();
  const app = moduleRef.createNestApplication({ bodyParser: false, logger: ['error', 'warn'] });
  configureApp(app);
  await app.init();
  return app;
}

describe('moderator role (spec 005 US1, FR-001 to FR-008, research R1, R2)', () => {
  let appOn: INestApplication; // LIBRARY_ENABLED=true
  let appOff: INestApplication; // LIBRARY_ENABLED=false
  let cookie: string;
  const prisma = testPrisma();

  beforeAll(async () => {
    appOff = await createAppWithProbe({});
    appOn = await createAppWithProbe({ LIBRARY_ENABLED: 'true' });
  });
  afterAll(async () => {
    await appOn.close();
    await appOff.close();
    await disconnectTestPrisma();
  });
  beforeEach(async () => {
    await truncateAll();
    await createAdmin();
    cookie = await adminLogin(appOn);
  });

  const bearer = (token: string) => `Bearer ${token}`;
  const role = (app: INestApplication, token?: string) => {
    const req = request(app.getHttpServer()).get('/api/me/role');
    return token ? req.set('Authorization', bearer(token)) : req;
  };
  const probe = (app: INestApplication, token?: string) => {
    const req = request(app.getHttpServer()).get('/api/moderation/probe');
    return token ? req.set('Authorization', bearer(token)) : req;
  };
  const setModerator = (id: string, enabled: boolean) =>
    request(appOn.getHttpServer())
      .put(`/api/admin/users/${id}/moderator`)
      .set('Origin', TEST_ORIGIN)
      .set('Cookie', cookie)
      .send({ enabled });

  async function seedLibraryLesson(): Promise<string> {
    const { videoId } = await seedFixtureLesson(prisma, await libraryAccountIdForTest());
    await prisma.video.update({ where: { id: videoId }, data: { origin: 'admin_link' } });
    return videoId;
  }

  describe('GET /me/role', () => {
    it('answers the role read on every request; the same token sees each change', async () => {
      const me = await loginAs(appOn, 'me@example.com');
      const first = await role(appOn, me.accessToken);
      expect(first.status).toBe(200);
      expectMatchesContract(first, 'GET', '/me/role');
      expect(first.body).toEqual({ isModerator: false });

      expect((await setModerator(me.userId, true)).status).toBe(200);
      const on = await role(appOn, me.accessToken);
      expectMatchesContract(on, 'GET', '/me/role');
      expect(on.body).toEqual({ isModerator: true });

      expect((await setModerator(me.userId, false)).status).toBe(200);
      expect((await role(appOn, me.accessToken)).body).toEqual({ isModerator: false });
    });

    it('is false for a disabled account that keeps the flag; true again after enable', async () => {
      const me = await loginAs(appOn, 'me@example.com');
      await setModerator(me.userId, true);
      await prisma.user.update({ where: { id: me.userId }, data: { status: 'disabled' } });
      expect((await role(appOn, me.accessToken)).body).toEqual({ isModerator: false });
      await prisma.user.update({ where: { id: me.userId }, data: { status: 'active' } });
      expect((await role(appOn, me.accessToken)).body).toEqual({ isModerator: true });
    });

    it('needs a learner token (401), and the admin cookie is not one', async () => {
      expect((await role(appOn)).status).toBe(401);
      const withCookie = await request(appOn.getHttpServer()).get('/api/me/role').set('Cookie', cookie);
      expect(withCookie.status).toBe(401);
    });
  });

  describe('ModeratorGuard', () => {
    it('lets a moderator in; 403 not_moderator on the next request after the role is removed', async () => {
      const me = await loginAs(appOn, 'me@example.com');
      const before = await probe(appOn, me.accessToken);
      expect(before.status).toBe(403);
      expect(before.body.code).toBe('not_moderator');

      await setModerator(me.userId, true);
      const ok = await probe(appOn, me.accessToken);
      expect(ok.status).toBe(200);
      expect(ok.body).toEqual({ ok: true });

      await setModerator(me.userId, false);
      // the same access token: the role is not in the token (FR-003)
      const after = await probe(appOn, me.accessToken);
      expect(after.status).toBe(403);
      expect(after.body.code).toBe('not_moderator');
    });

    it('403 not_moderator for a disabled account with a still valid access token', async () => {
      const me = await loginAs(appOn, 'me@example.com');
      await setModerator(me.userId, true);
      await prisma.user.update({ where: { id: me.userId }, data: { status: 'disabled' } });
      const res = await probe(appOn, me.accessToken);
      expect(res.status).toBe(403);
      expect(res.body.code).toBe('not_moderator');
    });

    it('401 without a learner token; the admin cookie does not reach /moderation/*', async () => {
      expect((await probe(appOn)).status).toBe(401);
      const res = await request(appOn.getHttpServer()).get('/api/moderation/probe').set('Cookie', cookie);
      expect(res.status).toBe(401);
    });

    it('404 for everyone when LIBRARY_ENABLED=false, also for a moderator', async () => {
      const me = await loginAs(appOff, 'me@example.com');
      await setModerator(me.userId, true);
      const res = await probe(appOff, me.accessToken);
      expect(res.status).toBe(404);
      expect(res.body.code).toBe('not_found');
      const learner = await loginAs(appOff, 'learner@example.com');
      expect((await probe(appOff, learner.accessToken)).status).toBe(404);
    });
  });

  describe('library access through the role (FR-006)', () => {
    it('a moderator with library_access=false reads library lessons; removal takes it away at once', async () => {
      const me = await loginAs(appOn, 'me@example.com');
      const videoId = await seedLibraryLesson();
      const lesson = () =>
        request(appOn.getHttpServer()).get(`/api/videos/${videoId}/lesson`).set('Authorization', bearer(me.accessToken));
      const libraryList = async () =>
        (
          await request(appOn.getHttpServer())
            .get('/api/videos')
            .query({ origin: 'library' })
            .set('Authorization', bearer(me.accessToken))
        ).body.map((v: { id: string }) => v.id);

      expect((await lesson()).status).toBe(404);
      await setModerator(me.userId, true);
      expect((await prisma.user.findUniqueOrThrow({ where: { id: me.userId } })).libraryAccess).toBe(false);
      expect((await lesson()).status).toBe(200);
      expect(await libraryList()).toEqual([videoId]);

      await setModerator(me.userId, false);
      expect((await lesson()).status).toBe(404);
      expect(await libraryList()).toEqual([]);
    });
  });

  describe('separate accounts (Principle III)', () => {
    it('a learner token, even a moderator’s, is refused on /admin/*', async () => {
      const me = await loginAs(appOn, 'me@example.com');
      await setModerator(me.userId, true);
      const http = () => request(appOn.getHttpServer());
      expect((await http().get('/api/admin/users').set('Authorization', bearer(me.accessToken))).status).toBe(401);
      expect((await http().get('/api/admin/session').set('Authorization', bearer(me.accessToken))).status).toBe(401);
      expect(
        (
          await http()
            .put(`/api/admin/users/${me.userId}/moderator`)
            .set('Origin', TEST_ORIGIN)
            .set('Authorization', bearer(me.accessToken))
            .send({ enabled: false })
        ).status,
      ).toBe(401);
    });
  });
});
