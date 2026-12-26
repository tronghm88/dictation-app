// Spec 008 FR-013: recorded time is active study time. It comes from the recorder, not from
// interactions, so it counts without a click and without window focus (research R4).
import type { ApiClient } from '../../api';
import { ActivityCounter } from '../../app/activity/activity-counter';
import { beat, stopBeating } from '../../app/activity/recordingHeartbeat';

/** Parts arrive every 5 s: a longer silence means the recorder was not running (sleep). */
const MAX_GAP_S = 60;

export interface RecordingActivityOptions {
  api: ApiClient;
  /** Milliseconds of a steady clock. */
  now?: () => number;
  /** How often the seconds are sent (`activity.flushS` of the settings), read at each part. */
  flushS?: number | (() => number);
  /** After seconds were recorded by the api. */
  onSent?: () => void;
}

export interface RecordingActivity {
  /** The recorder runs: at start, at resume and with every part. */
  running(): void;
  /** The recorder is paused: that time does not count. */
  paused(): void;
  /** The take is over, or the page is going away. */
  close(): void;
}

export function createRecordingActivity({
  api,
  now = () => performance.now(),
  flushS = 60,
  onSent,
}: RecordingActivityOptions): RecordingActivity {
  const counter = new ActivityCounter({
    now,
    // keepalive: the call must survive leaving the page
    send: async (activeSeconds) => {
      await api.post('/activity', { body: { activeSeconds, kind: 'shadowing' }, keepalive: true });
      onSent?.();
    },
  });
  counter.setIdleGap(MAX_GAP_S);
  const flushEveryS = typeof flushS === 'function' ? flushS : () => flushS;
  let flushedAt: number | null = null;

  return {
    running() {
      beat();
      counter.interact();
      flushedAt ??= now();
      if (now() - flushedAt < flushEveryS() * 1000) return;
      flushedAt = now();
      void counter.flush();
    },
    paused() {
      stopBeating();
      counter.pause();
      flushedAt = null;
      void counter.flush();
    },
    close() {
      stopBeating();
      counter.pause();
      flushedAt = null;
      void counter.flushNow();
    },
  };
}
