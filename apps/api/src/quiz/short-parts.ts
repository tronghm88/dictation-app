/**
 * Short replays after the last listen (spec 007 research R7, FR-018): consecutive sentences
 * grouped into parts of `minS`–`maxS` seconds, given to the learner by their time, without text.
 */

export interface ShortPart {
  startS: number;
  endS: number;
}

/**
 * A part closes once it lasts `minS`. It also closes before a sentence that would take it over
 * `maxS`, so it can then be shorter than `minS`; a sentence longer than `maxS` is a part of its
 * own. A short last part joins the one before. `sentences` are in time order.
 */
export function shortParts(
  sentences: ReadonlyArray<{ start: number; end: number }>,
  minS: number,
  maxS: number,
): ShortPart[] {
  const parts: ShortPart[] = [];
  let open: ShortPart | undefined;
  for (const { start, end } of sentences) {
    if (open && end - open.startS > maxS) {
      parts.push(open);
      open = undefined;
    }
    const part: ShortPart = { startS: open ? open.startS : start, endS: end };
    const long = part.endS - part.startS >= minS;
    if (long) parts.push(part);
    open = long ? undefined : part;
  }
  if (open) {
    const before = parts[parts.length - 1];
    if (before) before.endS = open.endS;
    else parts.push(open);
  }
  return parts;
}
