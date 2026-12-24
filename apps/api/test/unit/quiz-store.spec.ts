import ingestSchemaJson from '@dictation/contracts/schemas/ingest.schema.json';
import { validateBody } from '../../src/common/http/validate';
import { loadConfig } from '../../src/common/config/config';
import { checkQuiz, quizLevel, quizSettings, splitQuiz, type QuizSentence } from '../../src/quiz/quiz-store';
import { sampleResult } from '../integration/sample-result';

/**
 * Spec 007 T013: the api-side checks of a quiz from the worker (contracts/ingest-api-delta.md
 * "Api checks"; Principle II, the worker is untrusted). All text here is made up.
 */

const sentences: QuizSentence[] = [
  { idx: 0, start: 0, end: 4, text: 'The sample box is red.' },
  { idx: 1, start: 5, end: 9, text: 'The sample box is small.' },
  { idx: 2, start: 10, end: 14, text: 'A green lamp stands near it.' },
  // idx 3 is not an active sentence
  { idx: 4, start: 20, end: 24, text: 'The lamp is switched off.' },
];

const question = (change: Record<string, unknown> = {}) => ({
  type: 'detail',
  text: 'What colour is the sample box?',
  options: ['Red', 'Green', 'Blue'],
  answerIdx: 0,
  evidence: [0],
  ...change,
});

/** `n` different valid questions. */
const questions = (n: number) => Array.from({ length: n }, (_, i) => question({ text: `Sample question ${i}?` }));

const quiz = (list: unknown[] = [question()], change: Record<string, unknown> = {}) => ({
  level: 'A2',
  promptVersion: 'quiz-v1',
  model: 'test-model',
  questions: list,
  ...change,
});

const texts = (raw: unknown, max = 10) => checkQuiz(raw, sentences, max)?.questions.map((q) => q.text);

describe('quizSettings', () => {
  const config = loadConfig({ DATABASE_URL: 'postgresql://x:x@localhost:5432/x', JWT_ACCESS_SECRET: 'x'.repeat(48) });

  it('copies the QuizSettings fields only, and they match the ingest schema', () => {
    const settings = quizSettings(config);
    expect(Object.keys(settings).sort()).toEqual(
      [...ingestSchemaJson.$defs.QuizSettings.required].sort(),
    );
    expect(settings).toMatchObject({ enabled: false, minQuestions: 3, maxQuestions: 10, minDurationS: 45 });
    const schema = { $defs: ingestSchemaJson.$defs, $ref: '#/$defs/QuizSettings' };
    expect(() => validateBody(schema, settings, 422)).not.toThrow();
  });
});

describe('quizLevel', () => {
  const estimate = { level: 'B2', confidence: 'low', reasons: ['x'], hardWords: [] };

  it('is the confirmed level, else the estimate, else null', () => {
    expect(quizLevel({ cefrLevel: 'A1', levelEstimate: estimate })).toBe('A1');
    expect(quizLevel({ cefrLevel: null, levelEstimate: estimate })).toBe('B2');
    expect(quizLevel({ cefrLevel: null, levelEstimate: null })).toBeNull();
  });
});

describe('splitQuiz', () => {
  it('splits the quiz off a result, so the rest is validated on its own', () => {
    const body = sampleResult({ quiz: quiz() });
    const { rest, quiz: raw } = splitQuiz(body);
    expect(raw).toEqual(quiz());
    expect(rest).toEqual(sampleResult());
  });

  it.each([[undefined], [null], ['text'], [[1]], [{ a: 1 }]])('leaves %p unchanged', (body) => {
    expect(splitQuiz(body)).toEqual({ rest: body, quiz: undefined });
  });
});

describe('checkQuiz', () => {
  it('copies {text, start, end} of the api sentences; the worker sends only idx values', () => {
    const checked = checkQuiz(quiz([question({ evidence: [1, 0] })]), sentences, 10);
    expect(checked).toEqual({
      level: 'A2',
      promptVersion: 'quiz-v1',
      model: 'test-model',
      questions: [
        {
          type: 'detail',
          text: 'What colour is the sample box?',
          options: ['Red', 'Green', 'Blue'],
          answerIdx: 0,
          // in time order
          evidence: [
            { text: 'The sample box is red.', start: 0, end: 4 },
            { text: 'The sample box is small.', start: 5, end: 9 },
          ],
        },
      ],
    });
  });

  it('drops a question that carries its own evidence text (never taken from the worker)', () => {
    expect(texts(quiz([question({ evidence: [{ text: 'Invented.', start: 0, end: 1 }] })]))).toEqual([]);
    expect(texts(quiz([question({ evidenceText: 'Invented.' })]))).toEqual([]);
  });

  it('keeps a repeated evidence index once', () => {
    const checked = checkQuiz(quiz([question({ evidence: [2, 2] })]), sentences, 10);
    expect(checked?.questions[0]!.evidence).toEqual([{ text: 'A green lamp stands near it.', start: 10, end: 14 }]);
  });

  it.each([
    ['an unknown type', { type: 'other' }],
    ['two options', { options: ['Red', 'Green'] }],
    ['equal options', { options: ['Red', 'Red', 'Blue'] }],
    ['options equal except for case and spaces', { options: ['Red', ' red ', 'Blue'] }],
    ['an option of spaces only', { options: ['   ', 'Green', 'Blue'] }],
    ['an option of control characters only', { options: ['\u0000\u0007', 'Green', 'Blue'] }],
    ['a question text of spaces only', { text: '   ' }],
    ['answerIdx out of range', { answerIdx: 3 }],
    ['no evidence', { evidence: [] }],
    ['an evidence index that is not an active sentence', { evidence: [3] }],
    ['one existing and one missing evidence index', { evidence: [0, 99] }],
  ])('drops only the bad question (%s)', (_name, change) => {
    const list = [question({ text: 'Good one?' }), question({ text: 'Bad one?', ...change })];
    expect(texts(quiz(list))).toEqual(['Good one?']);
  });

  it('drops a question with the same text as an earlier one, case ignored', () => {
    const list = [question({ text: 'Same text?' }), question({ text: ' SAME text? ', evidence: [1] })];
    expect(texts(quiz(list))).toEqual(['Same text?']);
  });

  it('removes control characters and lone surrogates, which the database cannot store', () => {
    const checked = checkQuiz(
      quiz([question({ text: 'What\u0000 colour?\ud800', options: ['Red\n', 'Green', 'Blue \u{1F600}'] })], {
        model: 'test\u0000-model',
      }),
      sentences,
      10,
    );
    expect(checked?.model).toBe('test -model');
    expect(checked?.questions[0]).toMatchObject({ text: 'What  colour?', options: ['Red', 'Green', 'Blue \u{1F600}'] });
  });

  it('keeps at most maxQuestions of the good ones, ordered by their first evidence time', () => {
    const list = [
      question({ text: 'Late?', evidence: [4] }),
      question({ text: 'Bad?', evidence: [99] }),
      question({ text: 'Early?', evidence: [2, 0] }),
      question({ text: 'Middle?', evidence: [1] }),
      question({ text: 'Too many?', evidence: [0] }),
    ];
    expect(texts(quiz(list), 3)).toEqual(['Early?', 'Middle?', 'Late?']);
    expect(texts(quiz(questions(12)), 10)).toHaveLength(10);
  });

  it('accepts a quiz with no question', () => {
    expect(texts(quiz([]))).toEqual([]);
  });

  it.each([
    ['nothing', undefined],
    ['null', null],
    ['a list', [question()]],
    ['no model', { level: 'A2', promptVersion: 'quiz-v1', questions: [] }],
    ['an empty model', quiz([], { model: '\u0000' })],
    ['an unknown level', quiz([], { level: 'B3' })],
    ['an unknown field', quiz([], { extra: 1 })],
    ['questions that are not a list', quiz([], { questions: 'none' })],
    ['more than 50 questions', quiz(questions(51))],
  ])('is null for an unreadable quiz (%s)', (_name, raw) => {
    expect(checkQuiz(raw, sentences, 10)).toBeNull();
  });
});
