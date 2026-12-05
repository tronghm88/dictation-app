import { createHash } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { uuidv7 } from 'uuidv7';
import { expectMatchesContract } from '../contract/openapi-validator';
import { createTestApp, createUser, disconnectTestPrisma, testPrisma, truncateAll } from './setup';

const sha256 = (s: string): string => createHash('sha256').update(s).digest('hex');
const USER_CODE = /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{8}$/;

describe('worker device flow (research R5) and IngestDeviceGuard', () => {
  let app: INestApplication;
  const http = () => request(app.getHttpServer());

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

  async function learnerToken(email = 'owner@example.com'): Promise<{ userId: string; accessToken: string }> {
    const user = await createUser(email);
    const res = await http().post('/api/auth/login').send({ email: user.email, password: user.password });
    return { userId: user.id, accessToken: res.body.accessToken as string };
  }

  async function start(deviceName = 'Mac mini') {
    const res = await http().post('/api/auth/device/start').send({ deviceName });
    expect(res.status).toBe(200);
    return res.body as { deviceCode: string; userCode: string; verificationUrl: string; expiresIn: number; interval: number };
  }

  async function registerDevice(accessToken: string, deviceName = 'Mac mini'): Promise<string> {
    const s = await start(deviceName);
    await http().post('/api/auth/device/confirm').set('Authorization', `Bearer ${accessToken}`).send({ userCode: s.userCode }).expect(204);
    const res = await http().post('/api/auth/device/token').send({ deviceCode: s.deviceCode }).expect(200);
    return res.body.deviceToken as string;
  }

  const ping = (token?: string, contract: string | null = '1') => {
    let req = http().post('/api/ingest/ping');
    if (token) req = req.set('Authorization', `Bearer ${token}`);
    if (contract !== null) req = req.set('X-Ingest-Contract', contract);
    return req;
  };

  describe('POST /api/auth/device/start', () => {
    it('returns device code, 8-char user code, verification URL, 10-min expiry; stores only the hash', async () => {
      const body = await start();
      expect(body.userCode).toMatch(USER_CODE);
      expect(body.deviceCode.length).toBeGreaterThanOrEqual(43);
      expect(body.verificationUrl).toBe('http://localhost:5173/settings/workers');
      expect(body.expiresIn).toBe(600);
      expect(body.interval).toBe(5);

      const row = await testPrisma().deviceAuthRequest.findUniqueOrThrow({ where: { userCode: body.userCode } });
      expect(row.deviceCodeHash).toBe(sha256(body.deviceCode));
      expect(row.status).toBe('pending');
      expect(row.deviceName).toBe('Mac mini');
      const ttlS = (row.expiresAt.getTime() - Date.now()) / 1000;
      expect(ttlS).toBeGreaterThan(590);
      expect(ttlS).toBeLessThanOrEqual(600);
    });

    it('rejects a missing device name with a 400 problem', async () => {
      const res = await http().post('/api/auth/device/start').send({});
      expect(res.status).toBe(400);
      expect(res.headers['content-type']).toMatch(/^application\/problem\+json/);
    });
  });

  describe('POST /api/auth/device/token', () => {
    it('returns 428 until confirmed, 200 with the token exactly once, then 410', async () => {
      const { userId, accessToken } = await learnerToken();
      const s = await start();

      const pending = await http().post('/api/auth/device/token').send({ deviceCode: s.deviceCode });
      expect(pending.status).toBe(428);
      expect(pending.headers['content-type']).toMatch(/^application\/problem\+json/);
      expect(pending.body.code).toBe('authorization_pending');

      const confirm = await http()
        .post('/api/auth/device/confirm')
        .set('Authorization', `Bearer ${accessToken}`)
        .send({ userCode: s.userCode });
      expect(confirm.status).toBe(204);
      expectMatchesContract(confirm, 'POST', '/auth/device/confirm');

      const ok = await http().post('/api/auth/device/token').send({ deviceCode: s.deviceCode });
      expect(ok.status).toBe(200);
      const token = ok.body.deviceToken as string;
      expect(Buffer.from(token, 'base64url').length).toBeGreaterThanOrEqual(32);

      const device = await testPrisma().device.findFirstOrThrow({ where: { userId } });
      expect(device.tokenHash).toBe(sha256(token));
      expect(device.name).toBe('Mac mini');

      const again = await http().post('/api/auth/device/token').send({ deviceCode: s.deviceCode });
      expect(again.status).toBe(410);
      expect(again.headers['content-type']).toMatch(/^application\/problem\+json/);
      expect(await testPrisma().device.count()).toBe(1);
    });

    it('returns 410 when the request expired, and confirm also returns 410', async () => {
      const { accessToken } = await learnerToken();
      const s = await start();
      await testPrisma().deviceAuthRequest.updateMany({ data: { expiresAt: new Date(Date.now() - 1000) } });

      const confirm = await http()
        .post('/api/auth/device/confirm')
        .set('Authorization', `Bearer ${accessToken}`)
        .send({ userCode: s.userCode });
      expect(confirm.status).toBe(410);
      expect((await http().post('/api/auth/device/token').send({ deviceCode: s.deviceCode })).status).toBe(410);
      const row = await testPrisma().deviceAuthRequest.findUniqueOrThrow({ where: { userCode: s.userCode } });
      expect(row.status).toBe('expired');
    });

    it('rejects an unknown device code with a 400 problem', async () => {
      const res = await http().post('/api/auth/device/token').send({ deviceCode: 'unknown-device-code' });
      expect(res.status).toBe(400);
      expect(res.headers['content-type']).toMatch(/^application\/problem\+json/);
    });
  });

  describe('POST /api/auth/device/confirm', () => {
    it('requires a learner JWT and returns 404 for an unknown code', async () => {
      const s = await start();
      expect((await http().post('/api/auth/device/confirm').send({ userCode: s.userCode })).status).toBe(401);

      const { accessToken } = await learnerToken();
      const res = await http()
        .post('/api/auth/device/confirm')
        .set('Authorization', `Bearer ${accessToken}`)
        .send({ userCode: 'ZZZZZZZZ' });
      expect(res.status).toBe(404);
      expectMatchesContract(res, 'POST', '/auth/device/confirm');
    });
  });

  describe('devices list and revoke', () => {
    it('lists only the learner\'s devices', async () => {
      const owner = await learnerToken();
      await registerDevice(owner.accessToken, 'Mac mini');
      await testPrisma().device.create({
        data: { id: uuidv7(), userId: (await createUser('other@example.com')).id, name: 'Other', tokenHash: sha256('x') },
      });

      const res = await http().get('/api/devices').set('Authorization', `Bearer ${owner.accessToken}`);
      expect(res.status).toBe(200);
      expectMatchesContract(res, 'GET', '/devices');
      expect(res.body).toHaveLength(1);
      expect(res.body[0]).toMatchObject({ name: 'Mac mini', lastSeenAt: null, revokedAt: null });
      expect(res.body[0].tokenHash).toBeUndefined();
    });

    it('revoke makes every ingest call return 401', async () => {
      const owner = await learnerToken();
      const token = await registerDevice(owner.accessToken);
      expect((await ping(token)).status).toBe(204);

      const device = await testPrisma().device.findFirstOrThrow();
      const res = await http()
        .post(`/api/devices/${device.id}/revoke`)
        .set('Authorization', `Bearer ${owner.accessToken}`);
      expect(res.status).toBe(204);
      expectMatchesContract(res, 'POST', '/devices/{id}/revoke');

      const after = await ping(token);
      expect(after.status).toBe(401);
      expect(after.headers['content-type']).toMatch(/^application\/problem\+json/);
    });

    it('returns 404 for a device of another user or an invalid id', async () => {
      await learnerToken();
      const other = await learnerToken('other@example.com');
      const device = await testPrisma().device.create({
        data: { id: uuidv7(), userId: (await createUser('third@example.com')).id, name: 'X', tokenHash: sha256('y') },
      });
      const res = await http().post(`/api/devices/${device.id}/revoke`).set('Authorization', `Bearer ${other.accessToken}`);
      expect(res.status).toBe(404);
      expectMatchesContract(res, 'POST', '/devices/{id}/revoke');
      expect((await testPrisma().device.findUniqueOrThrow({ where: { id: device.id } })).revokedAt).toBeNull();

      const bad = await http().post('/api/devices/not-a-uuid/revoke').set('Authorization', `Bearer ${other.accessToken}`);
      expect(bad.status).toBe(404);
    });
  });

  describe('IngestDeviceGuard', () => {
    it('accepts a valid device token and updates last_seen_at', async () => {
      const owner = await learnerToken();
      const token = await registerDevice(owner.accessToken);
      expect((await testPrisma().device.findFirstOrThrow()).lastSeenAt).toBeNull();

      expect((await ping(token)).status).toBe(204);
      expect((await testPrisma().device.findFirstOrThrow()).lastSeenAt).toBeInstanceOf(Date);
    });

    it('returns 401 for a missing or unknown token and does not accept a learner JWT', async () => {
      const owner = await learnerToken();
      expect((await ping()).status).toBe(401);
      expect((await ping('unknown-token')).status).toBe(401);
      expect((await ping(owner.accessToken)).status).toBe(401);
    });

    it('checks X-Ingest-Contract: missing or malformed → 400, unsupported major → 412', async () => {
      const owner = await learnerToken();
      const token = await registerDevice(owner.accessToken);
      const missing = await ping(token, null);
      expect(missing.status).toBe(400);
      expect(missing.headers['content-type']).toMatch(/^application\/problem\+json/);
      expect((await ping(token, 'abc')).status).toBe(400);
      expect((await ping(token, '2')).status).toBe(412);
      expect((await ping(token, '0')).status).toBe(412);
      expect((await ping(token, '1.3')).status).toBe(204);
    });
  });
});
