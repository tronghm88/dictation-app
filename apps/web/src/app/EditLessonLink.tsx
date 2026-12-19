import { Link } from 'react-router';
import styles from './EditLessonLink.module.css';

/** Path of the lesson editor in the learner app (contracts/ui-text.md, spec 005 R10). */
export const editLessonPath = (videoId: string) => `/videos/${videoId}/edit`;

interface Props {
  videoId: string;
  /** Open wrong-answer reports on the lesson; the badge shows only when there are some. */
  openReports?: number;
  className?: string;
}

/**
 * "Sửa bài học" with the open report count (spec 005 FR-009). The caller shows it only to
 * moderators (`useRole`) and only on ready library lessons. Kept outside the lazy editor chunk.
 */
export function EditLessonLink({ videoId, openReports = 0, className }: Props) {
  return (
    <Link to={editLessonPath(videoId)} className={[styles.link, className].filter(Boolean).join(' ')}>
      Sửa bài học
      {openReports > 0 && ' '}
      {openReports > 0 && (
        <span className={styles.badge} data-testid="open-reports">
          <span aria-hidden="true">{openReports}</span>
          <span className={styles.srOnly}>({openReports} báo cáo)</span>
        </span>
      )}
    </Link>
  );
}
