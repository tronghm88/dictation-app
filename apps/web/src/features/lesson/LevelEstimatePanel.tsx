import styles from './lesson.module.css';

/** ui-text `level.estimate`. */
export const levelEstimateLabel = (level: string) => `Trình độ ước lượng: ${level} (AI ước lượng)`;

/** ui-text `level.estimate.badge`: the short text of the badge (#20261223-064848). */
export const levelEstimateBadge = (level: string) => `${level} · AI ước lượng`;

/**
 * "Estimated level" of a learner's own lesson (spec 004 US7, FR-043): a badge under the lesson
 * title since #20261223-064848, with the full label as its name and the reasons on hover. It is
 * an AI suggestion, never a confirmed level; library lessons never carry it.
 */
export function LevelEstimatePanel({ estimate }: { estimate: { level: string; reasons?: readonly string[] } }) {
  const label = levelEstimateLabel(estimate.level);
  // The quiz read carries the level only; the lesson read also has the reasons.
  const hover = [label, ...(estimate.reasons ?? []).map((r) => `• ${r}`)].join('\n');
  return (
    <span className={styles.levelBadge} role="note" aria-label={label} title={hover} data-testid="level-estimate">
      {levelEstimateBadge(estimate.level)}
    </span>
  );
}
