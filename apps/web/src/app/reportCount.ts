import { useQuery } from '@tanstack/react-query';
import { useAuth } from './auth/AuthContext';

/**
 * Query key of the moderator's open report count (`GET /moderation/reports/count`). The reports
 * view invalidates it after a status change, so the nav badge follows.
 */
export const openReportCountKey = ['moderation', 'reports', 'count'] as const;

/**
 * `GET /moderation/reports/count`: open wrong-answer reports on library lessons, in total and per
 * lesson (spec 005 FR-009). Asked only when `enabled` (the learner is a moderator). Kept outside
 * the lazy `features/lesson-editor` chunk: the nav and the lesson page import it.
 */
function useReportCounts(enabled: boolean) {
  const { api, status } = useAuth();
  const q = useQuery({
    queryKey: openReportCountKey,
    queryFn: ({ signal }) => api.get('/moderation/reports/count', { signal }),
    enabled: enabled && status === 'authenticated',
    refetchOnWindowFocus: 'always',
    retry: false,
  });
  return enabled ? q.data : undefined;
}

/** All open reports, for the "Báo lỗi bài học" nav badge (T077); 0 until loaded and on errors. */
export function useOpenReportCount(enabled: boolean): number {
  return useReportCounts(enabled)?.open ?? 0;
}

/**
 * Open reports on one lesson, for the "Sửa bài học" badge of the lesson page (the lesson response
 * has no count); a lesson missing from `byVideo` has none.
 */
export function useLessonOpenReports(videoId: string, enabled: boolean): number {
  return useReportCounts(enabled)?.byVideo[videoId] ?? 0;
}
