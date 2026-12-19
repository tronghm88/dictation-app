import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams } from 'react-router';
import { isApiError, problemCode } from '../api';
import { useAdminAuth } from './AdminAuthContext';
import { AdminEditLink } from './AdminEditLink';
import type { AdminLibraryDetail } from './adminClient';
import { LevelSuggestion } from './LevelSuggestion';
import { libraryQueryKey } from './LibraryPage';
import { LIBRARY_STATUS_LABEL, SOURCE_LABEL, formatLength, libraryTitle } from './libraryFormat';
import { CATEGORY_NONE, LEVEL_NOT_SET } from './MetaFields';
import { useAdminReportCount } from './useAdminReportCount';
import styles from './admin.module.css';

const detailKey = (id: string) => [...libraryQueryKey, 'detail', id] as const;

type Message = { kind: 'error' | 'success'; text: string };

/**
 * Suggested level, "Ước lượng trình độ" and the entry to the lesson editor (spec 004 US7; spec 005
 * T083a): title, level, category and tags are now edited in the editor's Info tab.
 */
function LessonActions({ item }: { item: AdminLibraryDetail }) {
  const { client } = useAdminAuth();
  const reports = useAdminReportCount();
  const [message, setMessage] = useState<Message | null>(null);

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

  return (
    <>
      {item.status === 'ready' && (
        <p>
          <AdminEditLink videoId={item.id} section="info" openReports={reports.byVideo(item.id)} />
        </p>
      )}
      <LevelSuggestion estimate={item.levelEstimate} />
      {message && (
        <p
          role={message.kind === 'error' ? 'alert' : 'status'}
          className={message.kind === 'error' ? 'alert-error' : 'alert-success'}
        >
          {message.text}
        </p>
      )}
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
        <dt>Chủ đề</dt>
        <dd>{item.category?.name ?? CATEGORY_NONE}</dd>
        <dt>Trình độ</dt>
        <dd>{item.cefrLevel ?? LEVEL_NOT_SET}</dd>
        <dt>Thẻ</dt>
        <dd>{item.tags.length > 0 ? item.tags.join(', ') : 'Chưa có thẻ'}</dd>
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
          <LessonActions key={item.id} item={item} />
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
