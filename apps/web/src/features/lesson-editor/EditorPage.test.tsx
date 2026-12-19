import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { installMatchMedia } from '../../test/matchMedia';
import { codedProblem, json, mockBackend, renderApp } from '../../test/renderApp';
import { editorSearch, resolveEditorTarget } from './EditorPage';

vi.mock('../../player/youtube', () => ({
  createYouTubePlayer: vi.fn(() => new Promise(() => {})),
}));

const VID = '11111111-1111-4111-8111-111111111111';
const LESSON = {
  video: {
    id: VID,
    source: 'youtube',
    youtubeId: 'abcdefghijk',
    durationS: 60,
    title: 'Small talk',
    cefrLevel: null,
    categoryId: null,
    tags: [],
    levelEstimate: null,
    infoUpdatedAt: null,
  },
  timeline: {
    version: 1,
    savedAt: null,
    savedBy: null,
    sentences: [
      {
        id: '22222222-2222-4222-8222-000000000001',
        idx: 0,
        start: 1,
        end: 3,
        words: [
          { w: 'Hello', start: 1.1, end: 1.5, score: 0.9 },
          { w: 'there', start: 1.6, end: 2.9, score: 0.9 },
        ],
        translationPending: false,
        openReports: 0,
      },
      {
        id: '22222222-2222-4222-8222-000000000002',
        idx: 1,
        start: 4,
        end: 5,
        words: [{ w: 'Bye', start: 4.1, end: 4.9, score: 0.9 }],
        translationPending: false,
        openReports: 0,
      },
    ],
  },
  config: { longSentenceS: 15, longSentenceWords: 25, silenceS: 2, gapS: 3, nudgeS: 0.1, minWordS: 0.05 },
};

const backend = (lesson: Response[] = [json(200, LESSON)]) =>
  mockBackend({
    'POST /auth/refresh': [json(200, { accessToken: 'tok' })],
    'GET /me/role': [json(200, { isModerator: true })],
    'GET /library/categories': [json(200, { items: [] })],
    'GET /library/filters': [json(200, { tags: [], levels: [] })],
    [`GET /moderation/lessons/${VID}`]: lesson,
  });

afterEach(() => installMatchMedia.restore());

describe('EditorPage (spec 005 T054)', () => {
  it('opens the Timeline tab by default with the lesson title and the sentence from ?sentence', async () => {
    renderApp(`/videos/${VID}/edit${editorSearch('timeline', 2)}`, backend());
    expect(await screen.findByRole('heading', { level: 1, name: 'Small talk' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Timeline' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tab', { name: 'Thông tin bài học' })).toHaveAttribute('aria-selected', 'false');
    expect(screen.getByRole('region', { name: 'Câu 2' })).toBeInTheDocument();
  });

  it('asks before switching tabs with unsaved changes', async () => {
    const user = userEvent.setup();
    renderApp(`/videos/${VID}/edit`, backend());
    const panel = await screen.findByRole('region', { name: 'Câu 1' });
    await user.click(within(panel).getByRole('button', { name: 'Xoá câu' }));
    await user.click(screen.getByRole('tab', { name: 'Thông tin bài học' }));

    const dialog = screen.getByRole('dialog', { name: 'Bạn có thay đổi chưa lưu.' });
    await user.click(within(dialog).getByRole('button', { name: 'Ở lại' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Timeline' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getAllByRole('option')).toHaveLength(1);

    await user.click(screen.getByRole('tab', { name: 'Thông tin bài học' }));
    await user.click(
      within(screen.getByRole('dialog', { name: 'Bạn có thay đổi chưa lưu.' })).getByRole('button', {
        name: 'Bỏ thay đổi',
      }),
    );
    await waitFor(() =>
      expect(screen.getByRole('tab', { name: 'Thông tin bài học' })).toHaveAttribute('aria-selected', 'true'),
    );
    await user.click(screen.getByRole('tab', { name: 'Timeline' }));
    // The discarded draft is gone: both sentences are back.
    expect(await screen.findAllByRole('option')).toHaveLength(2);
  });

  it('asks before leaving the page with unsaved changes', async () => {
    const user = userEvent.setup();
    const { router } = renderApp(`/videos/${VID}/edit`, backend());
    const panel = await screen.findByRole('region', { name: 'Câu 1' });
    await user.click(within(panel).getByRole('button', { name: 'Xoá câu' }));
    await user.click(screen.getByRole('link', { name: '← Về bài học' }));
    const dialog = await screen.findByRole('dialog', { name: 'Bạn có thay đổi chưa lưu.' });
    expect(within(dialog).getByRole('button', { name: 'Lưu' })).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Ở lại' }));
    expect(router.state.location.pathname).toBe(`/videos/${VID}/edit`);
  });

  it('says the lesson no longer exists on 404', async () => {
    renderApp(`/videos/${VID}/edit`, backend([codedProblem(404, 'not_found')]));
    expect(await screen.findByText('Bài học này không còn tồn tại.')).toBeInTheDocument();
  });

  it('says the role is gone on 403 not_moderator', async () => {
    renderApp(`/videos/${VID}/edit`, backend([codedProblem(403, 'not_moderator')]));
    expect(await screen.findByText('Bạn không còn quyền sửa bài học.')).toBeInTheDocument();
  });

  it('asks for a larger screen on a phone', async () => {
    installMatchMedia({ width: 390, finePointer: false });
    renderApp(`/videos/${VID}/edit`, backend());
    expect(
      await screen.findByRole('heading', { name: 'Trình sửa bài học cần màn hình lớn hơn. Hãy dùng máy tính.' }),
    ).toBeInTheDocument();
  });
});

describe('EditorPage link target (spec 005 FR-035, T076)', () => {
  it('builds ?sentence, ?segment and ?at links', () => {
    expect(editorSearch('timeline', 3)).toBe('?section=timeline&sentence=3');
    expect(editorSearch('timeline', { segment: 'abc' })).toBe('?section=timeline&segment=abc');
    expect(editorSearch('timeline', { at: 12.5 })).toBe('?section=timeline&at=12.5');
    expect(editorSearch('info')).toBe('?section=info');
  });

  it('selects the sentence with the id from ?segment', async () => {
    renderApp(
      `/videos/${VID}/edit${editorSearch('timeline', { segment: '22222222-2222-4222-8222-000000000002' })}`,
      backend(),
    );
    expect(await screen.findByRole('region', { name: 'Câu 2' })).toBeInTheDocument();
  });

  it('falls back to ?at when the ?segment sentence is gone', () => {
    const sentences = LESSON.timeline.sentences;
    expect(resolveEditorTarget(new URLSearchParams('segment=gone&at=4.2'), sentences)).toBe(1);
    expect(resolveEditorTarget(new URLSearchParams('segment=gone'), sentences)).toBeNull();
    expect(resolveEditorTarget(new URLSearchParams('sentence=9'), sentences)).toBe(1);
  });

  it('selects the sentence that covers the time', async () => {
    renderApp(`/videos/${VID}/edit${editorSearch('timeline', { at: 4.5 })}`, backend());
    expect(await screen.findByRole('region', { name: 'Câu 2' })).toBeInTheDocument();
  });

  it('selects the next sentence when the time falls in a gap (a deleted stretch)', async () => {
    renderApp(`/videos/${VID}/edit${editorSearch('timeline', { at: 3.5 })}`, backend());
    expect(await screen.findByRole('region', { name: 'Câu 2' })).toBeInTheDocument();
  });
});
