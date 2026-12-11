// Lesson data as the page uses it: the `Lesson` response with defaults filled in.
// Every field of the generated contract type is optional, so the page reads it once here.
import { mergeGradingConfig } from '@dictation/grading';
import type { DeepPartial, GradingConfig } from '@dictation/grading';
import type { AttemptProgress, Lesson, LessonSegment } from '../../api';
import { playerConfigFrom } from '../../player/player-controller';
import type { PlayerConfig } from '../../player/player-controller';

export type SegmentStatus = 'none' | 'in_progress' | 'completed' | 'skipped' | 'revealed';

export interface Segment {
  id: string;
  idx: number;
  start: number;
  end: number;
  text: string;
  editedText: string | null;
  translationVi: string | null;
  lowConfidenceWordIdx: number[];
  properNouns: string[];
}

export interface LessonData {
  videoId: string;
  youtubeId: string;
  title: string;
  segments: Segment[];
  currentSegmentIdx: number;
  openAttempt: AttemptProgress | null;
  statuses: Record<string, SegmentStatus>;
  /** Score of the latest finished attempt of the current pass per segment id, else null. */
  scores: Record<string, number | null>;
  grading: GradingConfig;
  player: PlayerConfig;
}

/** The answer used for grading and hints: the learner's correction when there is one (F-16). */
export const expectedText = (s: Segment): string => s.editedText ?? s.text;

/** Completed, skipped or revealed: the sentence is finished. */
export const isDone = (status: SegmentStatus): boolean =>
  status === 'completed' || status === 'skipped' || status === 'revealed';

export function toSegment(raw: LessonSegment, fallbackIdx: number): Segment | null {
  if (
    !raw.id ||
    typeof raw.start !== 'number' ||
    typeof raw.end !== 'number' ||
    typeof raw.text !== 'string'
  ) {
    return null;
  }
  return {
    id: raw.id,
    idx: raw.idx ?? fallbackIdx,
    start: raw.start,
    end: raw.end,
    text: raw.text,
    editedText: raw.editedText ?? null,
    translationVi: raw.translationVi ?? null,
    lowConfidenceWordIdx: raw.lowConfidenceWordIdx ?? [],
    properNouns: raw.properNouns ?? [],
  };
}

function gradingFrom(config: unknown): GradingConfig {
  const c = typeof config === 'object' && config !== null ? (config as Record<string, unknown>) : {};
  const pick = (key: string) => (typeof c[key] === 'object' && c[key] !== null ? c[key] : undefined);
  const overrides = { hint: pick('hint'), score: pick('score'), nearMiss: pick('nearMiss') };
  return mergeGradingConfig(overrides as DeepPartial<GradingConfig>);
}

export function toLessonData(raw: Lesson, videoId: string): LessonData {
  // `segmentScore` has one entry per segment, in the order of `segments`.
  const scores: Record<string, number | null> = {};
  (raw.segments ?? []).forEach((s, i) => {
    const score = raw.segmentScore?.[i];
    if (s.id) scores[s.id] = typeof score === 'number' ? score : null;
  });
  const segments = (raw.segments ?? [])
    .map((s, i) => toSegment(s, i))
    .filter((s): s is Segment => s !== null)
    .sort((a, b) => a.idx - b.idx);
  const statuses: Record<string, SegmentStatus> = {};
  for (const s of raw.segmentStatus ?? []) {
    if (s.segmentId && s.status) statuses[s.segmentId] = s.status;
  }
  const last = Math.max(0, segments.length - 1);
  const current = raw.progress?.currentSegmentIdx ?? 0;
  return {
    videoId: raw.video?.id ?? videoId,
    youtubeId: raw.video?.youtubeId ?? '',
    title: raw.video?.title || raw.video?.youtubeId || 'Bài học',
    segments,
    currentSegmentIdx: Math.min(last, Math.max(0, Number.isInteger(current) ? current : 0)),
    openAttempt: raw.progress?.openAttempt ?? null,
    statuses,
    scores,
    grading: gradingFrom(raw.config),
    player: playerConfigFrom(raw.config),
  };
}
