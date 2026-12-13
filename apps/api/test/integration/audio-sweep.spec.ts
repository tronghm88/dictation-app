import type { INestApplication } from '@nestjs/common';
import type { JobStatus, VideoStatus } from '@prisma/client';
import { uuidv7 } from 'uuidv7';
import { AudioSweeper } from '../../src/audio/audio-sweeper';
import { AudioStoreUnavailable, jobAudioKey } from '../../src/audio/audio-store';
import { FakeAudioStore } from './fake-audio-store';
import { createUser, createTestApp, disconnectTestPrisma, libraryAccountIdForTest, testPrisma, truncateAll } from './setup';

/**
 * Orphan sweep of the audio store (security review follow-up): only old objects under `audio/`
 * and `uploads/` that no `videos` row and no queued/processing job references are deleted.
 */
describe('audio store orphan sweep', () => {
  const store = new FakeAudioStore();
  const prisma = testPrisma();
  let userId: string;
  let n = 0;

  const sha = () => (++n).toString(16).padStart(64, '0');

  async function video(data: {
    status: VideoStatus;
    audioKey?: string;
    uploadKey?: string;
    userId?: string;
    removedAt?: Date;
  }): Promise<string> {
    const id = uuidv7();
    await prisma.video.create({
      data: {
        id,
        userId: data.userId ?? userId,
        source: 'audio',
        audioSha256: sha(),
        status: data.status,
        audioKey: data.audioKey ?? null,
        uploadKey: data.uploadKey ?? null,
        removedAt: data.removedAt ?? null,
      },
    });
    return id;
  }

  async function job(status: JobStatus): Promise<string> {
    const refId = await video({ status: 'failed' });
    const id = uuidv7();
    await prisma.job.create({ data: { id, userId, type: 'transcribe_audio', refId, status } });
    return id;
  }

  /** Puts an object 25 h old (past the default 24 h grace). */
  function old(key: string): string {
    store.put(key, 16);
    store.age(key, 25);
    return key;
  }

  async function withApp<T>(env: Record<string, string>, run: (sweeper: AudioSweeper) => Promise<T>): Promise<T> {
    const app: INestApplication = await createTestApp(env, { audioStore: store });
    try {
      return await run(app.get(AudioSweeper));
    } finally {
      await app.close();
    }
  }

  afterAll(async () => {
    await disconnectTestPrisma();
  });
  beforeEach(async () => {
    await truncateAll();
    store.reset();
    userId = (await createUser()).id;
  });

  it('deletes only old unreferenced objects under audio/ and uploads/', async () => {
    const libraryId = await libraryAccountIdForTest();
    const ready = old(`audio/${uuidv7()}.m4a`);
    await video({ status: 'ready', audioKey: ready });
    const removedLibrary = old(`audio/${uuidv7()}.m4a`);
    await video({ status: 'ready', audioKey: removedLibrary, userId: libraryId, removedAt: new Date() });
    const pendingUpload = old(`uploads/${uuidv7()}`);
    await video({ status: 'queued', uploadKey: pendingUpload });
    const legacyUpload = old(`uploads/${userId}/${uuidv7()}`);
    await video({ status: 'processing', uploadKey: legacyUpload });
    const queuedJob = old(jobAudioKey(await job('queued')));
    const processingJob = old(jobAudioKey(await job('processing')));

    const failedJob = old(jobAudioKey(await job('failed')));
    const doneJobLessonGone = old(jobAudioKey(await job('done')));
    const unclaimedUpload = old(`uploads/${uuidv7()}`);
    const abortedImport = old(`audio/${uuidv7()}.m4a`);
    const fresh = `uploads/${uuidv7()}`;
    store.put(fresh, 16); // in flight: younger than the grace period
    const otherPrefix = old('spike/check.txt');

    const result = await withApp({}, (s) => s.sweep());

    expect(result).toEqual({
      scanned: 11,
      orphans: 4,
      deleted: 4,
      byPrefix: { 'audio/': 3, 'uploads/': 1 },
      dryRun: false,
      limitReached: false,
    });
    const left = [...store.objects.keys()];
    for (const key of [ready, removedLibrary, pendingUpload, legacyUpload, queuedJob, processingJob, fresh, otherPrefix]) {
      expect(left).toContain(key);
    }
    for (const key of [failedJob, doneJobLessonGone, unclaimedUpload, abortedImport]) {
      expect(left).not.toContain(key);
    }
  });

  it('dry run deletes nothing; the limit stops the run; paging reaches every key', async () => {
    store.pageSize = 2;
    const keys = [0, 1, 2, 3, 4].map(() => old(`audio/${uuidv7()}.m4a`));

    const dry = await withApp({ AUDIO_SWEEP_DRY_RUN: 'true' }, (s) => s.sweep());
    expect(dry).toMatchObject({ orphans: 5, deleted: 0, dryRun: true, limitReached: false });
    expect(store.objects.size).toBe(5);
    expect(store.calls.filter((c) => c.method === 'delete')).toHaveLength(0);

    const limited = await withApp({ AUDIO_SWEEP_MAX_DELETES: '3' }, (s) => s.sweep());
    expect(limited).toMatchObject({ orphans: 3, deleted: 3, limitReached: true });
    expect(store.objects.size).toBe(2);

    const rest = await withApp({}, (s) => s.sweep());
    expect(rest).toMatchObject({ deleted: 2, limitReached: false });
    for (const key of keys) expect(store.objects.has(key)).toBe(false);
  });

  it('respects AUDIO_SWEEP_GRACE_H', async () => {
    const key = old(`uploads/${uuidv7()}`); // 25 h old
    expect(await withApp({ AUDIO_SWEEP_GRACE_H: '48' }, (s) => s.sweep())).toMatchObject({ deleted: 0 });
    expect(store.objects.has(key)).toBe(true);
  });

  it('a store error stops the run; the next run works', async () => {
    old(`uploads/${uuidv7()}`);
    old(`uploads/${uuidv7()}`);
    store.fail('delete');
    await withApp({}, async (s) => {
      await expect(s.sweep()).rejects.toBeInstanceOf(AudioStoreUnavailable);
      expect(store.calls.filter((c) => c.method === 'delete')).toHaveLength(1);
      store.clearFailures();
      expect(await s.sweep()).toMatchObject({ deleted: 2 });
    });
    expect(store.objects.size).toBe(0);
  });
});
