import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import type { NotebookEntry } from '../../api';
import { useApi } from '../../app/auth/AuthContext';
import { LESSON_REMOVED } from '../videos/videosQuery';
import { formatDay, notebookQueryKey } from './notebookQuery';
import styles from './notebook.module.css';

/** "Đến hạn" when the card is due now, else the day of the next review. */
function nextReview(dueAt: string, now: number): string {
  const due = new Date(dueAt).getTime();
  if (Number.isNaN(due)) return '—';
  return due <= now ? 'Đến hạn ôn' : `Ôn lại ${formatDay(dueAt) ?? ''}`;
}

/**
 * `sourceRemoved` (spec 004 contracts, T068): the lesson of the entry was removed or cannot be
 * read any more. Not yet in the generated contract type, so it is read as optional here.
 */
type Entry = NotebookEntry & { sourceRemoved?: boolean };

function EntryItem({ entry, now }: { entry: Entry; now: number }) {
  return (
    <li className={styles.item}>
      <div className={styles.head}>
        <strong lang="en" className={styles.text}>
          {entry.text}
        </strong>
        {entry.vocabItemId === null && <span className={styles.tag}>Tự thêm</span>}
      </div>
      {(entry.meaningEn || entry.meaningVi) && (
        <div className={styles.meanings}>
          {entry.meaningEn && <p lang="en">{entry.meaningEn}</p>}
          {entry.meaningVi && <p>{entry.meaningVi}</p>}
        </div>
      )}
      {entry.note && <p className={styles.note}>Ghi chú: {entry.note}</p>}
      <blockquote className={styles.sentence} lang="en">
        {entry.sentenceText}
      </blockquote>
      <div className={styles.footer}>
        {entry.sourceRemoved ? (
          <span className={styles.removed} data-testid="source-removed">
            {entry.videoTitle ? `${entry.videoTitle} · ` : ''}
            {LESSON_REMOVED}
          </span>
        ) : (
          <Link to={`/videos/${entry.videoId}`} className={styles.video}>
            {entry.videoTitle || 'Video'}
          </Link>
        )}
        <span className={styles.card} data-testid="card-state">
          Hộp {entry.card.box}/5 · {nextReview(entry.card.dueAt, now)}
        </span>
      </div>
    </li>
  );
}

/** Notebook list (US4, T101): saved items with meanings, source sentence and card state. */
export function NotebookPage() {
  const api = useApi();
  const notebook = useQuery({ queryKey: notebookQueryKey, queryFn: () => api.get('/notebook') });
  const entries = notebook.data ?? [];
  // "Due" is judged at the time the list was loaded (keeps render pure).
  const now = notebook.dataUpdatedAt;
  const due = entries.filter((e) => new Date(e.card.dueAt).getTime() <= now).length;

  return (
    <section className={styles.page}>
      <header className={styles.header}>
        <h1>Sổ từ vựng</h1>
        {notebook.isSuccess && entries.length > 0 && (
          <Link to="/flashcards" className="btn">
            Ôn thẻ{due > 0 ? ` (${due} đến hạn)` : ''}
          </Link>
        )}
      </header>
      {notebook.isPending && (
        <p role="status" className="page-status">
          Đang tải sổ từ vựng…
        </p>
      )}
      {notebook.isError && (
        <p role="alert" className="alert-error">
          Không tải được sổ từ vựng.{' '}
          <button type="button" className="btn btn-secondary" onClick={() => void notebook.refetch()}>
            Thử lại
          </button>
        </p>
      )}
      {notebook.isSuccess && entries.length === 0 && (
        <p className="hint">
          Sổ còn trống. Sau khi làm xong một câu, bấm “+” bên cạnh từ vựng hoặc bôi đen một cụm trong câu để
          lưu vào đây.
        </p>
      )}
      {entries.length > 0 && (
        <>
          <p className="hint">{entries.length} mục, mới nhất ở trên.</p>
          <ul className={styles.list} aria-label="Các mục trong sổ">
            {entries.map((e) => (
              <EntryItem key={e.id} entry={e} now={now} />
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
