import { SHORTCUTS } from './shortcuts';
import styles from './lesson.module.css';

/** On-screen list of keyboard shortcuts (FR-025, T077); collapsed until opened (#20261223-064848). */
export function ShortcutHelp() {
  return (
    <aside className={styles.card} aria-label="Phím tắt">
      <details className={styles.keysPanel}>
        <summary className={styles.cardTitle}>Phím tắt</summary>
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
      </details>
    </aside>
  );
}
