import { useQuery } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router';
import { useApi } from '../../app/auth/AuthContext';
import { ReportItem } from './ReportItem';
import { type ReportScope, reportsQueryKey, reportsRefetchInterval } from './reportsQuery';
import styles from './reports.module.css';

const FILTERS: ReadonlyArray<{ scope: ReportScope | null; label: string }> = [
  { scope: null, label: 'Tất cả' },
  { scope: 'lesson', label: 'Bài học' },
  { scope: 'week', label: 'Tuần' },
  { scope: 'month', label: 'Tháng' },
];

/** Evaluation reports (US6, T125): after each lesson, each week and each month. */
export function ReportsPage() {
  const api = useApi();
  const [params, setParams] = useSearchParams();
  const asked = params.get('scope');
  const scope = FILTERS.find((f) => f.scope === asked)?.scope ?? null;

  const reports = useQuery({
    queryKey: [...reportsQueryKey, scope],
    queryFn: () => api.get('/reports', { query: scope ? { scope } : {} }),
    // always fresh: a lesson report is there as soon as the lesson is finished
    staleTime: 0,
    refetchInterval: (query) => reportsRefetchInterval(query.state.data),
  });

  return (
    <section className={styles.page}>
      <h1>Báo cáo</h1>
      <div className={styles.toolbar}>
        <div role="group" aria-label="Loại báo cáo" className={styles.filters}>
          {FILTERS.map((f) => (
            <button
              key={f.label}
              type="button"
              className={f.scope === scope ? 'btn' : 'btn btn-secondary'}
              aria-pressed={f.scope === scope}
              onClick={() => setParams(f.scope ? { scope: f.scope } : {}, { replace: true })}
            >
              {f.label}
            </button>
          ))}
        </div>
        <Link to="/settings/language">Đổi ngôn ngữ báo cáo</Link>
      </div>
      {reports.isPending && (
        <p role="status" className="page-status">
          Đang tải báo cáo…
        </p>
      )}
      {reports.isError && (
        <p role="alert" className="alert-error">
          Không tải được báo cáo.{' '}
          <button type="button" className="btn btn-secondary" onClick={() => void reports.refetch()}>
            Thử lại
          </button>
        </p>
      )}
      {reports.data?.length === 0 && (
        <p className="hint">
          Chưa có báo cáo nào. Báo cáo được tạo khi bạn hoàn thành một bài học, và vào đầu mỗi tuần, mỗi tháng có
          luyện tập.
        </p>
      )}
      {reports.data?.map((r) => (
        <ReportItem key={r.id} report={r} />
      ))}
    </section>
  );
}
