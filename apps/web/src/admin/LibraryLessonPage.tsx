import { useQuery } from '@tanstack/react-query';
import { Link, useParams } from 'react-router';
import { isApiError } from '../api';
import { useAdminAuth } from './AdminAuthContext';
import type { AdminLibraryDetail } from './adminClient';
import { LIBRARY_STATUS_LABEL, SOURCE_LABEL, formatLength, libraryTitle } from './libraryFormat';
import styles from './admin.module.css';

/** One library lesson with its sentences, for review (spec 004 US1; amended Principle III). */
export function LibraryLessonPage() {
  const { id = '' } = useParams();
  const { client } = useAdminAuth();
  const lesson = useQuery({
    queryKey: ['admin', 'library', 'detail', id],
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
        <dd>{LIBRARY_STATUS_LABEL[item.status]}</dd>
        <dt>Người học đã bắt đầu</dt>
        <dd>{item.learnersStarted}</dd>
      </dl>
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
