import type { Cefr, LessonSource } from '@prisma/client';
import type { DiffSummary } from '@dictation/timeline';

/**
 * Who uses the lesson editor (spec 005 research R2). One service serves both route families:
 * `/moderation/*` (a moderator's learner account) and `/admin/library/{id}/editor` (the admin).
 * `ip` is stored on the audit row.
 */
export type EditorActor =
  | { kind: 'moderator'; userId: string; ip?: string }
  | { kind: 'admin'; adminId: string; ip?: string };

/** `EditorWord` of packages/contracts/openapi.yaml. */
export interface EditorWordDto {
  w: string;
  start: number;
  end: number;
  score: number | null;
}

/** `EditorSentence`: an active sentence in the editor. */
export interface EditorSentenceDto {
  id: string;
  idx: number;
  start: number;
  end: number;
  words: EditorWordDto[];
  translationPending: boolean;
  openReports: number;
}

/** `EditorVideo`. */
export interface EditorVideoDto {
  id: string;
  source: LessonSource;
  youtubeId: string | null;
  durationS: number | null;
  title: string | null;
  cefrLevel: Cefr | null;
  categoryId: string | null;
  tags: string[];
  levelEstimate: { level: Cefr; reasons: string[] } | null;
  infoUpdatedAt: string | null;
}

/** `EditorConfig`: the `EDITOR_*` thresholds the web editor needs. */
export interface EditorConfigDto {
  longSentenceS: number;
  longSentenceWords: number;
  silenceS: number;
  gapS: number;
  nudgeS: number;
  minWordS: number;
}

/** `EditorLesson`. */
export interface EditorLessonDto {
  video: EditorVideoDto;
  timeline: {
    version: number;
    savedAt: string | null;
    savedBy: string | null;
    sentences: EditorSentenceDto[];
  };
  config: EditorConfigDto;
}

/** `TimelineSaveResponse`. */
export interface TimelineSaveResultDto {
  version: number;
  summary: DiffSummary;
  sentences: EditorSentenceDto[];
}

/** `TimelineVersion` (history row). */
export interface TimelineVersionDto {
  version: number;
  savedAt: string;
  savedBy: string | null;
  restoredFrom: number | null;
  summary: DiffSummary;
  sentencesBefore: number;
  sentencesAfter: number;
}

/** `TimelineHistory`. */
export interface TimelineHistoryDto {
  versions: TimelineVersionDto[];
}

/** `TimelineSaveRequest` after schema validation. */
export interface TimelineSaveIn {
  baseVersion: number;
  sentences: Array<{ id?: string; start: number; end: number; words: EditorWordDto[] }>;
}

/** `TimelineRestoreRequest` after schema validation. */
export interface TimelineRestoreIn {
  version: number;
  baseVersion: number;
}

/** `InfoSaveRequest` after schema validation. */
export interface InfoSaveIn {
  baseUpdatedAt: string | null;
  title: string;
  cefrLevel: Cefr | null;
  categoryId: string | null;
  tags: string[];
}
