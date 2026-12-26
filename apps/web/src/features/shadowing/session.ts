// Spec 008 (data-model.md, session states): one shadowing take at a time, from the microphone
// request to the saved recording. Plain logic with an injected player, store and clock.
import type { PlayerController } from '../../player/player-controller';
import { createPlaybackGate } from './playbackGate';
import type { PlaybackGate } from './playbackGate';
import { createRecorder, pickMimeType } from './recorder';
import type { Recorder } from './recorder';
import type { RecordingActivity } from './recordingActivity';
import { recoverRecording, savePart } from './recordingRules';
import type { RecordingMeta, RecordingStore } from './recordingStore';

/** One recording at a time in this browser; it also keeps another tab from "recovering" it. */
const LOCK = 'shadowing-recording';
const TICK_MS = 500;
/** Recorded after the video ended, so that the learner can finish the last words. */
const TAIL_MS = 3000;

export type Phase = 'idle' | 'starting' | 'recording' | 'paused' | 'saving';
export type Notice = 'mic_refused' | 'no_mic' | 'unsupported' | 'busy' | 'full' | 'limit' | 'failed';

export interface SessionState {
  /** False until the saved recording of the lesson was read. */
  loaded: boolean;
  phase: Phase;
  /** `learner` waits for "Tiếp tục"; `video` goes on by itself when the video moves again. */
  pausedBy: 'learner' | 'video' | null;
  notice: Notice | null;
  saved: RecordingMeta | null;
  recordedMs: number;
  /** The video position of the running take. */
  positionS: number;
}

export interface SessionOptions {
  userId: string;
  videoId: string;
  store: RecordingStore;
  activity: RecordingActivity;
  /** The longest recording (`shadowing.maxMinutes` of the settings), without pauses. */
  maxMinutes(): number;
  now?: () => number;
  isHidden?: () => boolean;
}

export interface ShadowingSession {
  getState(): SessionState;
  subscribe(listener: () => void): () => void;
  /** Reads the saved recording, finishing a take that was cut off. Runs once. */
  load(): Promise<void>;
  start(controller: PlayerController, startS: number, rate: number): Promise<void>;
  pause(): void;
  resume(): void;
  /** Asks the video to play again, when the browser did not start it by itself. */
  retry(): void;
  stop(): Promise<void>;
  /** What the player says: a click on the video also pauses and resumes. */
  playerPlaying(playing: boolean): void;
  setRate(rate: number): void;
  /** Deletes the saved recording. */
  remove(): Promise<void>;
}

interface Take {
  controller: PlayerController;
  recorder: Recorder;
  gate: PlaybackGate;
  stream: MediaStream;
  release: () => void;
  startS: number;
  rate: number;
  /** `null` until the video moved: nothing is recorded yet. */
  meta: RecordingMeta | null;
  seq: number;
  kept: number;
  /** The writes, one after the other. */
  writes: Promise<void>;
  /** Why the take ended, when it was not the learner. */
  notice: Notice | null;
  ended: boolean;
  timer?: ReturnType<typeof setInterval>;
  tail?: ReturnType<typeof setTimeout>;
}

const nameOf = (err: unknown) => (err as { name?: string } | null)?.name;
const release = (stream: MediaStream) => {
  for (const track of stream.getTracks()) track.stop();
};

/** Resolves to the function that gives the lock back, or `null` when another tab holds it. */
function acquireLock(): Promise<(() => void) | null> {
  const locks = navigator.locks as LockManager | undefined;
  if (!locks) return Promise.resolve(() => {});
  return new Promise((resolve) => {
    locks
      .request(LOCK, { ifAvailable: true }, (lock) => {
        if (!lock) {
          resolve(null);
          return undefined;
        }
        return new Promise<void>((done) => resolve(() => done()));
      })
      .catch(() => resolve(() => {}));
  });
}

export function createShadowingSession({
  userId,
  videoId,
  store,
  activity,
  maxMinutes,
  now = () => performance.now(),
  isHidden = () => document.visibilityState === 'hidden',
}: SessionOptions): ShadowingSession {
  let state: SessionState = {
    loaded: false,
    phase: 'idle',
    pausedBy: null,
    notice: null,
    saved: null,
    recordedMs: 0,
    positionS: 0,
  };
  const listeners = new Set<() => void>();
  const set = (patch: Partial<SessionState>) => {
    state = { ...state, ...patch };
    for (const listener of listeners) listener();
  };

  let take: Take | null = null;
  /** Bumped by `stop`, so that a start still waiting for the microphone gives up. */
  let generation = 0;
  let loading: Promise<void> | null = null;
  let askedToPersist = false;

  async function readSaved(): Promise<void> {
    const unlock = await acquireLock();
    try {
      const saved = unlock
        ? await recoverRecording(store, userId, videoId)
        : ((await store.find(userId, videoId)).find((m) => m.status === 'done') ?? null);
      set({ loaded: true, saved });
    } catch {
      set({ loaded: true, notice: 'failed' });
    } finally {
      unlock?.();
    }
  }

  const mark = (t: Take) => {
    t.meta?.marks.push({ recordedMs: Math.round(t.recorder.recordedMs()), videoS: state.positionS, rate: t.rate });
  };

  function begin(t: Take) {
    t.meta = {
      userId,
      videoId,
      recordingId: crypto.randomUUID(),
      status: 'recording',
      mimeType: t.recorder.mimeType,
      startS: t.startS,
      endS: state.positionS,
      recordedMs: 0,
      marks: [],
      createdAt: new Date().toISOString(),
    };
    t.recorder.start();
    mark(t);
    t.writes = store.create({ ...t.meta }).catch(() => failWrite(t, 'failed'));
    activity.running();
    set({ phase: 'recording', pausedBy: null });
  }

  function failWrite(t: Take, notice: Notice) {
    t.notice = notice;
    void stop();
  }

  function onPart(t: Take, blob: Blob) {
    const { meta } = t;
    if (!meta) return;
    const seq = t.seq++;
    const patch = {
      endS: state.positionS,
      recordedMs: Math.round(t.recorder.recordedMs()),
      marks: [...meta.marks],
    };
    Object.assign(meta, { endS: patch.endS, recordedMs: patch.recordedMs });
    t.writes = t.writes.then(async () => {
      if (t.notice === 'full' || t.notice === 'failed') return;
      try {
        if ((await savePart(store, meta, seq, blob, patch)) === 'full') failWrite(t, 'full');
        else t.kept += 1;
      } catch {
        failWrite(t, 'failed');
      }
    });
    if (state.phase === 'recording') activity.running();
  }

  function onAdvance() {
    const t = take;
    if (!t) return;
    if (state.phase === 'starting') begin(t);
    else if (state.phase === 'paused' && state.pausedBy === 'video') goOn(t);
  }

  function goOn(t: Take) {
    t.recorder.resume();
    mark(t);
    activity.running();
    set({ phase: 'recording', pausedBy: null });
  }

  function hold(by: 'learner' | 'video') {
    take?.recorder.pause();
    activity.paused();
    set({ phase: 'paused', pausedBy: by, recordedMs: take?.recorder.recordedMs() ?? 0 });
  }

  function holdForLearner() {
    if (!take || !(state.phase === 'recording' || state.pausedBy === 'video')) return;
    take.gate.reset();
    hold('learner');
  }

  function onEnded() {
    const t = take;
    if (!t) return;
    t.ended = true;
    if (state.phase === 'starting') {
      void stop();
      return;
    }
    if (state.phase === 'paused' && state.pausedBy === 'video') goOn(t);
    t.tail = setTimeout(() => void stop(), TAIL_MS);
  }

  function tick() {
    const t = take;
    if (!t) return;
    // Not after the end: the video stands still during the tail.
    if (!t.ended) t.gate.check();
    if (state.phase !== 'recording') return;
    const recordedMs = t.recorder.recordedMs();
    set({ recordedMs });
    if (recordedMs >= maxMinutes() * 60_000) {
      t.notice = 'limit';
      void stop();
    }
  }

  function close(t: Take) {
    clearInterval(t.timer);
    clearTimeout(t.tail);
    t.controller.stop();
    t.controller.setGuard(false);
    t.gate.reset();
  }

  async function stop(): Promise<void> {
    if (state.phase === 'idle' || state.phase === 'saving') return;
    generation += 1;
    const t = take;
    if (!t?.meta) {
      // Nothing was recorded yet.
      if (t) {
        close(t);
        release(t.stream);
        t.release();
        take = null;
      }
      set({ phase: 'idle', pausedBy: null });
      return;
    }
    const { meta } = t;
    set({ phase: 'saving', pausedBy: null });
    close(t);
    activity.close();
    let { saved } = state;
    try {
      await t.recorder.stop();
      await t.writes;
      if (t.kept > 0) {
        await store.finish(meta);
        saved = { ...meta, status: 'done' };
      } else {
        await store.remove(meta);
      }
    } catch {
      t.notice ??= 'failed';
    }
    t.release();
    take = null;
    set({ phase: 'idle', saved, notice: t.notice });
  }

  return {
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    load() {
      loading ??= readSaved();
      return loading;
    },
    async start(controller, startS, rate) {
      if (state.phase !== 'idle') return;
      if (!pickMimeType() || !navigator.mediaDevices?.getUserMedia) {
        set({ notice: 'unsupported' });
        return;
      }
      const mine = ++generation;
      set({ phase: 'starting', notice: null, recordedMs: 0, positionS: startS });
      const unlock = await acquireLock();
      if (mine !== generation) return unlock?.();
      if (!unlock) {
        set({ phase: 'idle', notice: 'busy' });
        return;
      }
      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      } catch (err) {
        unlock();
        if (mine !== generation) return;
        const refused = nameOf(err) === 'NotAllowedError' || nameOf(err) === 'SecurityError';
        set({ phase: 'idle', notice: refused ? 'mic_refused' : 'no_mic' });
        return;
      }
      if (mine !== generation) {
        release(stream);
        return unlock();
      }
      if (!askedToPersist) {
        askedToPersist = true;
        // Asks the browser not to remove the recordings when space is low.
        void navigator.storage?.persist?.().catch(() => undefined);
      }
      const recorder = createRecorder({ stream, now, onPart: (blob) => onPart(t, blob) });
      const gate = createPlaybackGate({
        now,
        isHidden,
        onAdvance,
        onStall: () => {
          if (state.phase === 'recording') hold('video');
        },
      });
      const t: Take = {
        controller,
        recorder,
        gate,
        stream,
        release: unlock,
        startS,
        rate,
        meta: null,
        seq: 0,
        kept: 0,
        writes: Promise.resolve(),
        notice: null,
        ended: false,
      };
      take = t;
      controller.setGuard(true);
      controller.playFull(startS, rate, {
        onProgress: (positionS) => {
          if (take !== t || state.phase === 'saving') return;
          set({ positionS });
          gate.progress(positionS);
        },
        onEnded: () => {
          if (take === t) onEnded();
        },
      });
      t.timer = setInterval(tick, TICK_MS);
    },
    pause() {
      const t = take;
      if (!t) return;
      t.controller.pause();
      holdForLearner();
    },
    resume() {
      if (!take || state.pausedBy !== 'learner') return;
      take.controller.resume();
      this.playerPlaying(true);
    },
    retry() {
      take?.controller.pause();
      take?.controller.resume();
    },
    stop,
    playerPlaying(playing) {
      // The end of the video also says "not playing": that is not a pause.
      if (!take || take.ended) return;
      if (!playing) return holdForLearner();
      if (state.pausedBy !== 'learner') return;
      take.gate.reset();
      set({ pausedBy: 'video' });
    },
    setRate(rate) {
      if (!take) return;
      take.rate = rate;
      take.controller.setRate(rate);
    },
    async remove() {
      const { saved } = state;
      if (!saved || state.phase !== 'idle') return;
      try {
        await store.remove(saved);
        set({ saved: null, notice: null });
      } catch {
        set({ notice: 'failed' });
      }
    },
  };
}
