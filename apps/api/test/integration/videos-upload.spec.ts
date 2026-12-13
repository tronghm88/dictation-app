import { createHash, randomBytes } from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Readable } from 'node:stream';
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { expectMatchesContract } from '../contract/openapi-validator';
import { FakeAudioStore } from './fake-audio-store';
import { createTestApp, disconnectTestPrisma, loginAs, testPrisma, truncateAll } from './setup';

const MIB = 1024 * 1024;
const BOUNDARY = 'test-boundary-7d1f';
const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';

/** A small "MP3": an ID3 header and random bytes (only the first bytes are checked by the api). */
function mp3(size = 4096): Buffer {
  return Buffer.concat([Buffer.from('ID3\u0004\u0000\u0000\u0000\u0000\u0000\u0000', 'latin1'), randomBytes(size)]);
}

const sha256 = (b: Buffer): string => createHash('sha256').update(b).digest('hex');

function partHead(fileName = 'talk.mp3'): Buffer {
  return Buffer.from(
    `--${BOUNDARY}\r\nContent-Disposition: form-data; name="file"; filename="${fileName}"\r\n` +
      'Content-Type: audio/mpeg\r\n\r\n',
  );
}
const PART_TAIL = Buffer.from(`\r\n--${BOUNDARY}--\r\n`);

/**
 * Spec 002 T062 (US5): `POST /api/videos/audio` with the fake store. Every refusal leaves no
 * object, no lesson and no quota use (FR-019, SC-009).
 */
describe('POST /api/videos/audio (spec 002 US5)', () => {
  let app: INestApplication;
  let appNoStore: INestApplication;
  let port: number;
  const store = new FakeAudioStore();
  const prisma = testPrisma();
  let me: { userId: string; accessToken: string };
  const auth = () => `Bearer ${me.accessToken}`;
  const upload = (a: INestApplication = app) => request(a.getHttpServer()).post('/api/videos/audio').set('Authorization', auth());

  /**
   * A raw request whose body is written by the test, to send a part of a body, stop, or stream
   * a large file with back-pressure. `response` settles when the api answers (or the socket is
   * closed without an answer).
   */
  function rawUpload(contentLength: number | null, token = me.accessToken, toPort = port) {
    const req = http.request({
      host: '127.0.0.1',
      port: toPort,
      method: 'POST',
      path: '/api/videos/audio',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': `multipart/form-data; boundary=${BOUNDARY}`,
        // null: a chunked body, without Content-Length
        ...(contentLength === null ? {} : { 'Content-Length': String(contentLength) }),
      },
    });
    const response = new Promise<{
      status: number;
      body: Record<string, unknown>;
      headers: http.IncomingHttpHeaders;
    } | null>((resolve) => {
      req.on('response', (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          resolve({
            status: res.statusCode ?? 0,
            body: text ? (JSON.parse(text) as Record<string, unknown>) : {},
            headers: res.headers,
          });
        });
      });
      req.on('error', () => resolve(null));
    });
    return { req, response };
  }

  async function nothingLeft(): Promise<void> {
    expect(store.objects.size).toBe(0);
    expect(await prisma.video.count({ where: { userId: me.userId } })).toBe(0);
    expect(await prisma.job.count({ where: { userId: me.userId } })).toBe(0);
    expect(await prisma.lessonQuotaUse.count({ where: { userId: me.userId } })).toBe(0);
  }

  async function until(check: () => boolean | Promise<boolean>, timeoutMs = 5000): Promise<void> {
    const start = Date.now();
    while (!(await check())) {
      if (Date.now() - start > timeoutMs) throw new Error('condition not met in time');
      await new Promise((r) => setTimeout(r, 10));
    }
  }

  beforeAll(async () => {
    // two uploads at a time in total (security review M1); the default is 4
    app = await createTestApp({ LEARNER_UPLOAD_MAX_CONCURRENT: '2' }, { audioStore: store });
    await app.listen(0, '127.0.0.1');
    port = (app.getHttpServer().address() as AddressInfo).port;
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
    me = await loginAs(app);
  });

  it('valid MP3 → 201 Video queued, source audio; one transcribe_audio job, one quota use, upload_key set', async () => {
    const file = mp3();
    const res = await upload().attach('file', file, { filename: 'talk.mp3', contentType: 'audio/mpeg' });
    expect(res.status).toBe(201);
    expectMatchesContract(res, 'POST', '/videos/audio');
    expect(res.body).toMatchObject({
      source: 'audio',
      status: 'queued',
      youtubeId: null,
      title: 'talk',
      origin: 'mine',
      cancellable: true,
      progress: { stage: 'waiting', queuePosition: 1 },
    });

    const video = await prisma.video.findUniqueOrThrow({ where: { id: res.body.id } });
    expect(video).toMatchObject({
      userId: me.userId,
      source: 'audio',
      status: 'queued',
      audioSha256: sha256(file),
      audioKey: null,
      sourceName: 'talk.mp3',
      origin: 'learner',
    });
    expect(video.uploadKey).toMatch(new RegExp(`^uploads/${UUID}$`)); // no account data (security review L1)
    const stored = store.objects.get(video.uploadKey!);
    expect(stored?.body.equals(file)).toBe(true);
    expect(stored?.contentType).toBe('audio/mpeg');
    expect(store.objects.size).toBe(1);

    const jobs = await prisma.job.findMany({ where: { userId: me.userId } });
    expect(jobs).toEqual([expect.objectContaining({ type: 'transcribe_audio', refId: video.id, status: 'queued' })]);
    const uses = await prisma.lessonQuotaUse.findMany({ where: { userId: me.userId } });
    expect(uses).toEqual([expect.objectContaining({ videoId: video.id, releasedAt: null })]);
  });

  it('keeps a Vietnamese file name as the title (FR-020)', async () => {
    const res = await upload().attach('file', mp3(), { filename: 'Bài nghe số 1.mp3', contentType: 'audio/mpeg' });
    expect(res.status).toBe(201);
    expect(res.body.title).toBe('Bài nghe số 1');
  });

  it('quota used → 409 quota_reached before the body is read; nothing stored', async () => {
    const yt = await request(app.getHttpServer())
      .post('/api/videos')
      .set('Authorization', auth())
      .send({ url: 'https://youtu.be/aaaaaaaaaaa' });
    expect(yt.status).toBe(201);

    // only the start of a 10 MB body is sent: the answer must come without the rest
    const head = partHead();
    const { req, response } = rawUpload(10 * MIB);
    req.write(head);
    req.write(mp3(100));
    const res = await response;
    req.destroy();
    expect(res).toMatchObject({ status: 409, body: { code: 'quota_reached', quota: 1 } });
    expect(typeof res!.body.resetsAt).toBe('string');
    expect(store.calls.filter((c) => c.method === 'uploadStream')).toEqual([]);
    expect(await prisma.video.count({ where: { userId: me.userId, source: 'audio' } })).toBe(0);
    expect(await prisma.lessonQuotaUse.count({ where: { userId: me.userId } })).toBe(1);
  });

  it('Content-Length over LEARNER_AUDIO_MAX_MB → 413 file_too_large before the body is read', async () => {
    const { req, response } = rawUpload(52 * MIB);
    req.write(partHead());
    const res = await response;
    req.destroy();
    expect(res).toMatchObject({ status: 413, body: { code: 'file_too_large' } });
    expect(store.calls).toEqual([]);
    await nothingLeft();
  });

  it('a renamed PDF → 422 not_audio; nothing reaches the store', async () => {
    const pdf = Buffer.concat([Buffer.from('%PDF-1.7\n%âãÏÓ\n1 0 obj\n'), randomBytes(2000)]);
    const res = await upload().attach('file', pdf, { filename: 'song.mp3', contentType: 'audio/mpeg' });
    expect(res.status).toBe(422);
    expect(res.body.code).toBe('not_audio');
    expect(store.calls.filter((c) => c.method === 'uploadStream')).toEqual([]);
    await nothingLeft();
  });

  it('a file shorter than the magic bytes → 422 not_audio', async () => {
    const res = await upload().attach('file', Buffer.from('ID3'), { filename: 'tiny.mp3', contentType: 'audio/mpeg' });
    expect(res.status).toBe(422);
    expect(res.body.code).toBe('not_audio');
    await nothingLeft();
  });

  it('two file parts → 422 one_file_only; the stored first file is deleted', async () => {
    const res = await upload()
      .attach('file', mp3(), { filename: 'a.mp3', contentType: 'audio/mpeg' })
      .attach('file', mp3(), { filename: 'b.mp3', contentType: 'audio/mpeg' });
    expect(res.status).toBe(422);
    expect(res.body.code).toBe('one_file_only');
    await nothingLeft();
  });

  it('no part named "file" → 422 validation_error', async () => {
    const res = await upload().attach('audio', mp3(), { filename: 'a.mp3', contentType: 'audio/mpeg' });
    expect(res.status).toBe(422);
    expect(res.body.code).toBe('validation_error');
    const json = await upload().send({ file: 'x' });
    expect(json.status).toBe(422);
    await nothingLeft();
  });

  describe('extra parts and chunked bodies (security review L5)', () => {
    let small: INestApplication;
    let smallPort: number;
    beforeAll(async () => {
      // 1 MB files: the whole request may be 1 MB + 1 MB of multipart allowance
      small = await createTestApp({ LEARNER_AUDIO_MAX_MB: '1' }, { audioStore: store });
      await small.listen(0, '127.0.0.1');
      smallPort = (small.getHttpServer().address() as AddressInfo).port;
    });
    afterAll(async () => {
      await small.close();
    });

    /** A body that is not ended: the answer must come before the client stops sending. */
    async function openBody(...parts: Buffer[]) {
      const { req, response } = rawUpload(null, me.accessToken, smallPort);
      for (const part of parts) req.write(part);
      const res = await response;
      req.destroy();
      return res;
    }

    it('a chunked body over the file limit + 1 MB → 413 file_too_large, even when the rest is a field part', async () => {
      const field = Buffer.from(`\r\n--${BOUNDARY}\r\nContent-Disposition: form-data; name="note"\r\n\r\n`);
      const { req, response } = rawUpload(null, me.accessToken, smallPort);
      req.write(partHead());
      req.write(mp3(100 * 1024));
      req.write(field);
      // a field part is cut at its size limit and was drained without limit before; the body
      // is not ended, so only the byte count can answer
      req.write(randomBytes(2 * MIB));
      const res = await response;
      req.destroy();
      expect(res).toMatchObject({ status: 413, body: { code: 'file_too_large' } });
      await until(() => store.calls.some((c) => c.method === 'delete'));
      await nothingLeft();
    });

    it('a second file part → 422 one_file_only at once, before the body ends', async () => {
      const second = Buffer.from(
        `\r\n--${BOUNDARY}\r\nContent-Disposition: form-data; name="file"; filename="b.mp3"\r\n` +
          'Content-Type: audio/mpeg\r\n\r\n',
      );
      const res = await openBody(partHead(), mp3(), second, mp3());
      expect(res).toMatchObject({ status: 422, body: { code: 'one_file_only' } });
      await until(() => store.calls.some((c) => c.method === 'delete'));
      await nothingLeft();
    });

    it('a file under another name → 422 validation_error at once', async () => {
      const head = Buffer.from(
        `--${BOUNDARY}\r\nContent-Disposition: form-data; name="audio"; filename="a.mp3"\r\n` +
          'Content-Type: audio/mpeg\r\n\r\n',
      );
      const res = await openBody(head, mp3());
      expect(res).toMatchObject({ status: 422, body: { code: 'validation_error' } });
      await nothingLeft();
    });
  });

  it('same content as an own lesson → 409 duplicate_audio with videoId; the new object is deleted; no quota use', async () => {
    await prisma.user.update({ where: { id: me.userId }, data: { dailyLessonQuota: 5 } });
    const file = mp3();
    const first = await upload().attach('file', file, { filename: 'one.mp3', contentType: 'audio/mpeg' });
    expect(first.status).toBe(201);
    const firstKey = (await prisma.video.findUniqueOrThrow({ where: { id: first.body.id } })).uploadKey!;

    const again = await upload().attach('file', file, { filename: 'renamed.mp3', contentType: 'audio/mpeg' });
    expect(again.status).toBe(409);
    expectMatchesContract(again, 'POST', '/videos/audio');
    expect(again.body).toMatchObject({ code: 'duplicate_audio', videoId: first.body.id });
    expect([...store.objects.keys()]).toEqual([firstKey]);
    expect(await prisma.video.count({ where: { userId: me.userId } })).toBe(1);
    expect(await prisma.lessonQuotaUse.count({ where: { userId: me.userId } })).toBe(1);
  });

  it('the client aborts mid-stream → no object, no row, no quota use (SC-009)', async () => {
    const { req } = rawUpload(5 * MIB);
    req.write(partHead());
    req.write(mp3(256 * 1024));
    await until(() => store.calls.some((c) => c.method === 'uploadStream'));
    req.destroy();
    await until(() => store.calls.some((c) => c.method === 'delete'));
    await nothingLeft();
    // the learner can upload again
    const again = await upload().attach('file', mp3(), { filename: 'again.mp3', contentType: 'audio/mpeg' });
    expect(again.status).toBe(201);
  });

  it('one upload per learner (409 upload_in_progress) and LEARNER_UPLOAD_MAX_CONCURRENT in total (503 upload_busy), before the body is read; slots are given back', async () => {
    const other = await loginAs(app, 'other@example.com');
    const third = await loginAs(app, 'third@example.com');
    const uploads = () => store.calls.filter((c) => c.method === 'uploadStream').length;

    /** An upload whose body stops after the first bytes, so it stays in progress. */
    async function hold(token: string) {
      const before = uploads();
      const held = rawUpload(5 * MIB, token);
      held.req.write(partHead());
      held.req.write(mp3(64 * 1024));
      await until(() => uploads() > before);
      return held;
    }
    /** Sends only the start of a body: the answer must come without the rest. */
    async function refused(token: string) {
      const { req, response } = rawUpload(5 * MIB, token);
      req.write(partHead());
      const res = await response;
      req.destroy();
      return res;
    }

    const mine = await hold(me.accessToken);
    const again = await refused(me.accessToken);
    expect(again).toMatchObject({ status: 409, body: { code: 'upload_in_progress' } });

    const others = await hold(other.accessToken);
    const busy = await refused(third.accessToken);
    expect(busy).toMatchObject({ status: 503, body: { code: 'upload_busy' } });
    expect(busy!.headers['retry-after']).toBe('60');
    expect(uploads()).toBe(2); // the refused uploads never reached the store

    // an aborted upload gives its slot back
    mine.req.destroy();
    others.req.destroy();
    await until(() => store.calls.filter((c) => c.method === 'delete').length >= 2);
    const ok = await upload().attach('file', mp3(), { filename: 'next.mp3', contentType: 'audio/mpeg' });
    expect(ok.status).toBe(201);
    // so do a finished and a refused upload: two more uploads in a row still get a slot
    await prisma.user.update({ where: { id: me.userId }, data: { dailyLessonQuotaUnlimited: true } });
    const pdf = await upload().attach('file', Buffer.from('%PDF-1.7 not audio'), { filename: 'x.mp3' });
    expect(pdf.body.code).toBe('not_audio');
    const thirdOk = await upload(app)
      .set('Authorization', `Bearer ${third.accessToken}`)
      .attach('file', mp3(), { filename: 'third.mp3', contentType: 'audio/mpeg' });
    expect(thirdOk.status).toBe(201);
  });

  it('store full → 503 upload_unavailable; no row, no quota use', async () => {
    store.fail('uploadStream', 'full');
    const res = await upload().attach('file', mp3(), { filename: 'a.mp3', contentType: 'audio/mpeg' });
    expect(res.status).toBe(503);
    expect(res.body.code).toBe('upload_unavailable');
    store.clearFailures();
    await nothingLeft();
  });

  it('store not configured → 503 audio_store_not_configured; needs a learner token', async () => {
    const res = await upload(appNoStore).attach('file', mp3(), { filename: 'a.mp3', contentType: 'audio/mpeg' });
    expect(res.status).toBe(503);
    expect(res.body.code).toBe('audio_store_not_configured');
    const anonymous = await request(app.getHttpServer())
      .post('/api/videos/audio')
      .attach('file', mp3(), { filename: 'a.mp3', contentType: 'audio/mpeg' });
    expect(anonymous.status).toBe(401);
    await nothingLeft();
  });

  /**
   * spec 004 research R10: the api must not hold the file in memory. A 50 MB file is streamed to
   * a store that reads it chunk by chunk (and keeps nothing, slower than the client). Measured
   * while it runs: the bytes sent by the client but not yet read by the store (everything the
   * api, busboy and the sockets hold), and the live memory of the process (heap + array
   * buffers after a forced GC, so garbage of passed chunks is not counted).
   */
  it('streams a 50 MB upload without buffering it in memory', async () => {
    const original = store.uploadStream.bind(store);
    let seen = 0;
    let sent = 0;
    let inFlightPeak = 0;
    setFlagsFromString('--expose_gc');
    const gc = runInNewContext('gc') as () => void;
    store.uploadStream = async (key: string, body: Readable) => {
      for await (const chunk of body) {
        seen += (chunk as Buffer).length;
        inFlightPeak = Math.max(inFlightPeak, sent - seen);
        await new Promise((r) => setImmediate(r)); // a store that is slower than the client
      }
      store.put(key, 16, 'audio/mpeg');
      return { bytes: seen };
    };
    try {
      // warm-up: the first upload loads code and opens connections; only the second is measured
      await prisma.user.update({ where: { id: me.userId }, data: { dailyLessonQuotaUnlimited: true } });
      expect((await upload().attach('file', mp3(), { filename: 'warm.mp3', contentType: 'audio/mpeg' })).status).toBe(201);
      seen = 0;
      const fileBytes = 50 * MIB - 64 * 1024;
      const head = partHead('long.mp3');
      const { req, response } = rawUpload(head.length + fileBytes + PART_TAIL.length);
      const hash = createHash('sha256');

      const used = () => {
        gc();
        const m = process.memoryUsage();
        return m.heapUsed + m.arrayBuffers;
      };
      const before = used();
      const rssBefore = process.memoryUsage().rss;
      let peak = before;
      let rssPeak = rssBefore;
      const sampler = setInterval(() => {
        peak = Math.max(peak, used());
        rssPeak = Math.max(rssPeak, process.memoryUsage().rss);
      }, 100);

      const write = (b: Buffer) => (req.write(b) ? Promise.resolve() : new Promise<void>((r) => req.once('drain', r)));
      await write(head);
      const chunk = randomBytes(64 * 1024);
      const first = Buffer.concat([Buffer.from('ID3\u0004\u0000', 'latin1'), chunk.subarray(5)]);
      for (let offset = 0; offset < fileBytes; offset += chunk.length) {
        const piece = offset === 0 ? first : chunk;
        hash.update(piece);
        sent += piece.length;
        await write(piece);
      }
      req.end(PART_TAIL);
      const res = await response;
      clearInterval(sampler);

      expect(res?.status).toBe(201);
      expect(seen).toBe(fileBytes);
      const video = await prisma.video.findUniqueOrThrow({ where: { id: res!.body.id as string } });
      expect(video.audioSha256).toBe(hash.digest('hex'));
      const growthMb = (peak - before) / MIB;
      const rssGrowthMb = (rssPeak - rssBefore) / MIB;
      const inFlightMb = inFlightPeak / MIB;
      // Reported numbers (T067): printed once so they can be recorded.
      console.info(
        `50 MB upload: live heap+arrayBuffers growth ${growthMb.toFixed(1)} MB, rss growth ${rssGrowthMb.toFixed(1)} MB, ` +
          `max bytes in flight ${inFlightMb.toFixed(1)} MB`,
      );
      expect(inFlightMb).toBeLessThan(8);
      // a buffered file would add at least 50 MB of live memory
      expect(growthMb).toBeLessThan(25);
    } finally {
      store.uploadStream = original;
    }
  }, 60_000);
});
