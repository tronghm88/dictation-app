import type { RecordingKey, RecordingMeta, RecordingStore } from '../features/shadowing/recordingStore';

const id = (k: RecordingKey) => `${k.userId}|${k.videoId}|${k.recordingId}`;

/** A `RecordingStore` in memory. Set `full` to make the next writes of parts fail like a full disk. */
export function memoryRecordingStore() {
  const metas = new Map<string, RecordingMeta>();
  const blobs = new Map<string, Map<number, Blob>>();
  const store = {
    full: false as boolean,
    all: () => [...metas.values()],
    find: async (userId: string, videoId: string) =>
      [...metas.values()].filter((m) => m.userId === userId && m.videoId === videoId).map((m) => ({ ...m })),
    create: async (meta: RecordingMeta) => {
      metas.set(id(meta), { ...meta });
    },
    addPart: async (key, seq, blob, patch) => {
      if (store.full) throw new DOMException('full', 'QuotaExceededError');
      const meta = metas.get(id(key));
      if (!meta) throw new Error('no such recording');
      metas.set(id(key), { ...meta, ...patch });
      blobs.set(id(key), (blobs.get(id(key)) ?? new Map<number, Blob>()).set(seq, blob));
    },
    finish: async (key) => {
      const meta = metas.get(id(key));
      if (meta) metas.set(id(key), { ...meta, status: 'done' });
    },
    parts: async (key) =>
      [...(blobs.get(id(key)) ?? new Map<number, Blob>())].sort(([a], [b]) => a - b).map(([, blob]) => blob),
    remove: async (key) => {
      metas.delete(id(key));
      blobs.delete(id(key));
    },
  } satisfies RecordingStore & { full: boolean; all(): RecordingMeta[] };
  return store;
}
