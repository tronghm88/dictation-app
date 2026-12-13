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

describe('toLessonData — source (spec 002 T049)', () => {
  it('reads a YouTube lesson; an older api without source means youtube', () => {
    const data = toLessonData({ video: { id: 'v', youtubeId: 'abcdefghijk', title: null } }, 'v');
    expect(data.source).toBe('youtube');
    expect(data.youtubeId).toBe('abcdefghijk');
    expect(data.title).toBe('abcdefghijk');
  });

  it('reads an audio lesson with a null youtubeId; the title falls back to "Bài học"', () => {
    const data = toLessonData({ video: { id: 'v', source: 'audio', youtubeId: null, title: null } }, 'v');
    expect(data.source).toBe('audio');
    expect(data.youtubeId).toBeNull();
    expect(data.title).toBe('Bài học');
    expect(toLessonData({ video: { source: 'audio', youtubeId: null, title: 'Unit 3' } }, 'v').title).toBe(
      'Unit 3',
    );
  });
});

describe('toLessonData — canCorrect (spec 004 FR-030a)', () => {
  it('reads canCorrect; without the field a library lesson is read-only and an own lesson is not', () => {
    expect(toLessonData({ video: { canCorrect: false } }, 'v').canCorrect).toBe(false);
    expect(toLessonData({ video: { canCorrect: true, origin: 'library' } }, 'v').canCorrect).toBe(true);
    expect(toLessonData({ video: { origin: 'library' } }, 'v').canCorrect).toBe(false);
    expect(toLessonData({ video: { origin: 'mine' } }, 'v').canCorrect).toBe(true);
    expect(toLessonData({}, 'v').canCorrect).toBe(true);
  });
});
