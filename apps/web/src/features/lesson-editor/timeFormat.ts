/**
 * Times of the Timeline section (spec 005 FR-014, FR-017): shown as `m:ss,cc` with the
 * Vietnamese decimal comma (like the learner's time bar), typed as seconds or `m:ss`.
 */

/** `75.234` → `1:15,23`. Negative or not finite values show as `0:00,00`. */
export function formatClock(seconds: number): string {
  const s = Number.isFinite(seconds) && seconds > 0 ? seconds : 0;
  const cs = Math.round(s * 100);
  const minutes = Math.floor(cs / 6000);
  const rest = cs - minutes * 6000;
  const secs = Math.floor(rest / 100);
  const frac = rest % 100;
  return `${minutes}:${String(secs).padStart(2, '0')},${String(frac).padStart(2, '0')}`;
}

/** A length in seconds with one decimal: `3.66` → `3,7 s`. */
export function formatLength(seconds: number): string {
  const v = Number.isFinite(seconds) ? seconds : 0;
  return `${v.toLocaleString('vi-VN', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} s`;
}

/**
 * Reads a typed time: `12.5`, `12,5`, `1:02.5` or `1:02,5`. Returns seconds, or `null` when the
 * text is not a time.
 */
export function parseClock(text: string): number | null {
  const t = text.trim().replace(',', '.');
  const m = /^(?:(\d+):)?(\d+(?:\.\d*)?|\.\d+)$/.exec(t);
  if (!m) return null;
  const minutes = m[1] ? Number(m[1]) : 0;
  const secs = Number(m[2]);
  if (!Number.isFinite(secs) || (m[1] !== undefined && secs >= 60)) return null;
  return minutes * 60 + secs;
}
