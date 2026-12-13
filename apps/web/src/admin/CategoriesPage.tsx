import { useState } from 'react';
import type { FormEvent } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { problemCode, problemMember } from '../api';
import { useAdminAuth } from './AdminAuthContext';
import type { AdminCategory } from './adminClient';
import { categoriesQueryKey, useCategories } from './MetaFields';
import styles from './admin.module.css';

const NAME_MAX = 60;

/** ui-text `admin.categoryInUse`. */
export const categoryInUseMessage = (n: number) => `${n} bài đang dùng mục này. Hãy chuyển chúng trước.`;

type Message = { kind: 'error' | 'success'; text: string };

function categoryError(err: unknown): string {
  const code = problemCode(err);
  if (code === 'category_exists') return 'Đã có chủ đề với tên này.';
  if (code === 'category_in_use') {
    const n = Number(problemMember(err, 'lessonCount'));
    return categoryInUseMessage(Number.isFinite(n) ? n : 0);
  }
  if (code === 'order_mismatch') return 'Danh sách chủ đề vừa thay đổi. Đã tải lại, hãy thử lại.';
  return 'Không thực hiện được. Hãy thử lại.';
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
    setMessage({ kind: 'error', text: categoryError(err) });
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
      <h1>Chủ đề bài học</h1>
      {message && (
        <p
          role={message.kind === 'error' ? 'alert' : 'status'}
          className={message.kind === 'error' ? 'alert-error' : 'alert-success'}
        >
          {message.text}
        </p>
      )}
      <form onSubmit={onAdd} noValidate className={styles.toolbar} aria-label="Thêm chủ đề">
        <div className="field">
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
        <button type="submit" className="btn" disabled={busy}>
          Thêm chủ đề
        </button>
      </form>
      {categories.isPending && (
        <p role="status" className="page-status">
          Đang tải…
        </p>
      )}
      {categories.isError && !categories.data && (
        <p role="alert" className="alert-error">
          Không tải được danh sách chủ đề. Hãy thử lại.
        </p>
      )}
      {categories.data && items.length === 0 && <p>Chưa có chủ đề nào.</p>}
      {items.length > 0 && (
        <table className={styles.table}>
          <thead>
            <tr>
              <th scope="col">Thứ tự</th>
              <th scope="col">Tên</th>
              <th scope="col">Số bài</th>
              <th scope="col">Thao tác</th>
            </tr>
          </thead>
          <tbody>
            {items.map((c, i) => (
              <tr key={c.id}>
                <td>{i + 1}</td>
                <td>
                  {editing?.id === c.id ? (
                    <form onSubmit={onRename} noValidate className={styles.actions}>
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
                      <button type="button" className="btn btn-secondary" onClick={() => setEditing(null)}>
                        Hủy
                      </button>
                    </form>
                  ) : (
                    c.name
                  )}
                </td>
                <td>{c.lessonCount}</td>
                <td>
                  <div className={styles.actions}>
                    <button
                      type="button"
                      className="btn btn-secondary"
                      aria-label={`Đổi tên ${c.name}`}
                      disabled={busy}
                      onClick={() => {
                        setMessage(null);
                        setEditing({ id: c.id, name: c.name });
                      }}
                    >
                      Đổi tên
                    </button>
                    <button
                      type="button"
                      className="btn btn-secondary"
                      aria-label={`Lên trên ${c.name}`}
                      disabled={busy || i === 0}
                      onClick={() => move(i, -1)}
                    >
                      ↑
                    </button>
                    <button
                      type="button"
                      className="btn btn-secondary"
                      aria-label={`Xuống dưới ${c.name}`}
                      disabled={busy || i === items.length - 1}
                      onClick={() => move(i, 1)}
                    >
                      ↓
                    </button>
                    <button
                      type="button"
                      className="btn btn-secondary"
                      aria-label={`Xóa ${c.name}`}
                      disabled={busy}
                      onClick={() => {
                        setMessage(null);
                        remove.mutate(c.id);
                      }}
                    >
                      Xóa
                    </button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}
