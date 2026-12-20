import { useState } from 'react';
import type { FormEvent } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useLocation } from 'react-router';
import { isApiError, problemCode, problemMember } from '../api';
import { AdminEditLink } from './AdminEditLink';
import { useAdminAuth } from './AdminAuthContext';
import type { AdminLibraryItem, AdminLibraryPage, VideoStatus } from './adminClient';
import { LIBRARY_STATUS_LABEL, SOURCE_LABEL, formatLength, libraryTitle } from './libraryFormat';
import { CATEGORY_NONE, LEVEL_NOT_SET, categoriesQueryKey, useCategories } from './MetaFields';
import { useAdminReportCount } from './useAdminReportCount';
import { Badge, StatusBadge } from './ui/StatusBadge';
import type { StatusTone } from './ui/StatusBadge';
import type { IconName } from './ui/Icon';
import { Icon } from './ui/Icon';
import { PageHeader } from './ui/PageHeader';
import ui from './ui/ui.module.css';
import styles from './LibraryPage.module.css';

export const libraryQueryKey = ['admin', 'library'] as const;

const URL_MAX_LENGTH = 2048;
/** ui-text `suggest.duplicate` ("This video is already in the library."). */
const ALREADY_IN_LIBRARY = 'Video này đã có trong thư viện.';

const STATUS_LOOK: Record<VideoStatus, { tone: StatusTone; icon: IconName }> = {
  queued: { tone: 'warning', icon: 'clock' },
  processing: { tone: 'warning', icon: 'refresh' },
  ready: { tone: 'success', icon: 'check' },
  failed: { tone: 'error', icon: 'alert' },
};

/** Lesson status with a semantic colour, an icon and its text (MASTER.md §2.3). */
export function LibraryStatusBadge({ status }: { status: VideoStatus }) {
  const look = STATUS_LOOK[status];
  return (
    <StatusBadge tone={look.tone} icon={look.icon}>
      {LIBRARY_STATUS_LABEL[status]}
    </StatusBadge>
  );
}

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
    <form className={ui.card} onSubmit={onSubmit} noValidate aria-labelledby="library-add-title">
      <div className={ui.cardHeader}>
        <h2 id="library-add-title">Thêm link YouTube</h2>
      </div>
      <div className={ui.cardBody}>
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
        <div className={styles.addRow}>
          <div className={`field ${styles.grow}`}>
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
            <Icon name="plus" />
            {add.isPending ? 'Đang thêm…' : 'Thêm vào thư viện'}
          </button>
        </div>
      </div>
    </form>
  );
}

/** Select value for "no category"; category ids are UUIDs. */
const NO_CATEGORY = 'none';

interface BulkCategoryProps {
  videoIds: string[];
  /** Called after a successful change. */
  onDone(): void;
}

/** One category, or none, for all selected lessons (fast 20261216-212457). */
function BulkCategoryForm({ videoIds, onDone }: BulkCategoryProps) {
  const { client } = useAdminAuth();
  const queryClient = useQueryClient();
  const categories = useCategories();
  const [choice, setChoice] = useState('');
  const [message, setMessage] = useState<Message | null>(null);
  const options = categories.data?.items ?? [];

  const save = useMutation({
    mutationFn: (body: { videoIds: string[]; categoryId: string | null }) =>
      client.put<{ updated: number }>('/library/category', body),
    onSuccess: (_res, { videoIds: ids, categoryId }) => {
      const name = options.find((c) => c.id === categoryId)?.name ?? CATEGORY_NONE;
      setMessage({ kind: 'success', text: `Đã đặt chủ đề “${name}” cho ${ids.length} bài.` });
      onDone();
    },
    onError: (err) => {
      const code = problemCode(err);
      if (code === 'category_not_found') setChoice('');
      setMessage({
        kind: 'error',
        text:
          code === 'category_not_found'
            ? 'Chủ đề này không còn nữa. Hãy chọn chủ đề khác.'
            : code === 'not_found'
              ? 'Có bài không còn trong thư viện. Chưa có gì thay đổi; hãy chọn lại.'
              : 'Không đặt được chủ đề. Hãy thử lại.',
      });
    },
    // also after an error: the list or the categories may be old
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: libraryQueryKey });
      void queryClient.invalidateQueries({ queryKey: categoriesQueryKey });
    },
  });

  function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!choice) {
      setMessage({ kind: 'error', text: 'Hãy chọn chủ đề.' });
      return;
    }
    setMessage(null);
    save.mutate({ videoIds, categoryId: choice === NO_CATEGORY ? null : choice });
  }

  return (
    <form onSubmit={onSubmit} noValidate aria-label="Đặt chủ đề cho nhiều bài">
      {(message || categories.isError) && (
        <div className={styles.messages}>
          {message && (
            <p
              role={message.kind === 'error' ? 'alert' : 'status'}
              className={message.kind === 'error' ? 'alert-error' : 'alert-success'}
            >
              {message.text}
            </p>
          )}
          {categories.isError && (
            <p role="alert" className="alert-error">
              Không tải được danh sách chủ đề. Hãy thử lại.
            </p>
          )}
        </div>
      )}
      <div className={videoIds.length > 0 ? `${ui.toolbar} ${ui.bulkBar}` : ui.toolbar}>
        <div className="field">
          <label className="field-label" htmlFor="library-bulk-category">
            Chủ đề cho các bài đã chọn
          </label>
          <select
            id="library-bulk-category"
            className="input"
            value={choice}
            onChange={(e) => {
              setChoice(e.target.value);
              setMessage(null);
            }}
          >
            <option value="">Chọn chủ đề…</option>
            <option value={NO_CATEGORY}>{CATEGORY_NONE}</option>
            {options.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </div>
        <button type="submit" className="btn" disabled={videoIds.length === 0 || save.isPending}>
          <Icon name="tag" />
          Đặt chủ đề cho {videoIds.length} bài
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
  const [selected, setSelected] = useState<string[]>([]);
  const reports = useAdminReportCount();
  const library = useQuery({
    queryKey: [...libraryQueryKey, page],
    queryFn: () => client.get<AdminLibraryPage>('/library', { page }),
    placeholderData: keepPreviousData,
  });
  const data = library.data;
  // only lessons the admin can see: one that left the list is not selected any more
  const chosen = (data?.items ?? []).filter((i) => selected.includes(i.id)).map((i) => i.id);
  const allChosen = data !== undefined && data.items.length > 0 && chosen.length === data.items.length;
  const toggle = (id: string) =>
    setSelected(chosen.includes(id) ? chosen.filter((x) => x !== id) : [...chosen, id]);
  const openPage = (next: number) => {
    setSelected([]);
    setPage(next);
  };
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;

  return (
    <>
      <PageHeader title="Thư viện bài học" />
      {notice && (
        <p role="status" className="alert-success">
          {notice}
        </p>
      )}
      <AddLibraryLinkForm />
      <section className={ui.card} aria-labelledby="library-list-title">
        <div className={ui.cardHeader}>
          <h2 id="library-list-title">Bài trong thư viện</h2>
        </div>
        {library.isError && !data && (
          <div className={ui.cardBody}>
            <p role="alert" className="alert-error">
              Không tải được thư viện. Hãy thử lại.
            </p>
          </div>
        )}
        {library.isPending && (
          <p role="status" className={`page-status ${ui.empty}`} aria-busy="true">
            Đang tải…
          </p>
        )}
        {data && data.items.length === 0 && <p className={ui.empty}>Thư viện chưa có bài nào.</p>}
        {data && data.items.length > 0 && (
          <BulkCategoryForm videoIds={chosen} onDone={() => setSelected([])} />
        )}
        {data && data.items.length > 0 && (
          <div className={ui.tableWrap}>
            <table className={ui.table}>
              <thead>
                <tr>
                  <th scope="col" className={styles.checkCol}>
                    <input
                      type="checkbox"
                      aria-label="Chọn tất cả bài trong trang này"
                      checked={allChosen}
                      onChange={() => setSelected(allChosen ? [] : data.items.map((i) => i.id))}
                    />
                  </th>
                  <th scope="col">Tiêu đề</th>
                  <th scope="col">Loại</th>
                  <th scope="col" className={styles.numCell}>
                    Độ dài
                  </th>
                  <th scope="col">Trạng thái</th>
                  <th scope="col">Chủ đề</th>
                  <th scope="col">Trình độ</th>
                  <th scope="col" className={styles.numCell}>
                    Người học đã bắt đầu
                  </th>
                  <th scope="col">Ngày thêm</th>
                </tr>
              </thead>
              <tbody>
                {data.items.map((item) => {
                  const isChosen = chosen.includes(item.id);
                  return (
                    <tr key={item.id} className={isChosen ? ui.rowSelected : undefined}>
                      <td className={styles.checkCol}>
                        <input
                          type="checkbox"
                          aria-label={`Chọn ${libraryTitle(item)}`}
                          checked={isChosen}
                          onChange={() => toggle(item.id)}
                        />
                      </td>
                      <td className={styles.titleCell}>
                        <Link
                          className={styles.titleLink}
                          to={`/admin/library/${encodeURIComponent(item.id)}`}
                        >
                          {libraryTitle(item)}
                        </Link>
                        {item.status === 'ready' && item.removedAt === null && (
                          <div className={styles.rowLink}>
                            <AdminEditLink videoId={item.id} openReports={reports.byVideo(item.id)} />
                          </div>
                        )}
                      </td>
                      <td>
                        <Badge>{SOURCE_LABEL[item.source]}</Badge>
                      </td>
                      <td className={`${ui.num} ${styles.numCell}`}>{formatLength(item.durationS)}</td>
                      <td>
                        <LibraryStatusBadge status={item.status} />
                      </td>
                      <td className={styles.nowrapCell}>
                        {item.category ? (
                          <Badge tone="meadow">{item.category.name}</Badge>
                        ) : (
                          <span className={ui.muted}>{CATEGORY_NONE}</span>
                        )}
                      </td>
                      <td className={styles.levelCell}>
                        {item.cefrLevel ? (
                          <Badge tone="blue">{item.cefrLevel}</Badge>
                        ) : (
                          <span className={ui.muted}>{LEVEL_NOT_SET}</span>
                        )}
                        {!item.cefrLevel && item.levelEstimate && (
                          <span className="hint"> (gợi ý {item.levelEstimate.level})</span>
                        )}
                      </td>
                      <td className={`${ui.num} ${styles.numCell}`}>{item.learnersStarted}</td>
                      <td className={`${ui.mono} ${styles.dateCell}`}>
                        {dateFmt.format(new Date(item.createdAt))}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {data && pages > 1 && (
          <nav className={`${ui.pager} ${styles.pager}`} aria-label="Phân trang">
            <span>
              Trang {page} / {pages}
            </span>
            <button
              type="button"
              className="btn btn-secondary"
              disabled={page <= 1}
              onClick={() => openPage(page - 1)}
            >
              <Icon name="chevronLeft" />
              Trang trước
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              disabled={page >= pages}
              onClick={() => openPage(page + 1)}
            >
              Trang sau
              <Icon name="chevronRight" />
            </button>
          </nav>
        )}
      </section>
    </>
  );
}
