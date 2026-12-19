/**
 * Difference between the stored timeline and the saved one (FR-027, FR-029, research R3).
 *
 * An after sentence is:
 * - `unchanged` — same words (text and times) and same start/end, to the millisecond, as a before
 *   sentence (the recognition `score` does not count). Its row and id are kept (only `idx` moves),
 *   so learners keep their completed state and attempts. Matched first by `id`, then by content
 *   (so a sentence that lost its id, e.g. after an undo, is still found);
 * - `changed` — it carries the `id` of a before sentence but its content differs (set start/end,
 *   word edits, word moves). The old row is retired, a new row is inserted;
 * - `added` — no before sentence (no id, or an unknown id): split parts, merged sentences, new rows.
 *
 * `retired` lists every before sentence that is not kept unchanged (changed ones included), so the
 * invariants are: `unchanged + retired = before.length` and
 * `unchanged + changed + added = after.length`.
 *
 * Summary heuristics (best effort, for the history line "split 12, deleted 15"; they never change
 * what is stored). A before sentence is "removed" when it is neither unchanged nor the `id` of a
 * changed sentence. Time overlap is strict (touching sentences do not overlap):
 * - `splits`: a removed sentence that overlaps k ≥ 2 added sentences counts k − 1 splits;
 * - `merges`: an added sentence that overlaps k ≥ 2 removed sentences counts k − 1 merges;
 * - `deletes`: a removed sentence that overlaps no added sentence;
 * - `wordEdits`: a changed sentence with a word (text and times) that no before sentence has
 *   (changed or added word), or whose before sentence had a word that no after sentence has
 *   (removed word). A word moved to a neighbour exists on both sides, so it is not a word edit.
 */
import { ms } from './time';
import type { Sentence } from './types';

export type DiffStatus = 'unchanged' | 'changed' | 'added';

export interface DiffEntry {
  status: DiffStatus;
  /** Index in `before` of the matched sentence; `null` for `added`. */
  beforeIndex: number | null;
}

export interface DiffSummary {
  unchanged: number;
  changed: number;
  added: number;
  retired: number;
  splits: number;
  merges: number;
  deletes: number;
  wordEdits: number;
}

export interface TimelineDiff {
  /** One entry per after sentence, in order. */
  after: DiffEntry[];
  /** Indexes in `before` of the sentences to retire, ascending. */
  retired: number[];
  summary: DiffSummary;
}

/** Content key: start, end and every word (text and times), to the millisecond. */
export function sentenceKey(s: Sentence): string {
  return JSON.stringify([ms(s.start), ms(s.end), s.words.map((w) => [w.w, ms(w.start), ms(w.end)])]);
}

const overlaps = (a: Sentence, b: Sentence): boolean => ms(a.start) < ms(b.end) && ms(b.start) < ms(a.end);

export function diffTimelines(before: readonly Sentence[], after: readonly Sentence[]): TimelineDiff {
  const beforeKeys = before.map(sentenceKey);
  const byId = new Map<string, number>();
  before.forEach((s, i) => {
    if (s.id !== undefined && !byId.has(s.id)) byId.set(s.id, i);
  });
  const used = new Set<number>();
  const entries: (DiffEntry | undefined)[] = new Array(after.length).fill(undefined);
  const afterKeys = after.map(sentenceKey);

  // 1. Same id and same content.
  after.forEach((s, i) => {
    const b = s.id !== undefined ? byId.get(s.id) : undefined;
    if (b !== undefined && !used.has(b) && beforeKeys[b] === afterKeys[i]) {
      used.add(b);
      entries[i] = { status: 'unchanged', beforeIndex: b };
    }
  });
  // 2. Same content without a usable id (first unused before sentence with that content).
  const byKey = new Map<string, number[]>();
  beforeKeys.forEach((k, i) => {
    if (!used.has(i)) byKey.set(k, [...(byKey.get(k) ?? []), i]);
  });
  after.forEach((s, i) => {
    if (entries[i]) return;
    const known = s.id !== undefined ? byId.get(s.id) : undefined;
    if (known !== undefined && !used.has(known)) return; // its own before sentence decides (step 3)
    const candidates = byKey.get(afterKeys[i]!) ?? [];
    const b = candidates.find((c) => !used.has(c));
    if (b !== undefined) {
      used.add(b);
      entries[i] = { status: 'unchanged', beforeIndex: b };
    }
  });
  // 3. Same id, other content → changed; anything else → added.
  const changedFrom = new Set<number>();
  const result: DiffEntry[] = after.map((s, i) => {
    const e = entries[i];
    if (e) return e;
    const b = s.id !== undefined ? byId.get(s.id) : undefined;
    if (b !== undefined && !used.has(b) && !changedFrom.has(b)) {
      changedFrom.add(b);
      return { status: 'changed', beforeIndex: b };
    }
    return { status: 'added', beforeIndex: null };
  });

  const retired = before.map((_, i) => i).filter((i) => !used.has(i));
  const removed = retired.filter((i) => !changedFrom.has(i));
  const added = after.filter((_, i) => result[i]!.status === 'added');

  let splits = 0;
  let deletes = 0;
  for (const r of removed) {
    const k = added.filter((a) => overlaps(before[r]!, a)).length;
    if (k === 0) deletes++;
    else splits += k - 1;
  }
  let merges = 0;
  for (const a of added) {
    const k = removed.filter((r) => overlaps(before[r]!, a)).length;
    if (k >= 2) merges += k - 1;
  }
  const wordKey = (w: Sentence['words'][number]) => JSON.stringify([w.w, ms(w.start), ms(w.end)]);
  const beforeWords = new Set(before.flatMap((s) => s.words.map(wordKey)));
  const afterWords = new Set(after.flatMap((s) => s.words.map(wordKey)));
  let wordEdits = 0;
  result.forEach((e, i) => {
    if (e.status !== 'changed') return;
    const newOnes = after[i]!.words.some((w) => !beforeWords.has(wordKey(w)));
    const goneOnes = before[e.beforeIndex!]!.words.some((w) => !afterWords.has(wordKey(w)));
    if (newOnes || goneOnes) wordEdits++;
  });

  const count = (st: DiffStatus) => result.filter((e) => e.status === st).length;
  return {
    after: result,
    retired,
    summary: {
      unchanged: count('unchanged'),
      changed: count('changed'),
      added: count('added'),
      retired: retired.length,
      splits,
      merges,
      deletes,
      wordEdits,
    },
  };
}
