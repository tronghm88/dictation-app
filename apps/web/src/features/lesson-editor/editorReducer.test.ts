import { describe, expect, it } from 'vitest';
import { defaultTimelineConfig } from '@dictation/timeline';
import type { Sentence, TimelineConfig, Word } from '@dictation/timeline';
import type { EditorAction, EditorState } from './editorReducer';
import { createEditorState, editorReducer, toDraft, toSaveRequest } from './editorReducer';

const wd = (w: string, start: number, end: number, score: number | null = 0.9): Word => ({ w, start, end, score });
const sn = (id: string, words: Word[], start = words[0]!.start, end = words[words.length - 1]!.end): Sentence => ({
  id,
  start,
  end,
  words,
});

const CFG: TimelineConfig = { ...defaultTimelineConfig };
const DURATION = 60;

/** Three sentences: "Hello there friend" (1–3), "How are you" (4–6), "Fine thanks" (7–8). */
const base = (): Sentence[] => [
  sn('s1', [wd('Hello', 1, 1.5), wd('there', 1.6, 2), wd('friend', 2.2, 3)]),
  sn('s2', [wd('How', 4, 4.4), wd('are', 4.5, 4.8), wd('you', 5, 6)]),
  sn('s3', [wd('Fine', 7, 7.4), wd('thanks', 7.5, 8)]),
];

const start = (sentences = base()) => createEditorState(sentences, DURATION, CFG);
const run = (state: EditorState, ...actions: EditorAction[]) => actions.reduce(editorReducer, state);
const texts = (s: EditorState) => s.sentences.map((x) => x.words.map((w) => w.w).join(' '));

describe('createEditorState', () => {
  it('starts clean, with flags and problems of the loaded timeline', () => {
    const s = start();
    expect(s.dirty).toBe(false);
    expect(s.canUndo).toBe(false);
    expect(s.canRedo).toBe(false);
    expect(s.selected).toBeNull();
    expect(s.problems).toEqual([]);
    expect(s.flags).toHaveLength(3);
    // 3 → 4 s, 6 → 7 s: no gap > 3 s, no flag
    expect(s.flags).toEqual([[], [], []]);
    expect(s.error).toBeNull();
  });

  it('keeps only the timeline fields of editor sentences (toDraft)', () => {
    const draft = toDraft([
      {
        id: 's1',
        idx: 0,
        start: 1,
        end: 2,
        words: [wd('Hi', 1, 2)],
        translationPending: true,
        openReports: 2,
      },
    ]);
    expect(draft).toEqual([{ id: 's1', start: 1, end: 2, words: [wd('Hi', 1, 2)] }]);
  });
});

describe('editorReducer operations (FR-017 to FR-024)', () => {
  it('splits a sentence between two words; both parts are new sentences', () => {
    const s = run(start(), { type: 'split', index: 0, afterWord: 0 });
    expect(texts(s)).toEqual(['Hello', 'there friend', 'How are you', 'Fine thanks']);
    expect(s.sentences[0]!.id).toBeUndefined();
    expect(s.sentences[1]!.id).toBeUndefined();
    expect(s.sentences[2]!.id).toBe('s2');
    expect(s.dirty).toBe(true);
    expect(s.selected).toBe(0);
  });

  it('merges with the next sentence', () => {
    const s = run(start(), { type: 'merge', index: 1 });
    expect(texts(s)).toEqual(['Hello there friend', 'How are you Fine thanks']);
    expect(s.sentences[1]).toMatchObject({ start: 4, end: 8 });
    expect(s.selected).toBe(1);
  });

  it('moves the first word to the previous sentence and the last word to the next one', () => {
    let s = run(start(), { type: 'moveFirstWordToPrevious', index: 1 });
    expect(texts(s)).toEqual(['Hello there friend How', 'are you', 'Fine thanks']);
    s = run(start(), { type: 'moveLastWordToNext', index: 1 });
    expect(texts(s)).toEqual(['Hello there friend', 'How are', 'you Fine thanks']);
  });

  it('sets start and end (rounded, clamped to the media), never moving words', () => {
    const s = run(
      start(),
      { type: 'setStart', index: 0, time: 0.12345 },
      { type: 'setEnd', index: 2, time: 999 },
    );
    expect(s.sentences[0]!.start).toBe(0.123);
    expect(s.sentences[0]!.words).toEqual(base()[0]!.words);
    expect(s.sentences[2]!.end).toBe(DURATION);
    expect(s.sentences[0]!.id).toBe('s1');
  });

  it('deletes a sentence and moves the selection to a row that exists', () => {
    let s = run(start(), { type: 'deleteSentence', index: 2 });
    expect(texts(s)).toEqual(['Hello there friend', 'How are you']);
    expect(s.selected).toBe(1);
    s = run(s, { type: 'deleteSentence', index: 0 }, { type: 'deleteSentence', index: 0 });
    expect(s.sentences).toEqual([]);
    expect(s.selected).toBeNull();
  });

  it('changes, adds and removes words; changed and added words lose their score', () => {
    let s = run(start(), { type: 'replaceWord', index: 0, wordIndex: 2, w: 'friends' });
    expect(s.sentences[0]!.words[2]).toEqual(wd('friends', 2.2, 3, null));
    s = run(s, { type: 'insertWord', index: 0, position: 0, w: 'Oh' });
    expect(texts(s)[0]).toBe('Oh Hello there friends');
    expect(s.sentences[0]!.words[0]!.score).toBeNull();
    s = run(s, { type: 'removeWord', index: 0, wordIndex: 1 });
    expect(texts(s)[0]).toBe('Oh there friends');
    s = run(s, {
      type: 'editWords',
      index: 1,
      edits: [{ w: 'Who', source: 0 }, { w: 'are', source: 1 }, { w: 'they' }],
    });
    expect(texts(s)[1]).toBe('Who are they');
    expect(s.sentences[1]!.start).toBe(4);
    expect(s.sentences[1]!.end).toBe(6);
  });

  it('keeps the state and reports the error when an operation is not possible', () => {
    const before = start();
    const s = run(before, { type: 'merge', index: 2 });
    expect(s.sentences).toBe(before.sentences);
    expect(s.canUndo).toBe(false);
    expect(s.error).toMatchObject({ code: 'no_next' });
    // the next successful action clears the error
    expect(run(s, { type: 'merge', index: 0 }).error).toBeNull();
    expect(run(before, { type: 'removeWord', index: 2, wordIndex: 5 }).error).toMatchObject({ code: 'bad_edit' });
    expect(run(before, { type: 'insertWord', index: 0, position: 0, w: 'two words' }).error).toMatchObject({
      code: 'invalid_word',
    });
  });

  it('does not record a step that changes nothing', () => {
    const s = run(start(), { type: 'setStart', index: 0, time: 1 }, { type: 'replaceWord', index: 0, wordIndex: 0, w: 'Hello' });
    expect(s.canUndo).toBe(false);
    expect(s.dirty).toBe(false);
  });
});

describe('editorReducer undo, redo, discard (FR-022)', () => {
  it('undoes and redoes each step', () => {
    const s0 = start();
    const s1 = run(s0, { type: 'split', index: 0, afterWord: 0 });
    const s2 = run(s1, { type: 'deleteSentence', index: 3 });
    expect(s2.canUndo).toBe(true);
    const u1 = run(s2, { type: 'undo' });
    expect(texts(u1)).toEqual(texts(s1));
    expect(u1.canRedo).toBe(true);
    const u2 = run(u1, { type: 'undo' });
    expect(u2.sentences).toEqual(s0.sentences);
    expect(u2.dirty).toBe(false);
    expect(u2.canUndo).toBe(false);
    const r = run(u2, { type: 'redo' }, { type: 'redo' });
    expect(texts(r)).toEqual(texts(s2));
    expect(r.canRedo).toBe(false);
  });

  it('a new step after an undo drops the redo steps', () => {
    const s = run(
      start(),
      { type: 'merge', index: 0 },
      { type: 'undo' },
      { type: 'deleteSentence', index: 2 },
    );
    expect(s.canRedo).toBe(false);
    expect(texts(s)).toEqual(['Hello there friend', 'How are you']);
  });

  it('undo and redo with nothing to do change nothing', () => {
    const s0 = start();
    expect(run(s0, { type: 'undo' })).toBe(s0);
    expect(run(s0, { type: 'redo' })).toBe(s0);
  });

  it('discard drops every unsaved change and the steps', () => {
    const s = run(
      start(),
      { type: 'merge', index: 0 },
      { type: 'replaceWord', index: 0, wordIndex: 0, w: 'Hi' },
      { type: 'select', index: 1 },
      { type: 'discard' },
    );
    expect(s.sentences).toEqual(base());
    expect(s.dirty).toBe(false);
    expect(s.canUndo).toBe(false);
    expect(s.canRedo).toBe(false);
  });

  it('is clean again when the same content comes back by other steps', () => {
    const s = run(start(), { type: 'split', index: 0, afterWord: 1 }, { type: 'merge', index: 0 });
    // content equal to the loaded timeline (the server matches by content too)
    expect(s.dirty).toBe(false);
    expect(s.canUndo).toBe(true);
  });

  it('keeps at most 200 undo steps', () => {
    let s = start();
    for (let i = 0; i < 205; i++) s = run(s, { type: 'setEnd', index: 2, time: 8 + (i + 1) * 0.01 });
    let undone = 0;
    while (s.canUndo) {
      s = run(s, { type: 'undo' });
      undone++;
    }
    expect(undone).toBe(200);
    expect(s.dirty).toBe(true);
  });
});

describe('editorReducer flags and problems', () => {
  it('recomputes flags after each step', () => {
    const s = run(start(), { type: 'setEnd', index: 0, time: 4.2 });
    // s1 now ends after s2 starts: both overlap, and 3 → 4.2 s without a word is not > 2 s
    expect(s.flags[0]).toContain('overlap');
    expect(s.flags[1]).toContain('overlap');
    const gap = run(start(), { type: 'deleteSentence', index: 1 });
    // 3 → 7 s: more than 3 s to the next sentence
    expect(gap.flags[0]).toContain('gap');
  });

  it('lists the blocking problems of the draft', () => {
    const s = run(start(), { type: 'setEnd', index: 0, time: 4.2 });
    expect(s.problems).toEqual([expect.objectContaining({ index: 1, code: 'overlap' })]);
    const empty = run(
      start(),
      { type: 'deleteSentence', index: 0 },
      { type: 'deleteSentence', index: 0 },
      { type: 'deleteSentence', index: 0 },
    );
    expect(empty.problems).toEqual([expect.objectContaining({ code: 'no_sentences' })]);
    expect(empty.flags).toEqual([]);
  });
});

describe('editorReducer selection, load and saved', () => {
  it('selects a row and clamps the selection', () => {
    expect(run(start(), { type: 'select', index: 2 }).selected).toBe(2);
    expect(run(start(), { type: 'select', index: 9 }).selected).toBe(2);
    expect(run(start(), { type: 'select', index: null }).selected).toBeNull();
    // an operation selects the row it acted on
    const s = run(start(), { type: 'select', index: 2 }, { type: 'merge', index: 1 });
    expect(s.selected).toBe(1);
  });

  it('load replaces everything with a clean state', () => {
    const s = run(start(), { type: 'merge', index: 0 }, {
      type: 'load',
      sentences: [sn('x', [wd('One', 0, 1)])],
      durationS: 10,
      config: CFG,
    });
    expect(texts(s)).toEqual(['One']);
    expect(s.durationS).toBe(10);
    expect(s.dirty).toBe(false);
    expect(s.canUndo).toBe(false);
  });

  it('saved makes the server answer the new clean base', () => {
    const edited = run(start(), { type: 'deleteSentence', index: 2 }, { type: 'select', index: 1 });
    const saved = run(edited, {
      type: 'saved',
      sentences: [sn('n1', base()[0]!.words), sn('n2', base()[1]!.words)],
    });
    expect(saved.dirty).toBe(false);
    expect(saved.canUndo).toBe(false);
    expect(saved.sentences.map((x) => x.id)).toEqual(['n1', 'n2']);
    expect(saved.selected).toBe(1);
    // discard now goes back to the saved timeline
    expect(run(saved, { type: 'merge', index: 0 }, { type: 'discard' }).sentences).toEqual(saved.sentences);
  });
});

describe('toSaveRequest', () => {
  it('sends the full list in order with the base version; new sentences have no id', () => {
    const s = run(start(), { type: 'split', index: 2, afterWord: 0 });
    const body = toSaveRequest(s, 3);
    expect(body.baseVersion).toBe(3);
    expect(body.sentences).toHaveLength(4);
    expect(body.sentences[0]).toEqual({ id: 's1', start: 1, end: 3, words: base()[0]!.words });
    expect(body.sentences[2]).not.toHaveProperty('id');
    expect(body.sentences[3]).toEqual({ start: 7.5, end: 8, words: [wd('thanks', 7.5, 8)] });
  });
});
