/**
 * Types of the lesson timeline (spec 005 research R4, R5; data-model §3).
 * Times are seconds from the start of the media.
 */

/** One recognised word with its timing. `score` is the recognition confidence 0–1, or `null`
 * when the word was changed or added by an editor (never shown as low-confidence). */
export interface Word {
  w: string;
  start: number;
  end: number;
  score: number | null;
}

/** One sentence of the timeline. `id` is the stored sentence id; operations that make a new
 * sentence (split, merge) drop it, so the server stores a new row (research R3). */
export interface Sentence {
  id?: string;
  start: number;
  end: number;
  words: Word[];
}

/** Editor limits (data-model §9, `EDITOR_*` variables). */
export interface TimelineConfig {
  /** A sentence longer than this many seconds is flagged `too_long`. */
  longSentenceS: number;
  /** A sentence with more than this many words is flagged `too_long`. */
  longSentenceWords: number;
  /** A stretch longer than this many seconds without a word (inside or at the edges) is flagged `silence`. */
  silenceS: number;
  /** A gap longer than this many seconds to the next sentence is flagged `gap`. */
  gapS: number;
  /** Shortest time given to an added word. */
  minWordS: number;
}

/** Defaults of the `EDITOR_*` variables (data-model §9). */
export const defaultTimelineConfig: Readonly<TimelineConfig> = Object.freeze({
  longSentenceS: 15,
  longSentenceWords: 25,
  silenceS: 2,
  gapS: 3,
  minWordS: 0.05,
});

/** Codes of the problems that block a save (FR-023, contracts/editor-api.md). */
export type ProblemCode =
  | 'end_before_start'
  | 'overlap'
  | 'outside_media'
  | 'no_words'
  | 'no_sentences'
  | 'word_too_long'
  | 'words_out_of_order';

/** One blocking problem. `index` is the sentence index, `null` for `no_sentences`;
 * `wordIndex` is set for word problems. */
export interface TimelineProblem {
  index: number | null;
  code: ProblemCode;
  wordIndex?: number;
  detail: string;
}

/** Warning marks of a row (FR-015, clarification U1). Never block a save, never move a word. */
export type FlagCode = 'empty' | 'silence' | 'too_long' | 'overlap' | 'gap' | 'cut_word' | 'word_outside';
