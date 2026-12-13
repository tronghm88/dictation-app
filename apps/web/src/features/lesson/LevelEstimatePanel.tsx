import type { LevelEstimateSummary } from '../../api';
import styles from './lesson.module.css';

/** ui-text `level.estimate`. */
export const levelEstimateLabel = (level: string) => `Trình độ ước lượng: ${level} (AI ước lượng)`;

/**
 * "Estimated level" of a learner's own lesson with its reasons (spec 004 US7, FR-043). It is an
 * AI suggestion, never a confirmed level; library lessons never carry it.
 */
export function LevelEstimatePanel({ estimate }: { estimate: LevelEstimateSummary }) {
  return (
    <aside className={styles.card} aria-label="Trình độ ước lượng" data-testid="level-estimate">
      <h2 className={styles.levelTitle}>{levelEstimateLabel(estimate.level)}</h2>
      {estimate.reasons.length > 0 && (
        <ul className={styles.reasons}>
          {estimate.reasons.map((r) => (
            <li key={r}>{r}</li>
          ))}
        </ul>
      )}
    </aside>
  );
}
