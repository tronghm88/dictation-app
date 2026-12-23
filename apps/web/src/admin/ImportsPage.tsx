import { useState } from 'react';
import type { FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from 'react-router';
import { problemCode, problemMember } from '../api';
import { useAdminAuth } from './AdminAuthContext';
import { ImportCategoryBadge, ImportStateBadge, importName } from './importFormat';
import type { CreateImportRequest, PlaylistImport, PlaylistImportList } from './importsApi';
import { formatDay, importsApi, importsQueryKey } from './importsApi';
import { categoriesQueryKey, useCategories } from './MetaFields';
import { Icon } from './ui/Icon';
import { PageHeader } from './ui/PageHeader';
import ui from './ui/ui.module.css';
import styles from './ImportsPage.module.css';

const URL_MAX_LENGTH = 2048;
const NAME_MAX = 60;
/** Select value of "+ Tạo chủ đề mới…"; category ids are UUIDs. */
const NEW_CATEGORY = 'new';
/** While an import is being read or imported, the list is read again now and then. */
const ACTIVE_REFRESH_MS = 30_000;
const ACTIVE_STATES = new Set<PlaylistImport['state']>(['listing', 'queued', 'running']);

type Message = { text: string; importId?: string };

function createError(err: unknown): Message {
  const code = problemCode(err);
  if (code === 'not_a_list') return { text: 'Link này không phải playlist hoặc kênh YouTube.' };
  if (code === 'import_already_active') {
    const id = problemMember(err, 'importId');
    return { text: 'Danh sách này đang được nhập.', importId: typeof id === 'string' ? id : undefined };
  }
  if (code === 'category_not_found') return { text: 'Chủ đề này không còn nữa. Hãy chọn chủ đề khác.' };
  return { text: 'Không thực hiện được. Hãy thử lại.' };
}

/** Progress of an import after it is confirmed: ready / to add. */
function progress(imp: PlaylistImport): string {
  if (imp.state === 'listing' || imp.state === 'list_failed' || imp.state === 'awaiting_confirmation')
    return '—';
  return `${imp.counts.ready}/${imp.counts.toAdd}`;
}

/** "Read a playlist / channel" form with the required category (spec 006 FR-030, FR-031). */
function CreateImportForm() {
  const { client } = useAdminAuth();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const categories = useCategories();
  const [url, setUrl] = useState('');
  const [category, setCategory] = useState('');
  const [newName, setNewName] = useState('');
  const [message, setMessage] = useState<Message | null>(null);
  const options = [...(categories.data?.items ?? [])].sort((a, b) => a.position - b.position);

  const create = useMutation({
    mutationFn: (body: CreateImportRequest) => importsApi(client).create(body),
    onSuccess: (imp, body) => {
      void queryClient.invalidateQueries({ queryKey: importsQueryKey });
      if ('newCategoryName' in body) void queryClient.invalidateQueries({ queryKey: categoriesQueryKey });
      void navigate(`/admin/imports/${encodeURIComponent(imp.id)}`);
    },
    onError: (err) => {
      setMessage(createError(err));
      if (problemCode(err) === 'category_not_found') {
        setCategory('');
        void queryClient.invalidateQueries({ queryKey: categoriesQueryKey });
      }
    },
  });

  function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const value = url.trim();
    if (!value) {
      setMessage({ text: 'Hãy dán link playlist hoặc kênh YouTube.' });
      return;
    }
    if (!category) {
      setMessage({ text: 'Chọn chủ đề cho import này.' });
      return;
    }
    const name = newName.trim().replace(/\s+/g, ' ');
    if (category === NEW_CATEGORY && !name) {
      setMessage({ text: 'Hãy nhập tên chủ đề.' });
      return;
    }
    setMessage(null);
    create.mutate(
      category === NEW_CATEGORY
        ? { url: value, newCategoryName: name }
        : { url: value, categoryId: category },
    );
  }

  return (
    <form className={ui.card} onSubmit={onSubmit} noValidate aria-labelledby="import-add-title">
      <div className={ui.cardHeader}>
        <h2 id="import-add-title">Nhập playlist / kênh</h2>
      </div>
      <div className={ui.cardBody}>
        {message && (
          <p id="import-add-message" role="alert" className="alert-error">
            <span>
              {message.text}
              {message.importId && (
                <>
                  {' '}
                  <Link to={`/admin/imports/${encodeURIComponent(message.importId)}`}>Mở import</Link>
                </>
              )}
            </span>
          </p>
        )}
        {categories.isError && (
          <p role="alert" className="alert-error">
            Không tải được danh sách chủ đề. Hãy thử lại.
          </p>
        )}
        <div className={styles.formGrid}>
          <div className={`field ${styles.urlField}`}>
            <label className="field-label" htmlFor="import-url">
              Link playlist hoặc kênh YouTube
            </label>
            <input
              id="import-url"
              className="input"
              type="url"
              value={url}
              maxLength={URL_MAX_LENGTH}
              autoComplete="off"
              spellCheck={false}
              aria-describedby="import-url-help"
              onChange={(e) => {
                setUrl(e.target.value);
                setMessage(null);
              }}
            />
            <p id="import-url-help" className="hint">
              Ví dụ: youtube.com/playlist?list=… hoặc youtube.com/@ten-kenh
            </p>
          </div>
          <div className="field">
            <label className="field-label" htmlFor="import-category">
              Chủ đề (bắt buộc)
            </label>
            <select
              id="import-category"
              className="input"
              required
              aria-required="true"
              value={category}
              onChange={(e) => {
                setCategory(e.target.value);
                setMessage(null);
              }}
            >
              <option value="">— Chọn chủ đề —</option>
              {options.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
              <option value={NEW_CATEGORY}>+ Tạo chủ đề mới…</option>
            </select>
          </div>
          {category === NEW_CATEGORY && (
            <div className="field">
              <label className="field-label" htmlFor="import-new-category">
                Tên chủ đề mới
              </label>
              <input
                id="import-new-category"
                className="input"
                type="text"
                maxLength={NAME_MAX}
                value={newName}
                onChange={(e) => {
                  setNewName(e.target.value);
                  setMessage(null);
                }}
              />
            </div>
          )}
        </div>
        <button type="submit" className="btn" disabled={create.isPending}>
          <Icon name="listVideo" />
          Đọc danh sách
        </button>
      </div>
    </form>
  );
}

/** Playlist / channel imports (spec 006 US3): the form, the daily budget and the list. */
export function ImportsPage() {
  const { client } = useAdminAuth();
  const list = useQuery({
    queryKey: importsQueryKey,
    queryFn: (): Promise<PlaylistImportList> => importsApi(client).list(),
    refetchInterval: (q) =>
      q.state.data?.items.some((i) => ACTIVE_STATES.has(i.state)) ? ACTIVE_REFRESH_MS : false,
  });
  const data = list.data;

  return (
    <>
      <PageHeader title="Nhập từ YouTube" />
      <CreateImportForm />
      <section className={ui.card} aria-labelledby="import-list-title">
        <div className={ui.cardHeader}>
          <h2 id="import-list-title">Các lần nhập</h2>
        </div>
        {data && (
          <p className={`hint ${styles.budget}`}>
            Mỗi ngày nhập tối đa {data.playlistDailyBudget} video từ playlist (hôm nay đã dùng{' '}
            {data.playlistUsedToday}). Đổi trên server.
          </p>
        )}
        {list.isError && !data && (
          <div className={ui.cardBody}>
            <p role="alert" className="alert-error">
              Không tải được danh sách import. Hãy thử lại.
            </p>
          </div>
        )}
        {list.isPending && (
          <p role="status" className={`page-status ${ui.empty}`} aria-busy="true">
            Đang tải…
          </p>
        )}
        {data && data.items.length === 0 && <p className={ui.empty}>Chưa có import nào.</p>}
        {data && data.items.length > 0 && (
          <div className={ui.tableWrap}>
            <table className={ui.table}>
              <thead>
                <tr>
                  <th scope="col">Nguồn</th>
                  <th scope="col">Chủ đề</th>
                  <th scope="col">Trạng thái</th>
                  <th scope="col" className={styles.numCell}>
                    Tiến độ
                  </th>
                  <th scope="col">Dự kiến xong</th>
                </tr>
              </thead>
              <tbody>
                {data.items.map((imp) => (
                  <tr key={imp.id}>
                    <td className={styles.sourceCell}>
                      <Link className={styles.sourceLink} to={`/admin/imports/${encodeURIComponent(imp.id)}`}>
                        {importName(imp)}
                      </Link>
                    </td>
                    <td className={styles.nowrapCell}>
                      <ImportCategoryBadge imp={imp} />
                    </td>
                    <td className={styles.nowrapCell}>
                      <ImportStateBadge imp={imp} />
                    </td>
                    <td className={`${ui.num} ${styles.numCell}`}>{progress(imp)}</td>
                    <td className={`${ui.mono} ${styles.dateCell}`}>{formatDay(imp.expectedEnd)}</td>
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
