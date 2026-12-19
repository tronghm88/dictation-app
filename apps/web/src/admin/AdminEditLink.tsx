import { Link } from 'react-router';
import styles from '../app/EditLessonLink.module.css';

/**
 * Section of the editor (same `?section=` as `editorSearch` of the editor chunk, kept here so the
 * admin list does not load the editor code).
 */
export type EditorSection = 'info' | 'timeline';

/** Path of the lesson editor in the admin dashboard (contracts/ui-text.md, spec 005 US5). */
export const adminEditPath = (videoId: string, section?: EditorSection) =>
  `/admin/library/${encodeURIComponent(videoId)}/edit${section ? `?section=${section}` : ''}`;

/**
 * "Sửa bài học" with the open report badge for the admin (spec 005 FR-009, US5). The caller
 * shows it only on ready library lessons that are not removed (the editor answers 404 otherwise).
 */
export function AdminEditLink({
  videoId,
  openReports = 0,
  section,
}: {
  videoId: string;
  openReports?: number;
  section?: EditorSection;
}) {
  return (
    <Link to={adminEditPath(videoId, section)} className={styles.link}>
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
