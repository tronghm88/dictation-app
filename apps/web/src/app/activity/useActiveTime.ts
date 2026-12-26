import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { QueryClient } from '@tanstack/react-query';
import type { ApiClient } from '../../api';
import { mySettingsQueryKey } from '../../features/settings/settingsQuery';
import { streakQueryKey } from '../../features/streak/streakQuery';
import { useApi } from '../auth/AuthContext';
import { ActivityCounter } from './activity-counter';
import { recordingElsewhere } from './recordingHeartbeat';

/** `shadowing` time is counted by the recorder itself (spec 008), not by this hook. */
export type ActivityKind = 'dictation' | 'flashcards' | 'quiz';

export interface ActiveTimeOptions {
  /** False while there is nothing to study on the page. Default true. */
  enabled?: boolean;
  /** Media is playing: its start counts as an interaction (the learner may only listen). */
  playing?: boolean;
  /**
   * While `playing`, count an interaction every 30 s, so that listening without touching the page
   * is study time (spec 007 research R9). Used by the listening quiz only.
   */
  tickWhilePlaying?: boolean;
}

const PLAYING_TICK_MS = 30_000;

/** Used while the settings load or when they cannot be loaded. */
const DEFAULT_SETTINGS = { idleGapS: 120, flushS: 60 };

const INTERACTIONS = ['pointerdown', 'pointermove', 'keydown', 'touchstart', 'touchmove', 'wheel', 'scroll'] as const;

/** Only the window the learner works in counts, so two open tabs never count the same time. */
const inUse = () => document.visibilityState !== 'hidden' && document.hasFocus();

/** An interaction of this page; its time is not counted while another tab records (spec 008). */
const note = (counter: ActivityCounter) => (recordingElsewhere() ? counter.drop() : counter.interact());

const createCounter = (api: ApiClient, client: QueryClient, kind: ActivityKind) =>
  new ActivityCounter({
    now: () => performance.now(),
    // keepalive: the call must survive leaving the page
    send: async (activeSeconds) => {
      await api.post('/activity', { body: { activeSeconds, kind }, keepalive: true });
      // the streak page may be open already and have read today's minutes before this call
      void client.invalidateQueries({ queryKey: streakQueryKey });
    },
  });

/**
 * Counts active study time of the page and reports it with `POST /activity` (US7, FR-071).
 * Silent: a failed call never shows an error and never stops the practice.
 */
export function useActiveTime(
  kind: ActivityKind,
  { enabled = true, playing = false, tickWhilePlaying = false }: ActiveTimeOptions = {},
) {
  const api = useApi();
  const client = useQueryClient();
  const [counter] = useState(() => createCounter(api, client, kind));
  const settings = useQuery({
    queryKey: mySettingsQueryKey,
    queryFn: () => api.get('/me/settings'),
    staleTime: Number.POSITIVE_INFINITY,
  });
  const { idleGapS, flushS } = settings.data?.activity ?? DEFAULT_SETTINGS;

  useEffect(() => {
    if (!enabled) return;
    const onInteraction = () => {
      if (inUse()) note(counter);
    };
    const leave = () => {
      if (recordingElsewhere()) counter.drop();
      else counter.pause();
      void counter.flushNow();
    };
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') leave();
    };
    // Focus may only move into the video frame of this page: ask after the browser moved it.
    let blurTimer: ReturnType<typeof setTimeout> | undefined;
    const onBlur = () => {
      clearTimeout(blurTimer);
      blurTimer = setTimeout(() => {
        if (document.hasFocus()) return;
        if (recordingElsewhere()) counter.drop();
        else counter.pause();
      }, 0);
    };
    // capture: `scroll` does not bubble, and a handler of the page may stop the others
    const options = { capture: true, passive: true };
    for (const name of INTERACTIONS) window.addEventListener(name, onInteraction, options);
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', leave);
    window.addEventListener('blur', onBlur);
    return () => {
      for (const name of INTERACTIONS) window.removeEventListener(name, onInteraction, options);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', leave);
      window.removeEventListener('blur', onBlur);
      clearTimeout(blurTimer);
      leave();
    };
  }, [counter, enabled]);

  useEffect(() => {
    counter.setIdleGap(idleGapS);
  }, [counter, idleGapS]);

  useEffect(() => {
    if (!enabled) return;
    const timer = setInterval(() => void counter.flush(), flushS * 1000);
    return () => clearInterval(timer);
  }, [counter, enabled, flushS]);

  useEffect(() => {
    if (enabled && playing && inUse()) note(counter);
  }, [counter, enabled, playing]);

  useEffect(() => {
    if (!enabled || !playing || !tickWhilePlaying) return;
    const count = () => {
      if (inUse()) note(counter);
    };
    const timer = setInterval(count, PLAYING_TICK_MS);
    return () => {
      clearInterval(timer);
      // The seconds since the last tick. After `leave()` this adds nothing.
      count();
    };
  }, [counter, enabled, playing, tickWhilePlaying]);
}
