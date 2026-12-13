import { createHash, randomBytes } from 'node:crypto';
import ingestSchemaJson from '@dictation/contracts/schemas/ingest.schema.json';
import type { INestApplication } from '@nestjs/common';
import Ajv2020 from 'ajv/dist/2020';
import addFormats from 'ajv-formats';
import request from 'supertest';
import { jobAudioKey } from '../../src/audio/audio-store';
import { FakeAudioStore } from './fake-audio-store';
import { createDeviceToken, createTestApp, disconnectTestPrisma, loginAs, testPrisma, truncateAll } from './setup';
import { sampleResult } from './sample-result';

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const ajv = new Ajv2020({ strict: false, allErrors: true });
addFormats(ajv);
const schemaOf = (name: keyof typeof ingestSchemaJson.$defs) =>
  ajv.compile({ $defs: ingestSchemaJson.$defs, $ref: `#/$defs/${name}` });

/**
 * Spec 002 T063 (US5): the `transcribe_audio` job of a learner upload, from the claim to the
 * ready lesson (spec 004 contracts/ingest-api-delta.md, data-model §3, research R10).
 */
describe('transcribe_audio jobs (spec 002 US5)', () => {
  let app: INestApplication;
  const store = new FakeAudioStore();
  const prisma = testPrisma();
  const http = () => request(app.getHttpServer());
  const ingest = (token: string, path: string, body?: unknown) =>
    http()
      .post(`/api/ingest${path}`)
      .set('Authorization', `Bearer ${token}`)
      .set('X-Ingest-Contract', '1')
      .send(body as object);
  const next = (token: string) => ingest(token, '/jobs/next', { types: ['transcribe', 'transcribe_audio'] });

  let learner: { userId: string; accessToken: string };
  let device: { deviceId: string; token: string };
  const file = Buffer.concat([Buffer.from('ID3\u0004\u0000\u0000\u0000\u0000\u0000\u0000', 'latin1'), randomBytes(4096)]);

  /** The learner uploads `file` as "Interview 3.mp3"; returns the lesson id and its upload key. */
  async function uploadLesson(): Promise<{ videoId: string; uploadKey: string }> {
    const res = await http()
      .post('/api/videos/audio')
      .set('Authorization', `Bearer ${learner.accessToken}`)
      .attach('file', file, { filename: 'Interview 3.mp3', contentType: 'audio/mpeg' });
    expect(res.status).toBe(201);
    const video = await prisma.video.findUniqueOrThrow({ where: { id: res.body.id } });
    return { videoId: video.id, uploadKey: video.uploadKey! };
  }

  /** Upload, claim, get a playback key and put the playback file into the fake store. */
  async function claimedWithPlayback() {
    const lesson = await uploadLesson();
    const claim = await next(device.token);
    expect(claim.status).toBe(200);
    const jobId = claim.body.jobId as string;
    const url = await ingest(device.token, `/jobs/${jobId}/audio-upload-url`);
    expect(url.status).toBe(200);
    store.put(url.body.key as string, 2048, 'audio/mp4');
    return { ...lesson, jobId, playbackKey: url.body.key as string };
  }

  beforeAll(async () => {
    app = await createTestApp({ LEARNER_AUDIO_MAX_DURATION_MIN: '20' }, { audioStore: store });
  });
  afterAll(async () => {
    await app.close();
    await disconnectTestPrisma();
  });
  beforeEach(async () => {
    await truncateAll();
    store.reset();
    learner = await loginAs(app);
    device = await createDeviceToken(learner.userId);
  });

  it('the envelope has audioUrl, sha256, title, config, limits (learner audio limit), levelEstimate and no account data', async () => {
    const { uploadKey } = await uploadLesson();
    const res = await next(device.token);
    expect(res.status).toBe(200);
    expect(res.body.type).toBe('transcribe_audio');
    expect(schemaOf('JobEnvelope')(res.body)).toBe(true);
    const payload = res.body.payload as Record<string, unknown>;
    expect(schemaOf('TranscribeAudioPayload')(payload)).toBe(true);
    expect(Object.keys(payload).sort()).toEqual(['audioUrl', 'config', 'levelEstimate', 'limits', 'sha256', 'title']);
    expect(payload).toMatchObject({
      sha256: createHash('sha256').update(file).digest('hex'),
      title: 'Interview 3',
      limits: { maxDurationS: 20 * 60 },
      levelEstimate: { enabled: true, runs: 1, maxWords: 6000 },
    });
    // a presigned GET of the original upload for 1 h
    expect(payload.audioUrl).toMatch(/^https:\/\/fake-audio-store\.test\/get\//);
    expect(store.calls).toContainEqual({ method: 'presignGet', key: uploadKey, ttlS: 3600 });
    // no account data besides the opaque object key inside the presigned URL (data-model §8)
    const { audioUrl: _url, ...rest } = payload;
    const text = JSON.stringify(rest);
    for (const secret of [learner.userId, device.deviceId, 'owner@example.com']) {
      expect(text).not.toContain(secret);
    }
    expect(JSON.stringify(payload)).not.toMatch(/email|userId|deviceId/i);
  });

  it('audio-upload-url: a presigned PUT for audio/{jobId}.m4a, only for the holding device', async () => {
    await uploadLesson();
    const { jobId } = (await next(device.token)).body as { jobId: string };

    const res = await ingest(device.token, `/jobs/${jobId}/audio-upload-url`);
    expect(res.status).toBe(200);
    expect(schemaOf('JobAudioUploadUrlResponse')(res.body)).toBe(true);
    expect(res.body.key).toMatch(new RegExp(`^audio/${UUID}\\.m4a$`));
    expect(res.body.key).toBe(`audio/${jobId}.m4a`);
    expect(res.body.expiresIn).toBe(900);
    expect(store.calls).toContainEqual({ method: 'presignPut', key: res.body.key, ttlS: 900 });
    // the same key each time (security review M2): at most one stored object per job
    const again = await ingest(device.token, `/jobs/${jobId}/audio-upload-url`);
    expect(again.status).toBe(200);
    expect(again.body.key).toBe(res.body.key);

    const otherOwnDevice = await createDeviceToken(learner.userId, 'Laptop');
    const notHeld = await ingest(otherOwnDevice.token, `/jobs/${jobId}/audio-upload-url`);
    expect(notHeld.status).toBe(409);
    expect(notHeld.body.code).toBe('job_not_held');

    const stranger = await loginAs(app, 'stranger@example.com');
    const strangerDevice = await createDeviceToken(stranger.userId);
    expect((await ingest(strangerDevice.token, `/jobs/${jobId}/audio-upload-url`)).status).toBe(404);
  });

  it('audio-upload-url refuses a YouTube job (409 not_audio_job)', async () => {
    const add = await http()
      .post('/api/videos')
      .set('Authorization', `Bearer ${learner.accessToken}`)
      .send({ url: 'https://youtu.be/aaaaaaaaaaa' });
    expect(add.status).toBe(201);
    const { jobId } = (await next(device.token)).body as { jobId: string };
    const res = await ingest(device.token, `/jobs/${jobId}/audio-upload-url`);
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('not_audio_job');
  });

  it('result: the playback file is checked with head, the original deleted, upload_key NULL, status ready', async () => {
    const { videoId, uploadKey, jobId, playbackKey } = await claimedWithPlayback();
    const res = await ingest(device.token, `/jobs/${jobId}/result`, sampleResult({ audioKey: playbackKey, title: 'from the worker' }));
    expect(res.status).toBe(204);

    expect(store.calls).toContainEqual({ method: 'head', key: playbackKey });
    expect(store.objects.has(uploadKey)).toBe(false);
    expect(store.objects.has(playbackKey)).toBe(true);
    const video = await prisma.video.findUniqueOrThrow({ where: { id: videoId } });
    expect(video).toMatchObject({
      status: 'ready',
      audioKey: playbackKey,
      audioBytes: BigInt(2048),
      uploadKey: null,
      title: 'Interview 3', // the file name stays the title (FR-020)
      durationS: 3.5,
    });
    expect((await prisma.job.findUniqueOrThrow({ where: { id: jobId } })).status).toBe('done');

    // the learner can practise it and play its audio
    const auth = `Bearer ${learner.accessToken}`;
    const lesson = await http().get(`/api/videos/${videoId}/lesson`).set('Authorization', auth);
    expect(lesson.status).toBe(200);
    expect(lesson.body.segments).toHaveLength(2);
    expect((await http().get(`/api/videos/${videoId}/audio`).set('Authorization', auth)).status).toBe(200);

    // a repeated call is a no-op
    expect((await ingest(device.token, `/jobs/${jobId}/result`, sampleResult({ audioKey: playbackKey }))).status).toBe(204);
  });

  it('result from a device that does not hold the job → 409 / 404 and no store call (security review L3)', async () => {
    const { videoId, jobId, playbackKey } = await claimedWithPlayback();
    store.calls.length = 0;

    const otherOwnDevice = await createDeviceToken(learner.userId, 'Laptop');
    const notHeld = await ingest(otherOwnDevice.token, `/jobs/${jobId}/result`, sampleResult({ audioKey: playbackKey }));
    expect(notHeld.status).toBe(409);
    expect(notHeld.body.code).toBe('job_not_held');

    const stranger = await loginAs(app, 'stranger@example.com');
    const strangerDevice = await createDeviceToken(stranger.userId);
    const unknown = await ingest(strangerDevice.token, `/jobs/${jobId}/result`, sampleResult({ audioKey: playbackKey }));
    expect(unknown.status).toBe(404);

    expect(store.calls).toEqual([]);
    expect((await prisma.job.findUniqueOrThrow({ where: { id: jobId } })).status).toBe('processing');
    expect((await prisma.video.findUniqueOrThrow({ where: { id: videoId } })).status).not.toBe('ready');
    expect(store.objects.has(playbackKey)).toBe(true);
  });

  it('result with a levelEstimate: the estimate is stored like a YouTube result; an invalid one is dropped', async () => {
    const estimate = {
      level: 'A1',
      confidence: 'low',
      reasons: ['Short sentences.'],
      hardWords: ['world'],
      metrics: { wpm: 120.5, meanWords: 2, unclearShare: 0.5, words: 4 },
      promptVersion: 'level-v1',
      model: 'local-test-model',
    };
    const first = await claimedWithPlayback();
    const ok = await ingest(device.token, `/jobs/${first.jobId}/result`, sampleResult({ audioKey: first.playbackKey, levelEstimate: estimate }));
    expect(ok.status).toBe(204);
    const stored = await prisma.video.findUniqueOrThrow({ where: { id: first.videoId } });
    expect(stored.status).toBe('ready');
    expect(stored.levelEstimate).toMatchObject({ level: 'A1', hardWords: ['world'] });

    await prisma.user.update({ where: { id: learner.userId }, data: { dailyLessonQuotaUnlimited: true } });
    await prisma.video.update({ where: { id: first.videoId }, data: { audioSha256: 'f'.repeat(64) } });
    const second = await claimedWithPlayback();
    const bad = { ...estimate, hardWords: ['not in the text'] };
    const res = await ingest(device.token, `/jobs/${second.jobId}/result`, sampleResult({ audioKey: second.playbackKey, levelEstimate: bad }));
    expect(res.status).toBe(204);
    const dropped = await prisma.video.findUniqueOrThrow({ where: { id: second.videoId } });
    expect(dropped).toMatchObject({ status: 'ready', levelEstimate: null });
  });

  it('result without audioKey, or with a key that was not uploaded → 422; the attempt counts, the original stays', async () => {
    const { videoId, uploadKey, jobId } = await claimedWithPlayback();
    const missing = await ingest(device.token, `/jobs/${jobId}/result`, sampleResult());
    expect(missing.status).toBe(422);
    let job = await prisma.job.findUniqueOrThrow({ where: { id: jobId } });
    expect(job.status).toBe('queued');
    expect(store.objects.has(uploadKey)).toBe(true);
    expect((await prisma.video.findUniqueOrThrow({ where: { id: videoId } })).uploadKey).toBe(uploadKey);

    await next(device.token);
    // the job's own key, but the playback file is not in the store
    await store.delete(jobAudioKey(jobId));
    const notUploaded = await ingest(device.token, `/jobs/${jobId}/result`, sampleResult({ audioKey: jobAudioKey(jobId) }));
    expect(notUploaded.status).toBe(422);
    expect(notUploaded.body.code).toBe('audio_not_uploaded');
    job = await prisma.job.findUniqueOrThrow({ where: { id: jobId } });
    expect(job.status).toBe('queued');
    expect((await prisma.video.findUniqueOrThrow({ where: { id: videoId } })).status).toBe('queued');
  });

  it('result with any key other than audio/{jobId}.m4a → 422 before any store call; the attempt counts', async () => {
    const { videoId, uploadKey, jobId } = await claimedWithPlayback();
    // an object that exists in the store but belongs to nothing of this job
    const other = 'audio/0b6f3c2e-8d1a-4c9b-9f3e-2a7d5c1e4b60.m4a';
    store.put(other, 2048, 'audio/mp4');
    for (const audioKey of [other, uploadKey, jobAudioKey(jobId).toUpperCase(), `${jobAudioKey(jobId)}x`]) {
      store.calls.length = 0;
      const res = await ingest(device.token, `/jobs/${jobId}/result`, sampleResult({ audioKey }));
      expect(res.status).toBe(422);
      expect(res.body.code).toBe('validation_error');
      expect(res.body.errors).toEqual([expect.objectContaining({ path: '/audioKey' })]);
      // a well-formed key of another object: refused by the exact-key check (the schema refuses the rest)
      if (audioKey === other) expect(res.body.errors[0].message).toBe('must be the key from audio-upload-url of this job');
      // no head of the given key and no delete except the original after the last failed attempt
      expect(store.calls.filter((c) => c.method === 'head' || (c.method === 'delete' && c.key !== uploadKey))).toEqual([]);
      const job = await prisma.job.findUniqueOrThrow({ where: { id: jobId } });
      expect(['queued', 'failed']).toContain(job.status);
      if (job.status === 'failed') break;
      expect((await next(device.token)).body.jobId).toBe(jobId);
    }
    expect((await prisma.job.findUniqueOrThrow({ where: { id: jobId } })).status).toBe('failed');
    expect(await prisma.video.findUniqueOrThrow({ where: { id: videoId } })).toMatchObject({ status: 'failed', audioKey: null });
    expect(store.objects.has(other)).toBe(true);
  });

  it.each(['too_long', 'not_audio', 'no_speech'])(
    'fail with %s → failed at once, the original deleted, upload_key NULL, quota use released',
    async (code) => {
      const { videoId, uploadKey } = await uploadLesson();
      const { jobId } = (await next(device.token)).body as { jobId: string };
      const res = await ingest(device.token, `/jobs/${jobId}/fail`, { error: `refused: ${code}`, retryable: true, code });
      expect(res.status).toBe(204);

      expect(await prisma.job.findUniqueOrThrow({ where: { id: jobId } })).toMatchObject({ status: 'failed', errorCode: code });
      expect(await prisma.video.findUniqueOrThrow({ where: { id: videoId } })).toMatchObject({
        status: 'failed',
        uploadKey: null,
        audioKey: null,
      });
      expect(store.objects.has(uploadKey)).toBe(false);
      const use = await prisma.lessonQuotaUse.findFirstOrThrow({ where: { userId: learner.userId, videoId } });
      expect(use.releasedAt).toBeInstanceOf(Date);

      // the failed lesson can be deleted by the learner (nothing left in the store)
      const del = await http().delete(`/api/videos/${videoId}`).set('Authorization', `Bearer ${learner.accessToken}`);
      expect(del.status).toBe(204);
    },
  );

  it('a retryable failure keeps the original and the quota use', async () => {
    const { videoId, uploadKey } = await uploadLesson();
    const { jobId } = (await next(device.token)).body as { jobId: string };
    await ingest(device.token, `/jobs/${jobId}/fail`, { error: 'network', retryable: true, code: 'download_failed' });
    expect((await prisma.job.findUniqueOrThrow({ where: { id: jobId } })).status).toBe('queued');
    expect((await prisma.video.findUniqueOrThrow({ where: { id: videoId } })).uploadKey).toBe(uploadKey);
    expect(store.objects.has(uploadKey)).toBe(true);
    const use = await prisma.lessonQuotaUse.findFirstOrThrow({ where: { userId: learner.userId, videoId } });
    expect(use.releasedAt).toBeNull();
  });
});
