import type { CreateQuizResult, QuizResult } from '@dictation/contracts';
import ingestSchemaJson from '@dictation/contracts/schemas/ingest.schema.json';
import { validateBody } from '../../src/common/http/validate';
import {
  CURRENT_INGEST_CONTRACT_MAJOR,
  parseContractMajor,
  supportedIngestMajors,
} from '../../src/devices/ingest-contract';
import { USER_CODE_ALPHABET, USER_CODE_LENGTH, generateUserCode } from '../../src/devices/device-flow.service';
import { AUDIO_INGEST_SCHEMAS } from '../../src/ingest/audio-ingest-payloads';
import { INGEST_SCHEMAS } from '../../src/ingest/ingest-payloads';
import { sampleResult } from '../integration/sample-result';

// Loaded through jest's moduleNameMapper (TS source), so no contracts build is needed.
const { INGEST_CONTRACT_MAJOR } = jest.requireActual<{ INGEST_CONTRACT_MAJOR: number }>('@dictation/contracts');

describe('ingest contract version (research R2)', () => {
  it('matches the major version published by @dictation/contracts', () => {
    expect(CURRENT_INGEST_CONTRACT_MAJOR).toBe(INGEST_CONTRACT_MAJOR);
  });

  it('accepts the current and the previous major', () => {
    expect(supportedIngestMajors(1)).toEqual([1]);
    expect(supportedIngestMajors(2)).toEqual([2, 1]);
    expect(supportedIngestMajors(5)).toEqual([5, 4]);
  });

  it.each([
    ['1', 1],
    ['1.3', 1],
    [' 2 ', 2],
    [['3', '1'], 3],
    [undefined, null],
    ['', null],
    ['v1', null],
    ['1;2', null],
  ])('parses %p as %p', (header, expected) => {
    expect(parseContractMajor(header as string | string[] | undefined)).toBe(expected);
  });
});

describe('device user code', () => {
  it('has 8 characters from the unambiguous alphabet', () => {
    expect(USER_CODE_ALPHABET).toHaveLength(32);
    expect(USER_CODE_ALPHABET).not.toMatch(/[01IO]/);
    for (let i = 0; i < 200; i += 1) {
      const code = generateUserCode();
      expect(code).toHaveLength(USER_CODE_LENGTH);
      expect(code).toMatch(/^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{8}$/);
    }
  });
});

/** spec 007 contracts/ingest-api-delta.md: quiz payloads, checked with the api's own validator. */
describe('ingest quiz payloads (spec 007)', () => {
  const def = (name: string): object => ({ $defs: ingestSchemaJson.$defs, $ref: `#/$defs/${name}` });
  const schemas = { QuizResult: def('QuizResult'), CreateQuizResult: def('CreateQuizResult') };

  function valid(schema: object, body: unknown): boolean {
    try {
      validateBody(schema, body, 422);
      return true;
    } catch {
      return false;
    }
  }

  // made-up text: no lesson content in the repository
  const question: QuizResult['questions'][number] = {
    type: 'detail',
    text: 'What colour is the sample box?',
    options: ['Red', 'Green', 'Blue'],
    answerIdx: 0,
    evidence: [0, 1],
  };
  const quiz: QuizResult = { level: 'B1', promptVersion: 'quiz-v1', model: 'test-model', questions: [question] };
  const withQuestion = (change: Record<string, unknown>) => ({ ...quiz, questions: [{ ...question, ...change }] });

  it('accepts a quiz result, also with no question', () => {
    const result: CreateQuizResult = { quiz };
    expect(valid(schemas.QuizResult, quiz)).toBe(true);
    expect(valid(schemas.QuizResult, { ...quiz, questions: [] })).toBe(true);
    expect(valid(schemas.CreateQuizResult, result)).toBe(true);
  });

  it.each([
    ['an unknown question type', { type: 'other' }],
    ['an empty question text', { text: '' }],
    ['a question text over 300 characters', { text: 'a'.repeat(301) }],
    ['two options', { options: ['Red', 'Green'] }],
    ['four options', { options: ['Red', 'Green', 'Blue', 'Grey'] }],
    ['equal options', { options: ['Red', 'Red', 'Blue'] }],
    ['an empty option', { options: ['', 'Green', 'Blue'] }],
    ['an option over 200 characters', { options: ['a'.repeat(201), 'Green', 'Blue'] }],
    ['answerIdx 3', { answerIdx: 3 }],
    ['a negative answerIdx', { answerIdx: -1 }],
    ['no evidence', { evidence: [] }],
    ['four evidence sentences', { evidence: [0, 1, 2, 3] }],
    ['evidence text instead of an index', { evidence: [{ text: 'x', start: 0, end: 1 }] }],
    ['an unknown field', { extra: 1 }],
  ])('rejects %s', (_name, change) => {
    expect(valid(schemas.QuizResult, withQuestion(change))).toBe(false);
  });

  it('rejects a missing field, an unknown level and more than 50 questions', () => {
    const { model: _model, ...noModel } = quiz;
    expect(valid(schemas.QuizResult, noModel)).toBe(false);
    expect(valid(schemas.QuizResult, { ...quiz, level: 'B3' })).toBe(false);
    expect(valid(schemas.QuizResult, { ...quiz, questions: Array(51).fill(question) })).toBe(false);
    expect(valid(schemas.CreateQuizResult, {})).toBe(false);
    expect(valid(schemas.CreateQuizResult, { quiz, extra: 1 })).toBe(false);
  });

  it('TranscribeResult and AudioLessonIn (in `result`) may carry a quiz, and need none', () => {
    const lesson = (result: unknown) => ({
      title: 'A short talk',
      sourceName: 'talk.mp3',
      audioKey: 'audio/0b6f3c2e-8d1a-4c9b-9f3e-2a7d5c1e4b60.m4a',
      result,
    });
    expect(valid(INGEST_SCHEMAS.TranscribeResult, sampleResult())).toBe(true);
    expect(valid(INGEST_SCHEMAS.TranscribeResult, sampleResult({ quiz }))).toBe(true);
    expect(valid(INGEST_SCHEMAS.TranscribeResult, sampleResult({ quiz: { level: 'B1' } }))).toBe(false);
    expect(valid(AUDIO_INGEST_SCHEMAS.AudioLessonIn, lesson(sampleResult()))).toBe(true);
    expect(valid(AUDIO_INGEST_SCHEMAS.AudioLessonIn, lesson(sampleResult({ quiz })))).toBe(true);
  });

  it('the worker may ask for create_quiz jobs and report the writing_quiz stage', () => {
    expect(valid(INGEST_SCHEMAS.JobsNextRequest, { types: ['transcribe', 'create_quiz'] })).toBe(true);
    expect(valid(INGEST_SCHEMAS.JobStageRequest, { stage: 'writing_quiz' })).toBe(true);
  });
});
