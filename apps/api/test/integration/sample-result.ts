/** A valid transcribe result for ingest tests (contracts/ingest-api.md). */
export function sampleResult(overrides: Record<string, unknown> = {}) {
  return {
    pipelineVersion: '1.0.0',
    title: 'A short talk',
    durationS: 3.5,
    words: [
      { w: 'Hello', start: 0.0, end: 0.4, score: 0.98 },
      { w: 'world', start: 0.5, end: 0.9, score: 0.41, interpolated: true },
      { w: 'Good', start: 1.2, end: 1.5, score: 0.9 },
      { w: 'morning', start: 1.5, end: 2.0, score: 0.95 },
    ],
    segments: [
      {
        idx: 0,
        start: 0.0,
        end: 0.9,
        text: 'Hello world',
        translationVi: 'Xin chào thế giới',
        wordFrom: 0,
        wordTo: 1,
        speechRate: 2.2,
        lowConfidenceWordIdx: [1],
        properNouns: [],
      },
      {
        idx: 1,
        start: 1.2,
        end: 2.0,
        text: 'Good morning',
        translationVi: null,
        wordFrom: 2,
        wordTo: 3,
        speechRate: 2.5,
      },
    ],
    vocabItems: [
      {
        segmentIdx: 0,
        type: 'word',
        text: 'world',
        lemma: 'world',
        wordFrom: 1,
        wordTo: 1,
        pos: 'NOUN',
        meaningEn: 'the earth',
        meaningVi: 'thế giới',
        cefr: 'A1',
      },
    ],
    ...overrides,
  };
}
