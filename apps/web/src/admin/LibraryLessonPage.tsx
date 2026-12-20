import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams } from 'react-router';
import { isApiError, problemCode } from '../api';
import { useAdminAuth } from './AdminAuthContext';
import { AdminEditLink } from './AdminEditLink';
import type { AdminLibraryDetail } from './adminClient';
import { LevelSuggestion } from './LevelSuggestion';
import { LibraryStatusBadge, libraryQueryKey } from './LibraryPage';
import { SOURCE_LABEL, formatLength, libraryTitle } from './libraryFormat';
import { CATEGORY_NONE, LEVEL_NOT_SET } from './MetaFields';
import { useAdminReportCount } from './useAdminReportCount';
import { Icon } from './ui/Icon';
import { PageHeader } from './ui/PageHeader';
import { Badge, StatusBadge } from './ui/StatusBadge';
import ui from './ui/ui.module.css';
import admin from './admin.module.css';
import styles from './LibraryLessonPage.module.css';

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
    mutationFn: () =>
      client.post<{ jobId: string }>(`/library/${encodeURIComponent(item.id)}/estimate-level`),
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
        <p className={styles.editLink}>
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
        <p className={styles.estimate}>
          <button
            type="button"
            className="btn btn-secondary"
            disabled={estimate.isPending}
            onClick={() => {
              setMessage(null);
              estimate.mutate();
            }}
          >
            <Icon name="refresh" size={16} />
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
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="remove-title"
      className={`${admin.dialog} ${styles.dialog}`}
    >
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
            <label className={admin.radio}>
              <input
                type="radio"
                name="remove-mode"
                checked={mode === 'return'}
                onChange={() => setMode('return')}
              />{' '}
              Trả lại cho người học ({item.movedFrom})
            </label>
            <label className={admin.radio}>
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
        <div className={styles.dialogActions}>
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            Hủy
          </button>
          <button type="submit" className="btn btn-danger" disabled={remove.isPending}>
            {mode === 'return' ? 'Trả lại cho người học' : 'Xóa hẳn'}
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

  const backLink = <Link to="/admin/library">← Thư viện</Link>;
  const back = <div className={ui.pageBack}>{backLink}</div>;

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
      <PageHeader
        back={backLink}
        title={libraryTitle(item)}
        actions={
          !removed && (
            <button type="button" className="btn btn-danger" onClick={() => setRemoving(true)}>
              <Icon name="trash" size={16} />
              Gỡ khỏi thư viện
            </button>
          )
        }
      />
      {!removed && removing && <RemoveDialog item={item} onClose={() => setRemoving(false)} />}
      <div className={styles.layout}>
        <div className={styles.mainCol}>
          <section className={ui.card}>
            <div className={ui.cardBody}>
              <dl className={ui.facts}>
                <dt>Loại</dt>
                <dd>
                  <Badge>{SOURCE_LABEL[item.source]}</Badge>
                </dd>
                <dt>Độ dài</dt>
                <dd className={ui.mono}>{formatLength(item.durationS)}</dd>
                <dt>Trạng thái</dt>
                <dd>
                  {removed ? (
                    <StatusBadge tone="neutral" icon="ban">
                      Đã gỡ
                    </StatusBadge>
                  ) : (
                    <LibraryStatusBadge status={item.status} />
                  )}
                </dd>
                <dt>Chủ đề</dt>
                <dd>
                  {item.category ? (
                    <Badge tone="meadow">{item.category.name}</Badge>
                  ) : (
                    <span className={ui.muted}>{CATEGORY_NONE}</span>
                  )}
                </dd>
                <dt>Trình độ</dt>
                <dd>
                  {item.cefrLevel ? (
                    <Badge tone="blue">{item.cefrLevel}</Badge>
                  ) : (
                    <span className={ui.muted}>{LEVEL_NOT_SET}</span>
                  )}
                </dd>
                <dt>Thẻ</dt>
                <dd className={item.tags.length > 0 ? undefined : ui.muted}>
                  {item.tags.length > 0 ? item.tags.join(', ') : 'Chưa có thẻ'}
                </dd>
                <dt>Người học đã bắt đầu</dt>
                <dd className={ui.mono}>{item.learnersStarted}</dd>
                {item.movedFrom && (
                  <>
                    <dt>Chuyển từ</dt>
                    <dd>{item.movedFrom}</dd>
                  </>
                )}
              </dl>
            </div>
          </section>
          <section className={ui.card} aria-labelledby="lesson-sentences-title">
            <div className={ui.cardHeader}>
              <h2 id="lesson-sentences-title">Các câu ({sentences.length})</h2>
            </div>
            {sentences.length === 0 ? (
              <p className={ui.empty}>Bài học này chưa có câu nào.</p>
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
          </section>
        </div>
        {!removed && (
          <div className={styles.sideCol}>
            <LessonActions key={item.id} item={item} />
          </div>
        )}
      </div>
    </>
  );
}
