import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import type { HomeSuggestion } from '../../api/types';
import { useApi } from '../../app/auth/AuthContext';
import { canSeeLibrary, limitsQueryKey } from '../videos/videosQuery';
import { LessonLink } from './LessonLink';
import styles from './home.module.css';

/** The first block: continue the unfinished exercise, else choose a lesson on "Luyện tập". */
export function MainTask({ task, onOpen }: { task: HomeSuggestion | null; onOpen(): void }) {
  return (
    <section className={styles.card} aria-label="Việc chính">
      {task ? <LessonLink task={task} primary onOpen={onOpen} /> : <ChooseLesson />}
    </section>
  );
}

function ChooseLesson() {
  const api = useApi();
  // the same target as the menu item (spec 004 FR-038c)
  const limits = useQuery({ queryKey: limitsQueryKey, queryFn: () => api.getLimits() });
  return (
    <>
      <p>Chọn một bài để bắt đầu.</p>
      <Link className={`btn ${styles.action}`} to={canSeeLibrary(limits.data) ? '/library' : '/videos'}>
        Luyện tập
      </Link>
    </>
  );
}
