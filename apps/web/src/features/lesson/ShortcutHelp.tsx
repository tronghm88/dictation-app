import { SHORTCUTS } from './shortcuts';
import styles from './lesson.module.css';

/** On-screen list of keyboard shortcuts (FR-025, T077). */
export function ShortcutHelp() {
  return (
    <aside className={`${styles.card} ${styles.side}`} aria-label="Phím tắt">
      <h2 className={styles.cardTitle}>Phím tắt</h2>
      <dl className={styles.keys}>
        {SHORTCUTS.map((s) => (
          <div key={s.keys}>
            <dt>{s.label}</dt>
            <dd>
              <kbd>{s.keys}</kbd>
            </dd>
          </div>
        ))}
      </dl>
    </aside>
  );
}
