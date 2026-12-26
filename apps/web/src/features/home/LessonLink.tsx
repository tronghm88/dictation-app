import { Link } from 'react-router';
import type { HomeSuggestion } from '../../api/types';
import type { LessonFrom } from '../listening/LessonTile';
import { lessonTitle } from './lessonTitle';
import styles from './home.module.css';

const EXERCISE = { quiz: 'Nghe hiểu', dictation: 'Nghe chép' } as const;
const UNIT = { quiz: 'câu hỏi', dictation: 'câu' } as const;
/** "Back" on the lesson page returns here. */
const FROM_HOME: LessonFrom = { from: '/' };

interface LessonLinkProps {
  task: HomeSuggestion;
  primary?: boolean;
  /** The learner took the suggestion. */
  onOpen(): void;
}

/** A suggested exercise: the lesson, how far it is, and one click to it. */
export function LessonLink({ task, primary = false, onOpen }: LessonLinkProps) {
  return (
    <>
      <div>
        <h2 className={styles.lessonTitle}>{lessonTitle(task)}</h2>
        <p className={styles.muted}>
          {EXERCISE[task.exercise]}
          {task.total > 0 && ` · ${task.done}/${task.total} ${UNIT[task.exercise]}`}
        </p>
      </div>
      <Link
        className={`btn ${primary ? '' : 'btn-secondary '}${styles.action}`}
        to={`/videos/${task.videoId}?tab=${task.exercise}`}
        state={FROM_HOME}
        onClick={onOpen}
      >
        Tiếp tục
      </Link>
    </>
  );
}
