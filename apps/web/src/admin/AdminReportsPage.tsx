import { Suspense, lazy, useCallback, useMemo } from 'react';
import type { ComponentType, ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useAdminAuth } from './AdminAuthContext';
import { adminEditPath } from './AdminEditLink';
import { adminReportCountKey, createAdminEditorApi } from './adminEditorApi';
import type { AdminEditorApi, AdminSegmentReport } from './adminEditorApi';

/** Props of the shared reports view (`ReportsView` of `features/lesson-editor/ReportsPage`, T076). */
interface ReportsViewProps {
  api: AdminEditorApi;
  editorPath(videoId: string): string;
  renderReporter?(report: AdminSegmentReport): ReactNode;
  onChanged?(): void;
}

// TODO(005 T083): import `ReportsView` directly once `features/lesson-editor/ReportsPage.tsx`
// (learner US4, built in parallel) is merged; until then the glob finds no module and the page
// says the view is not ready. The glob keeps the view in its own lazy chunk either way.
const modules = import.meta.glob<{ ReportsView?: ComponentType<ReportsViewProps> }>(
  '../features/lesson-editor/ReportsPage.tsx',
);

const NotReady: ComponentType<ReportsViewProps> = () => (
  <p role="status" className="page-status">
    Trang báo lỗi bài học chưa sẵn sàng.
  </p>
);

const ReportsView = lazy(async () => {
  const load = modules['../features/lesson-editor/ReportsPage.tsx'];
  const mod = load ? await load() : undefined;
  return { default: mod?.ReportsView ?? NotReady };
});

/** The admin sees the reporter's name and full email (spec 005 FR-034). */
function adminReporter(report: AdminSegmentReport): ReactNode {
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
      <ReportsView api={api} editorPath={adminEditorPath} renderReporter={adminReporter} onChanged={onChanged} />
    </Suspense>
  );
}
