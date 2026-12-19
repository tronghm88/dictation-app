import { describe, expect, it } from 'vitest';
import { createApiClient } from '../../api';
import { codedProblem, json, mockBackend, problem } from '../../test/renderApp';
import { createModeratorEditorApi, editorFailure } from './editorApi';

const VID = '11111111-1111-4111-8111-111111111111';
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
  timeline: { version: 3, savedAt: null, savedBy: null, sentences: [] },
  config: { longSentenceS: 15, longSentenceWords: 25, silenceS: 2, gapS: 3, nudgeS: 0.1, minWordS: 0.05 },
};

function setup(routes: Parameters<typeof mockBackend>[0]) {
  const fetch = mockBackend(routes);
  const api = createApiClient({ fetch });
  api.setAccessToken('tok');
  const call = (i = 0) => {
    const [url, init] = fetch.mock.calls[i]!;
    return {
      url: String(url),
      method: init.method,
      body: init.body ? (JSON.parse(String(init.body)) as unknown) : undefined,
      auth: new Headers(init.headers).get('authorization'),
    };
  };
  return { editor: createModeratorEditorApi(api), call };
}

describe('createModeratorEditorApi (spec 005 T053)', () => {
  it('loads the lesson from /moderation/lessons/{videoId} with the learner token', async () => {
    const { editor, call } = setup({ [`GET /moderation/lessons/${VID}`]: [json(200, LESSON)] });
    expect(editor.kind).toBe('moderator');
    expect(editor.restore).toBeUndefined();
    await expect(editor.load(VID)).resolves.toEqual(LESSON);
    expect(call()).toMatchObject({ url: `/api/moderation/lessons/${VID}`, method: 'GET', auth: 'Bearer tok' });
  });

  it('saves the timeline and the info with PUT', async () => {
    const { editor, call } = setup({
      [`PUT /moderation/lessons/${VID}/timeline`]: [
        json(200, { version: 4, summary: { unchanged: 0, changed: 0, added: 1, retired: 0 }, sentences: [] }),
      ],
      [`PUT /moderation/lessons/${VID}/info`]: [json(200, LESSON.video)],
    });
    const body = { baseVersion: 3, sentences: [{ start: 1, end: 2, words: [{ w: 'Hi', start: 1, end: 2, score: null }] }] };
    await expect(editor.saveTimeline(VID, body)).resolves.toMatchObject({ version: 4 });
    expect(call(0)).toMatchObject({ url: `/api/moderation/lessons/${VID}/timeline`, method: 'PUT', body });
    const info = { baseUpdatedAt: null, title: 'New', cefrLevel: 'B1' as const, categoryId: null, tags: ['a'] };
    await editor.saveInfo(VID, info);
    expect(call(1)).toMatchObject({ url: `/api/moderation/lessons/${VID}/info`, method: 'PUT', body: info });
  });

  it('reads the history', async () => {
    const { editor, call } = setup({ [`GET /moderation/lessons/${VID}/history`]: [json(200, { versions: [] })] });
    await expect(editor.history(VID)).resolves.toEqual({ versions: [] });
    expect(call().url).toBe(`/api/moderation/lessons/${VID}/history`);
  });

  it('lists reports with the filters, counts them and sets a status', async () => {
    const { editor, call } = setup({
      'GET /moderation/reports': [json(200, { items: [], page: 2, total: 0 })],
      'GET /moderation/reports/count': [json(200, { open: 3, byVideo: { [VID]: 3 } })],
      'PUT /moderation/reports/r-1/status': [json(200, { id: 'r-1', status: 'resolved' })],
    });
    await editor.reports({ status: 'resolved', videoId: VID, page: 2 });
    expect(call(0).url).toBe(`/api/moderation/reports?status=resolved&videoId=${VID}&page=2`);
    await editor.reports();
    expect(call(1).url).toBe('/api/moderation/reports');
    await expect(editor.reportCount()).resolves.toEqual({ open: 3, byVideo: { [VID]: 3 } });
    await editor.setReportStatus('r-1', { status: 'resolved', note: 'fixed' });
    expect(call(3)).toMatchObject({
      url: '/api/moderation/reports/r-1/status',
      method: 'PUT',
      body: { status: 'resolved', note: 'fixed' },
    });
  });
});

describe('editorFailure', () => {
  const fail = async (res: Response) => {
    const { editor } = setup({ [`GET /moderation/lessons/${VID}`]: [res] });
    return editor.load(VID).then(
      () => {
        throw new Error('expected a failure');
      },
      (e: unknown) => editorFailure(e),
    );
  };

  it('reads conflicts, invalid timelines, a lost role and a removed lesson', async () => {
    expect(
      await fail(codedProblem(409, 'timeline_conflict', { savedAt: '2026-12-19T10:00:00Z', savedBy: 'Minh' })),
    ).toEqual({ kind: 'timeline_conflict', savedAt: '2026-12-19T10:00:00Z', savedBy: 'Minh' });
    expect(await fail(codedProblem(409, 'info_conflict', { savedAt: '2026-12-19T10:00:00Z' }))).toEqual({
      kind: 'info_conflict',
      savedAt: '2026-12-19T10:00:00Z',
    });
    const problems = [{ index: 1, code: 'overlap', detail: 'x' }];
    expect(await fail(codedProblem(422, 'invalid_timeline', { problems }))).toEqual({
      kind: 'invalid_timeline',
      problems,
    });
    expect(await fail(codedProblem(403, 'not_moderator'))).toEqual({ kind: 'not_moderator' });
    expect(await fail(codedProblem(404, 'not_found'))).toEqual({ kind: 'not_found' });
    expect(await fail(problem(404, 'Not Found'))).toEqual({ kind: 'not_found' });
    expect(await fail(codedProblem(413, 'payload_too_large'))).toEqual({
      kind: 'other',
      code: 'payload_too_large',
      status: 413,
    });
  });
});

describe('createModeratorEditorApi info options (spec 005 T071)', () => {
  it('offers the categories and tags of the library filters', async () => {
    const cat = { id: '22222222-2222-4222-8222-222222222222', name: 'Travel' };
    const { editor, call } = setup({
      'GET /library/filters': [json(200, { categories: [cat], levels: ['B1'], tags: ['airport'] })],
    });
    await expect(editor.infoOptions?.()).resolves.toEqual({ categories: [cat], tags: ['airport'] });
    expect(call()).toMatchObject({ url: '/api/library/filters', method: 'GET', auth: 'Bearer tok' });
  });
});
