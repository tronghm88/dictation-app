import { describe, expect, it } from 'vitest';
import type { Lesson } from '../../api';
import { toLessonData } from './lessonModel';

const seg = (id: string, idx: number) => ({
  id,
  idx,
  start: idx,
  end: idx + 1,
  text: `Sentence ${idx}.`,
  editedText: null,
  translationVi: null,
  lowConfidenceWordIdx: [],
  properNouns: [],
  vocab: [],
});

describe('toLessonData — scores (segmentScore)', () => {
  it('maps segmentScore by position in the segments list, null when missing', () => {
    const raw: Lesson = {
      segments: [seg('a', 0), seg('b', 1), seg('c', 2)],
      segmentScore: [91, null],
    };
    expect(toLessonData(raw, 'v').scores).toEqual({ a: 91, b: null, c: null });
  });

  it('gives no scores for an older api without segmentScore', () => {
    expect(toLessonData({ segments: [seg('a', 0)] }, 'v').scores).toEqual({ a: null });
  });
});
