import Ajv from 'ajv';
import { buildAnswerSchema, validateAiAnswer } from '../../src/reports/ai-output';
import { buildAiPayload, hasPracticeData, refsOf } from '../../src/reports/ai-payload';
import { buildAiRequest } from '../../src/reports/ai-request';
import type { ReportErrorPair, ReportInput } from '../../src/reports/report-types';

// T111 (US6, FR-065b, FR-066b): what is sent to the AI, and what is accepted from it.

const pair = (ref: number, expected: string, typed: string, count = 2): ReportErrorPair => ({
  ref,
  expected,
  typed,
  errorType: 'wrong_word',
  count,
});

function input(overrides: Partial<ReportInput> = {}): ReportInput {
  return {
    version: 1,
    scope: 'week',
    periodStart: '2026-12-07',
    periodEnd: '2026-12-13',
    current: {
      sentences: 40,
      completed: 35,
      skipped: 3,
      revealed: 2,
      avgScore: 81.5,
      avgFirstSubmitAccuracy: 0.7421,
      errorTotal: 60,
      unclassified: 0,
      errorTypes: [{ errorType: 'wrong_word', count: 30, share: 0.5 }],
      speech: { normal: { sentences: 30, accuracy: 0.8 }, fast: { sentences: 10, accuracy: 0.6 } },
    },
    previous: { sentences: 20, avgScore: 70, avgFirstSubmitAccuracy: 0.6, errorTotal: 44 },
    qualifiedDays: 4,
    errorPairs: [pair(1, 'their', 'there', 5), pair(2, 'going to', 'gonna', 3)],
    hardestSegmentIds: ['0197f0a0-1111-7222-8333-444455556666'],
    ...overrides,
  };
}

describe('AI payload (FR-065a, FR-065b)', () => {
  it('holds the aggregates and the pairs with their refs', () => {
    expect(buildAiPayload(input())).toEqual({
      scope: 'week',
      periodStart: '2026-12-07',
      periodEnd: '2026-12-13',
      current: input().current,
      previous: input().previous,
      qualifiedDays: 4,
      errorPairs: [
        { ref: 1, expected: 'their', typed: 'there', errorType: 'wrong_word', count: 5 },
        { ref: 2, expected: 'going to', typed: 'gonna', errorType: 'wrong_word', count: 3 },
      ],
    });
  });

  it.each(["don't", 'well-known', 'going to', 'café', 'a', 'x'.repeat(40)])('sends the word "%s"', (word) => {
    expect(buildAiPayload(input({ errorPairs: [pair(1, 'word', word)] })).errorPairs).toHaveLength(1);
    expect(buildAiPayload(input({ errorPairs: [pair(1, word, 'word')] })).errorPairs).toHaveLength(1);
  });

  it.each(['me@example.com', '0912345678', 'room 12', 'a.b', 'a_b', 'a/b', '', ' ', '-', "'s", 'two  spaces', 'a\nb', 'x'.repeat(41)])(
    'leaves the pair out for %j on either side, and keeps the refs of the others',
    (word) => {
      const pairs = [pair(1, 'word', word), pair(2, word, 'word'), pair(3, 'their', 'there')];
      expect(refsOf(buildAiPayload(input({ errorPairs: pairs })))).toEqual([3]);
    },
  );

  it('copies known fields only: nothing else stored with the report can leave the server', () => {
    const stored = {
      ...input(),
      userId: '0197f0a0-aaaa-7bbb-8ccc-ddddeeeeffff',
      email: 'learner@example.com',
      displayName: 'Nguyen Van A',
      title: 'A secret lesson title',
      current: { ...input().current, sentenceText: 'The quick brown fox jumps.' },
      previous: { ...input().previous, videoId: '0197f0a0-9999-7bbb-8ccc-ddddeeeeffff' },
      errorPairs: [
        { ...pair(1, 'their', 'there'), segmentId: '0197f0a0-7777-7bbb-8ccc-ddddeeeeffff' },
        pair(2, 'mail', 'learner@example.com'),
      ],
    } as unknown as ReportInput;
    const request = JSON.stringify(buildAiRequest(stored, { maxOutputTokens: 4000, timeoutMs: 60_000 })?.request);
    expect(request).toContain('their');
    expect(request).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i);
    expect(request).not.toMatch(/[^\s"]+@[^\s"]+/);
    for (const text of ['Nguyen Van A', 'secret lesson title', 'quick brown fox', 'hardestSegmentIds', 'segmentId', 'videoId', 'userId']) {
      expect(request).not.toContain(text);
    }
  });

  it('gives no request without pairs and without practice, and a request for the video type with practice only', () => {
    const limits = { maxOutputTokens: 4000, timeoutMs: 60_000 };
    const idle = input({ errorPairs: [], current: { ...input().current, sentences: 0 } });
    expect(hasPracticeData(buildAiPayload(idle))).toBe(false);
    expect(buildAiRequest(idle, limits)).toBeNull();

    const noPairs = buildAiRequest(input({ errorPairs: [] }), limits);
    expect(noPairs?.refs).toEqual([]);
    expect(JSON.stringify(noPairs?.request.jsonSchema)).toContain('SUGGEST_VIDEO_TYPE');
    expect(JSON.stringify(noPairs?.request.jsonSchema)).not.toContain('CONFUSES_SOUND_ALIKE');
  });
});

describe('answer schema (FR-066b)', () => {
  const accepts = (refs: number[], answer: unknown): boolean => new Ajv({ strict: true }).compile(buildAnswerSchema(refs))(answer);

  it('accepts the AI codes with sent refs and enum values', () => {
    expect(
      accepts([1, 2], {
        insights: [
          { code: 'CONFUSES_SOUND_ALIKE', pairRefs: [1] },
          { code: 'LINKING_SOUND_ERRORS', pairRefs: [2] },
          { code: 'SUGGEST_VIDEO_TYPE', value: 'news' },
        ],
      }),
    ).toBe(true);
  });

  it.each([
    ['a rule code', { insights: [{ code: 'ENDING_ERRORS', pairRefs: [1] }] }],
    ['a ref that was not sent', { insights: [{ code: 'CONFUSES_SOUND_ALIKE', pairRefs: [9] }] }],
    ['another video type', { insights: [{ code: 'SUGGEST_VIDEO_TYPE', value: 'cartoon' }] }],
    ['a text field', { insights: [{ code: 'CONFUSES_SOUND_ALIKE', pairRefs: [1], text: 'hi' }] }],
    ['a number field', { insights: [{ code: 'SUGGEST_VIDEO_TYPE', value: 'news', score: 3 }] }],
    ['text next to the insights', { insights: [], summary: 'hi' }],
  ])('refuses %s', (_, answer) => {
    expect(accepts([1, 2], answer)).toBe(false);
  });

  it('uses only keywords that all three providers accept, and closes every object', () => {
    const allowed = new Set(['type', 'properties', 'required', 'additionalProperties', 'items', 'anyOf', 'enum']);
    const check = (node: unknown): void => {
      const schema = node as Record<string, unknown>;
      for (const key of Object.keys(schema)) expect(allowed).toContain(key);
      if (Array.isArray(schema.enum)) expect(schema.enum.length).toBeGreaterThan(0);
      if (schema.type === 'object') {
        const properties = schema.properties as Record<string, unknown>;
        expect(schema.additionalProperties).toBe(false);
        expect(schema.required).toEqual(Object.keys(properties)); // OpenAI strict mode
        Object.values(properties).forEach(check);
      }
      if (schema.items) check(schema.items);
      if (Array.isArray(schema.anyOf)) schema.anyOf.forEach(check);
    };
    check(buildAnswerSchema([1, 2]));
    check(buildAnswerSchema([]));
  });
});

describe('answer validation (T111, FR-066b)', () => {
  const REFS = [1, 2, 3];

  it('returns the valid insights', () => {
    const insights = [
      { code: 'CONFUSES_SOUND_ALIKE', pairRefs: [1, 3] },
      { code: 'SUGGEST_VIDEO_TYPE', value: 'clear_accent' },
    ];
    expect(validateAiAnswer({ insights }, REFS)).toEqual(insights);
    expect(validateAiAnswer({ insights: [] }, REFS)).toEqual([]);
  });

  it('drops unknown codes and items that are not objects', () => {
    const insights = [
      { code: 'ENDING_ERRORS', pairRefs: [1] },
      { code: 'INVENTED', value: 'news' },
      { pairRefs: [1] },
      { code: 7 },
      'CONFUSES_SOUND_ALIKE',
      null,
      [],
    ];
    expect(validateAiAnswer({ insights }, REFS)).toEqual([]);
  });

  it('drops unknown, repeated and non-number refs, and an item with no ref left', () => {
    const insights = [
      { code: 'CONFUSES_SOUND_ALIKE', pairRefs: [1, 1, 9, '2', 1.5, null] },
      { code: 'LINKING_SOUND_ERRORS', pairRefs: [9] },
    ];
    expect(validateAiAnswer({ insights }, REFS)).toEqual([{ code: 'CONFUSES_SOUND_ALIKE', pairRefs: [1] }]);
    expect(validateAiAnswer({ insights: [{ code: 'CONFUSES_SOUND_ALIKE', pairRefs: 1 }] }, REFS)).toEqual([]);
    expect(validateAiAnswer({ insights: [{ code: 'CONFUSES_SOUND_ALIKE' }] }, REFS)).toEqual([]);
  });

  it('gives one insight per code: refs of repeated items are joined, the first video type wins', () => {
    const insights = [
      { code: 'CONFUSES_SOUND_ALIKE', pairRefs: [1] },
      { code: 'SUGGEST_VIDEO_TYPE', value: 'cartoon' },
      { code: 'SUGGEST_VIDEO_TYPE', value: 'news' },
      { code: 'CONFUSES_SOUND_ALIKE', pairRefs: [1, 2] },
      { code: 'SUGGEST_VIDEO_TYPE', value: 'lecture' },
    ];
    expect(validateAiAnswer({ insights }, REFS)).toEqual([
      { code: 'CONFUSES_SOUND_ALIKE', pairRefs: [1, 2] },
      { code: 'SUGGEST_VIDEO_TYPE', value: 'news' },
    ]);
  });

  it('never lets text or extra fields of the answer through', () => {
    const answer = {
      summary: 'free text',
      insights: [
        { code: 'CONFUSES_SOUND_ALIKE', pairRefs: [1], text: 'free text', score: 42 },
        { code: 'SUGGEST_VIDEO_TYPE', value: 'news', reason: 'free text' },
      ],
    };
    const stored = JSON.stringify(validateAiAnswer(answer, REFS));
    expect(stored).toBe('[{"code":"CONFUSES_SOUND_ALIKE","pairRefs":[1]},{"code":"SUGGEST_VIDEO_TYPE","value":"news"}]');
  });

  it.each([null, 'text', 5, [], {}, { insights: 'x' }, { insights: {} }])('refuses %j as a whole', (answer) => {
    expect(() => validateAiAnswer(answer, REFS)).toThrow('does not match the schema');
  });
});
