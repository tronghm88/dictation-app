import ingestSchemaJson from '@dictation/contracts/schemas/ingest.schema.json';
import Ajv2020 from 'ajv/dist/2020';
import addFormats from 'ajv-formats';
import { AUDIO_INGEST_SCHEMAS } from '../../src/ingest/audio-ingest-payloads';
import { validateBody } from '../../src/common/http/validate';
import { sampleResult } from '../integration/sample-result';

/**
 * Spec 002 T020: the folder import schemas (contracts/ingest-audio-api.md with the spec 004
 * changes: opaque `audioKey`, `limits` in the lookup answer). Request bodies are checked with the
 * api's own validator; answers with a plain Ajv on the published schema.
 */
const SHA = 'a'.repeat(64);
const SHA2 = 'b'.repeat(64);
const KEY = 'audio/0b6f3c2e-8d1a-4c9b-9f3e-2a7d5c1e4b60.m4a';

function valid(schema: object, body: unknown): boolean {
  try {
    validateBody(schema, body, 422);
    return true;
  } catch {
    return false;
  }
}

const ajv = new Ajv2020({ strict: false, allErrors: true });
addFormats(ajv);
const answer = (name: keyof typeof ingestSchemaJson.$defs) =>
  ajv.compile({ $defs: ingestSchemaJson.$defs, $ref: `#/$defs/${name}` });

describe('ingest audio schemas (spec 002 contracts/ingest-audio-api.md)', () => {
  describe('AudioLookupRequest', () => {
    const schema = AUDIO_INGEST_SCHEMAS.AudioLookupRequest;
    it('accepts the example', () => {
      expect(valid(schema, { sha256: [SHA, SHA2] })).toBe(true);
    });
    it('rejects unknown fields, a bad sha256, duplicates, empty and more than 1000 items', () => {
      expect(valid(schema, { sha256: [SHA], extra: 1 })).toBe(false);
      expect(valid(schema, { sha256: ['A'.repeat(64)] })).toBe(false);
      expect(valid(schema, { sha256: ['a'.repeat(63)] })).toBe(false);
      expect(valid(schema, { sha256: [SHA, SHA] })).toBe(false);
      expect(valid(schema, { sha256: [] })).toBe(false);
      const many = Array.from({ length: 1001 }, (_, i) => i.toString(16).padStart(64, '0'));
      expect(valid(schema, { sha256: many })).toBe(false);
      expect(valid(schema, { sha256: many.slice(0, 1000) })).toBe(true);
    });
  });

  describe('AudioUploadUrlRequest', () => {
    const schema = AUDIO_INGEST_SCHEMAS.AudioUploadUrlRequest;
    it('accepts the example', () => {
      expect(valid(schema, { sha256: SHA, sizeBytes: 2345678, contentType: 'audio/mp4' })).toBe(true);
    });
    it('rejects unknown fields, a bad sha256, a wrong content type and a zero size', () => {
      expect(valid(schema, { sha256: SHA, sizeBytes: 1, contentType: 'audio/mp4', name: 'x' })).toBe(false);
      expect(valid(schema, { sha256: 'xyz', sizeBytes: 1, contentType: 'audio/mp4' })).toBe(false);
      expect(valid(schema, { sha256: SHA, sizeBytes: 1, contentType: 'audio/mpeg' })).toBe(false);
      expect(valid(schema, { sha256: SHA, sizeBytes: 0, contentType: 'audio/mp4' })).toBe(false);
    });
  });

  describe('AudioLessonIn', () => {
    const schema = AUDIO_INGEST_SCHEMAS.AudioLessonIn;
    const example = {
      title: 'Episode 12 - Daily Routines',
      sourceName: 'Episode 12 - Daily Routines.mp3',
      audioKey: KEY,
      result: sampleResult(),
    };
    it('accepts the example', () => {
      expect(valid(schema, example)).toBe(true);
    });
    it('rejects unknown fields, a missing or malformed audio key, and a bad result', () => {
      expect(valid(schema, { ...example, extra: true })).toBe(false);
      const { audioKey: _omit, ...noKey } = example;
      expect(valid(schema, noKey)).toBe(false);
      expect(valid(schema, { ...example, audioKey: `audio/${SHA}.m4a` })).toBe(false);
      expect(valid(schema, { ...example, audioKey: 'uploads/x/y' })).toBe(false);
      expect(valid(schema, { ...example, title: '' })).toBe(false);
      expect(valid(schema, { ...example, sourceName: 'x'.repeat(256) })).toBe(false);
      expect(valid(schema, { ...example, result: { ...sampleResult(), extra: 1 } })).toBe(false);
    });
  });

  describe('answers', () => {
    it('AudioLookupResponse accepts the api answer shape', () => {
      const check = answer('AudioLookupResponse');
      const body = {
        imported: [{ sha256: SHA, videoId: '0b6f3c2e-8d1a-4c9b-9f3e-2a7d5c1e4b60', title: 'Episode 12' }],
        config: {
          segmentation: { pauseS: 0.6, maxWords: 30, maxSeconds: 15 },
          asr: { lowConfidenceScore: 0.5 },
          audio: { maxBytes: 52428800 },
        },
        limits: { maxDurationS: 5400 },
      };
      expect(check(body)).toBe(true);
      const { limits: _omit, ...noLimits } = body;
      expect(check(noLimits)).toBe(false);
      // spec 004: level estimate settings for the import (optional, as in the job payloads)
      expect(check({ ...body, levelEstimate: { enabled: true, runs: 3, maxWords: 6000 } })).toBe(true);
      expect(check({ ...body, levelEstimate: { enabled: true, runs: 6, maxWords: 6000 } })).toBe(false);
      expect(check({ ...body, levelEstimate: { enabled: true } })).toBe(false);
    });

    it('AudioUploadUrlResponse needs the key', () => {
      const check = answer('AudioUploadUrlResponse');
      const body = {
        url: 'https://store.test/put',
        method: 'PUT',
        headers: { 'Content-Type': 'audio/mp4' },
        key: KEY,
        expiresAt: '2026-12-13T10:00:00.000Z',
      };
      expect(check(body)).toBe(true);
      const { key: _omit, ...noKey } = body;
      expect(check(noKey)).toBe(false);
    });
  });
});
