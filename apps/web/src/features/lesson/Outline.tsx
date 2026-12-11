import { useEffect, useRef } from 'react';
import { expectedText, isDone } from './lessonModel';
import type { Segment, SegmentStatus } from './lessonModel';
import styles from './lesson.module.css';

interface OutlineProps {
  segments: Segment[];
  statuses: Record<string, SegmentStatus>;
  /** Score per segment id (latest finished attempt of the current pass), shown for completed. */
  scores: Record<string, number | null>;
  currentIdx: number;
  onSelect(idx: number): void;
  /** Starts a new attempt on a finished sentence (FR-032a). */
  onRedo(idx: number): void;
  /** Practises the whole lesson again (FR-032a). */
  onRestart(): void;
  /** True while the restart is being saved. */
  restarting?: boolean;
}

const STATUS_LABELS: Record<SegmentStatus, string> = {
  none: 'Chưa làm',
  in_progress: 'Đang làm',
  completed: 'Xong',
  skipped: 'Bỏ qua',
  revealed: 'Xem đáp án',
};

const statusClass = (s: SegmentStatus) =>
  s === 'completed'
    ? styles.statusDone
    : s === 'skipped' || s === 'revealed'
      ? styles.statusSkipped
      : undefined;

const seconds = (v: number) => `${v.toLocaleString('vi-VN', { maximumFractionDigits: 1 })} s`;

/**
 * Sentence list of the lesson (right column, under the shortcuts since #20261210-104042). A sentence's text is shown only
 * after it is finished; before that only its number, length in seconds and status, so the list
 * gives no word hints (FR-023 spirit, H-02).
 */
export function Outline({
  segments,
  statuses,
  scores,
  currentIdx,
  onSelect,
  onRedo,
  onRestart,
  restarting = false,
}: OutlineProps) {
  const statusOf = (s: Segment): SegmentStatus => statuses[s.id] ?? 'none';
  const done = segments.filter((s) => isDone(statusOf(s))).length;
  const allDone = segments.length > 0 && done === segments.length;
  const listRef = useRef<HTMLOListElement>(null);
  const scrolled = useRef(false);

  // Keep the current sentence in the middle of the list (#20261210-104042). Only the list scrolls,
  // never the page, so the answer box does not move while the learner types.
  useEffect(() => {
    const list = listRef.current;
    const item = list?.children[currentIdx] as HTMLElement | undefined;
    if (!list || !item || typeof list.scrollTo !== 'function') return;
    const top = Math.max(0, item.offsetTop - (list.clientHeight - item.offsetHeight) / 2);
    list.scrollTo({ top, behavior: scrolled.current ? 'smooth' : 'auto' });
    scrolled.current = true;
  }, [currentIdx]);

  return (
    <nav className={styles.card} aria-label="Các câu trong bài">
      <h2 className={styles.cardTitle}>
        Các câu ({done}/{segments.length})
      </h2>
      <ol className={styles.outlineList} ref={listRef}>
        {segments.map((s, i) => {
          const status = statusOf(s);
          const finished = isDone(status);
          const score = status === 'completed' ? (scores[s.id] ?? null) : null;
          return (
            <li key={s.id}>
              <button
                type="button"
                className={styles.outlineItem}
                aria-current={i === currentIdx ? 'true' : undefined}
                onClick={() => onSelect(i)}
              >
                <span>Câu {i + 1}</span>
                {finished && <span className={styles.outlineText}> {expectedText(s)}</span>}
                <span className={styles.outlineMeta}>
                  <span>{seconds(Math.max(0, s.end - s.start))}</span>
                  <span className={statusClass(status)}>{STATUS_LABELS[status]}</span>
                  {score !== null && <span>{score} điểm</span>}
                </span>
              </button>
              {finished && (
                <button type="button" className={`${styles.pill} ${styles.redo}`} onClick={() => onRedo(i)}>
                  Làm lại câu {i + 1}
                </button>
              )}
            </li>
          );
        })}
      </ol>
      {allDone && (
        <button
          type="button"
          className={`btn btn-secondary ${styles.restart}`}
          onClick={onRestart}
          disabled={restarting}
        >
          Bắt đầu lại bài học
        </button>
      )}
    </nav>
  );
}
