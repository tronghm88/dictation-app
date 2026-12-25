import { useQuery } from '@tanstack/react-query';
import type { Meta } from '../api';
import { useApi } from './auth/AuthContext';

export const metaQueryKey = ['meta'] as const;

/** Public switches from `GET /api/meta` (spec 003 R1). Both are treated as off until loaded. */
export function useMeta(): Meta & { loaded: boolean } {
  const api = useApi();
  const q = useQuery({ queryKey: metaQueryKey, queryFn: () => api.get('/meta'), staleTime: Infinity });
  return {
    signupEnabled: q.data?.signupEnabled ?? false,
    sharedWorkerEnabled: q.data?.sharedWorkerEnabled ?? false,
    googleClientId: q.data?.googleClientId ?? null,
    loaded: q.isSuccess,
  };
}
