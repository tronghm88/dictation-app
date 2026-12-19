// Lesson data as the page uses it: the `Lesson` response with defaults filled in.
// Every field of the generated contract type is optional, so the page reads it once here.
import { mergeGradingConfig } from '@dictation/grading';
import type { DeepPartial, GradingConfig } from '@dictation/grading';
import type {
  AttemptProgress,
  Lesson,
  LessonSegment,
  LessonSource,
  LevelEstimateSummary,
  SuggestionStatus,
  VocabItem,
} from '../../api';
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
  /** `youtube` or `audio` (spec 002); an older api without the field means `youtube`. */
  source: LessonSource;
  /** null for an audio lesson. */
  youtubeId: string | null;
  title: string;
  /** False on library lessons: the learner cannot correct the expected text (spec 004 FR-030a). */
  canCorrect: boolean;
  /** The learner's own lesson ("Mine"); false for library lessons (spec 004 FR-005). */
  isOwn: boolean;
  /** Open wrong-answer reports; sent to moderators on library lessons only (spec 005 FR-009). */
  openReports: number;
  /** State of the learner's library suggestion of this own lesson (spec 004 US4), or null. */
  suggestion: SuggestionStatus | null;
  /** AI-estimated level of an own lesson (spec 004 FR-043); never set on library lessons. */
  levelEstimate: LevelEstimateSummary | null;

  segments: Segment[];
  /**
   * Timeline version of the loaded sentences, sent back with attempt and progress calls (spec 005
   * FR-032); null when the api does not send it (then nothing is sent).
   */
  timelineVersion: number | null;
  currentSegmentIdx: number;
  openAttempt: AttemptProgress | null;
  statuses: Record<string, SegmentStatus>;
  /** Score of the latest finished attempt of the current pass per segment id, else null. */
  scores: Record<string, number | null>;
  /** Vocabulary per segment id, shown only once the sentence is finished (FR-052). */
  vocab: Record<string, VocabItem[]>;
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
  const vocab: Record<string, VocabItem[]> = {};
  (raw.segments ?? []).forEach((s, i) => {
    const score = raw.segmentScore?.[i];
    if (s.id) {
      scores[s.id] = typeof score === 'number' ? score : null;
      vocab[s.id] = s.vocab ?? [];
    }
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
  const video = raw.video;
  const source: LessonSource = video?.source ?? 'youtube';
  const youtubeId = source === 'youtube' ? video?.youtubeId || null : null;
  return {
    videoId: video?.id ?? videoId,
    source,
    youtubeId,
    title: video?.title || youtubeId || 'Bài học',
    canCorrect: video?.canCorrect ?? video?.origin !== 'library',
    isOwn: video?.origin !== 'library',
    openReports: video?.openReports ?? 0,
    suggestion: video?.suggestion?.status ?? null,
    levelEstimate: video?.origin === 'library' ? null : (video?.levelEstimate ?? null),
    segments,
    timelineVersion:
      typeof raw.timelineVersion === 'number' && Number.isInteger(raw.timelineVersion) ? raw.timelineVersion : null,
    currentSegmentIdx: Math.min(last, Math.max(0, Number.isInteger(current) ? current : 0)),
    openAttempt: raw.progress?.openAttempt ?? null,
    statuses,
    scores,
    vocab,
    grading: gradingFrom(raw.config),
    player: playerConfigFrom(raw.config),
  };
}
