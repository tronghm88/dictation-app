import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useAdminAuth } from './AdminAuthContext';
import { adminReportCountKey, createAdminEditorApi } from './adminEditorApi';

/**
 * Open wrong-answer reports on library lessons, for the admin badges (spec 005 FR-009): in total
 * (nav) and per lesson (library rows). A failed count shows no badge.
 */
export function useAdminReportCount() {
  const { client } = useAdminAuth();
  const api = useMemo(() => createAdminEditorApi(client), [client]);
  const count = useQuery({
    queryKey: adminReportCountKey,
    queryFn: () => api.reportCount(),
    staleTime: 30_000,
    retry: false,
  });
  return {
    open: count.data?.open ?? 0,
    byVideo: (videoId: string) => count.data?.byVideo[videoId] ?? 0,
  };
}
