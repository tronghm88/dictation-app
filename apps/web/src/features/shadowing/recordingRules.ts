// Spec 008 (data-model.md, rules): one finished recording per account and lesson, cut-off takes are
// kept, and a full device never costs a part that is already saved.
import type { PartPatch, RecordingMeta, RecordingStore } from './recordingStore';

const isFull = (err: unknown) => (err as { name?: unknown } | null)?.name === 'QuotaExceededError';

async function removeOthers(store: RecordingStore, keep: RecordingMeta): Promise<void> {
  for (const other of await store.find(keep.userId, keep.videoId)) {
    if (other.recordingId !== keep.recordingId) await store.remove(other);
  }
}

/**
 * The saved recording of the lesson, after tidying up: a take that was cut off (tab closed, crash)
 * is finished when it has a part and removed when it has none, and only the newest one stays.
 * Call it only while no tab is recording: a running take looks like a cut-off one.
 */
export async function recoverRecording(
  store: RecordingStore,
  userId: string,
  videoId: string,
): Promise<RecordingMeta | null> {
  const kept: RecordingMeta[] = [];
  for (const meta of await store.find(userId, videoId)) {
    if (meta.status === 'done') kept.push(meta);
    else if ((await store.parts(meta)).length === 0) await store.remove(meta);
    else {
      await store.finish(meta);
      kept.push({ ...meta, status: 'done' });
    }
  }
  const newest = kept.sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
  if (!newest) return null;
  await removeOthers(store, newest);
  return newest;
}

/**
 * Saves one part. The first saved part of a take replaces the older recording, not before, so that
 * a take that never records costs nothing. `'full'`: the device has no room and the take ended.
 */
export async function savePart(
  store: RecordingStore,
  meta: RecordingMeta,
  seq: number,
  blob: Blob,
  patch: PartPatch,
): Promise<'saved' | 'full'> {
  try {
    await store.addPart(meta, seq, blob, patch);
  } catch (err) {
    if (!isFull(err)) throw err;
    if (seq === 0) await store.remove(meta);
    else await store.finish(meta);
    return 'full';
  }
  if (seq === 0) await removeOthers(store, meta);
  return 'saved';
}

/** Removes every take of a lesson, for example after the lesson was deleted. */
export async function removeRecordings(store: RecordingStore, userId: string, videoId: string): Promise<void> {
  for (const meta of await store.find(userId, videoId)) await store.remove(meta);
}
