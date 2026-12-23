import { useState } from 'react';
import type { FormEvent } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router';
import { problemCode, problemMember } from '../api';
import { useAdminAuth } from './AdminAuthContext';
import type { AdminCategory } from './adminClient';
import { categoriesQueryKey, useCategories } from './MetaFields';
import { Icon } from './ui/Icon';
import { PageHeader } from './ui/PageHeader';
import { Badge } from './ui/StatusBadge';
import ui from './ui/ui.module.css';
import styles from './CategoriesPage.module.css';

const NAME_MAX = 60;

/** ui-text `admin.categoryInUse`. */
export const categoryInUseMessage = (n: number) => `${n} bài đang dùng mục này. Hãy chuyển chúng trước.`;

/** Spec 006 FR-020: a category used by an import that is not finished cannot be removed. */
export const CATEGORY_IN_USE_BY_IMPORT = 'Một import đang dùng chủ đề này.';

type Message = { kind: 'error' | 'success'; text: string; importId?: string };

function categoryError(err: unknown): Message {
  const code = problemCode(err);
  const error = (text: string): Message => ({ kind: 'error', text });
  if (code === 'category_exists') return error('Đã có chủ đề với tên này.');
  if (code === 'category_in_use') {
    const n = Number(problemMember(err, 'lessonCount'));
    return error(categoryInUseMessage(Number.isFinite(n) ? n : 0));
  }
  if (code === 'category_in_use_by_import') {
    const id = problemMember(err, 'importId');
    return {
      kind: 'error',
      text: CATEGORY_IN_USE_BY_IMPORT,
      importId: typeof id === 'string' ? id : undefined,
    };
  }
  if (code === 'order_mismatch') return error('Danh sách chủ đề vừa thay đổi. Đã tải lại, hãy thử lại.');
  return error('Không thực hiện được. Hãy thử lại.');
}

/** Categories of the library (spec 004 US6, FR-031, FR-032): add, rename, order, remove unused. */
export function CategoriesPage() {
  const { client } = useAdminAuth();
  const queryClient = useQueryClient();
  const categories = useCategories();
  const [name, setName] = useState('');
  const [editing, setEditing] = useState<{ id: string; name: string } | null>(null);
  const [message, setMessage] = useState<Message | null>(null);

  const reload = () => queryClient.invalidateQueries({ queryKey: categoriesQueryKey });
  const fail = (err: unknown) => {
    setMessage(categoryError(err));
    void reload();
  };

  const add = useMutation({
    mutationFn: (value: string) => client.post<AdminCategory>('/categories', { name: value }),
    onSuccess: () => {
      setName('');
      setMessage({ kind: 'success', text: 'Đã thêm chủ đề.' });
      void reload();
    },
    onError: fail,
  });

  const rename = useMutation({
    mutationFn: (c: { id: string; name: string }) =>
      client.patch<AdminCategory>(`/categories/${encodeURIComponent(c.id)}`, { name: c.name }),
    onSuccess: () => {
      setEditing(null);
      setMessage({ kind: 'success', text: 'Đã đổi tên chủ đề.' });
      void reload();
    },
    onError: fail,
  });

  const reorder = useMutation({
    mutationFn: (ids: string[]) => client.put('/categories/order', { ids }),
    onSuccess: () => {
      setMessage(null);
      void reload();
    },
    onError: fail,
  });

  const remove = useMutation({
    mutationFn: (id: string) => client.delete(`/categories/${encodeURIComponent(id)}`),
    onSuccess: () => {
      setMessage({ kind: 'success', text: 'Đã xóa chủ đề.' });
      void reload();
    },
    onError: fail,
  });

  const items = [...(categories.data?.items ?? [])].sort((a, b) => a.position - b.position);
  const busy = add.isPending || rename.isPending || reorder.isPending || remove.isPending;

  function move(index: number, delta: -1 | 1) {
    const ids = items.map((c) => c.id);
    const target = index + delta;
    if (target < 0 || target >= ids.length) return;
    [ids[index], ids[target]] = [ids[target]!, ids[index]!];
    reorder.mutate(ids);
  }

  function onAdd(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const value = name.trim();
    if (!value) {
      setMessage({ kind: 'error', text: 'Hãy nhập tên chủ đề.' });
      return;
    }
    setMessage(null);
    add.mutate(value);
  }

  function onRename(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!editing) return;
    const value = editing.name.trim();
    if (!value) {
      setMessage({ kind: 'error', text: 'Hãy nhập tên chủ đề.' });
      return;
    }
    setMessage(null);
    rename.mutate({ id: editing.id, name: value });
  }

  return (
    <>
      <PageHeader title="Chủ đề bài học" />
      {message && (
        <p
          role={message.kind === 'error' ? 'alert' : 'status'}
          className={message.kind === 'error' ? 'alert-error' : 'alert-success'}
        >
          {message.importId ? (
            <span>
              {message.text}{' '}
              <Link to={`/admin/imports/${encodeURIComponent(message.importId)}`}>Mở import</Link>
            </span>
          ) : (
            message.text
          )}
        </p>
      )}
      <section className={ui.card}>
        <form
          onSubmit={onAdd}
          noValidate
          className={`${ui.cardBody} ${styles.addForm}`}
          aria-label="Thêm chủ đề"
        >
          <div className={`field ${styles.addField}`}>
            <label className="field-label" htmlFor="category-name">
              Tên chủ đề mới
            </label>
            <input
              id="category-name"
              className="input"
              type="text"
              maxLength={NAME_MAX}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </div>
          <button type="submit" className={`btn ${styles.withIcon}`} disabled={busy}>
            <Icon name="plus" size={16} />
            Thêm chủ đề
          </button>
        </form>
      </section>
      {categories.isError && !categories.data && (
        <p role="alert" className="alert-error">
          Không tải được danh sách chủ đề. Hãy thử lại.
        </p>
      )}
      <section className={ui.card}>
        {categories.isPending && (
          <p role="status" className={`page-status ${ui.empty}`} aria-busy="true">
            Đang tải…
          </p>
        )}
        {categories.data && items.length === 0 && <p className={ui.empty}>Chưa có chủ đề nào.</p>}
        {items.length > 0 && (
          <div className={ui.tableWrap}>
            <table className={ui.table}>
              <thead>
                <tr>
                  <th scope="col" className={styles.numHead}>
                    Thứ tự
                  </th>
                  <th scope="col">Tên</th>
                  <th scope="col" className={styles.numHead}>
                    Số bài
                  </th>
                  <th scope="col" className={styles.actionsHead}>
                    Thao tác
                  </th>
                </tr>
              </thead>
              <tbody>
                {items.map((c, i) => (
                  <tr key={c.id}>
                    <td className={`${ui.num} ${styles.numCell} ${styles.order}`}>{i + 1}</td>
                    <td className={styles.name}>
                      {editing?.id === c.id ? (
                        <form onSubmit={onRename} noValidate className={styles.renameForm}>
                          <input
                            id={`rename-${c.id}`}
                            aria-label={`Tên mới của ${c.name}`}
                            className="input"
                            type="text"
                            maxLength={NAME_MAX}
                            value={editing.name}
                            onChange={(e) => setEditing({ id: c.id, name: e.target.value })}
                          />
                          <button type="submit" className="btn" disabled={busy}>
                            Lưu
                          </button>
                          <button
                            type="button"
                            className="btn btn-secondary"
                            onClick={() => setEditing(null)}
                          >
                            Hủy
                          </button>
                        </form>
                      ) : (
                        <Badge tone="meadow">{c.name}</Badge>
                      )}
                    </td>
                    <td className={`${ui.num} ${styles.numCell}`}>{c.lessonCount}</td>
                    <td>
                      <div className={`${ui.rowActions} ${styles.actions}`}>
                        <button
                          type="button"
                          className={`btn btn-secondary ${styles.withIcon}`}
                          aria-label={`Đổi tên ${c.name}`}
                          disabled={busy}
                          onClick={() => {
                            setMessage(null);
                            setEditing({ id: c.id, name: c.name });
                          }}
                        >
                          <Icon name="edit" size={16} />
                          Đổi tên
                        </button>
                        <button
                          type="button"
                          className={`btn btn-secondary ${styles.iconButton}`}
                          aria-label={`Lên trên ${c.name}`}
                          title="Lên trên"
                          disabled={busy || i === 0}
                          onClick={() => move(i, -1)}
                        >
                          <Icon name="chevronLeft" size={16} className={styles.turn} />
                        </button>
                        <button
                          type="button"
                          className={`btn btn-secondary ${styles.iconButton}`}
                          aria-label={`Xuống dưới ${c.name}`}
                          title="Xuống dưới"
                          disabled={busy || i === items.length - 1}
                          onClick={() => move(i, 1)}
                        >
                          <Icon name="chevronRight" size={16} className={styles.turn} />
                        </button>
                        <button
                          type="button"
                          className={`btn btn-secondary ${styles.withIcon} ${styles.danger}`}
                          aria-label={`Xóa ${c.name}`}
                          disabled={busy}
                          onClick={() => {
                            setMessage(null);
                            remove.mutate(c.id);
                          }}
                        >
                          <Icon name="trash" size={16} />
                          Xóa
                        </button>
                      </div>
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
