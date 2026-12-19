import { useEffect, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import { wordProblem } from '@dictation/timeline';
import type { Word, WordEdit } from '@dictation/timeline';
import { TEXT, WORD_PROBLEM_TEXT, deleteWordLabel, editWordLabel } from './editorText';
import styles from './editor.module.css';

export interface WordEditorProps {
  words: readonly Word[];
  /** Indexes of words cut by an edge or outside the sentence (marked, never blocking). */
  marked: ReadonlySet<number>;
  canMoveFirst: boolean;
  canMoveLast: boolean;
  /** Replace the words (FR-024): kept words have a `source`, typed words have none. */
  onEdit(edits: WordEdit[]): void;
  onRemove(wordIndex: number): void;
  onMoveFirst(): void;
  onMoveLast(): void;
}

/** Splits typed text into words; `null` with a reason when one of them is not accepted. */
function readWords(text: string): { words: string[] } | { error: string } {
  const words = text.trim().split(/\s+/u).filter(Boolean);
  for (const w of words) {
    const problem = wordProblem(w);
    if (problem === 'too_long') return { error: WORD_PROBLEM_TEXT.too_long };
    if (problem === 'punctuation_only') return { error: WORD_PROBLEM_TEXT.punctuation_only };
  }
  return { words };
}

/**
 * The words row of the side panel (FR-024, FR-020, research R10): one chip per word — click to
 * change it, ✕ to remove it, "+ từ" adds one at the end, ⇤/⇥ move the first/last word to the
 * neighbour. Typing several words separated by spaces into a chip replaces that word with all of
 * them (how a missing word is added in the middle). A sentence keeps at least one word; a word is
 * 1–50 characters with a letter or a digit. Word edits never change the sentence's start and end.
 */
export function WordEditor({
  words,
  marked,
  canMoveFirst,
  canMoveLast,
  onEdit,
  onRemove,
  onMoveFirst,
  onMoveLast,
}: WordEditorProps) {
  /** The chip being edited: a word index, or `'new'` for "+ từ". */
  const [editing, setEditing] = useState<number | 'new' | null>(null);
  const [value, setValue] = useState('');
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  /** The edit still open; cleared at once on commit/cancel so a following blur does nothing. */
  const openRef = useRef<number | 'new' | null>(null);

  useEffect(() => {
    if (editing !== null) inputRef.current?.focus();
  }, [editing]);

  const start = (target: number | 'new') => {
    openRef.current = target;
    setEditing(target);
    setValue(target === 'new' ? '' : (words[target]?.w ?? ''));
    setError(null);
  };

  const cancel = () => {
    openRef.current = null;
    setEditing(null);
    setError(null);
  };

  /** Applies the typed text; returns `false` (and shows why) when it is not accepted. */
  const commit = (): boolean => {
    const target = openRef.current;
    if (target === null) return true;
    const read = readWords(value);
    if ('error' in read) {
      setError(read.error);
      return false;
    }
    const typed = read.words;
    if (typed.length === 0 || (target !== 'new' && typed.length === 1 && typed[0] === words[target]?.w)) {
      cancel();
      return true;
    }
    const kept: WordEdit[] = words.map((w, i) => ({ w: w.w, source: i }));
    if (target === 'new') {
      onEdit([...kept, ...typed.map((w) => ({ w }))]);
    } else {
      const [first, ...added] = typed as [string, ...string[]];
      onEdit([
        ...kept.slice(0, target),
        { w: first, source: target },
        ...added.map((w) => ({ w })),
        ...kept.slice(target + 1),
      ]);
    }
    cancel();
    return true;
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      commit();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      cancel();
    }
  };

  const input = (label: string) => (
    <input
      ref={inputRef}
      className={styles.wordInput}
      aria-label={label}
      aria-invalid={error ? true : undefined}
      aria-describedby={error ? 'word-editor-error' : undefined}
      value={value}
      size={Math.max(6, value.length + 1)}
      onChange={(e) => {
        setValue(e.target.value);
        setError(null);
      }}
      onKeyDown={onKeyDown}
      onBlur={() => {
        if (!commit()) cancel();
      }}
    />
  );

  return (
    <div className={styles.words}>
      <div className={styles.wordRow}>
        <button
          type="button"
          className={`btn btn-secondary ${styles.iconBtn}`}
          aria-label={TEXT.moveFirst}
          title={TEXT.moveFirst}
          disabled={!canMoveFirst}
          onClick={onMoveFirst}
        >
          ⇤
        </button>
        {words.map((w, i) =>
          editing === i ? (
            <span key={i}>{input(TEXT.editWord)}</span>
          ) : (
            <span key={i} className={`${styles.wordChip} ${marked.has(i) ? styles.wordChipMarked : ''}`}>
              <button
                type="button"
                className={styles.wordChipText}
                aria-label={editWordLabel(w.w)}
                onClick={() => start(i)}
              >
                {w.w}
              </button>
              <button
                type="button"
                className={styles.wordChipX}
                aria-label={deleteWordLabel(w.w)}
                disabled={words.length <= 1}
                onClick={() => onRemove(i)}
              >
                ✕
              </button>
            </span>
          ),
        )}
        <button
          type="button"
          className={`btn btn-secondary ${styles.iconBtn}`}
          aria-label={TEXT.moveLast}
          title={TEXT.moveLast}
          disabled={!canMoveLast}
          onClick={onMoveLast}
        >
          ⇥
        </button>
        {editing === 'new' ? (
          input('Từ mới')
        ) : (
          <button type="button" className={`btn btn-secondary ${styles.addWord}`} onClick={() => start('new')}>
            {TEXT.addWord}
          </button>
        )}
      </div>
      {error && (
        <p id="word-editor-error" role="alert" className={styles.fieldError}>
          {error}
        </p>
      )}
    </div>
  );
}
