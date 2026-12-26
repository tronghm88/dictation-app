import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installFakeRecorder } from '../../test/fakeRecorder';
import { createRecorder, pickMimeType } from './recorder';

/** Spec 008 research R2: 5 s parts, 32 kbit/s, paused time not counted. */
describe('recorder', () => {
  let fake: ReturnType<typeof installFakeRecorder>;
  let nowMs = 0;
  const onPart = vi.fn<(blob: Blob) => void>();

  beforeEach(() => {
    nowMs = 0;
    onPart.mockReset();
    fake = installFakeRecorder();
  });
  afterEach(() => fake.restore());

  const make = () => createRecorder({ stream: fake.stream(), onPart, now: () => nowMs });

  it('records in 5 s parts at 32 kbit/s', () => {
    const recorder = make();
    recorder.start();
    expect(fake.last().timeslice).toBe(5000);
    expect(fake.last().options).toEqual({ mimeType: 'audio/webm;codecs=opus', audioBitsPerSecond: 32_000 });
    fake.last().part('a');
    expect(onPart).toHaveBeenCalledTimes(1);
    expect(recorder.mimeType).toBe('audio/webm;codecs=opus');
  });

  it('counts the recorded time without the pauses', () => {
    const recorder = make();
    expect(recorder.recordedMs()).toBe(0);
    recorder.start();
    nowMs = 4000;
    recorder.pause();
    recorder.pause();
    nowMs = 10_000;
    expect(recorder.recordedMs()).toBe(4000);
    recorder.resume();
    recorder.resume();
    nowMs = 13_000;
    expect(recorder.recordedMs()).toBe(7000);
  });

  it('delivers the last part on stop and releases the microphone', async () => {
    const recorder = make();
    recorder.start();
    nowMs = 2000;
    await recorder.stop();
    expect(onPart).toHaveBeenCalledTimes(1);
    expect(recorder.recordedMs()).toBe(2000);
    expect(fake.allTracksStopped()).toBe(true);
    await recorder.stop();
    expect(onPart).toHaveBeenCalledTimes(1);
  });

  it('picks mp4 where webm is not offered, and nothing where neither is', () => {
    fake.restore();
    fake = installFakeRecorder({ types: ['audio/mp4'] });
    expect(pickMimeType()).toBe('audio/mp4');
    fake.restore();
    fake = installFakeRecorder({ types: [] });
    expect(pickMimeType()).toBeNull();
    fake.restore();
    vi.stubGlobal('MediaRecorder', undefined);
    expect(pickMimeType()).toBeNull();
  });
});
