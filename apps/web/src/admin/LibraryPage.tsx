import { useState } from 'react';
import type { FormEvent } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useLocation } from 'react-router';
import { isApiError, problemCode, problemMember } from '../api';
import { useAdminAuth } from './AdminAuthContext';
import type { AdminLibraryItem, AdminLibraryPage } from './adminClient';
import { LIBRARY_STATUS_LABEL, SOURCE_LABEL, formatLength, libraryTitle } from './libraryFormat';
import { CATEGORY_NONE, LEVEL_NOT_SET } from './MetaFields';
import styles from './admin.module.css';

export const libraryQueryKey = ['admin', 'library'] as const;

const URL_MAX_LENGTH = 2048;
/** ui-text `suggest.duplicate` ("This video is already in the library."). */
const ALREADY_IN_LIBRARY = 'Video này đã có trong thư viện.';

const dateFmt = new Intl.DateTimeFormat('vi-VN', { dateStyle: 'short', timeStyle: 'short' });

type Message = { kind: 'error' | 'success'; text: string; existingId?: string };

function addErrorMessage(err: unknown): Message {
  if (problemCode(err) === 'already_in_library') {
    const id = problemMember(err, 'videoId');
    return { kind: 'error', text: ALREADY_IN_LIBRARY, existingId: typeof id === 'string' ? id : undefined };
  }
  if (isApiError(err) && err.status === 422) {
    return { kind: 'error', text: err.detail ?? 'Link này không phải video YouTube hợp lệ.' };
  }
  return { kind: 'error', text: 'Không thêm được video. Hãy thử lại.' };
}

/** Add a YouTube link to the library (spec 004 FR-006): no quota, prepared by the worker. */
function AddLibraryLinkForm() {
  const { client } = useAdminAuth();
  const queryClient = useQueryClient();
  const [url, setUrl] = useState('');
  const [message, setMessage] = useState<Message | null>(null);

  const add = useMutation({
    mutationFn: (value: string) => client.post<AdminLibraryItem>('/library/youtube', { url: value }),
    onSuccess: () => {
      setUrl('');
      setMessage({
        kind: 'success',
        text: 'Đã thêm vào thư viện. Video sẽ được xử lý ở lần chạy tiếp theo của worker.',
      });
      void queryClient.invalidateQueries({ queryKey: libraryQueryKey });
    },
    onError: (err) => setMessage(addErrorMessage(err)),
  });

  function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const value = url.trim();
    if (!value) {
      setMessage({ kind: 'error', text: 'Hãy dán link video YouTube.' });
      return;
    }
    setMessage(null);
    add.mutate(value);
  }

  return (
    <form onSubmit={onSubmit} noValidate aria-labelledby="library-add-title">
      <h2 id="library-add-title">Thêm link YouTube</h2>
      {message && (
        <p
          id="library-add-message"
          role={message.kind === 'error' ? 'alert' : 'status'}
          className={message.kind === 'error' ? 'alert-error' : 'alert-success'}
        >
          {message.text}
          {message.existingId && (
            <>
              {' '}
              <Link to={`/admin/library/${encodeURIComponent(message.existingId)}`}>Mở bài đã có</Link>
            </>
          )}
        </p>
      )}
      <div className={styles.toolbar}>
        <div className="field">
          <label className="field-label" htmlFor="library-url">
            Link YouTube
          </label>
          <input
            id="library-url"
            className="input"
            type="url"
            value={url}
            maxLength={URL_MAX_LENGTH}
            autoComplete="off"
            spellCheck={false}
            placeholder="https://www.youtube.com/watch?v=…"
            aria-invalid={message?.kind === 'error' ? true : undefined}
            aria-describedby={message ? 'library-add-message' : undefined}
            onChange={(e) => {
              setUrl(e.target.value);
              setMessage(null);
            }}
          />
        </div>
        <button type="submit" className="btn" disabled={add.isPending}>
          {add.isPending ? 'Đang thêm…' : 'Thêm vào thư viện'}
        </button>
      </div>
    </form>
  );
}

/** Library lessons for the admin (spec 004 US1, FR-008): title, type, length, status, learners. */
export function LibraryPage() {
  const { client } = useAdminAuth();
  const location = useLocation();
  const notice = (location.state as { notice?: string } | null)?.notice;
  const [page, setPage] = useState(1);
  const library = useQuery({
    queryKey: [...libraryQueryKey, page],
    queryFn: () => client.get<AdminLibraryPage>('/library', { page }),
    placeholderData: keepPreviousData,
  });
  const data = library.data;
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;

  return (
    <>
      <h1>Thư viện bài học</h1>
      {notice && (
        <p role="status" className="alert-success">
          {notice}
        </p>
      )}
      <AddLibraryLinkForm />
      <h2>Bài trong thư viện</h2>
      {library.isError && !data && (
        <p role="alert" className="alert-error">
          Không tải được thư viện. Hãy thử lại.
        </p>
      )}
      {library.isPending && (
        <p role="status" className="page-status">
          Đang tải…
        </p>
      )}
      {data && data.items.length === 0 && <p>Thư viện chưa có bài nào.</p>}
      {data && data.items.length > 0 && (
        <table className={styles.table}>
          <thead>
            <tr>
              <th scope="col">Tiêu đề</th>
              <th scope="col">Loại</th>
              <th scope="col">Độ dài</th>
              <th scope="col">Trạng thái</th>
              <th scope="col">Chủ đề</th>
              <th scope="col">Trình độ</th>
              <th scope="col">Người học đã bắt đầu</th>
              <th scope="col">Ngày thêm</th>
            </tr>
          </thead>
          <tbody>
            {data.items.map((item) => (
              <tr key={item.id}>
                <td>
                  <Link to={`/admin/library/${encodeURIComponent(item.id)}`}>{libraryTitle(item)}</Link>
                </td>
                <td>{SOURCE_LABEL[item.source]}</td>
                <td>{formatLength(item.durationS)}</td>
                <td>
                  <span className={styles.badge}>{LIBRARY_STATUS_LABEL[item.status]}</span>
                </td>
                <td>{item.category?.name ?? CATEGORY_NONE}</td>
                <td>
                  {item.cefrLevel ?? LEVEL_NOT_SET}
                  {!item.cefrLevel && item.levelEstimate && (
                    <span className="hint"> (gợi ý {item.levelEstimate.level})</span>
                  )}
                </td>
                <td>{item.learnersStarted}</td>
                <td>{dateFmt.format(new Date(item.createdAt))}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {data && pages > 1 && (
        <nav className={styles.pager} aria-label="Phân trang">
          <button
            type="button"
            className="btn btn-secondary"
            disabled={page <= 1}
            onClick={() => setPage(page - 1)}
          >
            Trang trước
          </button>
          <span>
            Trang {page} / {pages}
          </span>
          <button
            type="button"
            className="btn btn-secondary"
            disabled={page >= pages}
            onClick={() => setPage(page + 1)}
          >
            Trang sau
          </button>
        </nav>
      )}
    </>
  );
}
