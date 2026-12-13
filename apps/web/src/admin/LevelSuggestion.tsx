import type { Cefr, LevelEstimate } from './adminClient';
import styles from './admin.module.css';

const CONFIDENCE_LABEL: Record<LevelEstimate['confidence'], string> = {
  low: 'thấp',
  medium: 'trung bình',
  high: 'cao',
};

/**
 * Suggested CEFR level of a lesson for the admin (spec 004 US7, FR-043, FR-047): level, reasons,
 * example hard words, and "Use this level" to put it into the level field.
 */
export function LevelSuggestion({
  estimate,
  onUse,
  disabled,
}: {
  estimate: LevelEstimate | null;
  onUse?: (level: Cefr) => void;
  disabled?: boolean;
}) {
  return (
    <section aria-labelledby="level-suggestion-title" className={styles.levelBox}>
      <h2 id="level-suggestion-title">
        {estimate ? `Trình độ gợi ý: ${estimate.level}` : 'Chưa có trình độ gợi ý'}
      </h2>
      {estimate && (
        <>
          <p className="hint">
            Độ tin cậy: {CONFIDENCE_LABEL[estimate.confidence]} · AI ước lượng, cần quản trị viên xác nhận.
          </p>
          {estimate.reasons.length > 0 && (
            <ul aria-label="Lý do">
              {estimate.reasons.map((r) => (
                <li key={r}>{r}</li>
              ))}
            </ul>
          )}
          {estimate.hardWords.length > 0 && (
            <p>
              Từ khó: <span lang="en">{estimate.hardWords.join(', ')}</span>
            </p>
          )}
          {onUse && (
            <button
              type="button"
              className="btn btn-secondary"
              disabled={disabled}
              onClick={() => onUse(estimate.level)}
            >
              Dùng trình độ này
            </button>
          )}
        </>
      )}
    </section>
  );
}
