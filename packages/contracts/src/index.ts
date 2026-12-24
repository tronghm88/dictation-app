import ingestSchemaJson from '../schemas/ingest.schema.json';
import levelEstimateSchemaJson from '../schemas/level-estimate.json';

export type { paths, components, operations } from './generated/public-api';
export type {
  Word,
  Segment,
  VocabItem,
  JobsNextRequest,
  JobEnvelope,
  TranscribeResult,
  JobFail,
  Sha256,
  Cefr,
  AudioKey,
  LevelMetrics,
  LevelEstimate,
  JobLimits,
  LevelEstimateSettings,
  TranscribePayload,
  TranscribeAudioPayload,
  EstimateLevelPayload,
  EstimateLevelSettings,
  JobStageRequest,
  JobAudioUploadUrlResponse,
  EstimateLevelResult,
  AudioLookupRequest,
  AudioLookupResponse,
  AudioUploadUrlRequest,
  AudioUploadUrlResponse,
  AudioLessonIn,
  EnrichSentencesPayload,
  EnrichVocabItem,
  EnrichSentencesResult,
  QuizSettings,
  QuizSentence,
  QuizQuestionIn,
  QuizResult,
  CreateQuizPayload,
  CreateQuizResult,
} from './generated/ingest';

/** Current major version of the ingest contract (header `X-Ingest-Contract`). */
export const INGEST_CONTRACT_MAJOR = 1;

/** JSON Schema (draft 2020-12) for ingest payloads; use `$defs/<Name>` refs with Ajv. */
export const ingestSchema = ingestSchemaJson;

/**
 * JSON Schema (draft 2020-12) of one level estimate sent by the worker (spec 004 research R12).
 * Same content as `ingestSchema.$defs.LevelEstimate`; the generator checks they match.
 */
export const levelEstimateSchema = levelEstimateSchemaJson;
