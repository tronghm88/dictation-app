import { useCallback, useEffect, useRef } from 'react';
import { useApi } from '../../app/auth/AuthContext';

/**
 * The two counts of a home page visit (spec 010 FR-031): the visit itself, and at most once that
 * it led to an exercise. A failed call is ignored; the learner never sees it.
 */
export function useVisitEvents(): () => void {
  const api = useApi();
  // refs survive the double effects of StrictMode, so one page open counts once
  const visited = useRef(false);
  const practised = useRef(false);
  const send = useCallback(
    (event: 'visit' | 'exercise') =>
      void api.post('/home/events', { body: { event }, keepalive: true }).catch(() => undefined),
    [api],
  );

  useEffect(() => {
    if (visited.current) return;
    visited.current = true;
    send('visit');
  }, [send]);

  return useCallback(() => {
    if (practised.current) return;
    practised.current = true;
    send('exercise');
  }, [send]);
}
