import { useState } from 'react';
import type { FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams } from 'react-router';
import { isApiError, problemCode } from '../api';
import { useAdminAuth } from './AdminAuthContext';
import type { AdminLibraryDetail, AdminLibraryItem } from './adminClient';
import { LevelSuggestion } from './LevelSuggestion';
import { libraryQueryKey } from './LibraryPage';
import { LIBRARY_STATUS_LABEL, SOURCE_LABEL, formatLength, libraryTitle } from './libraryFormat';
import { MetaFields, categoriesQueryKey } from './MetaFields';
import type { MetaValue } from './MetaFields';
import styles from './admin.module.css';

const detailKey = (id: string) => [...libraryQueryKey, 'detail', id] as const;

type Message = { kind: 'error' | 'success'; text: string };

function metaError(err: unknown): string {
  const code = problemCode(err);
  if (code === 'invalid_tags') return 'Thẻ không hợp lệ: tối đa 10 thẻ, mỗi thẻ tối đa 40 ký tự.';
  if (code === 'category_not_found') return 'Chủ đề này không còn. Hãy chọn chủ đề khác.';
  return 'Không lưu được. Hãy thử lại.';
}

/** Category, level and tags of a library lesson, with the suggested level (spec 004 US6, US7). */
function MetaEditor({ item }: { item: AdminLibraryDetail }) {
  const { client } = useAdminAuth();
  const queryClient = useQueryClient();
  const [value, setValue] = useState<MetaValue>({
    categoryId: item.category?.id ?? null,
    cefrLevel: item.cefrLevel,
    tags: item.tags,
  });
  const [message, setMessage] = useState<Message | null>(null);

  const save = useMutation({
    mutationFn: (body: MetaValue) =>
      client.put<AdminLibraryItem>(`/library/${encodeURIComponent(item.id)}/meta`, body),
    onSuccess: (saved) => {
      setMessage({ kind: 'success', text: 'Đã lưu chủ đề, trình độ và thẻ.' });
      if (saved) {
        setValue({ categoryId: saved.category?.id ?? null, cefrLevel: saved.cefrLevel, tags: saved.tags });
        queryClient.setQueryData<AdminLibraryDetail>(detailKey(item.id), (old) =>
          old ? { ...old, ...saved, sentences: old.sentences } : old,
        );
      }
      void queryClient.invalidateQueries({ queryKey: libraryQueryKey, exact: false });
      void queryClient.invalidateQueries({ queryKey: categoriesQueryKey });
    },
    onError: (err) => setMessage({ kind: 'error', text: metaError(err) }),
  });

  const estimate = useMutation({
    mutationFn: () => client.post<{ jobId: string }>(`/library/${encodeURIComponent(item.id)}/estimate-level`),
    onSuccess: () =>
      setMessage({
        kind: 'success',
        text: 'Đã yêu cầu ước lượng trình độ. Kết quả có sau lần chạy tiếp theo của worker.',
      }),
    onError: (err) =>
      setMessage({
        kind: 'error',
        text:
          problemCode(err) === 'not_ready'
            ? 'Bài chưa sẵn sàng nên chưa ước lượng được.'
            : 'Không yêu cầu được. Hãy thử lại.',
      }),
  });

  function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setMessage(null);
    save.mutate(value);
  }

  return (
    <>
      <LevelSuggestion
        estimate={item.levelEstimate}
        disabled={save.isPending}
        onUse={(level) => {
          setMessage(null);
          setValue((v) => ({ ...v, cefrLevel: level }));
        }}
      />
      {item.status === 'ready' && (
        <p>
          <button
            type="button"
            className="btn btn-secondary"
            disabled={estimate.isPending}
            onClick={() => {
              setMessage(null);
              estimate.mutate();
            }}
          >
            Ước lượng trình độ
          </button>
        </p>
      )}
      <form onSubmit={onSubmit} noValidate aria-labelledby="meta-title">
        <h2 id="meta-title">Chủ đề, trình độ và thẻ</h2>
        {message && (
          <p
            role={message.kind === 'error' ? 'alert' : 'status'}
            className={message.kind === 'error' ? 'alert-error' : 'alert-success'}
          >
            {message.text}
          </p>
        )}
        <MetaFields
          value={value}
          disabled={save.isPending}
          onChange={(v) => {
            setMessage(null);
            setValue(v);
          }}
        />
        <button type="submit" className="btn" disabled={save.isPending}>
          Lưu
        </button>
      </form>
    </>
  );
}

type RemoveMode = 'return' | 'delete';

/**
 * Remove a library lesson (spec 004 US5, FR-009, FR-009b). A lesson moved from a learner whose
 * account still exists offers "Return to learner" (the default); otherwise only "Delete".
 */
function RemoveDialog({ item, onClose }: { item: AdminLibraryDetail; onClose(): void }) {
  const { client } = useAdminAuth();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const canReturn = item.origin === 'moved' && item.movedFrom !== null;
  const [mode, setMode] = useState<RemoveMode>(canReturn ? 'return' : 'delete');
  const [error, setError] = useState<string | null>(null);

  const remove = useMutation({
    mutationFn: (m: RemoveMode) =>
      client.post<{ mode: RemoveMode }>(`/library/${encodeURIComponent(item.id)}/remove`, { mode: m }),
    onSuccess: (_res, m) => {
      void queryClient.invalidateQueries({ queryKey: libraryQueryKey });
      void navigate('/admin/library', {
        state: {
          notice: m === 'return' ? 'Đã trả bài về cho người học.' : 'Đã gỡ bài khỏi thư viện.',
        },
      });
    },
    onError: (err) => {
      if (problemCode(err) === 'cannot_return') {
        setMode('delete');
        setError('Không trả lại được: tài khoản người học không còn. Chỉ có thể xóa hẳn.');
      } else {
        setError('Không gỡ được bài. Hãy thử lại.');
      }
    },
  });

  return (
    <div role="dialog" aria-modal="true" aria-labelledby="remove-title" className={styles.dialog}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          setError(null);
          remove.mutate(mode);
        }}
      >
        <h2 id="remove-title">Gỡ “{libraryTitle(item)}” khỏi thư viện?</h2>
        {error && (
          <p role="alert" className="alert-error">
            {error}
          </p>
        )}
        {canReturn ? (
          <fieldset>
            <legend className="field-label">Cách gỡ</legend>
            <label className={styles.radio}>
              <input
                type="radio"
                name="remove-mode"
                checked={mode === 'return'}
                onChange={() => setMode('return')}
              />{' '}
              Trả lại cho người học ({item.movedFrom})
            </label>
            <label className={styles.radio}>
              <input
                type="radio"
                name="remove-mode"
                checked={mode === 'delete'}
                onChange={() => setMode('delete')}
              />{' '}
              Xóa hẳn
            </label>
          </fieldset>
        ) : (
          <p>Bài và audio của bài sẽ bị xóa hẳn. Sổ từ vựng và thống kê của người học vẫn được giữ.</p>
        )}
        <div className={styles.actions}>
          <button type="submit" className="btn btn-danger" disabled={remove.isPending}>
            {mode === 'return' ? 'Trả lại cho người học' : 'Xóa hẳn'}
          </button>
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            Hủy
          </button>
        </div>
      </form>
    </div>
  );
}

/** One library lesson with its sentences, for review (spec 004 US1; amended Principle III). */
export function LibraryLessonPage() {
  const { id = '' } = useParams();
  const { client } = useAdminAuth();
  const [removing, setRemoving] = useState(false);
  const lesson = useQuery({
    queryKey: detailKey(id),
    queryFn: () => client.get<AdminLibraryDetail>(`/library/${encodeURIComponent(id)}`),
  });

  const back = (
    <p>
      <Link to="/admin/library">← Thư viện</Link>
    </p>
  );

  if (lesson.isPending) {
    return (
      <>
        {back}
        <p role="status" className="page-status">
          Đang tải…
        </p>
      </>
    );
  }
  if (lesson.isError) {
    const notFound = isApiError(lesson.error) && lesson.error.status === 404;
    return (
      <>
        {back}
        <p role="alert" className="alert-error">
          {notFound ? 'Không tìm thấy bài học này.' : 'Không tải được bài học. Hãy thử lại.'}
        </p>
      </>
    );
  }

  const item = lesson.data;
  const removed = item.removedAt !== null;
  const sentences = [...item.sentences].sort((a, b) => a.idx - b.idx);
  return (
    <>
      {back}
      <h1>{libraryTitle(item)}</h1>
      <dl className={styles.facts}>
        <dt>Loại</dt>
        <dd>{SOURCE_LABEL[item.source]}</dd>
        <dt>Độ dài</dt>
        <dd>{formatLength(item.durationS)}</dd>
        <dt>Trạng thái</dt>
        <dd>{removed ? 'Đã gỡ' : LIBRARY_STATUS_LABEL[item.status]}</dd>
        <dt>Người học đã bắt đầu</dt>
        <dd>{item.learnersStarted}</dd>
        {item.movedFrom && (
          <>
            <dt>Chuyển từ</dt>
            <dd>{item.movedFrom}</dd>
          </>
        )}
      </dl>
      {!removed && (
        <>
          <MetaEditor key={item.id} item={item} />
          <p>
            <button type="button" className="btn btn-danger" onClick={() => setRemoving(true)}>
              Gỡ khỏi thư viện
            </button>
          </p>
          {removing && <RemoveDialog item={item} onClose={() => setRemoving(false)} />}
        </>
      )}
      <h2>Các câu ({sentences.length})</h2>
      {sentences.length === 0 ? (
        <p>Bài học này chưa có câu nào.</p>
      ) : (
        <ol className={styles.sentences} aria-label="Các câu trong bài">
          {sentences.map((s) => (
            <li key={s.idx}>
              <span className={styles.sentenceText}>{s.text}</span>
              {s.translationVi && <span className="hint">{s.translationVi}</span>}
            </li>
          ))}
        </ol>
      )}
    </>
  );
}
