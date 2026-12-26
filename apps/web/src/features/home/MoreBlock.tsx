import type { HomeSuggestion } from '../../api/types';
import { LessonLink } from './LessonLink';
import styles from './home.module.css';

/** One more unfinished exercise of another recent lesson (spec 010 FR-011); computer only. */
export function MoreBlock({ task, onOpen }: { task: HomeSuggestion; onOpen(): void }) {
  return (
    <section className={styles.card} aria-label="Thêm một bài">
      <LessonLink task={task} onOpen={onOpen} />
    </section>
  );
}
