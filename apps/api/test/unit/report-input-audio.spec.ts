/**
 * Spec 002 T059 (US4 scenario 3): the AI report input built for an audio lesson must contain no
 * `audio_*` field, no `sourceName`, no URL and no transcript (constitution Principle I: report
 * input is aggregated practice data only).
 *
 * The report input builder does not exist yet (spec 001 US6). When it is built, move these
 * checks next to its unit tests and make them real.
 */
describe('AI report input for an audio lesson (spec 002 US4)', () => {
  it.todo('contains no audioKey, audioSha256, audioBytes or sourceName of the lesson');
  it.todo('contains no presigned URL or any other URL');
  it.todo('contains no full transcript (only code-selected expected/typed word pairs and counts)');
  it.todo('is the same shape for an audio lesson as for a YouTube lesson with the same practice data');
});
