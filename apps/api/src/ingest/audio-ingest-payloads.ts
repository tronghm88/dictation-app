import ingestSchemaJson from '@dictation/contracts/schemas/ingest.schema.json';
import type { TranscribeResultIn } from './ingest-payloads';

/**
 * Folder import bodies (spec 002 contracts/ingest-audio-api.md, 004 contracts/ingest-api-delta.md),
 * validated with the `$defs` of the published ingest JSON Schema. Unknown fields are rejected.
 */
function defSchema(name: keyof typeof ingestSchemaJson.$defs): object {
  return { $defs: ingestSchemaJson.$defs, $ref: `#/$defs/${name}` };
}

export const AUDIO_INGEST_SCHEMAS = {
  AudioLookupRequest: defSchema('AudioLookupRequest'),
  AudioUploadUrlRequest: defSchema('AudioUploadUrlRequest'),
  AudioLessonIn: defSchema('AudioLessonIn'),
} as const;

/** Lower-case hex SHA-256 of an original audio file (data-model §5). */
export const SHA256 = /^[0-9a-f]{64}$/;

export interface AudioLookupRequestIn {
  sha256: string[];
}

export interface AudioUploadUrlRequestIn {
  sha256: string;
  sizeBytes: number;
  contentType: 'audio/mp4';
}

export interface AudioLessonInBody {
  title: string;
  sourceName: string;
  /** Key from `upload-url` (`audio/{uuid}.m4a`, `importAudioKey(sha256)`). */
  audioKey: string;
  /** Library category id (`--category-id` or the picker; spec 006 research R1). */
  categoryId?: string;
  /** Library category name of `--category`; letter case ignored. A new name is created only with
   * `createCategory: true` (spec 006 R1, changes spec 004 FR-038e). */
  category?: string;
  createCategory?: boolean;
  /** `TranscribeResult`; may carry `levelEstimate` (stored once spec 004 US7 is built). */
  result: TranscribeResultIn & { levelEstimate?: unknown; audioKey?: string };
}

/**
 * Lesson title from the worker (data-model §5): control characters removed, spaces trimmed,
 * 1–200 chars. Returns null when nothing is left.
 */
export function cleanTitle(raw: string): string | null {
  // eslint-disable-next-line no-control-regex -- removing control characters is the point
  const title = raw.replace(/[\u0000-\u001f\u007f-\u009f]/g, '').trim();
  return title.length >= 1 && title.length <= 200 ? title : null;
}
