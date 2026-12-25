// "Chủ đề của tôi" (fast 20261226-062710): add, rename and delete the learner's own categories.
import { useId, useState } from 'react';
import type { FormEvent } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { problemCode } from '../../api';
import type { MyCategory } from '../../api';
import { Modal } from '../../app/Modal';
import { useApi } from '../../app/auth/AuthContext';
import { CATEGORY_NAME_MAX, myCategoriesQueryKey } from './myCategories';
import { videosQueryKey } from './videosQuery';
import styles from './videos.module.css';

function errorText(err: unknown): string {
  const code = problemCode(err);
  if (code === 'category_exists') return 'Bạn đã có chủ đề tên này.';
  if (code === 'category_limit') return 'Bạn đã có tối đa số chủ đề. Hãy xóa bớt trước khi thêm.';
  if (code === 'validation_error') return `Tên chủ đề dài từ 1 đến ${CATEGORY_NAME_MAX} ký tự.`;
  return 'Không lưu được. Hãy thử lại.';
}

type Change =
  | { kind: 'add'; name: string }
  | { kind: 'rename'; id: string; name: string }
  | { kind: 'delete'; id: string };

type Editing = { kind: 'rename' | 'delete'; id: string } | null;

export function MyCategoriesModal({ categories, onClose }: { categories: MyCategory[]; onClose(): void }) {
  const api = useApi();
  const queryClient = useQueryClient();
  const addId = useId();
  const [name, setName] = useState('');
  const [newName, setNewName] = useState('');
  const [editing, setEditing] = useState<Editing>(null);

  const change = useMutation({
    mutationFn: async (c: Change) => {
      if (c.kind === 'add') await api.post('/me/categories', { body: { name: c.name } });
      else if (c.kind === 'rename') {
        await api.patch('/me/categories/{id}', { params: { id: c.id }, body: { name: c.name } });
      } else await api.delete('/me/categories/{id}', { params: { id: c.id } });
    },
    onSuccess: async (_, c) => {
      if (c.kind === 'add') setName('');
      else setEditing(null);
      // A deleted category leaves its lessons without one.
      if (c.kind === 'delete') await queryClient.invalidateQueries({ queryKey: videosQueryKey });
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: myCategoriesQueryKey }),
  });

  function edit(next: Editing, currentName = '') {
    change.reset();
    setNewName(currentName);
    setEditing(next);
  }

  function onAdd(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    change.mutate({ kind: 'add', name: name.trim() });
  }

  return (
    <Modal title="Chủ đề của tôi" onClose={onClose}>
      {change.isError && (
        <p role="alert" className="alert-error">
          {errorText(change.error)}
        </p>
      )}
      <form onSubmit={onAdd} noValidate className={styles.addRow}>
        <div className={`field ${styles.urlField}`}>
          <label className="field-label" htmlFor={addId}>
            Tên chủ đề mới
          </label>
          <input
            id={addId}
            className="input"
            value={name}
            maxLength={200}
            autoComplete="off"
            onChange={(e) => {
              setName(e.target.value);
              change.reset();
            }}
          />
        </div>
        <button type="submit" className="btn" disabled={change.isPending || name.trim() === ''}>
          Thêm chủ đề
        </button>
      </form>
      {categories.length === 0 ? (
        <p className="hint">Bạn chưa có chủ đề nào.</p>
      ) : (
        <ul className={styles.categoryList}>
          {categories.map((c) => (
            <li key={c.id} className={styles.categoryRow}>
              {editing?.id === c.id && editing.kind === 'rename' ? (
                <form
                  noValidate
                  className={styles.categoryEdit}
                  onSubmit={(e) => {
                    e.preventDefault();
                    change.mutate({ kind: 'rename', id: c.id, name: newName.trim() });
                  }}
                >
                  <input
                    className={`input ${styles.categoryInput}`}
                    aria-label={`Tên mới của ${c.name}`}
                    value={newName}
                    maxLength={200}
                    autoFocus
                    onChange={(e) => setNewName(e.target.value)}
                  />
                  <button type="submit" className="btn" disabled={change.isPending || newName.trim() === ''}>
                    Lưu
                  </button>
                  <button type="button" className="btn btn-secondary" onClick={() => edit(null)}>
                    Hủy
                  </button>
                </form>
              ) : editing && editing.id === c.id ? (
                <div className={styles.categoryEdit}>
                  <p className={styles.categoryName}>
                    Xóa chủ đề "{c.name}"? Các bài trong chủ đề vẫn được giữ lại.
                  </p>
                  <button
                    type="button"
                    className="btn btn-danger"
                    disabled={change.isPending}
                    onClick={() => change.mutate({ kind: 'delete', id: c.id })}
                  >
                    Xóa chủ đề
                  </button>
                  <button type="button" className="btn btn-secondary" onClick={() => edit(null)}>
                    Không
                  </button>
                </div>
              ) : (
                <>
                  <span className={styles.categoryName}>{c.name}</span>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    aria-label={`Đổi tên: ${c.name}`}
                    onClick={() => edit({ kind: 'rename', id: c.id }, c.name)}
                  >
                    Đổi tên
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    aria-label={`Xóa: ${c.name}`}
                    onClick={() => edit({ kind: 'delete', id: c.id })}
                  >
                    Xóa
                  </button>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
    </Modal>
  );
}
