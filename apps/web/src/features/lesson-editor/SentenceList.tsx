import { memo, useEffect, useRef } from 'react';
import type { FlagCode, Sentence } from '@dictation/timeline';
import { FLAG_TEXT, PROBLEM_TEXT, reportCount } from './editorText';
import type { RowProblem } from './timelineModel';
import { formatClock, formatLength } from './timeFormat';
import styles from './editor.module.css';

export interface SentenceListProps {
  sentences: readonly Sentence[];
  flags: readonly (readonly FlagCode[])[];
  /** Open reports per row (FR-015). */
  reports: readonly number[];
  /** Blocking problems per row (FR-023): empty arrays for rows without one. */
  problems: readonly (readonly RowProblem[])[];
  /** Indexes of the rows shown, in order ("Chỉ hiện câu cần xem" may hide some). */
  visible: readonly number[];
  selected: number | null;
  onSelect(index: number): void;
}

/**
 * Left column of the Timeline section (FR-014, FR-015, research R10): one scrolling list of light
 * rows. Rows are memoised and use `content-visibility: auto`, so a 400-row lesson stays fast
 * (SC-007); only the selected sentence gets the time bar and the word chips (side panel).
 *
 * Keyboard: the list is a listbox with one tab stop (the selected row); ↑/↓ are handled by the
 * Timeline section, and the focus follows the selection while it is inside the list.
 */
export function SentenceList({ sentences, flags, reports, problems, visible, selected, onSelect }: SentenceListProps) {
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const list = listRef.current;
    if (!list || selected === null) return;
    const row = list.querySelector<HTMLElement>(`[data-index="${selected}"]`);
    if (!row) return;
    row.scrollIntoView?.({ block: 'nearest' });
    if (list.contains(document.activeElement) && document.activeElement !== row) row.focus();
  }, [selected, visible]);

  const firstTabStop = selected !== null && visible.includes(selected) ? selected : visible[0];

  return (
    <div ref={listRef} role="listbox" aria-label="Danh sách câu" className={styles.list}>
      {visible.map((i) => {
        const s = sentences[i];
        if (!s) return null;
        return (
          <Row
            key={s.id ?? `new-${i}`}
            index={i}
            sentence={s}
            flagKey={(flags[i] ?? []).join(',')}
            reports={reports[i] ?? 0}
            problemKey={(problems[i] ?? []).map((p) => p.code).join(',')}
            selected={selected === i}
            tabbable={firstTabStop === i}
            onSelect={onSelect}
          />
        );
      })}
    </div>
  );
}

interface RowProps {
  index: number;
  sentence: Sentence;
  /** Flags joined with ",", so an unchanged row keeps equal props after other edits. */
  flagKey: string;
  reports: number;
  problemKey: string;
  selected: boolean;
  tabbable: boolean;
  onSelect(index: number): void;
}

const Row = memo(function Row({
  index,
  sentence,
  flagKey,
  reports,
  problemKey,
  selected,
  tabbable,
  onSelect,
}: RowProps) {
  const chips = flagKey
    ? flagKey.split(',').flatMap((f) => {
        const text = FLAG_TEXT[f as FlagCode];
        return text ? [text] : [];
      })
    : [];
  const problemTexts = problemKey
    ? [...new Set(problemKey.split(','))].map((c) => PROBLEM_TEXT[c as keyof typeof PROBLEM_TEXT])
    : [];
  const text = sentence.words.map((w) => w.w).join(' ');
  return (
    <div
      role="option"
      aria-selected={selected}
      tabIndex={tabbable ? 0 : -1}
      data-index={index}
      className={`${styles.row} ${selected ? styles.rowSelected : ''} ${problemTexts.length ? styles.rowProblem : ''}`}
      onClick={() => onSelect(index)}
      onFocus={() => {
        if (!selected) onSelect(index);
      }}
    >
      <span className={styles.rowNumber}>{index + 1}</span>
      <span className={styles.rowMain}>
        <span className={styles.rowText}>{text}</span>
        {(chips.length > 0 || reports > 0 || problemTexts.length > 0) && (
          <span className={styles.chips}>
            {problemTexts.map((p) => (
              <span key={p} className={`${styles.chip} ${styles.chipProblem}`}>
                {p}
              </span>
            ))}
            {chips.map((c) => (
              <span key={c} className={styles.chip}>
                {c}
              </span>
            ))}
            {reports > 0 && <span className={`${styles.chip} ${styles.chipReport}`}>{reportCount(reports)}</span>}
          </span>
        )}
      </span>
      <span className={styles.rowTime}>
        {formatClock(sentence.start)}–{formatClock(sentence.end)}
      </span>
      <span className={styles.rowLength}>{formatLength(sentence.end - sentence.start)}</span>
    </div>
  );
});
