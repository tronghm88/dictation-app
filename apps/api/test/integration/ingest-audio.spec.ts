import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { uuidv7 } from 'uuidv7';
import { importAudioKey } from '../../src/audio/audio-store';
import { SERVER_DEFAULTS } from '../../src/common/config/config';
import { FakeAudioStore } from './fake-audio-store';
import { sampleResult } from './sample-result';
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

/**
 * Spec 002 T021–T023 with the spec 004 changes (research R11, R14): folder import endpoints
 * write to the library account and need a `serves_library` device.
 */
const SHA = 'a'.repeat(64);
const SHA2 = 'b'.repeat(64);
const MAX_BYTES = SERVER_DEFAULTS.audio.maxBytes;

describe('ingest audio lessons (spec 002 US1, folder import into the library)', () => {
  const store = new FakeAudioStore();
  let app: INestApplication;
  let appNoStore: INestApplication;
  const prisma = testPrisma();

  beforeAll(async () => {
    app = await createTestApp({ LIBRARY_MAX_DURATION_MIN: '90' }, { audioStore: store });
    appNoStore = await createTestApp();
  });
  afterAll(async () => {
    await app.close();
    await appNoStore.close();
    await disconnectTestPrisma();
  });
  beforeEach(async () => {
    await truncateAll();
    store.reset();
  });

  const call = (method: 'post' | 'put', path: string, token: string, body: unknown, on = app) =>
    request(on.getHttpServer())
      [method](`/api/ingest/audio-lessons${path}`)
      .set('Authorization', `Bearer ${token}`)
      .set('X-Ingest-Contract', '1')
      .send(body as object);
  const lookup = (token: string, sha256: string[], on = app) => call('post', '/lookup', token, { sha256 }, on);
  const uploadUrl = (token: string, body: Record<string, unknown> = {}) =>
    call('post', '/upload-url', token, { sha256: SHA, sizeBytes: 1000, contentType: 'audio/mp4', ...body });
  const put = (token: string, sha256: string, body: Record<string, unknown>) => call('put', `/${sha256}`, token, body);

  async function libraryDevice(servesLibrary = true) {
    const owner = await createUser(`operator${uuidv7()}@example.com`);
    const d = await createDeviceToken(owner.id);
    await prisma.device.update({ where: { id: d.deviceId }, data: { servesLibrary } });
    return { ownerId: owner.id, ...d };
  }

  /** Gets an upload key and "uploads" `bytes` to it in the fake store. */
  async function uploaded(token: string, bytes = 1000, sha256 = SHA): Promise<string> {
    const res = await uploadUrl(token, { sha256, sizeBytes: bytes });
    expect(res.status).toBe(200);
    store.put(res.body.key as string, bytes);
    return res.body.key as string;
  }

  const lessonBody = (audioKey: string, overrides: Record<string, unknown> = {}) => ({
    title: 'Episode 12 - Daily Routines',
    sourceName: 'Episode 12 - Daily Routines.mp3',
    audioKey,
    result: sampleResult({ title: null }),
    ...overrides,
  });

  describe('POST /lookup (T021)', () => {
    it('lists the library fingerprints only, with server config and the library length limit', async () => {
      const d = await libraryDevice();
      const libraryId = await libraryAccountIdForTest();
      const lib = uuidv7();
      await prisma.video.create({
        data: {
          id: lib,
          userId: libraryId,
          source: 'audio',
          origin: 'folder_import',
          status: 'ready',
          title: 'Episode 1',
          audioSha256: SHA,
          audioKey: `audio/${uuidv7()}.m4a`,
        },
      });
      // a learner's own lesson with the same content is not listed
      await prisma.video.create({
        data: {
          id: uuidv7(),
          userId: d.ownerId,
          source: 'audio',
          status: 'ready',
          audioSha256: SHA2,
          audioKey: `audio/${uuidv7()}.m4a`,
        },
      });

      const res = await lookup(d.token, [SHA, SHA2]);
      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        imported: [{ sha256: SHA, videoId: lib, title: 'Episode 1' }],
        config: {
          segmentation: SERVER_DEFAULTS.segmentation,
          asr: SERVER_DEFAULTS.asr,
          audio: { maxBytes: MAX_BYTES },
        },
        limits: { maxDurationS: 90 * 60 },
        // LEVEL_ESTIMATE_* defaults (spec 004 research R15)
        levelEstimate: { enabled: true, runs: 1, maxWords: 6000 },
        // QUIZ_* defaults (spec 007 research R12): off
        quiz: expect.objectContaining({ enabled: false, minQuestions: 3, maxQuestions: 10 }),
      });
    });

    it('refuses a device without serves_library (403), a revoked device (401) and a missing store (503)', async () => {
      const plain = await libraryDevice(false);
      const res = await lookup(plain.token, [SHA]);
      expect(res.status).toBe(403);
      expect(res.body.code).toBe('not_library_device');

      const revoked = await libraryDevice();
      await prisma.device.update({ where: { id: revoked.deviceId }, data: { revokedAt: new Date() } });
      expect((await lookup(revoked.token, [SHA])).status).toBe(401);

      const d = await libraryDevice();
      const noStore = await lookup(d.token, [SHA], appNoStore);
      expect(noStore.status).toBe(503);
      expect(noStore.body.code).toBe('audio_store_not_configured');
    });

    it('validates the body (422)', async () => {
      const d = await libraryDevice();
      expect((await lookup(d.token, ['nope'])).status).toBe(422);
      expect((await call('post', '/lookup', d.token, { sha256: [SHA], more: 1 })).status).toBe(422);
    });
  });

  describe('POST /upload-url (T022)', () => {
    it('returns a presigned PUT for the opaque key of this file; the SHA-256 is not readable from it', async () => {
      const d = await libraryDevice();
      const res = await uploadUrl(d.token, { sizeBytes: 2345678 });
      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        url: expect.stringMatching(/^https:\/\/fake-audio-store\.test\/put\//),
        method: 'PUT',
        headers: { 'Content-Type': 'audio/mp4' },
        key: expect.stringMatching(/^audio\/[0-9a-f-]{36}\.m4a$/),
        expiresAt: expect.any(String),
      });
      expect(res.body.key).not.toContain(SHA);
      expect(res.body.key).not.toContain(SHA.slice(0, 8));
      const presign = store.calls.find((c) => c.method === 'presignPut');
      expect(presign).toMatchObject({ key: res.body.key, ttlS: SERVER_DEFAULTS.audio.uploadUrlTtlS });
      // no row is written yet
      expect(await prisma.video.count()).toBe(0);
    });

    it('the key is the same for every retry of one file and differs between files (security review follow-up)', async () => {
      const d = await libraryDevice();
      const first = await uploadUrl(d.token);
      const retry = await uploadUrl(d.token, { sizeBytes: 999 });
      const other = await uploadUrl(d.token, { sha256: SHA2 });
      expect(first.body.key).toBe(importAudioKey(SHA));
      expect(retry.body.key).toBe(first.body.key);
      expect(other.body.key).toBe(importAudioKey(SHA2));
      expect(other.body.key).not.toBe(first.body.key);
      // a different presigned URL each time (bearer credential), one object key
      expect(retry.body.url).not.toBe(first.body.url);
    });

    it('refuses a file over audio.maxBytes and a wrong content type (422)', async () => {
      const d = await libraryDevice();
      const big = await uploadUrl(d.token, { sizeBytes: MAX_BYTES + 1 });
      expect(big.status).toBe(422);
      expect(big.body.code).toBe('audio_too_large');
      expect((await uploadUrl(d.token, { contentType: 'audio/mpeg' })).status).toBe(422);
      expect(store.calls).toHaveLength(0);
    });

    it('answers 409 already_imported with the library lesson id', async () => {
      const d = await libraryDevice();
      const key = await uploaded(d.token);
      const created = await put(d.token, SHA, lessonBody(key));
      expect(created.status).toBe(201);
      const again = await uploadUrl(d.token);
      expect(again.status).toBe(409);
      expect(again.body).toMatchObject({ code: 'already_imported', videoId: created.body.videoId });
    });

    it('refuses a device without serves_library', async () => {
      const d = await libraryDevice(false);
      expect((await uploadUrl(d.token)).status).toBe(403);
    });
  });

  describe('PUT /{sha256} (T023)', () => {
    it('stores a ready library lesson: folder_import, audio, title, content, no quota; bad vocab dropped', async () => {
      const d = await libraryDevice();
      const libraryId = await libraryAccountIdForTest();
      const key = await uploaded(d.token, 4321);
      const result = sampleResult({
        title: null,
        vocabItems: [
          ...sampleResult().vocabItems,
          // does not match the words of its sentence: dropped by the re-check
          {
            segmentIdx: 1,
            type: 'word',
            text: 'evening',
            lemma: 'evening',
            wordFrom: 0,
            wordTo: 0,
            pos: 'NOUN',
            meaningEn: 'late day',
            meaningVi: 'buổi tối',
            cefr: 'A1',
          },
        ],
      });
      const res = await put(d.token, SHA, lessonBody(key, { title: ' Episode\u0007 12 ', result }));
      expect(res.status).toBe(201);
      expect(res.body).toEqual({ videoId: expect.any(String), created: true });

      const video = await prisma.video.findUniqueOrThrow({ where: { id: res.body.videoId } });
      expect(video).toMatchObject({
        userId: libraryId,
        origin: 'folder_import',
        source: 'audio',
        status: 'ready',
        title: 'Episode 12',
        sourceName: 'Episode 12 - Daily Routines.mp3',
        audioSha256: SHA,
        audioKey: key,
        audioBytes: BigInt(4321),
        durationS: 3.5,
        pipelineVersion: '1.0.0',
        youtubeId: null,
      });
      expect(await prisma.segment.count({ where: { videoId: video.id } })).toBe(2);
      expect(await prisma.videoWords.count({ where: { videoId: video.id } })).toBe(1);
      expect(await prisma.vocabItem.count({ where: { segment: { videoId: video.id } } })).toBe(1);
      expect(await prisma.job.count()).toBe(0);
      expect(await prisma.lessonQuotaUse.count()).toBe(0);
      expect(await prisma.video.count({ where: { userId: d.ownerId } })).toBe(0);
    });

    it('a repeated PUT answers 200 created:false and changes nothing (edits and attempts survive)', async () => {
      const d = await libraryDevice();
      const key = await uploaded(d.token);
      const first = await put(d.token, SHA, lessonBody(key));
      expect(first.status).toBe(201);
      const videoId = first.body.videoId as string;
      const segment = await prisma.segment.findFirstOrThrow({ where: { videoId, idx: 0 } });
      await prisma.segment.update({ where: { id: segment.id }, data: { editedText: 'Hello there world' } });
      const learner = await createUser('learner@example.com');
      const session = await prisma.practiceSession.create({ data: { id: uuidv7(), userId: learner.id, videoId } });
      await prisma.segmentAttempt.create({ data: { id: uuidv7(), sessionId: session.id, segmentId: segment.id } });

      const again = await put(
        d.token,
        SHA,
        lessonBody(key, { title: 'Another title', result: sampleResult({ segments: [sampleResult().segments[0]] }) }),
      );
      expect(again.status).toBe(200);
      expect(again.body).toEqual({ videoId, created: false });
      expect((await prisma.video.findUniqueOrThrow({ where: { id: videoId } })).title).toBe('Episode 12 - Daily Routines');
      expect(await prisma.segment.count({ where: { videoId } })).toBe(2);
      expect((await prisma.segment.findUniqueOrThrow({ where: { id: segment.id } })).editedText).toBe('Hello there world');
      expect(await prisma.segmentAttempt.count()).toBe(1);
      // the key belongs to the stored lesson: it is not deleted
      expect(store.objects.has(key)).toBe(true);
    });

    it('a PUT of content the library got another way keeps that lesson and removes the unused upload', async () => {
      const d = await libraryDevice();
      const libraryId = await libraryAccountIdForTest();
      // e.g. an approved suggestion: same content, its own random key
      const copyKey = `audio/${uuidv7()}.m4a`;
      store.put(copyKey, 1000);
      const lib = uuidv7();
      await prisma.video.create({
        data: { id: lib, userId: libraryId, source: 'audio', origin: 'suggestion', status: 'ready', audioSha256: SHA, audioKey: copyKey },
      });
      const key = importAudioKey(SHA);
      store.put(key, 1000);
      const again = await put(d.token, SHA, lessonBody(key));
      expect(again.body).toEqual({ videoId: lib, created: false });
      expect(store.objects.has(key)).toBe(false);
      expect(store.objects.has(copyKey)).toBe(true);
    });

    it('a key other than the one upload-url gives for this file → 422 before any store call', async () => {
      const d = await libraryDevice();
      const spare = `audio/${uuidv7()}.m4a`;
      store.put(spare, 1000);
      for (const key of [spare, importAudioKey(SHA2)]) {
        store.calls.length = 0;
        const res = await put(d.token, SHA, lessonBody(key));
        expect(res.status).toBe(422);
        expect(res.body.code).toBe('validation_error');
        expect(res.body.errors).toEqual([{ path: '/audioKey', message: 'must be the key from upload-url for this sha256' }]);
        expect(store.calls).toHaveLength(0);
      }
      expect(store.objects.has(spare)).toBe(true);
      expect(await prisma.video.count()).toBe(0);
    });

    it('two parallel PUTs of the same content store one row', async () => {
      const d = await libraryDevice();
      const k1 = await uploaded(d.token);
      const k2 = k1;
      const [a, b] = await Promise.all([put(d.token, SHA, lessonBody(k1)), put(d.token, SHA, lessonBody(k2))]);
      expect([a.status, b.status].sort()).toEqual([200, 201]);
      expect(a.body.videoId).toBe(b.body.videoId);
      expect(await prisma.video.count({ where: { audioSha256: SHA } })).toBe(1);
      // the winner's object stays
      expect(store.objects.has(k1)).toBe(true);
    });

    it('object missing → 422 audio_not_uploaded; key of another lesson → 422; nothing stored', async () => {
      const d = await libraryDevice();
      const missing = await put(d.token, SHA, lessonBody(importAudioKey(SHA)));
      expect(missing.status).toBe(422);
      expect(missing.body.code).toBe('audio_not_uploaded');

      // a key already used by another lesson (here a learner's) cannot be taken over
      const learner = await createUser('learner@example.com');
      const learnerKey = importAudioKey(SHA);
      store.put(learnerKey, 1000);
      await prisma.video.create({
        data: { id: uuidv7(), userId: learner.id, source: 'audio', status: 'ready', audioSha256: SHA2, audioKey: learnerKey },
      });
      const taken = await put(d.token, SHA, lessonBody(learnerKey));
      expect(taken.status).toBe(422);
      expect(taken.body.code).toBe('audio_not_uploaded');
      expect(store.objects.has(learnerKey)).toBe(true);
      expect(await prisma.video.count({ where: { audioSha256: SHA } })).toBe(0);
    });

    it('object too large → 422 audio_too_large and the object is deleted', async () => {
      const d = await libraryDevice();
      const key = importAudioKey(SHA);
      store.put(key, MAX_BYTES + 1);
      const res = await put(d.token, SHA, lessonBody(key));
      expect(res.status).toBe(422);
      expect(res.body.code).toBe('audio_too_large');
      expect(store.objects.has(key)).toBe(false);
      expect(await prisma.video.count()).toBe(0);
    });

    it('durationS over LIBRARY_MAX_DURATION_MIN → 422 audio_too_long', async () => {
      const d = await libraryDevice();
      const key = await uploaded(d.token);
      const long = sampleResult({ durationS: 90 * 60 + 1 });
      const res = await put(d.token, SHA, lessonBody(key, { result: long }));
      expect(res.status).toBe(422);
      expect(res.body.code).toBe('audio_too_long');
      expect(await prisma.video.count()).toBe(0);
    });

    it('invalid body or result → 422; a bad sha256 in the path → 422', async () => {
      const d = await libraryDevice();
      const key = await uploaded(d.token);
      const badResult = sampleResult({ segments: [{ ...sampleResult().segments[0], end: 99 }] });
      expect((await put(d.token, SHA, lessonBody(key, { result: badResult }))).status).toBe(422);
      expect((await put(d.token, SHA, lessonBody(key, { title: '\u0007\u0008' }))).status).toBe(422);
      expect((await put(d.token, SHA, { ...lessonBody(key), extra: 1 })).status).toBe(422);
      expect((await put(d.token, 'A'.repeat(64), lessonBody(key))).status).toBe(422);
      expect(await prisma.video.count()).toBe(0);
    });

    it('store down → 502 audio_store_unavailable', async () => {
      const d = await libraryDevice();
      const key = await uploaded(d.token);
      store.fail('head');
      const res = await put(d.token, SHA, lessonBody(key));
      expect(res.status).toBe(502);
      expect(res.body.code).toBe('audio_store_unavailable');
      expect(await prisma.video.count()).toBe(0);
    });

    it('refuses a device without serves_library (403) before anything else', async () => {
      const d = await libraryDevice(false);
      const res = await put(d.token, SHA, lessonBody(`audio/${uuidv7()}.m4a`));
      expect(res.status).toBe(403);
      expect(res.body.code).toBe('not_library_device');
      expect(store.calls).toHaveLength(0);
    });

    describe('category (fast 20261216-212457, changed by spec 006 R1)', () => {
      const categories = () => prisma.libraryCategory.findMany({ orderBy: { position: 'asc' } });
      const categoryOf = async (videoId: string) =>
        (await prisma.video.findUniqueOrThrow({ where: { id: videoId } })).categoryId;

      it('creates a new category once with createCategory, last in the list, with one audit row; both lessons have it', async () => {
        const d = await libraryDevice();
        await prisma.libraryCategory.create({ data: { id: uuidv7(), name: 'Travel', position: 4 } });
        const a = await put(d.token, SHA, lessonBody(await uploaded(d.token), { category: ' Business ', createCategory: true }));
        // the second lesson finds the category by name (letter case ignored), no create flag needed
        const b = await put(d.token, SHA2, lessonBody(await uploaded(d.token, 1000, SHA2), { category: 'business' }));
        expect([a.status, b.status]).toEqual([201, 201]);

        const list = await categories();
        expect(list.map((c) => [c.name, c.position])).toEqual([
          ['Travel', 4],
          ['Business', 5],
        ]);
        expect(await categoryOf(a.body.videoId)).toBe(list[1]!.id);
        expect(await categoryOf(b.body.videoId)).toBe(list[1]!.id);
        const audit = await prisma.auditEvent.findMany({ where: { kind: 'category_add' } });
        expect(audit).toHaveLength(1);
        expect(audit[0]).toMatchObject({
          adminId: null,
          detail: { actor: 'worker', deviceId: d.deviceId, categoryId: list[1]!.id, name: 'Business' },
        });
      });

      it('two parallel lessons with the same new category create it once', async () => {
        const d = await libraryDevice();
        const k1 = await uploaded(d.token);
        const k2 = await uploaded(d.token, 1000, SHA2);
        const [a, b] = await Promise.all([
          put(d.token, SHA, lessonBody(k1, { category: 'Business', createCategory: true })),
          put(d.token, SHA2, lessonBody(k2, { category: 'Business', createCategory: true })),
        ]);
        expect([a.status, b.status]).toEqual([201, 201]);
        expect(await categories()).toHaveLength(1);
        expect(await prisma.auditEvent.count({ where: { kind: 'category_add' } })).toBe(1);
      });

      it('an already imported lesson keeps its category and no category is created', async () => {
        const d = await libraryDevice();
        const key = await uploaded(d.token);
        const first = await put(d.token, SHA, lessonBody(key));
        expect(await categoryOf(first.body.videoId)).toBeNull();
        const again = await put(d.token, SHA, lessonBody(key, { category: 'Business', createCategory: true }));
        expect(again.body).toEqual({ videoId: first.body.videoId, created: false });
        expect(await categoryOf(first.body.videoId)).toBeNull();
        expect(await categories()).toHaveLength(0);
      });

      it('an empty or too long name → 422, a refused lesson creates no category', async () => {
        const d = await libraryDevice();
        const key = await uploaded(d.token);
        for (const category of ['', '   ', 'x'.repeat(61)]) {
          expect((await put(d.token, SHA, lessonBody(key, { category }))).status).toBe(422);
        }
        store.objects.delete(key);
        const missing = await put(d.token, SHA, lessonBody(key, { category: 'Business', createCategory: true }));
        expect(missing.body.code).toBe('audio_not_uploaded');
        expect(await categories()).toHaveLength(0);
      });

      it('stores the lesson in the category given by categoryId (spec 006 R1)', async () => {
        const d = await libraryDevice();
        const travel = uuidv7();
        await prisma.libraryCategory.create({ data: { id: travel, name: 'Travel', position: 1 } });
        const res = await put(d.token, SHA, lessonBody(await uploaded(d.token), { categoryId: travel }));
        expect(res.status).toBe(201);
        expect(await categoryOf(res.body.videoId)).toBe(travel);
      });

      it('an unknown categoryId → 404 category_not_found; nothing is stored', async () => {
        const d = await libraryDevice();
        const res = await put(d.token, SHA, lessonBody(await uploaded(d.token), { categoryId: uuidv7() }));
        expect(res.status).toBe(404);
        expect(res.body.code).toBe('category_not_found');
        expect(await prisma.video.count()).toBe(0);
      });

      it('an unknown name without createCategory → 404 category_not_found; no category is created', async () => {
        const d = await libraryDevice();
        await prisma.libraryCategory.create({ data: { id: uuidv7(), name: 'Business', position: 1 } });
        const res = await put(d.token, SHA, lessonBody(await uploaded(d.token), { category: 'Bussiness' }));
        expect(res.status).toBe(404);
        expect(res.body.code).toBe('category_not_found');
        expect(await categories()).toHaveLength(1);
        expect(await prisma.video.count()).toBe(0);
      });

      it('categoryId together with category → 422', async () => {
        const d = await libraryDevice();
        const travel = uuidv7();
        await prisma.libraryCategory.create({ data: { id: travel, name: 'Travel', position: 1 } });
        const res = await put(d.token, SHA, lessonBody(await uploaded(d.token), { categoryId: travel, category: 'Travel' }));
        expect(res.status).toBe(422);
      });
    });

    it('a learner token cannot call the ingest routes', async () => {
      const { accessToken } = await loginAs(app, 'learner@example.com');
      expect((await lookup(accessToken, [SHA])).status).toBe(401);
    });
  });
});
