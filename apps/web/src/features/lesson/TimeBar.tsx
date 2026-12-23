import { useRef, useState } from 'react';
import type { KeyboardEvent, PointerEvent } from 'react';
import styles from './lesson.module.css';

/** A range in seconds from the start of the sentence. */
export interface RelativeRange {
  from: number;
  to: number;
}

interface TimeBarProps {
  /** Sentence length in seconds. */
  duration: number;
  range: RelativeRange;
  /** Minimum range length (`player.minRangeS`). */
  minLength: number;
  onChange(range: RelativeRange): void;
  disabled?: boolean;
}

/** Length of a range picked with Alt+1 … Alt+9 (#20261223-104558). */
export const RANGE_SLOT_S = 2;

/** The `slot`-th 2-second part of the sentence (1-based), or `null` past its end (#20261223-104558). */
export function rangeForSlot(slot: number, duration: number, minLength: number): RelativeRange | null {
  const end = round1(duration);
  const from = round1((slot - 1) * RANGE_SLOT_S);
  if (from >= end) return null;
  const to = Math.min(round1(slot * RANGE_SLOT_S), end);
  return { from: Math.max(0, round1(Math.min(from, to - minLength))), to };
}

type Handle = 'from' | 'to';

const STEP_S = 0.1;
const BIG_STEP_S = 0.5;

const round1 = (v: number) => Math.round(v * 10) / 10;
const secondsText = (v: number) =>
  v.toLocaleString('vi-VN', { minimumFractionDigits: 1, maximumFractionDigits: 1 });

/**
 * The sentence time bar with two handles (FR-023, clarification Q4). It shows only times: no
 * words and no word count. Handles work with pointer drag and with the keyboard (slider role).
 * A handle's time shows in a tooltip above it only while it moves (#20261210-104042).
 */
export function TimeBar({ duration, range, minLength, onChange, disabled }: TimeBarProps) {
  const trackRef = useRef<HTMLDivElement>(null);
  const dragging = useRef<Handle | null>(null);
  /** The handle whose time tooltip is shown: while it is dragged or moved with the keyboard. */
  const [active, setActive] = useState<Handle | null>(null);
  const gap = Math.min(minLength, duration);

  function setHandle(handle: Handle, value: number) {
    const v = round1(value);
    if (handle === 'from') {
      onChange({ from: Math.max(0, Math.min(v, round1(range.to - gap))), to: range.to });
    } else {
      onChange({ from: range.from, to: Math.min(duration, Math.max(v, round1(range.from + gap))) });
    }
  }

  function valueAt(clientX: number): number {
    const rect = trackRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return 0;
    const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
    return ratio * duration;
  }

  function onKeyDown(handle: Handle, e: KeyboardEvent<HTMLDivElement>) {
    const current = range[handle];
    const step = e.shiftKey ? BIG_STEP_S : STEP_S;
    let next: number | null = null;
    if (e.key === 'ArrowRight' || e.key === 'ArrowUp') next = current + step;
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') next = current - step;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = duration;
    if (next === null || e.altKey || e.ctrlKey || e.metaKey) return;
    e.preventDefault();
    setActive(handle);
    setHandle(handle, next);
  }

  function onPointerDown(handle: Handle, e: PointerEvent<HTMLDivElement>) {
    if (disabled) return;
    dragging.current = handle;
    setActive(handle);
    if (typeof e.currentTarget.setPointerCapture === 'function')
      e.currentTarget.setPointerCapture(e.pointerId);
    e.currentTarget.focus();
  }

  function onPointerMove(e: PointerEvent<HTMLDivElement>) {
    if (dragging.current) setHandle(dragging.current, valueAt(e.clientX));
  }

  function onPointerUp() {
    dragging.current = null;
    setActive(null);
  }

  const pct = (v: number) => (duration > 0 ? `${(v / duration) * 100}%` : '0%');

  const handle = (which: Handle, label: string) => (
    <div
      role="slider"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={round1(duration)}
      aria-valuenow={range[which]}
      aria-valuetext={`${secondsText(range[which])} giây`}
      aria-disabled={disabled || undefined}
      tabIndex={disabled ? -1 : 0}
      className={styles.handle}
      style={{ left: pct(range[which]) }}
      onKeyDown={(e) => onKeyDown(which, e)}
      onPointerDown={(e) => onPointerDown(which, e)}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onBlur={() => setActive((a) => (a === which ? null : a))}
    >
      {active === which && (
        <span role="tooltip" className={styles.handleTip}>
          {secondsText(range[which])} s
        </span>
      )}
    </div>
  );

  return (
    <div className={styles.timebar} role="group" aria-label="Đoạn cần nghe lại">
      <div className={styles.track} ref={trackRef} data-testid="timebar-track">
        <div
          className={styles.selected}
          style={{ left: pct(range.from), width: pct(range.to - range.from) }}
        />
        {handle('from', 'Bắt đầu đoạn')}
        {handle('to', 'Kết thúc đoạn')}
      </div>
    </div>
  );
}
