import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ListenOptions, PlayerController } from '../../player/player-controller';
import { installFakeRecorder } from '../../test/fakeRecorder';
import { memoryRecordingStore } from '../../test/memoryRecordingStore';
import type { RecordingMeta } from './recordingStore';
import { createShadowingSession } from './session';

/** Spec 008 (data-model.md, session states; FR-002..FR-005, FR-008, FR-009). */
function fakeController() {
  let options: ListenOptions = {};
  const controller = {
    playFull: vi.fn((_from: number, _rate: number, o: ListenOptions) => {
      options = o;
    }),
    pause: vi.fn(),
    resume: vi.fn(),
    setRate: vi.fn(),
    setGuard: vi.fn(),
    stop: vi.fn(),
  };
  return {
    controller,
    as: controller as unknown as PlayerController,
    progress: (s: number) => options.onProgress?.(s),
    end: () => options.onEnded?.(),
  };
}

describe('shadowing session', () => {
  let media: ReturnType<typeof installFakeRecorder>;
  let store: ReturnType<typeof memoryRecordingStore>;
  let player: ReturnType<typeof fakeController>;
  let maxMinutes = 30;
  const activity = { running: vi.fn(), paused: vi.fn(), close: vi.fn() };
  let session: ReturnType<typeof createShadowingSession>;
  let position = 0;

  const make = () =>
    createShadowingSession({
      userId: 'ann',
      videoId: 'v1',
      store,
      activity,
      maxMinutes: () => maxMinutes,
      now: () => Date.now(),
      isHidden: () => false,
    });
  const state = () => session.getState();
  const flush = () => vi.advanceTimersByTimeAsync(0);
  /** The video plays for `seconds`, reporting its position every 200 ms. */
  async function play(seconds: number) {
    for (let i = 0; i < seconds * 5; i++) {
      await vi.advanceTimersByTimeAsync(200);
      position = Math.round((position + 0.2) * 10) / 10;
      player.progress(position);
    }
  }
  async function start(startS = 0, rate = 1) {
    position = startS;
    await session.start(player.as, startS, rate);
    player.progress(position);
  }
  const old: RecordingMeta = {
    userId: 'ann',
    videoId: 'v1',
    recordingId: 'old',
    status: 'done',
    mimeType: 'audio/webm',
    startS: 0,
    endS: 9,
    recordedMs: 9000,
    marks: [],
    createdAt: '2026-12-01T00:00:00Z',
  };

  beforeEach(() => {
    vi.useFakeTimers();
    media = installFakeRecorder();
    store = memoryRecordingStore();
    player = fakeController();
    maxMinutes = 30;
    for (const fn of Object.values(activity)) fn.mockReset();
    session = make();
  });
  afterEach(() => {
    vi.useRealTimers();
    media.restore();
    delete (navigator as { locks?: unknown }).locks;
  });

  it('plays from the chosen start and records from the moment the video moves (FR-002, FR-003)', async () => {
    await start(12, 0.75);
    expect(media.getUserMedia).toHaveBeenCalledWith({ audio: true });
    expect(player.controller.setGuard).toHaveBeenCalledWith(true);
    expect(player.controller.playFull).toHaveBeenCalledWith(12, 0.75, expect.anything());
    expect(state().phase).toBe('starting');
    expect(media.last().state).toBe('inactive');
    await play(1);
    expect(state().phase).toBe('recording');
    expect(media.last().state).toBe('recording');
  });

  it('saves the take with its part of the video and its marks (FR-010)', async () => {
    await start(12);
    await play(5);
    media.last().part();
    await play(1);
    await session.stop();
    const { saved } = state();
    expect(state().phase).toBe('idle');
    expect(saved).toMatchObject({ status: 'done', startS: 12, endS: 18 });
    expect(saved!.recordedMs).toBeGreaterThanOrEqual(5600);
    expect(saved!.marks).toEqual([{ recordedMs: 0, videoS: 12.2, rate: 1 }]);
    expect(await store.parts(saved!)).toHaveLength(2);
    expect(player.controller.stop).toHaveBeenCalled();
    expect(player.controller.setGuard).toHaveBeenLastCalledWith(false);
    expect(activity.close).toHaveBeenCalled();
    expect(media.allTracksStopped()).toBe(true);
  });

  it('pauses when the video stands still and goes on by itself (FR-003)', async () => {
    await start();
    await play(2);
    await vi.advanceTimersByTimeAsync(2000);
    expect(state()).toMatchObject({ phase: 'paused', pausedBy: 'video' });
    expect(media.last().state).toBe('paused');
    expect(activity.paused).toHaveBeenCalled();
    await play(1);
    expect(state().phase).toBe('recording');
    expect(media.last().state).toBe('recording');
  });

  it('pauses both on the button and goes on only when the learner resumes (FR-004)', async () => {
    await start();
    await play(2);
    session.pause();
    expect(player.controller.pause).toHaveBeenCalled();
    expect(state()).toMatchObject({ phase: 'paused', pausedBy: 'learner' });
    await play(1);
    expect(media.last().state).toBe('paused');
    session.resume();
    expect(player.controller.resume).toHaveBeenCalled();
    await play(1);
    expect(state().phase).toBe('recording');
  });

  it('follows a pause and a play made on the video itself', async () => {
    await start();
    await play(2);
    session.playerPlaying(false);
    expect(state()).toMatchObject({ phase: 'paused', pausedBy: 'learner' });
    session.playerPlaying(true);
    await play(1);
    expect(state().phase).toBe('recording');
    expect(media.last().state).toBe('recording');
  });

  it('records 3 more seconds after the video ended, then stops', async () => {
    await start();
    await play(2);
    player.end();
    session.playerPlaying(false);
    await vi.advanceTimersByTimeAsync(2900);
    expect(media.last().state).toBe('recording');
    await vi.advanceTimersByTimeAsync(200);
    expect(state().phase).toBe('idle');
    expect(state().saved!.recordedMs).toBeGreaterThanOrEqual(4800);
  });

  it('stops by itself at the limit and keeps the recording (FR-005)', async () => {
    maxMinutes = 1;
    await start();
    await play(30);
    media.last().part();
    await play(31);
    expect(state()).toMatchObject({ phase: 'idle', notice: 'limit' });
    expect(state().saved!.recordedMs).toBeLessThanOrEqual(60_500);
  });

  it('replaces the old recording only after a new part is saved (FR-008)', async () => {
    await store.create(old);
    await session.load();
    expect(state().saved).toMatchObject({ recordingId: 'old' });
    await start();
    await play(1);
    await flush();
    expect(store.all().map((m) => m.recordingId)).toContain('old');
    media.last().part();
    await flush();
    expect(store.all().map((m) => m.recordingId)).not.toContain('old');
  });

  it('keeps the old recording when the microphone is refused, and does not play', async () => {
    await store.create(old);
    await session.load();
    media.getUserMedia.mockRejectedValueOnce(new DOMException('no', 'NotAllowedError'));
    await start();
    expect(state()).toMatchObject({ phase: 'idle', notice: 'mic_refused', saved: { recordingId: 'old' } });
    expect(player.controller.playFull).not.toHaveBeenCalled();
    media.getUserMedia.mockRejectedValueOnce(new DOMException('none', 'NotFoundError'));
    await start();
    expect(state().notice).toBe('no_mic');
  });

  it('keeps what is saved when the device is full (FR-009)', async () => {
    await start();
    await play(5);
    media.last().part();
    await flush();
    store.full = true;
    media.last().part();
    await flush();
    expect(state()).toMatchObject({ phase: 'idle', notice: 'full' });
    expect(await store.parts(state().saved!)).toHaveLength(1);
  });

  it('records nothing when stopped before the video moved', async () => {
    await start();
    await session.stop();
    expect(state()).toMatchObject({ phase: 'idle', saved: null });
    expect(store.all()).toEqual([]);
    expect(media.allTracksStopped()).toBe(true);
  });

  it('gives up a start that is stopped while the microphone is asked for', async () => {
    const starting = session.start(player.as, 0, 1);
    await session.stop();
    await starting;
    expect(state().phase).toBe('idle');
    expect(player.controller.playFull).not.toHaveBeenCalled();
    expect(media.allTracksStopped()).toBe(true);
  });

  it('does not record, and recovers nothing, while another tab records', async () => {
    Object.defineProperty(navigator, 'locks', {
      configurable: true,
      value: { request: async (_name: string, _o: unknown, grant: (lock: null) => unknown) => grant(null) },
    });
    await store.create({ ...old, recordingId: 'other-tab', status: 'recording' });
    await session.load();
    expect(store.all()[0]?.status).toBe('recording');
    expect(state().saved).toBeNull();
    await start();
    expect(state()).toMatchObject({ phase: 'idle', notice: 'busy' });
    expect(media.getUserMedia).not.toHaveBeenCalled();
  });

  it('brings back a take that was cut off (FR-009)', async () => {
    await start();
    await play(5);
    media.last().part();
    await flush();
    const again = make();
    await again.load();
    expect(again.getState().saved).toMatchObject({ status: 'done', startS: 0 });
  });

  it('deletes the recording', async () => {
    await store.create(old);
    await session.load();
    await session.remove();
    expect(state().saved).toBeNull();
    expect(store.all()).toEqual([]);
  });
});
