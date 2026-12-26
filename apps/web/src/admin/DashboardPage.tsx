import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { useAdminAuth } from './AdminAuthContext';
import type { DashboardWarning } from './importsApi';
import { formatDayTime, importsApi, warningsQueryKey } from './importsApi';
import { PageHeader } from './ui/PageHeader';
import ui from './ui/ui.module.css';
import styles from './DashboardPage.module.css';

/** Warnings are checked again every minute while the page is open (research R9). */
const REFRESH_MS = 60_000;

/** One banner: icon (from the alert class) + text, `role="status"` (MASTER.md §5 Alert). */
function WarningBanner({ warning }: { warning: DashboardWarning }) {
  switch (warning.kind) {
    case 'worker_offline':
      return (
        <p role="status" className="alert-error">
          {warning.lastSeenAt
            ? `Worker chưa liên lạc từ ${formatDayTime(warning.lastSeenAt)}. Kiểm tra máy worker.`
            : 'Chưa có worker thư viện nào liên lạc.'}
        </p>
      );
    case 'youtube_cooldown':
      return (
        <p role="status" className="alert-warning">
          {`YouTube đang tạm dừng trên máy worker đến ${formatDayTime(warning.until)} vì bị giới hạn truy cập. Các bài khác vẫn được xử lý.`}
        </p>
      );
    case 'ai_app_limit':
      return (
        <p role="status" className="alert-warning">
          {`Hôm nay đã dùng hết giới hạn gọi AI của cả app (${warning.limit} lời gọi). AI tạm dừng đến ${formatDayTime(warning.until)}.`}
        </p>
      );
    case 'import_failures':
      return (
        <p role="status" className="alert-error">
          <span>
            {warning.title ? `Import "${warning.title}"` : 'Import'} có {warning.failed} video lỗi.{' '}
            <Link className={styles.link} to={`/admin/imports/${encodeURIComponent(warning.importId)}`}>
              Xem import
            </Link>
          </span>
        </p>
      );
  }
}

const warningKey = (w: DashboardWarning) =>
  w.kind === 'import_failures' ? `${w.kind}:${w.importId}` : w.kind;

/** Dashboard (spec 006 US3, FR-036, FR-037): only the warning banners (Clarifications 2026-12-22). */
export function DashboardPage() {
  const { client } = useAdminAuth();
  const warnings = useQuery({
    queryKey: warningsQueryKey,
    queryFn: () => importsApi(client).warnings(),
    refetchInterval: REFRESH_MS,
  });
  const items = warnings.data?.items ?? [];

  return (
    <>
      <PageHeader title="Tổng quan" />
      {warnings.isPending && (
        <p role="status" className="page-status" aria-busy="true">
          Đang tải…
        </p>
      )}
      {warnings.isError && !warnings.data && (
        <p role="alert" className="alert-error">
          Không tải được cảnh báo. Hãy thử lại.
        </p>
      )}
      {warnings.data && items.length === 0 && (
        <section className={ui.card}>
          <p className={ui.empty}>Không có cảnh báo.</p>
        </section>
      )}
      {items.length > 0 && (
        <div className={styles.banners}>
          {items.map((w) => (
            <WarningBanner key={warningKey(w)} warning={w} />
          ))}
        </div>
      )}
    </>
  );
}
