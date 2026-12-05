/**
 * Ingest contract versioning (contracts/ingest-api.md, research R2). The worker sends
 * `X-Ingest-Contract: <major>`; the api accepts the current and the previous major.
 * Mirrors INGEST_CONTRACT_MAJOR in @dictation/contracts (kept local so the api runtime does not
 * need a built contracts package; a unit test checks both stay equal).
 */
export const INGEST_CONTRACT_HEADER = 'x-ingest-contract';
export const CURRENT_INGEST_CONTRACT_MAJOR = 1;

/** Current and previous major; majors start at 1, so for 1 only [1] is accepted. */
export function supportedIngestMajors(current: number = CURRENT_INGEST_CONTRACT_MAJOR): number[] {
  return [current, current - 1].filter((m) => m >= 1);
}

/** Parses "1" or "1.4" → 1. Returns null for a missing or malformed value. */
export function parseContractMajor(header: string | string[] | undefined): number | null {
  const value = Array.isArray(header) ? header[0] : header;
  if (value === undefined) return null;
  const match = /^\s*(\d{1,4})(?:\.\d{1,4}){0,2}\s*$/.exec(value);
  return match ? Number(match[1]) : null;
}
