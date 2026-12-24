import ingestSchemaJson from '@dictation/contracts/schemas/ingest.schema.json';
import type { Cefr } from '@prisma/client';
import type { QuizSentence, QuizSettings } from '../quiz/quiz-store';

/**
 * Ingest payloads (contracts/ingest-api.md). Bodies are validated with Ajv against
 * `$defs/<Name>` of the JSON Schema published by @dictation/contracts (the JSON file is loaded
 * directly, so the api does not need a built contracts package at runtime). Unknown fields are
 * rejected by the schema (`additionalProperties: false`).
 */

/** `{ $defs, $ref: '#/$defs/<name>' }`; created once so the Ajv cache in validateBody is reused. */
function defSchema(name: keyof typeof ingestSchemaJson.$defs): object {
  return { $defs: ingestSchemaJson.$defs, $ref: `#/$defs/${name}` };
}

export const INGEST_SCHEMAS = {
  JobsNextRequest: defSchema('JobsNextRequest'),
  TranscribeResult: defSchema('TranscribeResult'),
  JobFail: defSchema('JobFail'),
  JobStageRequest: defSchema('JobStageRequest'),
  EnrichSentencesResult: defSchema('EnrichSentencesResult'),
  ListYoutubeSourceResult: defSchema('ListYoutubeSourceResult'),
  // spec 007: the envelope and each question are checked apart (`quiz/quiz-store.ts`)
  QuizResult: defSchema('QuizResult'),
  QuizQuestionIn: defSchema('QuizQuestionIn'),
} as const;

export interface WordIn {
  w: string;
  start: number;
  end: number;
  score: number;
  interpolated?: boolean;
}

export interface SegmentIn {
  idx: number;
  start: number;
  end: number;
  text: string;
  translationVi?: string | null;
  wordFrom: number;
  wordTo: number;
  speechRate: number;
  lowConfidenceWordIdx?: number[];
  properNouns?: string[];
}

export interface VocabItemIn {
  segmentIdx: number;
  type: 'word' | 'collocation' | 'phrasal_verb' | 'idiom';
  text: string;
  lemma: string;
  wordFrom: number;
  wordTo: number;
  pos: string;
  meaningEn: string;
  meaningVi: string;
  cefr?: 'A1' | 'A2' | 'B1' | 'B2' | 'C1' | 'C2' | null;
}

export interface TranscribeResultIn {
  pipelineVersion: string;
  title?: string | null;
  durationS: number;
  words: WordIn[];
  segments: SegmentIn[];
  vocabItems: VocabItemIn[];
  /** `transcribe_audio` jobs only: key of the uploaded playback file (from `audio-upload-url`) */
  audioKey?: string;
}

export interface JobsNextRequestIn {
  types: Array<
    'transcribe' | 'transcribe_audio' | 'estimate_level' | 'enrich_sentences' | 'list_youtube_source' | 'create_quiz'
  >;
}

/** Payload of a `create_quiz` job (ingest `CreateQuizPayload`, spec 007). No account data. */
export interface CreateQuizPayload {
  level: Cefr | null;
  durationS: number;
  sentences: QuizSentence[];
  quiz: QuizSettings;
}

/** A vocabulary item of one sentence of an `enrich_sentences` result (spec 005 research R7). */
export interface EnrichVocabItemIn {
  type: 'word' | 'collocation' | 'phrasal_verb' | 'idiom';
  text: string;
  lemma: string;
  /** Inclusive positions of the whitespace-separated words of the sentence text sent in the claim. */
  wordFrom: number;
  wordTo: number;
  pos: string;
  meaningEn: string;
  meaningVi: string;
  cefr?: 'A1' | 'A2' | 'B1' | 'B2' | 'C1' | 'C2' | null;
}

/** `POST /ingest/jobs/{id}/result` of an `enrich_sentences` job. */
export interface EnrichSentencesResultIn {
  sentences: Array<{ segmentId: string; translationVi: string | null; vocab: EnrichVocabItemIn[] }>;
}

export type JobFailCode =
  | 'too_long'
  | 'not_audio'
  | 'no_speech'
  | 'not_english'
  | 'download_failed'
  | 'other'
  // spec 006 research R5: lasting YouTube reasons, a bad payload, a list that cannot be read
  | 'video_unavailable'
  | 'members_only'
  | 'age_restricted'
  | 'not_embeddable'
  | 'geo_blocked'
  | 'invalid_payload'
  | 'list_not_found'
  // spec 006 research R2, R6: queued again, the attempt is not counted
  | 'youtube_limited'
  | 'worker_stopped';

/** Codes that end the job at once (no retry) and give the quota slot back (spec 004 research R6,
 * spec 006 research R5). */
export const FINAL_FAIL_CODES: ReadonlySet<JobFailCode> = new Set([
  'too_long',
  'not_audio',
  'no_speech',
  'not_english',
  'video_unavailable',
  'members_only',
  'age_restricted',
  'not_embeddable',
  'geo_blocked',
  'invalid_payload',
  'list_not_found',
]);

/** Codes that put the job back in the queue without counting the attempt (spec 006 research R2,
 * R6): the worker was stopped, or YouTube limited the machine. */
export const UNCOUNTED_FAIL_CODES: ReadonlySet<JobFailCode> = new Set(['youtube_limited', 'worker_stopped']);

/** Final codes after which a playlist video is left out, not failed (spec 006 research R5). */
export const LASTING_YOUTUBE_CODES: ReadonlySet<string> = new Set([
  'too_long',
  'video_unavailable',
  'members_only',
  'age_restricted',
  'not_embeddable',
  'geo_blocked',
]);

/** One video of a `list_youtube_source` result (spec 006 contracts/ingest-api-delta.md §4). */
export interface ListYoutubeSourceItemIn {
  youtubeId: string;
  title: string | null;
  durationS: number | null;
  liveStatus: 'not_live' | 'is_live' | 'is_upcoming' | 'was_live' | 'post_live' | null;
  availability: string | null;
}

/** `POST /ingest/jobs/{id}/result` of a `list_youtube_source` job. */
export interface ListYoutubeSourceResultIn {
  title: string | null;
  truncated: boolean;
  items: ListYoutubeSourceItemIn[];
}

export interface JobFailIn {
  error: string;
  retryable: boolean;
  /** spec 004 */
  code?: JobFailCode;
}

/** `POST /ingest/jobs/{id}/stage` (spec 004 research R8). */
export interface JobStageIn {
  stage: string;
}

export interface ResultIssue {
  path: string;
  message: string;
}

/**
 * Checks the schema cannot express (data-model.md §2): unique segment `idx`,
 * `0 ≤ start < end ≤ durationS`, and `wordFrom ≤ wordTo < words.length` (inclusive indexes into
 * `words`). Any issue rejects the whole result.
 */
export function checkTranscribeResult(r: TranscribeResultIn): ResultIssue[] {
  const issues: ResultIssue[] = [];
  const seen = new Set<number>();
  r.segments.forEach((s, i) => {
    const at = `/segments/${i}`;
    if (seen.has(s.idx)) issues.push({ path: `${at}/idx`, message: 'duplicate segment idx' });
    seen.add(s.idx);
    if (!(s.start < s.end)) issues.push({ path: `${at}/end`, message: 'end must be after start' });
    if (s.end > r.durationS) issues.push({ path: `${at}/end`, message: 'end must not be after durationS' });
    if (s.wordFrom > s.wordTo) issues.push({ path: `${at}/wordTo`, message: 'wordTo must not be before wordFrom' });
    if (s.wordTo >= r.words.length) issues.push({ path: `${at}/wordTo`, message: 'word index outside words' });
  });
  return issues;
}
