// Spec 008 research R1: the recordings in the browser's IndexedDB. Covered by the e2e test
// (jsdom has no IndexedDB); the rules on top of it are in `recordingRules.ts`.
import type { RecordingKey, RecordingMeta, RecordingStore } from './recordingStore';

const DB_NAME = 'dictation-shadowing';
const RECORDINGS = 'recordings';
const PARTS = 'parts';

const keyOf = (k: RecordingKey) => [k.userId, k.videoId, k.recordingId];
/** Every part key of one take: `[..., 0]` up to `[..., ∞]`. */
const partsOf = (k: RecordingKey) => IDBKeyRange.bound([...keyOf(k), 0], [...keyOf(k), Number.MAX_SAFE_INTEGER]);

const done = <T>(request: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

/** Resolves when the transaction is on disk; a full disk aborts it with `QuotaExceededError`. */
const committed = (tx: IDBTransaction) =>
  new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error ?? new Error('the transaction was aborted'));
  });

function open(): Promise<IDBDatabase> {
  const request = indexedDB.open(DB_NAME, 1);
  request.onupgradeneeded = () => {
    const db = request.result;
    db.createObjectStore(RECORDINGS, { keyPath: ['userId', 'videoId', 'recordingId'] });
    db.createObjectStore(PARTS);
  };
  return done(request);
}

export function createIndexedDbStore(): RecordingStore {
  let db: Promise<IDBDatabase> | null = null;
  const database = () => {
    db ??= open().catch((err: unknown) => {
      db = null;
      throw err;
    });
    return db;
  };

  /** Reads the take and writes it back changed, in the transaction `tx`. */
  function patchMeta(tx: IDBTransaction, key: RecordingKey, patch: Partial<RecordingMeta>): void {
    const recordings = tx.objectStore(RECORDINGS);
    const read = recordings.get(keyOf(key));
    read.onsuccess = () => {
      if (read.result) recordings.put({ ...(read.result as RecordingMeta), ...patch });
      // The take was removed meanwhile: keep no part of it.
      else tx.abort();
    };
  }

  return {
    async find(userId, videoId) {
      const tx = (await database()).transaction(RECORDINGS);
      // `[]` sorts after every text, so this is every recording id of the account and lesson.
      const range = IDBKeyRange.bound([userId, videoId], [userId, videoId, []]);
      return done(tx.objectStore(RECORDINGS).getAll(range)) as Promise<RecordingMeta[]>;
    },
    async create(meta) {
      const tx = (await database()).transaction(RECORDINGS, 'readwrite');
      tx.objectStore(RECORDINGS).put(meta);
      await committed(tx);
    },
    async addPart(key, seq, blob, patch) {
      const tx = (await database()).transaction([RECORDINGS, PARTS], 'readwrite');
      tx.objectStore(PARTS).put(blob, [...keyOf(key), seq]);
      patchMeta(tx, key, patch);
      await committed(tx);
    },
    async finish(key) {
      const tx = (await database()).transaction(RECORDINGS, 'readwrite');
      patchMeta(tx, key, { status: 'done' });
      await committed(tx);
    },
    async parts(key) {
      const tx = (await database()).transaction(PARTS);
      return done(tx.objectStore(PARTS).getAll(partsOf(key))) as Promise<Blob[]>;
    },
    async remove(key) {
      const tx = (await database()).transaction([RECORDINGS, PARTS], 'readwrite');
      tx.objectStore(RECORDINGS).delete(keyOf(key));
      tx.objectStore(PARTS).delete(partsOf(key));
      await committed(tx);
    },
  };
}
