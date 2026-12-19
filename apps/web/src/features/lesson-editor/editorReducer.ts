/**
 * Draft state of the Timeline section (spec 005 FR-017 to FR-024, research R5, R10).
 *
 * Every edit is an operation of `@dictation/timeline` applied to the whole sentence list; the
 * reducer keeps each list for undo/redo, recomputes the warning flags and the blocking problems,
 * and knows whether the draft differs from the last loaded or saved timeline. Nothing here talks
 * to the api: the draft reaches learners only through Save (FR-022).
 */
import {
  TimelineOperationError,
  deleteSentence,
  editWords,
  insertWord,
  merge,
  moveFirstWordToPrevious,
  moveLastWordToNext,
  removeWord,
  replaceWord,
  sentenceKey,
  setEnd,
  setStart,
  split,
  timelineFlags,
  validateTimeline,
} from '@dictation/timeline';
import type {
  FlagCode,
  OperationErrorCode,
  Sentence,
  TimelineConfig,
  TimelineProblem,
  WordEdit,
} from '@dictation/timeline';
import type { components } from '@dictation/contracts';

type EditorSentence = components['schemas']['EditorSentence'];
type TimelineSaveRequest = components['schemas']['TimelineSaveRequest'];

/** Most undo steps kept; older steps are dropped (a long session must not grow without end). */
export const maxUndoSteps = 200;

export interface EditorState {
  /** The last loaded or saved timeline: target of "Bỏ thay đổi" and the reference of `dirty`. */
  readonly base: readonly Sentence[];
  /** The draft. */
  readonly sentences: readonly Sentence[];
  readonly past: readonly (readonly Sentence[])[];
  readonly future: readonly (readonly Sentence[])[];
  /** Media length in seconds; `Infinity` when the lesson has no known length. */
  readonly durationS: number;
  readonly config: TimelineConfig;
  /** Index of the selected row (side panel), or `null`. */
  readonly selected: number | null;
  /** Warning flags per row (never block a save). */
  readonly flags: readonly FlagCode[][];
  /** Blocking problems of the draft; Save is refused while this is not empty (FR-023). */
  readonly problems: readonly TimelineProblem[];
  /** The draft content differs from `base`. */
  readonly dirty: boolean;
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  /** Why the last operation was refused; cleared by the next accepted action. */
  readonly error: { code: OperationErrorCode; message: string } | null;
}

export type EditorAction =
  | { type: 'load'; sentences: readonly Sentence[]; durationS: number; config: TimelineConfig }
  | { type: 'saved'; sentences: readonly Sentence[] }
  | { type: 'select'; index: number | null }
  | { type: 'split'; index: number; afterWord: number }
  | { type: 'merge'; index: number }
  | { type: 'moveFirstWordToPrevious'; index: number }
  | { type: 'moveLastWordToNext'; index: number }
  | { type: 'setStart'; index: number; time: number }
  | { type: 'setEnd'; index: number; time: number }
  | { type: 'deleteSentence'; index: number }
  | { type: 'editWords'; index: number; edits: readonly WordEdit[] }
  | { type: 'replaceWord'; index: number; wordIndex: number; w: string }
  | { type: 'insertWord'; index: number; position: number; w: string }
  | { type: 'removeWord'; index: number; wordIndex: number }
  | { type: 'undo' }
  | { type: 'redo' }
  | { type: 'discard' };

type Operation = Exclude<
  EditorAction,
  { type: 'load' | 'saved' | 'select' | 'undo' | 'redo' | 'discard' }
>;

/** Timeline fields of the editor's sentences (drops `idx`, `translationPending`, `openReports`). */
export function toDraft(sentences: readonly EditorSentence[]): Sentence[] {
  return sentences.map((s) => ({
    id: s.id,
    start: s.start,
    end: s.end,
    words: s.words.map((w) => ({ w: w.w, start: w.start, end: w.end, score: w.score })),
  }));
}

/** Body of `PUT …/timeline`: the full desired list in order; new sentences have no `id`. */
export function toSaveRequest(state: EditorState, baseVersion: number): TimelineSaveRequest {
  return {
    baseVersion,
    sentences: state.sentences.map((s) => ({
      ...(s.id !== undefined ? { id: s.id } : {}),
      start: s.start,
      end: s.end,
      words: s.words.map((w) => ({ w: w.w, start: w.start, end: w.end, score: w.score })),
    })),
  };
}

/** Same content (times to the millisecond, words, and sentence ids). */
function sameTimeline(a: readonly Sentence[], b: readonly Sentence[]): boolean {
  return a.length === b.length && a.every((s, i) => s.id === b[i]!.id && sentenceKey(s) === sentenceKey(b[i]!));
}

/** Same content as the server compares it (ids do not count: a sentence is matched by content). */
function sameContent(a: readonly Sentence[], b: readonly Sentence[]): boolean {
  return a.length === b.length && a.every((s, i) => sentenceKey(s) === sentenceKey(b[i]!));
}

const clampSelection = (selected: number | null, length: number): number | null =>
  selected === null || length === 0 ? null : Math.min(Math.max(0, selected), length - 1);

/** Recomputes everything derived from the draft. */
function derive(
  state: Omit<EditorState, 'flags' | 'problems' | 'dirty' | 'canUndo' | 'canRedo' | 'selected'> & {
    selected: number | null;
  },
): EditorState {
  return {
    ...state,
    selected: clampSelection(state.selected, state.sentences.length),
    flags: timelineFlags(state.sentences, state.config),
    problems: validateTimeline(state.sentences, state.durationS),
    dirty: !sameContent(state.sentences, state.base),
    canUndo: state.past.length > 0,
    canRedo: state.future.length > 0,
  };
}

/** A clean state for a loaded timeline. Pass `durationS ?? Infinity` when the length is unknown. */
export function createEditorState(
  sentences: readonly Sentence[],
  durationS: number,
  config: TimelineConfig,
): EditorState {
  return derive({
    base: sentences,
    sentences,
    past: [],
    future: [],
    durationS,
    config,
    selected: null,
    error: null,
  });
}

function apply(state: EditorState, op: Operation): readonly Sentence[] {
  const { sentences: s, durationS, config } = state;
  switch (op.type) {
    case 'split':
      return split(s, op.index, op.afterWord);
    case 'merge':
      return merge(s, op.index);
    case 'moveFirstWordToPrevious':
      return moveFirstWordToPrevious(s, op.index);
    case 'moveLastWordToNext':
      return moveLastWordToNext(s, op.index);
    case 'setStart':
      return setStart(s, op.index, op.time, durationS);
    case 'setEnd':
      return setEnd(s, op.index, op.time, durationS);
    case 'deleteSentence':
      return deleteSentence(s, op.index);
    case 'editWords':
      return editWords(s, op.index, op.edits, config);
    case 'replaceWord':
      return replaceWord(s, op.index, op.wordIndex, op.w, config);
    case 'insertWord':
      return insertWord(s, op.index, op.position, op.w, config);
    case 'removeWord':
      return removeWord(s, op.index, op.wordIndex, config);
  }
}

export function editorReducer(state: EditorState, action: EditorAction): EditorState {
  switch (action.type) {
    case 'load':
      return createEditorState(action.sentences, action.durationS, action.config);
    case 'saved':
      return derive({
        ...state,
        base: action.sentences,
        sentences: action.sentences,
        past: [],
        future: [],
        error: null,
      });
    case 'select':
      return { ...state, selected: clampSelection(action.index, state.sentences.length) };
    case 'undo': {
      const previous = state.past[state.past.length - 1];
      if (!previous) return state;
      return derive({
        ...state,
        sentences: previous,
        past: state.past.slice(0, -1),
        future: [state.sentences, ...state.future],
        error: null,
      });
    }
    case 'redo': {
      const [next, ...rest] = state.future;
      if (!next) return state;
      return derive({
        ...state,
        sentences: next,
        past: [...state.past, state.sentences],
        future: rest,
        error: null,
      });
    }
    case 'discard':
      return derive({ ...state, sentences: state.base, past: [], future: [], error: null });
    default: {
      let sentences: readonly Sentence[];
      try {
        sentences = apply(state, action);
      } catch (e) {
        if (e instanceof TimelineOperationError) return { ...state, error: { code: e.code, message: e.message } };
        throw e;
      }
      if (sameTimeline(sentences, state.sentences)) {
        return { ...state, selected: clampSelection(action.index, state.sentences.length), error: null };
      }
      return derive({
        ...state,
        sentences,
        past: [...state.past, state.sentences].slice(-maxUndoSteps),
        future: [],
        selected: action.index,
        error: null,
      });
    }
  }
}
