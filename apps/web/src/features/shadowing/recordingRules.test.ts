import { beforeEach, describe, expect, it } from 'vitest';
import { memoryRecordingStore } from '../../test/memoryRecordingStore';
import { recoverRecording, removeRecordings, savePart } from './recordingRules';
import type { RecordingMeta } from './recordingStore';

/** Spec 008 FR-008, FR-009, FR-012 (data-model.md, rules). */
describe('recording rules', () => {
  let store: ReturnType<typeof memoryRecordingStore>;

  const take = (recordingId: string, over: Partial<RecordingMeta> = {}): RecordingMeta => ({
    userId: 'ann',
    videoId: 'v1',
    recordingId,
    status: 'recording',
    mimeType: 'audio/webm;codecs=opus',
    startS: 0,
    endS: 0,
    recordedMs: 0,
    marks: [],
    createdAt: `2026-12-25T10:00:0${recordingId.slice(-1)}Z`,
    ...over,
  });
  const patch = (recordedMs: number) => ({ endS: recordedMs / 1000, recordedMs, marks: [] });
  const part = (text = 'a') => new Blob([text]);
  async function saved(meta: RecordingMeta, parts = 1) {
    await store.create(meta);
    for (let seq = 0; seq < parts; seq++) await store.addPart(meta, seq, part(), patch((seq + 1) * 5000));
  }
  const ids = () => store.all().map((m) => `${m.userId}/${m.videoId}/${m.recordingId}:${m.status}`).sort();

  beforeEach(() => {
    store = memoryRecordingStore();
  });

  describe('recoverRecording', () => {
    it('turns a cut-off take with parts into a finished one (FR-009)', async () => {
      await saved(take('r1'), 2);
      expect(await recoverRecording(store, 'ann', 'v1')).toMatchObject({ recordingId: 'r1', status: 'done', recordedMs: 10_000 });
      expect(ids()).toEqual(['ann/v1/r1:done']);
    });

    it('removes a cut-off take without parts and keeps the older finished one', async () => {
      await saved(take('r1', { status: 'done' }));
      await store.create(take('r2'));
      expect(await recoverRecording(store, 'ann', 'v1')).toMatchObject({ recordingId: 'r1' });
      expect(ids()).toEqual(['ann/v1/r1:done']);
    });

    it('keeps only the newest finished take', async () => {
      await saved(take('r1', { status: 'done' }));
      await saved(take('r2', { status: 'done' }));
      expect(await recoverRecording(store, 'ann', 'v1')).toMatchObject({ recordingId: 'r2' });
      expect(ids()).toEqual(['ann/v1/r2:done']);
    });

    it('gives null when there is nothing', async () => {
      expect(await recoverRecording(store, 'ann', 'v1')).toBeNull();
    });
  });

  describe('savePart', () => {
    it('removes the older take only after the first part of the new one is saved (FR-008)', async () => {
      await saved(take('r1', { status: 'done' }));
      await store.create(take('r2'));
      expect(ids()).toHaveLength(2);
      expect(await savePart(store, take('r2'), 0, part(), patch(5000))).toBe('saved');
      expect(ids()).toEqual(['ann/v1/r2:recording']);
    });

    it('never touches another lesson or another account (FR-012)', async () => {
      await saved(take('r1', { status: 'done', userId: 'bob' }));
      await saved(take('r1', { status: 'done', videoId: 'v2' }));
      await store.create(take('r2'));
      await savePart(store, take('r2'), 0, part(), patch(5000));
      expect(ids()).toEqual(['ann/v1/r2:recording', 'ann/v2/r1:done', 'bob/v1/r1:done']);
      expect(await recoverRecording(store, 'bob', 'v1')).toMatchObject({ userId: 'bob', recordingId: 'r1' });
      await removeRecordings(store, 'ann', 'v1');
      expect(ids()).toEqual(['ann/v2/r1:done', 'bob/v1/r1:done']);
    });

    it('finishes the take and keeps its parts when the storage is full', async () => {
      await saved(take('r1'));
      store.full = true;
      expect(await savePart(store, take('r1'), 1, part(), patch(10_000))).toBe('full');
      expect(ids()).toEqual(['ann/v1/r1:done']);
      expect(await store.parts(take('r1'))).toHaveLength(1);
    });

    it('drops a new take that cannot save its first part and keeps the old one', async () => {
      await saved(take('r1', { status: 'done' }));
      await store.create(take('r2'));
      store.full = true;
      expect(await savePart(store, take('r2'), 0, part(), patch(5000))).toBe('full');
      expect(ids()).toEqual(['ann/v1/r1:done']);
    });

    it('passes other errors on', async () => {
      await expect(savePart(store, take('gone'), 1, part(), patch(1))).rejects.toThrow('no such recording');
    });
  });
});
