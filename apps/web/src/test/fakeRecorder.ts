import { vi } from 'vitest';

/**
 * A stand-in for `MediaRecorder` and the microphone. A part is delivered only when the test calls
 * `part()`, and once more on `stop()`, like the real recorder.
 */
export function installFakeRecorder({ types = ['audio/webm;codecs=opus'] }: { types?: string[] } = {}) {
  const tracks: { stopped: boolean }[] = [];
  const recorders: FakeMediaRecorder[] = [];

  class FakeMediaRecorder {
    static isTypeSupported = (type: string) => types.includes(type);
    state: 'inactive' | 'recording' | 'paused' = 'inactive';
    timeslice: number | undefined;
    ondataavailable: ((e: { data: Blob }) => void) | null = null;
    onstop: (() => void) | null = null;
    stream: unknown;
    options: MediaRecorderOptions;

    constructor(stream: unknown, options: MediaRecorderOptions) {
      this.stream = stream;
      this.options = options;
      recorders.push(this);
    }
    start(timeslice?: number) {
      this.timeslice = timeslice;
      this.state = 'recording';
    }
    pause() {
      this.state = 'paused';
    }
    resume() {
      this.state = 'recording';
    }
    part(text = 'x') {
      this.ondataavailable?.({ data: new Blob([text]) });
    }
    stop() {
      this.state = 'inactive';
      this.part('last');
      this.onstop?.();
    }
  }

  const stream = () => {
    const track = { stopped: false };
    tracks.push(track);
    return { getTracks: () => [{ stop: () => (track.stopped = true) }] } as unknown as MediaStream;
  };
  const getUserMedia = vi.fn(async (_constraints: MediaStreamConstraints) => stream());

  vi.stubGlobal('MediaRecorder', FakeMediaRecorder);
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia } });

  return {
    getUserMedia,
    stream,
    recorders,
    /** The recorder of the latest take. */
    last: () => recorders.at(-1)!,
    allTracksStopped: () => tracks.every((t) => t.stopped),
    restore() {
      vi.unstubAllGlobals();
      delete (navigator as { mediaDevices?: unknown }).mediaDevices;
    },
  };
}
