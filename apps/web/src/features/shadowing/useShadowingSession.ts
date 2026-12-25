import { useEffect, useState, useSyncExternalStore } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { accountIdOf } from '../../app/auth/accountId';
import { useApi } from '../../app/auth/AuthContext';
import { mySettingsQueryKey } from '../settings/settingsQuery';
import { streakQueryKey } from '../streak/streakQuery';
import { recordingStore } from './deviceStore';
import { createRecordingActivity } from './recordingActivity';
import { createShadowingSession } from './session';

/** Used while the settings load or when they cannot be loaded (the api's defaults). */
const DEFAULT_MAX_MINUTES = 30;
const DEFAULT_FLUSH_S = 60;

/** The settings the running take reads; they may arrive after the session was made. */
function settingsBox() {
  let current = { maxMinutes: DEFAULT_MAX_MINUTES, flushS: DEFAULT_FLUSH_S };
  return {
    get: () => current,
    set: (next: typeof current) => {
      current = next;
    },
  };
}

/**
 * The shadowing session of one lesson page, bound to the settings, the device store and the life of
 * the component: leaving the page or closing it stops a running take and keeps it.
 *
 * Call it before `usePlayer`, so that on unmount the take is stopped while the player still exists.
 */
export function useShadowingSession(videoId: string) {
  const api = useApi();
  const client = useQueryClient();
  const settings = useQuery({
    queryKey: mySettingsQueryKey,
    queryFn: () => api.get('/me/settings'),
    staleTime: Number.POSITIVE_INFINITY,
  });
  const maxMinutes = settings.data?.shadowing?.maxMinutes ?? DEFAULT_MAX_MINUTES;
  const flushS = settings.data?.activity?.flushS ?? DEFAULT_FLUSH_S;
  const [limits] = useState(settingsBox);
  useEffect(() => {
    limits.set({ maxMinutes, flushS });
  }, [limits, maxMinutes, flushS]);

  /** `null` only for a token that names no account: then nothing can be recorded (FR-012). */
  const [userId] = useState(() => accountIdOf(api.getAccessToken()));
  const [session] = useState(() =>
    createShadowingSession({
      userId: userId ?? '',
      videoId,
      store: recordingStore,
      activity: createRecordingActivity({
        api,
        flushS: () => limits.get().flushS,
        // the streak page may be open already and have read today's minutes before this call
        onSent: () => void client.invalidateQueries({ queryKey: streakQueryKey }),
      }),
      maxMinutes: () => limits.get().maxMinutes,
    }),
  );
  const state = useSyncExternalStore(session.subscribe, session.getState);

  useEffect(() => {
    if (userId) void session.load();
  }, [session, userId]);

  useEffect(() => {
    const leave = () => void session.stop();
    window.addEventListener('pagehide', leave);
    return () => {
      window.removeEventListener('pagehide', leave);
      leave();
    };
  }, [session]);

  return { session, state, maxMinutes, canRecord: userId !== null };
}
