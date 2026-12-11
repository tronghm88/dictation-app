// Hint ladder UI (US3, T087; PRD §4.4 H-02..H-09; prototype v6.2).
// - HintRow: proper-noun chips (H-09), the "Đã mở thêm gợi ý" message and the counter
//   "nghe lại N lần / kiểm tra Y lần" whose replay number is coloured by the unlocked level (H-02).
// - HintPanel: one slot per original word of the sentence (level ≥ 1; owner decision 2026-12-10),
//   with its punctuation drawn outside the slot ("Doug." → slot "Doug" + "."). Slots come from
//   `checkAnswer` of @dictation/grading; this file only draws them.
// The learner never sees thresholds, level names or progress (FR-042, FR-044).
import { useId } from 'react';
import type { CharMark, CheckResult, HintLevel, WordSlot } from '@dictation/grading';
import styles from './lesson.module.css';

export type { HintLevel };

/**
 * Colour of the replay number per unlocked hint level (H-02): green → light yellow → yellow →
 * dark yellow → red, darkened for the light theme.
 */
export const REPLAY_LEVEL_COLORS = ['#15803d', '#a16207', '#b45309', '#c2410c', '#b91c1c'] as const;

/** Shown when a new level unlocks (H-02); the same text for every level. */
export const UNLOCK_MESSAGE = 'Đã mở thêm gợi ý';

export const toHintLevel = (n: number): HintLevel => Math.min(4, Math.max(0, Math.trunc(n))) as HintLevel;

export interface HintRowProps {
  properNouns: readonly string[];
  replays: number;
  submits: number;
  level: number;
  /** A level unlocked a moment ago: show "Đã mở thêm gợi ý". */
  unlocked: boolean;
}

/** Proper-noun chips, unlock message and replay / check counter (the "Hint" row). */
export function HintRow({ properNouns, replays, submits, level, unlocked }: HintRowProps) {
  return (
    <div className={styles.hintRow}>
      {properNouns.length > 0 ? (
        <>
          <span className="hint" aria-hidden="true">
            💡
          </span>
          <ul className={styles.chips} aria-label="Gợi ý tên riêng">
            {properNouns.map((name) => (
              <li key={name} className={styles.chip}>
                {name}
              </li>
            ))}
          </ul>
        </>
      ) : (
        <span className="hint">Không có gợi ý tên riêng cho câu này.</span>
      )}
      <span className={styles.spacer} />
      <span role="status" className={styles.unlocked}>
        {unlocked ? UNLOCK_MESSAGE : ''}
      </span>
      <p className={styles.counts} data-testid="attempt-counts">
        nghe lại <b style={{ color: REPLAY_LEVEL_COLORS[toHintLevel(level)] }}>{replays}</b> lần / kiểm tra{' '}
        <b>{submits}</b> lần
      </p>
    </div>
  );
}

/**
 * Near-miss word (H-06): the learner's own letters, wrong ones marked red, `‸` where letters are
 * missing. Expected letters are never shown.
 */
function NearMiss({ marks, typed }: { marks: readonly CharMark[]; typed: string }) {
  const chars = [...typed];
  let pos = 0;
  return (
    <>
      {marks.map((m, k) => {
        if (m.kind === 'missing') {
          return (
            <span key={k} data-mark="missing" className={styles.markMissing}>
              ‸
            </span>
          );
        }
        const c = chars[pos] ?? '';
        pos++;
        return m.kind === 'wrong' ? (
          <span key={k} data-mark="wrong" className={styles.markWrong}>
            {c}
          </span>
        ) : (
          <span key={k}>{c}</span>
        );
      })}
    </>
  );
}

export interface HintPanelProps {
  level: HintLevel;
  /** Slot `i` is original word `i` of the sentence (`displayWords`); `extras` go between slots. */
  result: Pick<CheckResult, 'slots' | 'firstLetters' | 'extras'>;
  /** The text changed after the last check (H-04). */
  stale: boolean;
  onReveal(wordIdx: number): void;
}

/** Word slots of the sentence (level ≥ 1): placeholders, filled words, near misses, reveals. */
export function HintPanel({ level, result, stale, onReveal }: HintPanelProps) {
  const canReveal = level >= 1;
  const legendId = useId();

  /** Extra typed words after slot `i` (−1 = before the first slot), #20261211-090000. */
  const extrasAfter = (i: number) => (result.extras ?? []).filter((x) => x.afterWord === i);
  const renderExtras = (i: number) =>
    extrasAfter(i).map((x, k) => (
      <span key={`x${i}-${k}`}>
        {i >= 0 && ' '}
        <s data-extra="true" className={styles.wrongTyped} title="Từ thừa">
          {x.typed}
        </s>
        {i < 0 && ' '}
      </span>
    ));

  const renderSlot = (s: WordSlot, i: number) => {
    const common = { 'data-slot': s.kind, 'data-slot-index': i };
    switch (s.kind) {
      case 'correct':
        return (
          <span {...common} className={styles.slotCorrect}>
            {s.word}
          </span>
        );
      case 'anyPosition':
        return (
          <span
            {...common}
            className={`${styles.slotCorrect} ${styles.slotAnyPosition}`}
            title="Từ này có trong câu, nhưng bạn gõ chưa đúng thứ tự"
          >
            {s.word}
          </span>
        );
      case 'revealed':
        return (
          <span {...common} className={styles.slotRevealed}>
            {s.word}
          </span>
        );
      case 'nearMiss':
        return (
          <span {...common} className={styles.slotNearMiss}>
            <NearMiss marks={s.marks} typed={s.typed} />
          </span>
        );
      case 'empty':
      case 'wrong': {
        const len = s.length;
        const first = level >= 3 ? (result.firstLetters?.[i] ?? '') : '';
        const text = first + '_'.repeat(Math.max(0, len - [...first].length));
        // A wrong word (#20261211-090000): the learner's own word struck through, drawn on its
        // placeholder in one cell so the dashes sit just under the letters, on the line of the
        // other placeholders (#20261211-160449). Its first letter (level ≥ 3) goes before the cell.
        const content =
          s.kind === 'wrong' ? (
            <>
              {first && (
                <span data-first-letter="true" className={styles.firstLetter}>
                  {first}
                </span>
              )}
              <span data-wrong-cell="true" className={styles.wrongCell}>
                <s data-wrong-typed="true" className={styles.wrongTyped}>
                  {s.typed}
                </s>
                <span data-placeholder="true" className={styles.slotEmpty}>
                  {'_'.repeat(len)}
                </span>
              </span>
            </>
          ) : (
            text
          );
        const cls = s.kind === 'wrong' ? styles.slotWrong : styles.slotEmpty;
        if (!canReveal) {
          return (
            <span {...common} className={cls}>
              {content}
            </span>
          );
        }
        const typedNote = s.kind === 'wrong' ? `, bạn đã gõ "${s.typed}"` : '';
        const name = `Hiện từ số ${i + 1} (${len} ký tự${first ? `, bắt đầu bằng "${first}"` : ''})${typedNote}`;
        return (
          <button
            {...common}
            type="button"
            data-reveal="true"
            className={`${cls} ${styles.slotReveal}`}
            aria-label={name}
            onClick={() => onReveal(i)}
          >
            {content}
          </button>
        );
      }
    }
  };

  return (
    <div
      className={`${styles.feedback} ${stale ? styles.stale : ''}`}
      data-testid="hint-panel"
      data-stale={stale ? 'true' : 'false'}
    >
      <p className={styles.fbTitle}>
        <span aria-hidden="true">🧩</span>
        <span>Gợi ý</span>
        {/* The legend shows on hover or focus only, so it takes no space (#20261211-160449). */}
        <span className={styles.legendWrap}>
          <button
            type="button"
            className={styles.legendButton}
            aria-label="Chú thích màu gợi ý"
            aria-describedby={legendId}
          >
            !
          </button>
          <span id={legendId} role="tooltip" className={styles.legend}>
            <span>
              <i className={styles.slotCorrect}>xanh</i> đúng vị trí
            </span>
            {level >= 2 && (
              <span>
                <i className={`${styles.slotCorrect} ${styles.slotAnyPosition}`}>xanh gạch chấm</i> có trong
                câu, bạn gõ chưa đúng thứ tự
              </span>
            )}
            <span>
              <i className={styles.slotNearMiss}>vàng</i> gần đúng (<i className={styles.markWrong}>đỏ</i> =
              ký tự sai, ‸ = thiếu ký tự)
            </span>
            <span>
              <s className={styles.wrongTyped}>đỏ gạch ngang</s> từ gõ sai: có ____ bên dưới là sai ở ô đó,
              không có là từ thừa
            </span>
            <span>
              <i>____</i> chưa có
            </span>
            <span>
              <i className={styles.slotRevealed}>xanh dương</i> từ đã hiện
            </span>
            <span>
              bấm vào <i>____</i> để hiện từ
            </span>
          </span>
        </span>
        {stale && (
          <>
            <span className={styles.spacer} />
            <span className={styles.staleNote}>Bạn đã sửa câu · Enter để kiểm tra lại</span>
          </>
        )}
      </p>
      <p className={styles.skeleton} data-testid="hint-words">
        {renderExtras(-1)}
        {result.slots.map((s, i) => (
          <span key={i}>
            {i > 0 && ' '}
            {s.before}
            {renderSlot(s, i)}
            {s.after}
            {renderExtras(i)}
          </span>
        ))}
      </p>
    </div>
  );
}
