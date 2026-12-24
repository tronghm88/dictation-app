import { ingestSchema, type CreateQuizPayload, type QuizSettings } from '@dictation/contracts';
import Ajv2020 from 'ajv/dist/2020';
import addFormats from 'ajv-formats';

/**
 * spec 003 FR-042: the shared worker gets the same envelope as before, with no account data.
 * The runtime keys are checked in test/integration/shared-worker.spec.ts; this test pins the
 * schema so a new key cannot be added without a contract change.
 */
describe('ingest job envelope contract (spec 003 FR-042)', () => {
  const defs = (
    ingestSchema as { $defs: Record<string, { required?: string[]; properties?: Record<string, unknown> }> }
  ).$defs;

  it('JobEnvelope has exactly jobId, type, attempt, payload', () => {
    expect(Object.keys(defs.JobEnvelope!.properties!).sort()).toEqual([
      'attempt',
      'jobId',
      'payload',
      'type',
    ]);
    expect([...defs.JobEnvelope!.required!].sort()).toEqual(['attempt', 'jobId', 'payload', 'type']);
  });

  it('no schema field names an account, a user or an email', () => {
    expect(JSON.stringify(defs.JobEnvelope)).not.toMatch(/user|email|account/i);
  });
});

/** spec 007 contracts/ingest-api-delta.md: the `create_quiz` job and the quiz settings. */
describe('create_quiz envelope contract (spec 007)', () => {
  const defs = (ingestSchema as unknown as { $defs: Record<string, { required?: string[] } & Record<string, unknown>> })
    .$defs;
  const ajv = new Ajv2020({ strict: false, allErrors: true });
  addFormats(ajv);
  const check = (name: string) => ajv.compile({ $defs: defs, $ref: `#/$defs/${name}` });

  const settings: QuizSettings = {
    enabled: true,
    minQuestions: 3,
    maxQuestions: 10,
    minDurationS: 45,
    countByDuration: [
      { underS: 180, count: 4 },
      { underS: null, count: 10 },
    ],
    levelDelta: { A1: -1, A2: -1, B1: 0, B2: 0, C1: 1, C2: 1 },
    maxWords: 6000,
    guessRuns: 2,
  };
  const payload: CreateQuizPayload = {
    level: null,
    durationS: 60,
    sentences: [{ idx: 0, start: 0, end: 2.5, text: 'A sample sentence.' }],
    quiz: settings,
  };

  it('JobEnvelope and JobsNextRequest know the create_quiz type', () => {
    const envelope = { jobId: '0b6f3c1e-9a7d-4b8e-8f00-2b7c1d9e4a11', type: 'create_quiz', attempt: 1, payload };
    expect(check('JobEnvelope')(envelope)).toBe(true);
    expect(check('JobsNextRequest')({ types: ['create_quiz'] })).toBe(true);
  });

  it('accepts a payload with and without a level, and with an empty sentence list', () => {
    const validate = check('CreateQuizPayload');
    expect(validate(payload)).toBe(true);
    expect(validate({ ...payload, level: 'C1', sentences: [] })).toBe(true);
  });

  it.each([
    ['no level key', { level: undefined }],
    ['an unknown level', { level: 'B3' }],
    ['no settings', { quiz: undefined }],
    ['a negative duration', { durationS: -1 }],
    ['a sentence without times', { sentences: [{ idx: 0, text: 'x' }] }],
    ['a sentence with an extra field', { sentences: [{ idx: 0, start: 0, end: 1, text: 'x', userId: 'u' }] }],
    ['incomplete settings', { quiz: { enabled: true } }],
    ['guessRuns under 0', { quiz: { ...settings, guessRuns: -1 } }],
    ['no count band', { quiz: { ...settings, countByDuration: [] } }],
    ['a level change missing', { quiz: { ...settings, levelDelta: { A1: -1 } } }],
  ])('rejects %s', (_name, change) => {
    const body = JSON.parse(JSON.stringify({ ...payload, ...change })) as unknown;
    expect(check('CreateQuizPayload')(body)).toBe(false);
  });

  it('quiz stays optional where an older worker or importer reads it', () => {
    for (const name of ['TranscribePayload', 'TranscribeAudioPayload', 'AudioLookupResponse', 'TranscribeResult']) {
      expect(defs[name]!.required).not.toContain('quiz');
      expect(defs[name]!.properties).toHaveProperty('quiz');
    }
  });

  it('no quiz definition names an account, a user or an email', () => {
    const propertyNames = (node: unknown): string[] =>
      node !== null && typeof node === 'object'
        ? Object.entries(node).flatMap(([key, value]) => [
            ...(key === 'properties' ? Object.keys(value as object) : []),
            ...propertyNames(value),
          ])
        : [];
    const names = ['QuizSettings', 'QuizSentence', 'CreateQuizPayload', 'CreateQuizResult', 'QuizResult', 'QuizQuestionIn']
      .flatMap((n) => propertyNames(defs[n]));
    expect(names).toContain('sentences');
    expect(names.join(' ')).not.toMatch(/user|email|account/i);
  });
});
