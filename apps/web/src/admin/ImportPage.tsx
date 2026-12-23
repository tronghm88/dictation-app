import { useEffect, useRef, useState } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams } from 'react-router';
import { isApiError, problemCode } from '../api';
import { useAdminAuth } from './AdminAuthContext';
import {
  ITEM_STATES,
  ITEM_STATE_LABEL,
  ImportCategoryBadge,
  ImportStateBadge,
  ItemStateBadge,
  importName,
  itemReason,
  reasonText,
} from './importFormat';
import type { ImportAction, PlaylistImport, PlaylistImportPage, PlaylistItemState } from './importsApi';
import {
  IMPORT_ITEMS_PAGE_SIZE,
  formatDay,
  importQueryKey,
  importsApi,
  importsQueryKey,
  warningsQueryKey,
} from './importsApi';
import { formatLength } from './libraryFormat';
import { Icon } from './ui/Icon';
import { PageHeader } from './ui/PageHeader';
import ui from './ui/ui.module.css';
import styles from './ImportPage.module.css';

const ACTIVE_REFRESH_MS = 30_000;
const ACTIVE_STATES = new Set<PlaylistImport['state']>(['listing', 'queued', 'running']);
const DAY_MS = 86_400_000;
const CANCEL_QUESTION = 'Huỷ import? Các bài đã tạo vẫn ở trong thư viện; video đang chờ sẽ bị bỏ.';

/** Whole days from expectedStart to expectedEnd (both counted); else toAdd / daily budget. */
function expectedDays(imp: PlaylistImport, budget: number | undefined): number | null {
  if (imp.expectedStart && imp.expectedEnd) {
    const start = Date.parse(imp.expectedStart.slice(0, 10));
    const end = Date.parse(imp.expectedEnd.slice(0, 10));
    if (Number.isFinite(start) && Number.isFinite(end) && end >= start)
      return Math.round((end - start) / DAY_MS) + 1;
  }
  if (budget && budget > 0) return Math.ceil(imp.counts.toAdd / budget);
  return null;
}

function confirmText(imp: PlaylistImport, budget: number | undefined): string {
  const { found, toAdd, leftOut } = imp.counts;
  const base = `Tìm thấy ${found} video. Sẽ thêm ${toAdd}, bỏ qua ${leftOut}.`;
  const days = expectedDays(imp, budget);
  if (days === null || !imp.expectedEnd) return base;
  return `${base} Dự kiến ${days} ngày (xong khoảng ${formatDay(imp.expectedEnd)}).`;
}

function actionError(err: unknown): string {
  if (problemCode(err) === 'invalid_state') return 'Trạng thái import vừa thay đổi. Đã tải lại, hãy thử lại.';
  return 'Không thực hiện được. Hãy thử lại.';
}

/** One playlist / channel import (spec 006 US3): summary, confirm step, actions and items. */
export function ImportPage() {
  const { id = '' } = useParams();
  const { client } = useAdminAuth();
  const api = importsApi(client);
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [state, setState] = useState<PlaylistItemState | ''>('');
  const [page, setPage] = useState(1);
  const [askCancel, setAskCancel] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const key = [...importQueryKey(id), state, page] as const;
  const detail = useQuery({
    queryKey: key,
    queryFn: (): Promise<PlaylistImportPage> => api.get(id, { state: state || undefined, page }),
    placeholderData: keepPreviousData,
    refetchInterval: (q) =>
      q.state.data && ACTIVE_STATES.has(q.state.data.import.state) ? ACTIVE_REFRESH_MS : false,
  });
  // The daily budget, for the days estimate when the api gives no dates.
  const list = useQuery({ queryKey: importsQueryKey, queryFn: () => api.list() });
  const data = detail.data;
  const imp = data?.import;

  // Opening an import with unseen failures marks them seen once (FR-037: the banner goes away).
  const seen = useRef<string | null>(null);
  const unseen = imp?.hasUnseenFailures === true;
  useEffect(() => {
    if (!unseen || seen.current === id) return;
    seen.current = id;
    void importsApi(client)
      .failuresSeen(id)
      .then(() => queryClient.invalidateQueries({ queryKey: warningsQueryKey }))
      .catch(() => {
        // Not important: the banner stays until the next visit.
      });
  }, [unseen, id, client, queryClient]);

  const reload = () => {
    void queryClient.invalidateQueries({ queryKey: importsQueryKey });
    void queryClient.invalidateQueries({ queryKey: warningsQueryKey });
  };

  const act = useMutation({
    mutationFn: (action: ImportAction) => api.act(id, action),
    onSuccess: (next) => {
      setError(null);
      setAskCancel(false);
      queryClient.setQueryData<PlaylistImportPage>(key, (old) => (old ? { ...old, import: next } : old));
      reload();
    },
    onError: (err) => {
      setAskCancel(false);
      setError(actionError(err));
      reload();
    },
  });

  const remove = useMutation({
    mutationFn: () => api.remove(id),
    onSuccess: () => {
      queryClient.removeQueries({ queryKey: importQueryKey(id) });
      void queryClient.invalidateQueries({ queryKey: importsQueryKey });
      void navigate('/admin/imports', { replace: true });
    },
    onError: (err) => {
      setError(actionError(err));
      reload();
    },
  });

  const busy = act.isPending || remove.isPending;
  const pages = data ? Math.max(1, Math.ceil(data.total / IMPORT_ITEMS_PAGE_SIZE)) : 1;
  const back = (
    <Link to="/admin/imports" className={styles.back}>
      <Icon name="arrowLeft" size={16} />
      Nhập từ YouTube
    </Link>
  );

  if (detail.isPending) {
    return (
      <>
        <PageHeader title="Nhập từ YouTube" back={back} />
        <p role="status" className="page-status" aria-busy="true">
          Đang tải…
        </p>
      </>
    );
  }
  if (!imp || !data) {
    const notFound = isApiError(detail.error) && detail.error.status === 404;
    return (
      <>
        <PageHeader title="Nhập từ YouTube" back={back} />
        <p role="alert" className="alert-error">
          {notFound ? 'Không tìm thấy import này.' : 'Không tải được import. Hãy thử lại.'}
        </p>
      </>
    );
  }

  const reasons = Object.entries(imp.leftOutByReason).filter(([, n]) => n > 0);
  const counts: [string, number][] = [
    ['Tìm thấy', imp.counts.found],
    ['Sẽ thêm', imp.counts.toAdd],
    [ITEM_STATE_LABEL.waiting, imp.counts.waiting],
    [ITEM_STATE_LABEL.processing, imp.counts.processing],
    [ITEM_STATE_LABEL.ready, imp.counts.ready],
    [ITEM_STATE_LABEL.failed, imp.counts.failed],
    [ITEM_STATE_LABEL.left_out, imp.counts.leftOut],
    [ITEM_STATE_LABEL.dropped, imp.counts.dropped],
  ];
  const canPause = imp.state === 'queued' || imp.state === 'running';
  const canResume = imp.state === 'paused';
  const canCancel = canPause || canResume;

  return (
    <>
      <PageHeader
        title={importName(imp)}
        back={back}
        actions={
          canCancel ? (
            <>
              {canPause && (
                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={busy}
                  onClick={() => act.mutate('pause')}
                >
                  Tạm dừng
                </button>
              )}
              {canResume && (
                <button type="button" className="btn" disabled={busy} onClick={() => act.mutate('resume')}>
                  Tiếp tục
                </button>
              )}
              <button
                type="button"
                className="btn btn-secondary"
                disabled={busy}
                onClick={() => {
                  setError(null);
                  setAskCancel(true);
                }}
              >
                <Icon name="x" size={16} />
                Huỷ import
              </button>
            </>
          ) : undefined
        }
      />
      {error && (
        <p role="alert" className="alert-error">
          {error}
        </p>
      )}
      {imp.state === 'paused' && imp.queuePosition === 1 && (
        <p role="status" className="alert-info">
          Import này đang tạm dừng nên các import sau phải chờ.
        </p>
      )}

      <section className={ui.card} aria-label="Tóm tắt import">
        <div className={`${ui.cardBody} ${styles.summary}`}>
          <div className={styles.summaryHead}>
            <ImportStateBadge imp={imp} />
            <ImportCategoryBadge imp={imp} />
            <a className={styles.source} href={imp.sourceUrl} target="_blank" rel="noreferrer noopener">
              {imp.sourceUrl}
              <Icon name="externalLink" size={14} />
            </a>
          </div>

          {imp.state === 'list_failed' && (
            <>
              {imp.listError && (
                <p role="alert" className="alert-error">
                  {imp.listError}
                </p>
              )}
              <div className={styles.buttons}>
                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={busy}
                  onClick={() => remove.mutate()}
                >
                  Huỷ bỏ
                </button>
              </div>
            </>
          )}

          {imp.state === 'awaiting_confirmation' && (
            <div className={styles.confirm}>
              <p className={styles.confirmText}>{confirmText(imp, list.data?.playlistDailyBudget)}</p>
              <div className={styles.buttons}>
                <button type="button" className="btn" disabled={busy} onClick={() => act.mutate('confirm')}>
                  <Icon name="play" size={16} />
                  Bắt đầu nhập
                </button>
                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={busy}
                  onClick={() => remove.mutate()}
                >
                  Huỷ bỏ
                </button>
              </div>
            </div>
          )}

          {imp.truncated && (
            <p role="status" className="alert-info">
              Danh sách có hơn {imp.counts.found} video; chỉ lấy {imp.counts.found} video đầu.
            </p>
          )}

          {imp.state !== 'listing' && imp.state !== 'list_failed' && (
            <dl className={styles.counts}>
              {counts.map(([label, n]) => (
                <div key={label} className={styles.count}>
                  <dt>{label}</dt>
                  <dd className={ui.num}>{n}</dd>
                </div>
              ))}
              <div className={styles.count}>
                <dt>Dự kiến xong</dt>
                <dd className={ui.mono}>{formatDay(imp.expectedEnd)}</dd>
              </div>
            </dl>
          )}
          {reasons.length > 0 && (
            <ul className={styles.reasons} aria-label={ITEM_STATE_LABEL.left_out}>
              {reasons.map(([code, n]) => (
                <li key={code}>
                  {reasonText(code)}: <span className={ui.num}>{n}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>

      {imp.state !== 'listing' && imp.state !== 'list_failed' && (
        <section className={ui.card} aria-labelledby="import-items-title">
          <div className={ui.cardHeader}>
            <h2 id="import-items-title">Video</h2>
          </div>
          <div className={ui.toolbar}>
            <div className="field">
              <label className="field-label" htmlFor="import-item-state">
                Trạng thái
              </label>
              <select
                id="import-item-state"
                className="input"
                value={state}
                onChange={(e) => {
                  setState(e.target.value as PlaylistItemState | '');
                  setPage(1);
                }}
              >
                <option value="">Tất cả</option>
                {ITEM_STATES.map((s) => (
                  <option key={s} value={s}>
                    {ITEM_STATE_LABEL[s]}
                  </option>
                ))}
              </select>
            </div>
          </div>
          {data.items.length === 0 ? (
            <p className={ui.empty}>Không có video nào.</p>
          ) : (
            <div className={ui.tableWrap}>
              <table className={ui.table}>
                <thead>
                  <tr>
                    <th scope="col" className={styles.numCell}>
                      #
                    </th>
                    <th scope="col">Video</th>
                    <th scope="col" className={styles.numCell}>
                      Độ dài
                    </th>
                    <th scope="col">Trạng thái</th>
                    <th scope="col">Lý do</th>
                  </tr>
                </thead>
                <tbody>
                  {data.items.map((it) => (
                    <tr key={it.position}>
                      <td className={`${ui.num} ${styles.numCell}`}>{it.position}</td>
                      <td className={styles.titleCell}>
                        {it.videoId ? (
                          <Link
                            className={styles.titleLink}
                            to={`/admin/library/${encodeURIComponent(it.videoId)}`}
                          >
                            {it.title || it.youtubeId}
                          </Link>
                        ) : (
                          <span>{it.title || it.youtubeId}</span>
                        )}
                      </td>
                      <td className={`${ui.num} ${styles.numCell}`}>{formatLength(it.durationS)}</td>
                      <td className={styles.nowrapCell}>
                        <ItemStateBadge state={it.state} />
                      </td>
                      <td className={styles.reasonCell}>{itemReason(it)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {pages > 1 && (
            <nav className={`${ui.pager} ${styles.pager}`} aria-label="Phân trang">
              <span>
                Trang {page} / {pages}
              </span>
              <button
                type="button"
                className="btn btn-secondary"
                disabled={page <= 1}
                onClick={() => setPage(page - 1)}
              >
                <Icon name="chevronLeft" />
                Trang trước
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                disabled={page >= pages}
                onClick={() => setPage(page + 1)}
              >
                Trang sau
                <Icon name="chevronRight" />
              </button>
            </nav>
          )}
        </section>
      )}

      {askCancel && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="cancel-import-title"
          className={`${ui.dialog} ${styles.modal}`}
        >
          <div className={ui.dialogBody}>
            <p className={styles.question} id="cancel-import-title">
              {CANCEL_QUESTION}
            </p>
          </div>
          <div className={ui.dialogFooter}>
            <button type="button" className="btn btn-secondary" onClick={() => setAskCancel(false)}>
              Đóng
            </button>
            <button
              type="button"
              className="btn btn-danger"
              disabled={busy}
              onClick={() => act.mutate('cancel')}
            >
              Huỷ import
            </button>
          </div>
        </div>
      )}
    </>
  );
}
