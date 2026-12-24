import { describe, expect, it } from 'vitest';
import { codedProblem, json, mockBackend, noContent } from '../test/renderApp';
import { editorFailure } from '../features/lesson-editor/editorApi';
import { createAdminClient } from './adminClient';
import { createAdminEditorApi } from './adminEditorApi';

const VID = '11111111-1111-4111-8111-111111111111';
const REPORT = 'rrrrrrrr-0000-4000-8000-000000000001';
const LESSON = {
  video: {
    id: VID,
    source: 'youtube',
    youtubeId: 'abc',
    durationS: 60,
    title: 'Talk',
    cefrLevel: null,
    categoryId: null,
    tags: [],
    levelEstimate: null,
    infoUpdatedAt: null,
  },
  timeline: { version: 3, savedAt: null, savedBy: 'admin@example.com', sentences: [] },
  config: { longSentenceS: 15, longSentenceWords: 25, silenceS: 2, gapS: 3, nudgeS: 0.1, minWordS: 0.05 },
};
const SAVED = { version: 4, summary: { unchanged: 0, changed: 0, added: 1, retired: 0 }, sentences: [] };

function setup(routes: Parameters<typeof mockBackend>[0]) {
  const fetch = mockBackend(routes);
  const editor = createAdminEditorApi(createAdminClient(fetch));
  const call = (i = 0) => {
    const [url, init] = fetch.mock.calls[i]!;
    return {
      url: String(url),
      method: init.method,
      credentials: init.credentials,
      body: init.body ? (JSON.parse(String(init.body)) as unknown) : undefined,
      auth: new Headers(init.headers).get('authorization'),
    };
  };
  return { editor, call, fetch };
}

describe('createAdminEditorApi (spec 005 T082)', () => {
  it('loads the lesson from /admin/library/{videoId}/editor with the session cookie only', async () => {
    const { editor, call } = setup({ [`GET /admin/library/${VID}/editor`]: [json(200, LESSON)] });
    expect(editor.kind).toBe('admin');
    expect(editor.restore).toBeTypeOf('function');
    await expect(editor.load(VID)).resolves.toEqual(LESSON);
    expect(call()).toMatchObject({
      url: `/api/admin/library/${VID}/editor`,
      method: 'GET',
      credentials: 'include',
      auth: null,
    });
  });

  it('saves the info and the timeline with PUT, and restores with POST', async () => {
    const { editor, call } = setup({
      [`PUT /admin/library/${VID}/editor/info`]: [json(200, LESSON.video)],
      [`PUT /admin/library/${VID}/editor/timeline`]: [json(200, SAVED)],
      [`POST /admin/library/${VID}/editor/restore`]: [json(200, { ...SAVED, version: 5 })],
    });
    const info = {
      baseUpdatedAt: null,
      title: 'New',
      cefrLevel: 'B1' as const,
      categoryId: null,
      tags: ['a'],
    };
    await expect(editor.saveInfo(VID, info)).resolves.toEqual(LESSON.video);
    expect(call(0)).toMatchObject({
      url: `/api/admin/library/${VID}/editor/info`,
      method: 'PUT',
      body: info,
    });

    const body = {
      baseVersion: 3,
      sentences: [{ start: 1, end: 2, words: [{ w: 'Hi', start: 1, end: 2, score: null }] }],
    };
    await expect(editor.saveTimeline(VID, body)).resolves.toEqual(SAVED);
    expect(call(1)).toMatchObject({ url: `/api/admin/library/${VID}/editor/timeline`, method: 'PUT', body });

    await expect(editor.restore!(VID, { version: 1, baseVersion: 4 })).resolves.toMatchObject({ version: 5 });
    expect(call(2)).toMatchObject({
      url: `/api/admin/library/${VID}/editor/restore`,
      method: 'POST',
      body: { version: 1, baseVersion: 4 },
    });
  });

  it('reads the history', async () => {
    const history = { versions: [] };
    const { editor, call } = setup({ [`GET /admin/library/${VID}/editor/history`]: [json(200, history)] });
    await expect(editor.history(VID)).resolves.toEqual(history);
    expect(call().url).toBe(`/api/admin/library/${VID}/editor/history`);
  });

  it('lists reports with the filters, reads the count and sets a status', async () => {
    const page = { items: [], page: 2, total: 0 };
    const { editor, call } = setup({
      'GET /admin/reports': [json(200, page)],
      'GET /admin/reports/count': [json(200, { open: 2, byVideo: { [VID]: 2 } })],
      [`PUT /admin/reports/${REPORT}/status`]: [json(200, { id: REPORT, status: 'resolved' })],
    });
    await expect(editor.reports({ status: 'resolved', videoId: VID, page: 2 })).resolves.toEqual(page);
    expect(call(0).url).toBe(`/api/admin/reports?status=resolved&videoId=${VID}&page=2`);
    await editor.reports();
    expect(call(1).url).toBe('/api/admin/reports');
    await expect(editor.reportCount()).resolves.toEqual({ open: 2, byVideo: { [VID]: 2 } });
    await editor.setReportStatus(REPORT, { status: 'resolved', note: 'ok' });
    expect(call(3)).toMatchObject({
      url: `/api/admin/reports/${REPORT}/status`,
      method: 'PUT',
      body: { status: 'resolved', note: 'ok' },
    });
  });

  it('offers every admin category (also empty ones) and the existing tags', async () => {
    const { editor } = setup({
      'GET /admin/categories': [
        json(200, {
          items: [
            { id: 'c1', name: 'Business', position: 0, lessonCount: 2 },
            { id: 'c2', name: 'Travel', position: 1, lessonCount: 0 },
          ],
        }),
      ],
      'GET /admin/tags': [json(200, { items: ['interview', 'jobs'] })],
    });
    await expect(editor.infoOptions!()).resolves.toEqual({
      categories: [
        { id: 'c1', name: 'Business' },
        { id: 'c2', name: 'Travel' },
      ],
      tags: ['interview', 'jobs'],
    });
  });

  it('gets the audio link from /admin/library/{videoId}/audio with the session cookie only', async () => {
    const link = { url: 'https://store.test/get/abc', expiresAt: '2026-12-19T10:30:00Z' };
    const { editor, call } = setup({ [`GET /admin/library/${VID}/audio`]: [json(200, link)] });
    await expect(editor.getAudioUrl!(VID)).resolves.toEqual(link);
    expect(call()).toMatchObject({
      url: `/api/admin/library/${VID}/audio`,
      method: 'GET',
      credentials: 'include',
      auth: null,
    });
  });

  it('keeps the problem members for editorFailure', async () => {
    const { editor } = setup({
      [`PUT /admin/library/${VID}/editor/timeline`]: [
        codedProblem(409, 'timeline_conflict', { savedAt: '2026-12-19T10:00:00Z', savedBy: 'Admin' }),
      ],
    });
    const err = await editor.saveTimeline(VID, { baseVersion: 3, sentences: [] }).catch((e: unknown) => e);
    expect(editorFailure(err)).toEqual({
      kind: 'timeline_conflict',
      savedAt: '2026-12-19T10:00:00Z',
      savedBy: 'Admin',
    });
  });
});

describe('createAdminEditorApi quiz calls (spec 007 T074)', () => {
  const Q = '0193b6a0-0000-7000-8000-000000000701';

  it('uses the admin quiz routes with the session cookie only', async () => {
    const quiz = { state: 'unavailable', questions: [] };
    const { editor, call } = setup({
      [`GET /admin/library/${VID}/editor/quiz`]: [json(200, quiz)],
      [`PUT /admin/quiz-questions/${Q}`]: [json(200, { id: Q })],
      [`DELETE /admin/quiz-questions/${Q}`]: [noContent()],
      [`POST /admin/library/${VID}/editor/quiz/recreate`]: [json(202, { jobId: REPORT })],
    });
    await expect(editor.quiz(VID)).resolves.toEqual(quiz);
    expect(call(0)).toMatchObject({
      url: `/api/admin/library/${VID}/editor/quiz`,
      method: 'GET',
      credentials: 'include',
      auth: null,
    });
    const body = { text: 'What?', options: ['a', 'b', 'c'], answerIdx: 0 };
    await editor.editQuizQuestion(Q, body);
    expect(call(1)).toMatchObject({ url: `/api/admin/quiz-questions/${Q}`, method: 'PUT', body, auth: null });
    await expect(editor.removeQuizQuestion(Q)).resolves.toBeUndefined();
    expect(call(2)).toMatchObject({ url: `/api/admin/quiz-questions/${Q}`, method: 'DELETE' });
    await expect(editor.recreateQuiz(VID)).resolves.toEqual({ jobId: REPORT });
    expect(call(3)).toMatchObject({ url: `/api/admin/library/${VID}/editor/quiz/recreate`, method: 'POST' });
  });

  it('lists quiz reports and sets a status over the admin routes', async () => {
    const { editor, call } = setup({
      'GET /admin/quiz-reports': [json(200, { items: [], page: 1, total: 0 })],
      [`PUT /admin/quiz-reports/${REPORT}/status`]: [json(200, { id: REPORT, status: 'dismissed' })],
    });
    await editor.quizReports({ status: 'open', videoId: VID });
    expect(call(0).url).toBe(`/api/admin/quiz-reports?status=open&videoId=${VID}`);
    await editor.setQuizReportStatus(REPORT, 'dismissed');
    expect(call(1)).toMatchObject({
      url: `/api/admin/quiz-reports/${REPORT}/status`,
      method: 'PUT',
      body: { status: 'dismissed' },
    });
  });
});
