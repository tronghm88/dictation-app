import { useEffect, useRef, useState } from 'react';
import type { KeyboardEvent, PointerEvent } from 'react';
import type { Sentence } from '@dictation/timeline';
import { TEXT } from './editorText';
import { cutWords, outsideWords } from './timelineModel';
import { formatClock } from './timeFormat';
import lessonStyles from '../lesson/lesson.module.css';
import styles from './editor.module.css';

/** Seconds shown before the start and after the end of the sentence (research R10). */
export const ZOOM_MARGIN_S = 3;

export interface ZoomTimeBarProps {
  sentence: Sentence;
  prev?: Sentence;
  next?: Sentence;
  /** Media length; `Infinity` when unknown. */
  durationS: number;
  /** Keyboard step of the handles (`config.nudgeS`). */
  nudgeS: number;
  onStart(time: number): void;
  onEnd(time: number): void;
  /** Split after word `afterWord` (FR-018). */
  onSplit(afterWord: number): void;
  /** Where the media is now, or `null` before the player is ready. */
  currentTime: (() => number) | null;
  playing: boolean;
}

type Handle = 'start' | 'end';

interface View {
  from: number;
  to: number;
}

const viewOf = (s: Sentence, durationS: number): View => {
  const from = Math.max(0, Math.min(s.start, s.end) - ZOOM_MARGIN_S);
  const to = Math.min(durationS, Math.max(s.start, s.end) + ZOOM_MARGIN_S);
  return { from, to: to > from ? to : from + 1 };
};

/**
 * The zoomed time bar of the selected sentence (FR-014, FR-017, FR-018): the sentence ±3 s, its
 * word blocks placed by their times (gaps = no speech), the neighbours' words dashed, two
 * draggable edge handles (pointer or keyboard), a button in each gap between two words to split
 * there, and the playhead. Words cut by an edge or outside the sentence are marked (warnings
 * only, clarification U1). Reuses the handle and tooltip styles of the learner's `TimeBar`.
 *
 * A drag shows its value while it moves and commits once on release, so one drag is one undo
 * step; the view does not rescale during a drag.
 */
export function ZoomTimeBar({
  sentence,
  prev,
  next,
  durationS,
  nudgeS,
  onStart,
  onEnd,
  onSplit,
  currentTime,
  playing,
}: ZoomTimeBarProps) {
  const trackRef = useRef<HTMLDivElement>(null);
  const playheadRef = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<{ handle: Handle; value: number; view: View } | null>(null);
  const [active, setActive] = useState<Handle | null>(null);

  const view = drag?.view ?? viewOf(sentence, durationS);
  const span = view.to - view.from;
  const pct = (t: number) => `${((Math.min(view.to, Math.max(view.from, t)) - view.from) / span) * 100}%`;
  const inView = (t: number) => t >= view.from && t <= view.to;
  const start = drag?.handle === 'start' ? drag.value : sentence.start;
  const end = drag?.handle === 'end' ? drag.value : sentence.end;
  const maxT = Number.isFinite(durationS) ? durationS : view.to;

  // Playhead: moved with the DOM in an animation frame loop, so playing does not re-render React.
  useEffect(() => {
    const el = playheadRef.current;
    if (!el || !currentTime) return undefined;
    let id = 0;
    const place = () => {
      const t = currentTime();
      const visible = Number.isFinite(t) && t >= view.from && t <= view.to;
      el.style.display = visible ? 'block' : 'none';
      if (visible) el.style.left = `${((t - view.from) / span) * 100}%`;
    };
    place();
    if (!playing) return undefined;
    const loop = () => {
      place();
      id = requestAnimationFrame(loop);
    };
    id = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(id);
  }, [currentTime, playing, view.from, view.to, span]);

  function timeAt(clientX: number, v: View): number {
    const rect = trackRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return v.from;
    const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
    return Math.round((v.from + ratio * (v.to - v.from)) * 1000) / 1000;
  }

  const commit = (handle: Handle, t: number) => (handle === 'start' ? onStart(t) : onEnd(t));

  function onPointerDown(handle: Handle, e: PointerEvent<HTMLDivElement>) {
    e.preventDefault();
    if (typeof e.currentTarget.setPointerCapture === 'function') e.currentTarget.setPointerCapture(e.pointerId);
    e.currentTarget.focus();
    setActive(handle);
    setDrag({ handle, value: handle === 'start' ? sentence.start : sentence.end, view });
  }

  function onPointerMove(e: PointerEvent<HTMLDivElement>) {
    if (!drag) return;
    setDrag({ ...drag, value: timeAt(e.clientX, drag.view) });
  }

  function onPointerUp() {
    if (!drag) return;
    const original = drag.handle === 'start' ? sentence.start : sentence.end;
    if (drag.value !== original) commit(drag.handle, drag.value);
    setDrag(null);
    setActive(null);
  }

  function onKeyDown(handle: Handle, e: KeyboardEvent<HTMLDivElement>) {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    const current = handle === 'start' ? sentence.start : sentence.end;
    const step = e.shiftKey ? nudgeS * 5 : nudgeS;
    let t: number | null = null;
    if (e.key === 'ArrowRight' || e.key === 'ArrowUp') t = current + step;
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') t = current - step;
    else if (e.key === 'Home') t = view.from;
    else if (e.key === 'End') t = view.to;
    if (t === null) return;
    e.preventDefault();
    e.stopPropagation();
    setActive(handle);
    commit(handle, Math.round(t * 1000) / 1000);
  }

  const cut = new Set(cutWords(sentence));
  const outside = new Set(outsideWords(sentence));
  const neighbourWords = [...(prev?.words ?? []), ...(next?.words ?? [])].filter(
    (w) => w.end >= view.from && w.start <= view.to,
  );

  const handle = (which: Handle, label: string, value: number) => (
    <div
      role="slider"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={Math.round(maxT * 1000) / 1000}
      aria-valuenow={value}
      aria-valuetext={formatClock(value)}
      tabIndex={0}
      className={`${lessonStyles.handle} ${styles.zoomHandle}`}
      style={{ left: pct(value) }}
      data-testid={`handle-${which}`}
      onKeyDown={(e) => onKeyDown(which, e)}
      onPointerDown={(e) => onPointerDown(which, e)}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onBlur={() => setActive((a) => (a === which ? null : a))}
    >
      {active === which && (
        <span role="tooltip" className={lessonStyles.handleTip}>
          {formatClock(value)}
        </span>
      )}
    </div>
  );

  return (
    <div className={styles.zoom} role="group" aria-label="Thời gian của câu">
      <div className={styles.zoomTrack} ref={trackRef} data-testid="zoom-track">
        <div
          className={styles.zoomRegion}
          style={{ left: pct(Math.min(start, end)), width: `calc(${pct(Math.max(start, end))} - ${pct(Math.min(start, end))})` }}
        />
        {neighbourWords.map((w, i) => (
          <span
            key={`n${i}`}
            className={`${styles.word} ${styles.wordNeighbour}`}
            style={{ left: pct(w.start), width: `calc(${pct(w.end)} - ${pct(w.start)})` }}
            title={w.w}
            aria-hidden="true"
          >
            <span className={styles.wordLabel}>{w.w}</span>
          </span>
        ))}
        {sentence.words.map((w, i) =>
          w.end < view.from || w.start > view.to ? null : (
            <span
              key={i}
              className={`${styles.word} ${cut.has(i) ? styles.wordCut : ''} ${outside.has(i) ? styles.wordOutside : ''}`}
              style={{ left: pct(w.start), width: `calc(${pct(w.end)} - ${pct(w.start)})` }}
              title={w.w}
              data-testid="zoom-word"
            >
              <span className={styles.wordLabel}>{w.w}</span>
            </span>
          ),
        )}
        {sentence.words.slice(0, -1).map((w, i) => {
          const after = sentence.words[i + 1]!;
          const at = (w.end + after.start) / 2;
          if (!inView(at)) return null;
          return (
            <button
              key={`g${i}`}
              type="button"
              className={styles.gap}
              style={{ left: pct(at) }}
              aria-label={`${TEXT.splitHere}: sau “${w.w}”`}
              title={TEXT.splitHere}
              onClick={() => onSplit(i)}
            >
              <span className={styles.gapLine} aria-hidden="true" />
            </button>
          );
        })}
        <div ref={playheadRef} className={styles.playhead} aria-hidden="true" style={{ display: 'none' }} />
        {handle('start', 'Đầu câu', start)}
        {handle('end', 'Cuối câu', end)}
      </div>
      <div className={styles.zoomScale} aria-hidden="true">
        <span>{formatClock(view.from)}</span>
        <span>{formatClock(view.to)}</span>
      </div>
    </div>
  );
}
