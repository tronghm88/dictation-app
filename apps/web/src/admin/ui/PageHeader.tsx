import type { ReactNode } from 'react';
import styles from './ui.module.css';

/** Page title (the page's only h1), a short description and the page actions (MASTER.md §4). */
export function PageHeader({
  title,
  description,
  actions,
  back,
}: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  /** Optional link or button shown above the title (for example "← Về thư viện"). */
  back?: ReactNode;
}) {
  return (
    <div className={styles.pageHead}>
      <div className={styles.pageHeadText}>
        {back && <div className={styles.pageBack}>{back}</div>}
        <h1>{title}</h1>
        {description && <p className={styles.pageDesc}>{description}</p>}
      </div>
      {actions && <div className={styles.pageActions}>{actions}</div>}
    </div>
  );
}
