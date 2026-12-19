import { useQuery } from '@tanstack/react-query';
import { useAuth } from './auth/AuthContext';

/**
 * Query key of the moderator's open report count (`GET /moderation/reports/count`). The reports
 * view invalidates it after a status change, so the nav badge follows.
 */
export const openReportCountKey = ['moderation', 'reports', 'count'] as const;

/**
 * Open wrong-answer reports on library lessons, for the "Báo lỗi bài học" nav badge (spec 005
 * FR-009, T077). Asked only when `enabled` (the learner is a moderator); 0 until loaded and on
 * errors. Kept outside the lazy `features/lesson-editor` chunk: the nav imports it.
 */
export function useOpenReportCount(enabled: boolean): number {
  const { api, status } = useAuth();
  const q = useQuery({
    queryKey: openReportCountKey,
    queryFn: ({ signal }) => api.get('/moderation/reports/count', { signal }),
    enabled: enabled && status === 'authenticated',
    refetchOnWindowFocus: 'always',
    retry: false,
  });
  return enabled ? (q.data?.open ?? 0) : 0;
}
