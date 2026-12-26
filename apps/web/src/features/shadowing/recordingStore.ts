// Spec 008 (data-model.md): the shadowing recordings on this device. Audio never leaves it (FR-011).

export interface RecordingKey {
  /** The account that made the take (FR-012); every read is limited to it. */
  userId: string;
  videoId: string;
  /** New for each take. */
  recordingId: string;
}

/** Where the video was at a point of the audio; one at each start and resume. */
export interface Mark {
  recordedMs: number;
  videoS: number;
  rate: number;
}

export interface RecordingMeta extends RecordingKey {
  status: 'recording' | 'done';
  mimeType: string;
  startS: number;
  /** The last video position recorded. */
  endS: number;
  /** Without pauses. */
  recordedMs: number;
  marks: Mark[];
  createdAt: string;
}

export type PartPatch = Pick<RecordingMeta, 'endS' | 'recordedMs' | 'marks'>;

export interface RecordingStore {
  /** All takes of one account and lesson. */
  find(userId: string, videoId: string): Promise<RecordingMeta[]>;
  create(meta: RecordingMeta): Promise<void>;
  /** Writes part `seq` and the new state of the take together. */
  addPart(key: RecordingKey, seq: number, blob: Blob, patch: PartPatch): Promise<void>;
  /** Sets the take to `done`. */
  finish(key: RecordingKey): Promise<void>;
  /** The parts in `seq` order. */
  parts(key: RecordingKey): Promise<Blob[]>;
  /** Removes the take and its parts. */
  remove(key: RecordingKey): Promise<void>;
}
