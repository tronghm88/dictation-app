import { Suspense, lazy, useCallback, useMemo } from 'react';
import type { ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useAdminAuth } from './AdminAuthContext';
import { adminEditPath } from './AdminEditLink';
import { adminReportCountKey, createAdminEditorApi } from './adminEditorApi';
import type { AdminQuizReport, AdminSegmentReport } from './adminEditorApi';

const ReportsView = lazy(async () => ({
  default: (await import('../features/lesson-editor/ReportsPage')).ReportsView<AdminSegmentReport, AdminQuizReport>,
}));

/** The admin sees the reporter's name and full email (spec 005 FR-034). */
function adminReporter(report: Pick<AdminSegmentReport, 'reporterName' | 'reporterEmail'>): ReactNode {
  return `Người báo: ${report.reporterName ? `${report.reporterName} (${report.reporterEmail})` : report.reporterEmail}`;
}

const adminEditorPath = (videoId: string) => adminEditPath(videoId);

/**
 * Route `/admin/reports` (spec 005 US5, T083): the same reports view as moderators, over the
 * admin routes; "Mở trong trình sửa" opens the admin editor.
 */
export function AdminReportsPage() {
  const { client } = useAdminAuth();
  const queryClient = useQueryClient();
  const api = useMemo(() => createAdminEditorApi(client), [client]);
  const onChanged = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: adminReportCountKey });
  }, [queryClient]);
  return (
    <Suspense
      fallback={
        <p role="status" className="page-status">
          Đang tải…
        </p>
      }
    >
      <ReportsView
        api={api}
        editorPath={adminEditorPath}
        renderReporter={adminReporter}
        renderQuizReporter={adminReporter}
        onChanged={onChanged}
      />
    </Suspense>
  );
}
