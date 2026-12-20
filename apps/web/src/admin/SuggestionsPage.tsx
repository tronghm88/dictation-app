import { useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { useAdminAuth } from './AdminAuthContext';
import type { AdminSuggestionPage, SuggestionStatus } from './adminClient';
import { SOURCE_LABEL, formatLength, libraryTitle } from './libraryFormat';
import { PageHeader } from './ui/PageHeader';
import { Badge, StatusBadge } from './ui/StatusBadge';
import type { StatusTone } from './ui/StatusBadge';
import type { IconName } from './ui/Icon';
import ui from './ui/ui.module.css';
import styles from './SuggestionsPage.module.css';

export const suggestionsQueryKey = ['admin', 'suggestions'] as const;

export const SUGGESTION_STATUS_LABEL: Record<SuggestionStatus, string> = {
  pending: 'Chờ duyệt',
  approved: 'Đã duyệt',
  rejected: 'Đã từ chối',
};

/** Status colour and icon (MASTER.md §2.3): waiting = amber, approved = green, rejected = red. */
export const SUGGESTION_STATUS_TONE: Record<SuggestionStatus, { tone: StatusTone; icon: IconName }> = {
  pending: { tone: 'warning', icon: 'clock' },
  approved: { tone: 'success', icon: 'check' },
  rejected: { tone: 'error', icon: 'x' },
};

/** A suggestion status as a badge: semantic colour, icon and its text. */
export function SuggestionStatusBadge({ status }: { status: SuggestionStatus }) {
  const { tone, icon } = SUGGESTION_STATUS_TONE[status];
  return (
    <StatusBadge tone={tone} icon={icon}>
      {SUGGESTION_STATUS_LABEL[status]}
    </StatusBadge>
  );
}

const dateFmt = new Intl.DateTimeFormat('vi-VN', { dateStyle: 'short', timeStyle: 'short' });

/** Learners' suggestions for the library (spec 004 US4, FR-015, FR-047). */
export function SuggestionsPage() {
  const { client } = useAdminAuth();
  const [status, setStatus] = useState<SuggestionStatus>('pending');
  const suggestions = useQuery({
    queryKey: [...suggestionsQueryKey, status],
    queryFn: () => client.get<AdminSuggestionPage>('/suggestions', { status }),
    placeholderData: keepPreviousData,
  });
  const data = suggestions.data;

  return (
    <>
      <PageHeader
        title="Đề xuất của người học"
        description={data ? `Đang chờ duyệt: ${data.pendingCount}` : undefined}
      />
      {suggestions.isError && !data && (
        <p role="alert" className="alert-error">
          Không tải được danh sách đề xuất. Hãy thử lại.
        </p>
      )}
      <section className={ui.card}>
        <div className={ui.toolbar}>
          <div className="field">
            <label className="field-label" htmlFor="suggestions-status">
              Trạng thái
            </label>
            <select
              id="suggestions-status"
              className="input"
              value={status}
              onChange={(e) => setStatus(e.target.value as SuggestionStatus)}
            >
              {(Object.keys(SUGGESTION_STATUS_LABEL) as SuggestionStatus[]).map((s) => (
                <option key={s} value={s}>
                  {SUGGESTION_STATUS_LABEL[s]}
                </option>
              ))}
            </select>
          </div>
        </div>
        {suggestions.isPending && (
          <p role="status" className={`page-status ${ui.empty}`} aria-busy="true">
            Đang tải…
          </p>
        )}
        {data && data.items.length === 0 && <p className={ui.empty}>Không có đề xuất nào.</p>}
        {data && data.items.length > 0 && (
          <div className={ui.tableWrap}>
            <table className={ui.table}>
              <thead>
                <tr>
                  <th scope="col">Tiêu đề</th>
                  <th scope="col">Loại</th>
                  <th scope="col" className={styles.numHead}>
                    Độ dài
                  </th>
                  <th scope="col">Người đề xuất</th>
                  <th scope="col">Trình độ gợi ý</th>
                  <th scope="col">Ngày đề xuất</th>
                  <th scope="col">Trạng thái</th>
                </tr>
              </thead>
              <tbody>
                {data.items.map((s) => (
                  <tr key={s.id}>
                    <td className={styles.title}>
                      <Link to={`/admin/suggestions/${encodeURIComponent(s.id)}`}>
                        {libraryTitle(s.lesson)}
                      </Link>
                    </td>
                    <td>{SOURCE_LABEL[s.lesson.source]}</td>
                    <td className={`${ui.num} ${styles.numCell}`}>{formatLength(s.lesson.durationS)}</td>
                    <td className={ui.muted}>{s.learner}</td>
                    <td>
                      {s.levelEstimate ? (
                        <Badge tone="blue">{s.levelEstimate.level}</Badge>
                      ) : (
                        <span className={ui.muted}>—</span>
                      )}
                    </td>
                    <td className={ui.mono}>{dateFmt.format(new Date(s.createdAt))}</td>
                    <td>
                      <SuggestionStatusBadge status={s.status} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}
