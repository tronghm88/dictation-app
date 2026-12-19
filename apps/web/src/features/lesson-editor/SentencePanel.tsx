import { useState } from 'react';
import type { Sentence, WordEdit } from '@dictation/timeline';
import type { PlayerController } from '../../player/player-controller';
import { TEXT, cutWordWarning, wordOutsideWarning } from './editorText';
import { cutWords, outsideWords } from './timelineModel';
import { formatClock, formatLength, parseClock } from './timeFormat';
import { WordEditor } from './WordEditor';
import { ZoomTimeBar } from './ZoomTimeBar';
import styles from './editor.module.css';

/** "Nghe 2 giây trước / sau" (FR-016). */
export const AROUND_S = 2;

/** Edits of the selected sentence; each one is a reducer action of `editorReducer`. */
export interface SentenceEdits {
  setStart(time: number): void;
  setEnd(time: number): void;
  split(afterWord: number): void;
  merge(): void;
  remove(): void;
  moveFirst(): void;
  moveLast(): void;
  editWords(edits: WordEdit[]): void;
  removeWord(wordIndex: number): void;
}

export interface PanelPlayer {
  controller: PlayerController | null;
  ready: boolean;
  playing: boolean;
}

export interface SentencePanelProps {
  index: number;
  sentence: Sentence;
  prev?: Sentence;
  next?: Sentence;
  durationS: number;
  nudgeS: number;
  player: PanelPlayer;
  edits: SentenceEdits;
}

/** The learner's playback of a draft sentence: same padding, stopped halfway to the draft neighbours. */
export function playSentence(player: PanelPlayer, s: Sentence, prev?: Sentence, next?: Sentence): void {
  if (!player.ready || !player.controller) return;
  player.controller.playSentence({ start: s.start, end: s.end, prevEnd: prev?.end, nextStart: next?.start });
}

/**
 * The fixed right column of the Timeline section (research R10, layout B): the selected sentence's
 * times with ±nudge, a typed time and "set to play position" (FR-017), play buttons (FR-016), the
 * zoomed time bar, the warnings (cut word, word outside; never blocking), the word chips (FR-024)
 * and merge / delete (FR-019, FR-021).
 */
export function SentencePanel({ index, sentence, prev, next, durationS, nudgeS, player, edits }: SentencePanelProps) {
  const cut = cutWords(sentence);
  const outside = outsideWords(sentence);
  const warnings = [
    ...cut.map((i) => cutWordWarning(sentence.words[i]!.w)),
    ...outside.map((i) => wordOutsideWarning(sentence.words[i]!.w)),
  ];
  const controller = player.ready ? player.controller : null;
  const currentTime = controller ? () => controller.currentTime() : null;
  const afterEnd = Number.isFinite(durationS) ? Math.min(durationS, sentence.end + AROUND_S) : sentence.end + AROUND_S;

  const playAround = (from: number, to: number) => {
    if (controller && to > from) controller.playSentence({ start: from, end: to });
  };

  return (
    <section className={styles.panel} aria-labelledby="sentence-panel-title">
      <header className={styles.panelHeader}>
        <h2 id="sentence-panel-title">Câu {index + 1}</h2>
        <span className={styles.muted}>
          {formatClock(sentence.start)} – {formatClock(sentence.end)} · {formatLength(sentence.end - sentence.start)}
        </span>
        <span className={styles.panelPlay}>
          <button
            type="button"
            className="btn btn-secondary"
            disabled={!controller}
            onClick={() => playAround(Math.max(0, sentence.start - AROUND_S), sentence.start)}
          >
            {TEXT.playBefore}
          </button>
          <button
            type="button"
            className="btn"
            disabled={!controller}
            onClick={() => playSentence(player, sentence, prev, next)}
          >
            {TEXT.play}
          </button>
          <button
            type="button"
            className="btn btn-secondary"
            disabled={!controller}
            onClick={() => playAround(sentence.end, afterEnd)}
          >
            {TEXT.playAfter}
          </button>
        </span>
      </header>

      <div className={styles.edges}>
        <EdgeControl
          which="start"
          label="Đầu câu"
          value={sentence.start}
          nudgeS={nudgeS}
          setLabel={TEXT.startHere}
          onChange={edits.setStart}
          controller={controller}
        />
        <EdgeControl
          which="end"
          label="Cuối câu"
          value={sentence.end}
          nudgeS={nudgeS}
          setLabel={TEXT.endHere}
          onChange={edits.setEnd}
          controller={controller}
        />
      </div>

      <ZoomTimeBar
        sentence={sentence}
        prev={prev}
        next={next}
        durationS={durationS}
        nudgeS={nudgeS}
        onStart={edits.setStart}
        onEnd={edits.setEnd}
        onSplit={edits.split}
        currentTime={currentTime}
        playing={player.playing}
      />
      {sentence.words.length > 1 && <p className={styles.hint}>{TEXT.splitHint}</p>}

      {warnings.length > 0 && (
        <div role="status" className={styles.warning}>
          {warnings.map((w) => (
            <p key={w}>{w}</p>
          ))}
        </div>
      )}

      <WordEditor
        key={sentence.id ?? `new-${index}`}
        words={sentence.words}
        marked={new Set([...cut, ...outside])}
        canMoveFirst={prev !== undefined && sentence.words.length > 1}
        canMoveLast={next !== undefined && sentence.words.length > 1}
        onEdit={edits.editWords}
        onRemove={edits.removeWord}
        onMoveFirst={edits.moveFirst}
        onMoveLast={edits.moveLast}
      />

      <footer className={styles.panelActions}>
        <button type="button" className="btn btn-secondary" disabled={!next} onClick={edits.merge}>
          {TEXT.mergeNext}
        </button>
        <button type="button" className="btn btn-danger" onClick={edits.remove}>
          {TEXT.deleteSentence}
        </button>
      </footer>
    </section>
  );
}

interface EdgeControlProps {
  which: 'start' | 'end';
  label: string;
  value: number;
  nudgeS: number;
  setLabel: string;
  onChange(time: number): void;
  controller: PlayerController | null;
}

const stepText = (v: number) => v.toLocaleString('vi-VN', { maximumFractionDigits: 3 });
const round3 = (v: number) => Math.round(v * 1000) / 1000;

/** One edge: −/+ nudge, a typed time (Enter or leaving the field applies it), "set to play position". */
function EdgeControl({ which, label, value, nudgeS, setLabel, onChange, controller }: EdgeControlProps) {
  /** The typed text while the field is being edited; `null` shows the sentence's time. */
  const [draft, setDraft] = useState<string | null>(null);
  const invalid = draft !== null && parseClock(draft) === null;
  const text = draft ?? formatClock(value);

  const apply = () => {
    if (draft === null) return;
    const t = parseClock(draft);
    if (t === null) return;
    setDraft(null);
    if (Math.round(t * 1000) !== Math.round(value * 1000)) onChange(round3(t));
  };

  const id = `edge-${which}`;
  const lower = label.toLowerCase();
  return (
    <div className={styles.edge} role="group" aria-label={label}>
      <label htmlFor={id} className={styles.edgeLabel}>
        {label}
      </label>
      <button
        type="button"
        className={`btn btn-secondary ${styles.nudge}`}
        aria-label={`Lùi ${lower} ${stepText(nudgeS)} giây`}
        onClick={() => onChange(round3(value - nudgeS))}
      >
        −
      </button>
      <input
        id={id}
        className={`input ${styles.timeInput}`}
        value={text}
        inputMode="decimal"
        aria-invalid={invalid || undefined}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            apply();
          } else if (e.key === 'Escape') {
            setDraft(null);
          }
        }}
        onBlur={() => (invalid ? setDraft(null) : apply())}
      />
      <button
        type="button"
        className={`btn btn-secondary ${styles.nudge}`}
        aria-label={`Tiến ${lower} ${stepText(nudgeS)} giây`}
        onClick={() => onChange(round3(value + nudgeS))}
      >
        +
      </button>
      <button
        type="button"
        className={`btn btn-secondary ${styles.small}`}
        disabled={!controller}
        onClick={() => {
          const t = controller?.currentTime();
          if (t !== undefined && Number.isFinite(t)) onChange(round3(t));
        }}
      >
        {setLabel}
      </button>
    </div>
  );
}
