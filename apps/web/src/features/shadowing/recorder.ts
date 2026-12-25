// Spec 008 research R2: the microphone, in parts, so that a closed tab loses at most one part.

const TIMESLICE_MS = 5000;
const BITS_PER_SECOND = 32_000;
/** In order of preference: Opus where the browser has it, else the MP4 of Safari. */
const TYPES = ['audio/webm;codecs=opus', 'audio/mp4'];

/** `null`: this browser cannot record. */
export function pickMimeType(): string | null {
  if (typeof MediaRecorder === 'undefined') return null;
  return TYPES.find((type) => MediaRecorder.isTypeSupported(type)) ?? null;
}

export interface RecorderOptions {
  stream: MediaStream;
  onPart(blob: Blob): void;
  /** Milliseconds of a steady clock. */
  now?: () => number;
}

export interface Recorder {
  readonly mimeType: string;
  start(): void;
  pause(): void;
  resume(): void;
  /** Resolves when the last part was delivered; the microphone is released. */
  stop(): Promise<void>;
  /** Recorded time, without the pauses. */
  recordedMs(): number;
}

export function createRecorder({ stream, onPart, now = () => performance.now() }: RecorderOptions): Recorder {
  const mimeType = pickMimeType();
  if (!mimeType) throw new Error('this browser cannot record');
  const media = new MediaRecorder(stream, { mimeType, audioBitsPerSecond: BITS_PER_SECOND });
  media.ondataavailable = (e) => {
    if (e.data.size > 0) onPart(e.data);
  };

  let doneMs = 0;
  /** When the running stretch began; `null` while not recording. */
  let since: number | null = null;
  const hold = () => {
    if (since !== null) doneMs += now() - since;
    since = null;
  };
  const release = () => {
    for (const track of stream.getTracks()) track.stop();
  };

  return {
    mimeType,
    start() {
      media.start(TIMESLICE_MS);
      since = now();
    },
    pause() {
      if (media.state !== 'recording') return;
      media.pause();
      hold();
    },
    resume() {
      if (media.state !== 'paused') return;
      media.resume();
      since = now();
    },
    stop() {
      hold();
      if (media.state === 'inactive') {
        release();
        return Promise.resolve();
      }
      return new Promise<void>((resolve) => {
        media.onstop = () => {
          release();
          resolve();
        };
        media.stop();
      });
    },
    recordedMs: () => doneMs + (since === null ? 0 : now() - since),
  };
}
