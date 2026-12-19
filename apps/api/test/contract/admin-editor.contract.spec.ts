import { validateResponse } from './openapi-validator';

/**
 * Spec 005 T079 (US5, FR-034, FR-034a, contracts/editor-api.md): the admin editor, report and
 * audio answers in packages/contracts/openapi.yaml. Admin reports add `reporterName` and the full
 * `reporterEmail`; the moderator shape must never carry them.
 */
const VID = '0193b6a0-0000-7000-8000-000000000001';
const SEG = '0193b6a0-0000-7000-8000-000000000002';

const report = {
  id: '0193b6a0-0000-7000-8000-000000000003',
  kind: 'wrong_answer',
  note: null,
  createdAt: '2026-12-19T08:00:00Z',
  status: 'open',
  reporterLabel: 'an***@gmail.com',
  statusNote: null,
  statusChangedAt: null,
};
const adminReport = { ...report, reporterName: null, reporterEmail: 'anna@gmail.com' };
const group = (reports: object[]) => ({
  segmentId: SEG,
  videoId: VID,
  videoTitle: 'Talk',
  idx: 3,
  retired: false,
  snapshotText: 'Hello world',
  snapshotStart: 4.5,
  count: reports.length,
  latestAt: '2026-12-19T08:00:00Z',
  reports,
});
const page = (reports: object[]) => ({ items: [group(reports)], page: 1, total: 1 });

const word = { w: 'Hello', start: 1.25, end: 1.6, score: 0.98 };
const sentence = { id: SEG, idx: 0, start: 1.2, end: 4.85, words: [word], translationPending: false, openReports: 2 };
const video = {
  id: VID,
  source: 'audio',
  youtubeId: null,
  durationS: 612.4,
  title: 'Talk',
  cefrLevel: 'B1',
  categoryId: null,
  tags: ['travel'],
  levelEstimate: { level: 'B2', reasons: ['Long sentences'] },
  infoUpdatedAt: null,
};
const summary = { unchanged: 1, changed: 0, added: 1, retired: 0, splits: 0, merges: 0, deletes: 0, wordEdits: 0 };

describe('admin editor api contract (spec 005 US5)', () => {
  it('AdminSegmentReportPage: every report has reporterName and reporterEmail; nothing else is added', () => {
    expect(validateResponse('GET', '/admin/reports', 200, page([adminReport])).valid).toBe(true);
    expect(validateResponse('GET', '/admin/reports', 200, page([{ ...adminReport, reporterName: 'Anna' }])).valid).toBe(true);
    const { reporterEmail: _e, ...noEmail } = adminReport;
    const { reporterName: _n, ...noName } = adminReport;
    expect(validateResponse('GET', '/admin/reports', 200, page([noEmail])).valid).toBe(false);
    expect(validateResponse('GET', '/admin/reports', 200, page([noName])).valid).toBe(false);
    expect(validateResponse('GET', '/admin/reports', 200, page([report])).valid).toBe(false);
    expect(validateResponse('GET', '/admin/reports', 200, page([{ ...adminReport, userId: VID }])).valid).toBe(false);
    // the moderator page never has the full email
    expect(validateResponse('GET', '/moderation/reports', 200, page([adminReport])).valid).toBe(false);
  });

  it('AdminSegmentReport is the answer of PUT /admin/reports/{reportId}/status', () => {
    expect(validateResponse('PUT', '/admin/reports/{reportId}/status', 200, adminReport).valid).toBe(true);
    expect(validateResponse('PUT', '/admin/reports/{reportId}/status', 200, report).valid).toBe(false);
    expect(
      validateResponse('PUT', '/admin/reports/{reportId}/status', 200, { ...adminReport, status: 'closed' }).valid,
    ).toBe(false);
  });

  it('GET /admin/reports/count is { open, byVideo }', () => {
    expect(validateResponse('GET', '/admin/reports/count', 200, { open: 2, byVideo: { [VID]: 2 } }).valid).toBe(true);
    expect(validateResponse('GET', '/admin/reports/count', 200, { open: 2 }).valid).toBe(false);
  });

  it('editor answers: EditorLesson, EditorVideo, TimelineSaveResponse, TimelineHistory with restoredFrom', () => {
    const lesson = {
      video,
      timeline: { version: 3, savedAt: '2026-12-19T08:00:00Z', savedBy: 'Admin', sentences: [sentence] },
      config: { longSentenceS: 15, longSentenceWords: 25, silenceS: 2, gapS: 3, nudgeS: 0.1, minWordS: 0.05 },
    };
    expect(validateResponse('GET', '/admin/library/{videoId}/editor', 200, lesson).valid).toBe(true);
    expect(
      validateResponse('GET', '/admin/library/{videoId}/editor', 200, { ...lesson, timeline: { ...lesson.timeline, savedBy: 'mod@example.com' } })
        .valid,
    ).toBe(true);
    const { config: _c, ...noConfig } = lesson;
    expect(validateResponse('GET', '/admin/library/{videoId}/editor', 200, noConfig).valid).toBe(false);

    expect(validateResponse('PUT', '/admin/library/{videoId}/editor/info', 200, video).valid).toBe(true);
    expect(validateResponse('PUT', '/admin/library/{videoId}/editor/info', 200, { ...video, ownerId: VID }).valid).toBe(false);

    const saved = { version: 4, summary, sentences: [sentence] };
    for (const [method, path] of [
      ['PUT', '/admin/library/{videoId}/editor/timeline'],
      ['POST', '/admin/library/{videoId}/editor/restore'],
    ] as const) {
      expect(validateResponse(method, path, 200, saved).valid).toBe(true);
      expect(validateResponse(method, path, 200, { ...saved, version: 0 }).valid).toBe(false);
      expect(validateResponse(method, path, 200, { version: 4, summary }).valid).toBe(false);
    }

    const version = (v: number, restoredFrom: number | null, savedBy: string | null) => ({
      version: v,
      savedAt: '2026-12-19T08:00:00Z',
      savedBy,
      restoredFrom,
      summary,
      sentencesBefore: 9,
      sentencesAfter: 10,
    });
    const history = { versions: [version(2, 0, 'Admin'), version(1, null, 'mod@example.com'), version(0, null, null)] };
    expect(validateResponse('GET', '/admin/library/{videoId}/editor/history', 200, history).valid).toBe(true);
    const { restoredFrom: _r, ...noRestored } = version(2, 0, 'Admin');
    expect(validateResponse('GET', '/admin/library/{videoId}/editor/history', 200, { versions: [noRestored] }).valid).toBe(false);
  });

  it('GET /admin/library/{videoId}/audio has the learner AudioUrl shape', () => {
    const link = { url: 'https://store.example/get/abc', expiresAt: '2026-12-19T08:30:00Z' };
    expect(validateResponse('GET', '/admin/library/{videoId}/audio', 200, link).valid).toBe(true);
    expect(validateResponse('GET', '/videos/{id}/audio', 200, link).valid).toBe(true);
    expect(validateResponse('GET', '/admin/library/{videoId}/audio', 200, { url: link.url }).valid).toBe(false);
    expect(validateResponse('GET', '/admin/library/{videoId}/audio', 200, { ...link, key: 'audio/x.m4a' }).valid).toBe(false);
  });
});
