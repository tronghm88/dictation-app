import ingestSchemaJson from '../schemas/ingest.schema.json';

export type { paths, components, operations } from './generated/public-api';
export type {
  Word,
  Segment,
  VocabItem,
  JobsNextRequest,
  JobEnvelope,
  TranscribeResult,
  JobFail,
} from './generated/ingest';

/** Current major version of the ingest contract (header `X-Ingest-Contract`). */
export const INGEST_CONTRACT_MAJOR = 1;

/** JSON Schema (draft 2020-12) for ingest payloads; use `$defs/<Name>` refs with Ajv. */
export const ingestSchema = ingestSchemaJson;
