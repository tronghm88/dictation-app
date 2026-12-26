/** Queries of the home page (spec 010). */
import { type QueryClient, useQuery } from '@tanstack/react-query';
import { useApi } from '../../app/auth/AuthContext';
import { streakQueryKey } from '../streak/streakQuery';

export const homeQueryKey = ['home'] as const;

/** `GET /home`. */
export const homeNextQueryKey = (dictation: boolean) => [...homeQueryKey, 'next', dictation] as const;

/** `GET /home/week`. */
export const homeWeekQueryKey = [...homeQueryKey, 'week'] as const;

/** Practice on another page changes every number: read them again each time the page opens. */
export const alwaysFresh = { staleTime: 0, refetchOnMount: 'always' } as const;

/** After study time was sent: the home page and the study-day page read again. */
export function invalidateStudyData(client: QueryClient): void {
  void client.invalidateQueries({ queryKey: homeQueryKey });
  void client.invalidateQueries({ queryKey: streakQueryKey });
}

/** `GET /streak`, shared by the blocks of the page. */
export function useStudyDays() {
  const api = useApi();
  return useQuery({ queryKey: streakQueryKey, queryFn: () => api.get('/streak'), ...alwaysFresh });
}
