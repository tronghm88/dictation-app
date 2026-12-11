import ingestSchemaJson from '@dictation/contracts/schemas/ingest.schema.json';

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
}

export interface JobsNextRequestIn {
  types: Array<'transcribe'>;
}

export interface JobFailIn {
  error: string;
  retryable: boolean;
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

/**
 * Vocabulary items that can be stored: the segment exists and `wordFrom ≤ wordTo`. Others are
 * dropped, not rejected (F-22, Principle II). The full re-check of the range against the
 * segment's words with normalisation is added in US4 (T093).
 */
export function storableVocabItems(r: TranscribeResultIn): VocabItemIn[] {
  const idx = new Set(r.segments.map((s) => s.idx));
  return r.vocabItems.filter((v) => idx.has(v.segmentIdx) && v.wordFrom <= v.wordTo);
}
