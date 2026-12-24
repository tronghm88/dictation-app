// Warning with icon and text (design-system/dictation-admin/MASTER.md §2.3, `alert-warning`).
// The admin theme draws its own icon; the learner app (moderators) gets the one here.
import type { ReactNode } from 'react';
import styles from './quiz.module.css';

export function WarningNotice({ children, role }: { children: ReactNode; role?: 'status' }) {
  return (
    <p role={role} className={`alert-warning ${styles.notice}`}>
      <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" focusable="false">
        <g fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
          <circle cx="12" cy="12" r="10" />
          <path d="M12 8v4M12 16h.01" />
        </g>
      </svg>
      {children}
    </p>
  );
}
