import { useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { useAdminAuth } from './AdminAuthContext';
import type { AdminSuggestionPage, SuggestionStatus } from './adminClient';
import { SOURCE_LABEL, formatLength, libraryTitle } from './libraryFormat';
import styles from './admin.module.css';

export const suggestionsQueryKey = ['admin', 'suggestions'] as const;

export const SUGGESTION_STATUS_LABEL: Record<SuggestionStatus, string> = {
  pending: 'Chờ duyệt',
  approved: 'Đã duyệt',
  rejected: 'Đã từ chối',
};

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
      <h1>Đề xuất của người học</h1>
      {data && <p className="hint">Đang chờ duyệt: {data.pendingCount}</p>}
      <div className={styles.toolbar}>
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
      {suggestions.isError && !data && (
        <p role="alert" className="alert-error">
          Không tải được danh sách đề xuất. Hãy thử lại.
        </p>
      )}
      {suggestions.isPending && (
        <p role="status" className="page-status">
          Đang tải…
        </p>
      )}
      {data && data.items.length === 0 && <p>Không có đề xuất nào.</p>}
      {data && data.items.length > 0 && (
        <table className={styles.table}>
          <thead>
            <tr>
              <th scope="col">Tiêu đề</th>
              <th scope="col">Loại</th>
              <th scope="col">Độ dài</th>
              <th scope="col">Người đề xuất</th>
              <th scope="col">Trình độ gợi ý</th>
              <th scope="col">Ngày đề xuất</th>
              <th scope="col">Trạng thái</th>
            </tr>
          </thead>
          <tbody>
            {data.items.map((s) => (
              <tr key={s.id}>
                <td>
                  <Link to={`/admin/suggestions/${encodeURIComponent(s.id)}`}>{libraryTitle(s.lesson)}</Link>
                </td>
                <td>{SOURCE_LABEL[s.lesson.source]}</td>
                <td>{formatLength(s.lesson.durationS)}</td>
                <td>{s.learner}</td>
                <td>{s.levelEstimate?.level ?? '—'}</td>
                <td>{dateFmt.format(new Date(s.createdAt))}</td>
                <td>
                  <span className={styles.badge}>{SUGGESTION_STATUS_LABEL[s.status]}</span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}
