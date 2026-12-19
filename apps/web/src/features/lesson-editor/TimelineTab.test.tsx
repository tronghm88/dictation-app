import { StrictMode } from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createApiClient } from '../../api';
import { AppProviders } from '../../app/AppProviders';
import { createQueryClient } from '../../app/queryClient';
import { codedProblem, json, mockBackend } from '../../test/renderApp';
import { createModeratorEditorApi } from './editorApi';
import type { EditorLesson, TimelineSaveRequest } from './editorApi';
import { TimelineTab } from './TimelineTab';

/** Fake player shared with the mocked YouTube module. */
const fakePlayer = vi.hoisted(() => ({
  calls: [] as string[],
  time: 0,
  seekTo(s: number) {
    this.calls.push(`seek ${s.toFixed(2)}`);
    this.time = s;
  },
  playVideo() {
    this.calls.push('play');
  },
  pauseVideo() {
    this.calls.push('pause');
  },
  getCurrentTime() {
    return this.time;
  },
  setPlaybackRate() {},
  getAvailablePlaybackRates() {
    return [1];
  },
  destroy() {},
}));

vi.mock('../../player/youtube', () => ({
  createYouTubePlayer: vi.fn(() => Promise.resolve(fakePlayer)),
}));

const { createYouTubePlayer } = await import('../../player/youtube');

const VID = '11111111-1111-4111-8111-111111111111';
const id = (n: number) => `22222222-2222-4222-8222-00000000000${n}`;
const w = (text: string, start: number, end: number) => ({ w: text, start, end, score: 0.9 });

const LESSON: EditorLesson = {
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
    version: 3,
    savedAt: null,
    savedBy: null,
    sentences: [
      {
        id: id(1),
        idx: 0,
        start: 1,
        end: 4,
        words: [w('Hello', 1.1, 1.5), w('there', 1.6, 2), w('friend', 2.5, 3.9)],
        translationPending: false,
        openReports: 2,
      },
      {
        id: id(2),
        idx: 1,
        start: 5,
        end: 7,
        words: [w('How', 5.1, 5.4), w('are', 5.5, 5.8), w('you', 6, 6.9)],
        translationPending: false,
        openReports: 0,
      },
      {
        id: id(3),
        idx: 2,
        start: 8,
        end: 9,
        words: [w('Fine', 8.1, 8.9)],
        translationPending: false,
        openReports: 0,
      },
    ],
  },
  config: { longSentenceS: 15, longSentenceWords: 25, silenceS: 2, gapS: 3, nudgeS: 0.1, minWordS: 0.05 },
};

const SAVE_PATH = `PUT /moderation/lessons/${VID}/timeline`;

function setup(routes: Parameters<typeof mockBackend>[0] = {}, initialSentence: number | null = null) {
  const fetch = mockBackend({ 'POST /auth/refresh': [json(200, { accessToken: 'tok' })], ...routes });
  const client = createApiClient({ fetch });
  client.setAccessToken('tok');
  const api = createModeratorEditorApi(client);
  const queryClient = createQueryClient();
  const onDirtyChange = vi.fn();
  const onSaved = vi.fn();
  const router = createMemoryRouter(
    [
      {
        path: '*',
        element: (
          <TimelineTab
            api={api}
            videoId={VID}
            lesson={LESSON}
            initialSentence={initialSentence}
            onDirtyChange={onDirtyChange}
            onSaved={onSaved}
          />
        ),
      },
    ],
    { initialEntries: ['/'] },
  );
  render(
    <StrictMode>
      <AppProviders api={client} queryClient={queryClient}>
        <RouterProvider router={router} />
      </AppProviders>
    </StrictMode>,
  );
  const saveBody = () => {
    const call = fetch.mock.calls.find(([u, init]) => init.method === 'PUT' && String(u).endsWith('/timeline'));
    return call ? (JSON.parse(String(call[1].body)) as TimelineSaveRequest) : undefined;
  };
  return { fetch, onDirtyChange, onSaved, saveBody };
}

const rows = () => within(screen.getByRole('listbox', { name: 'Danh sách câu' })).getAllByRole('option');
const panel = () => screen.getByRole('region', { name: /^Câu \d+$/ });
const saveButton = () => screen.getByRole('button', { name: 'Lưu' });

beforeEach(() => {
  fakePlayer.calls = [];
  fakePlayer.time = 0;
  vi.mocked(createYouTubePlayer).mockImplementation(() => Promise.resolve(fakePlayer));
});

describe('TimelineTab (spec 005 T059, T060)', () => {
  it('lists every sentence with its marks and fills the panel for the selected row', async () => {
    const user = userEvent.setup();
    setup();
    expect(rows()).toHaveLength(3);
    expect(rows()[0]).toHaveTextContent('Hello there friend');
    expect(rows()[0]).toHaveTextContent('2 báo cáo');
    expect(rows()[0]).toHaveAttribute('aria-selected', 'true');
    expect(within(panel()).getByRole('heading', { name: 'Câu 1' })).toBeInTheDocument();

    await user.click(rows()[1]!);
    expect(rows()[1]).toHaveAttribute('aria-selected', 'true');
    expect(within(panel()).getByRole('heading', { name: 'Câu 2' })).toBeInTheDocument();
    expect(within(panel()).getByRole('button', { name: 'Sửa từ How' })).toBeInTheDocument();
    expect(within(panel()).getByRole('textbox', { name: 'Đầu câu' })).toHaveValue('0:05,00');
  });

  it('selects the sentence of ?sentence and moves the selection with ↑/↓', async () => {
    const user = userEvent.setup();
    setup({}, 2);
    expect(within(panel()).getByRole('heading', { name: 'Câu 3' })).toBeInTheDocument();
    await user.keyboard('{ArrowUp}');
    expect(within(panel()).getByRole('heading', { name: 'Câu 2' })).toBeInTheDocument();
    await user.keyboard('{ArrowUp}{ArrowUp}{ArrowDown}');
    expect(within(panel()).getByRole('heading', { name: 'Câu 2' })).toBeInTheDocument();
  });

  it('splits a sentence by clicking the gap between two words, and undoes it', async () => {
    const user = userEvent.setup();
    const { onDirtyChange } = setup();
    await user.click(within(panel()).getByRole('button', { name: 'Tách câu tại đây: sau “there”' }));
    expect(rows()).toHaveLength(4);
    expect(rows()[0]).toHaveTextContent('Hello there');
    expect(rows()[1]).toHaveTextContent('friend');
    expect(rows()[1]).toHaveTextContent('0:02,50–0:04,00');
    expect(onDirtyChange).toHaveBeenLastCalledWith(true);

    await user.click(screen.getByRole('button', { name: 'Hoàn tác' }));
    expect(rows()).toHaveLength(3);
    expect(onDirtyChange).toHaveBeenLastCalledWith(false);
    await user.keyboard('{Control>}{Shift>}z{/Shift}{/Control}');
    expect(rows()).toHaveLength(4);
  });

  it('changes, adds, removes and moves words with the chips', async () => {
    const user = userEvent.setup();
    setup();
    const p = () => within(panel());
    // Change "there" into two words: "their" + an added word.
    await user.click(p().getByRole('button', { name: 'Sửa từ there' }));
    const input = p().getByRole('textbox', { name: 'Sửa từ' });
    await user.clear(input);
    await user.type(input, 'their really{Enter}');
    expect(rows()[0]).toHaveTextContent('Hello their really friend');

    await user.click(p().getByRole('button', { name: 'Xoá từ really' }));
    expect(rows()[0]).toHaveTextContent('Hello their friend');

    // A word of only punctuation is not accepted.
    await user.click(p().getByRole('button', { name: '+ từ' }));
    await user.type(p().getByRole('textbox', { name: 'Từ mới' }), '...{Enter}');
    expect(p().getByRole('alert')).toHaveTextContent('Từ phải có chữ hoặc số.');
    await user.keyboard('{Escape}');

    // Move the last word to the next sentence.
    await user.click(p().getByRole('button', { name: 'Chuyển từ cuối xuống câu sau' }));
    expect(rows()[0]).toHaveTextContent('Hello their');
    expect(rows()[1]).toHaveTextContent('friend How are you');
    expect(p().getByRole('button', { name: 'Chuyển từ đầu lên câu trước' })).toBeDisabled();
  });

  it('deletes and merges sentences', async () => {
    const user = userEvent.setup();
    setup();
    await user.click(within(panel()).getByRole('button', { name: 'Gộp với câu sau' }));
    expect(rows()).toHaveLength(2);
    expect(rows()[0]).toHaveTextContent('Hello there friend How are you');
    await user.click(within(panel()).getByRole('button', { name: 'Xoá câu' }));
    expect(rows()).toHaveLength(1);
    expect(rows()[0]).toHaveTextContent('Fine');
  });

  it('refuses to save while a sentence has a problem and points to it', async () => {
    const user = userEvent.setup();
    const { fetch } = setup();
    await user.click(rows()[1]!);
    const start = within(panel()).getByRole('textbox', { name: 'Đầu câu' });
    await user.clear(start);
    await user.type(start, '3{Enter}');
    expect(rows()[1]).toHaveTextContent('Chồng lên câu khác');

    await user.click(saveButton());
    const alert = screen.getByText('Chưa lưu được: 1 câu cần sửa.').closest('[role="alert"]') as HTMLElement;
    expect(alert).toBeInTheDocument();
    await user.click(within(alert).getByRole('button', { name: 'Câu 2: Chồng lên câu khác' }));
    expect(fetch.mock.calls.some(([, init]) => init.method === 'PUT')).toBe(false);

    // Fixed with the nudge: the list goes away.
    await user.clear(start);
    await user.type(start, '4{Enter}');
    expect(screen.queryByText(/Chưa lưu được/)).not.toBeInTheDocument();
  });

  it('saves the draft, shows the saved note and waits for the translations', async () => {
    const user = userEvent.setup();
    const saved = {
      version: 4,
      summary: { unchanged: 2, changed: 1, added: 0, retired: 1 },
      sentences: [
        { ...LESSON.timeline.sentences[0]!, id: id(4), end: 3.9, translationPending: true, openReports: 0 },
        ...LESSON.timeline.sentences.slice(1),
      ],
    };
    const { saveBody, onSaved } = setup({ [SAVE_PATH]: [json(200, saved)] });
    await user.click(within(panel()).getByRole('button', { name: 'Lùi cuối câu 0,1 giây' }));
    await user.click(saveButton());
    expect(await screen.findByText('Đã lưu. Học viên sẽ thấy câu mới khi mở lại bài.')).toBeInTheDocument();
    expect(screen.getByText('Đang tạo bản dịch…')).toBeInTheDocument();
    expect(saveBody()).toMatchObject({ baseVersion: 3 });
    expect(saveBody()!.sentences[0]).toMatchObject({ id: id(1), start: 1, end: 3.9 });
    expect(saveBody()!.sentences).toHaveLength(3);
    expect(onSaved).toHaveBeenCalledWith(saved);
    expect(saveButton()).toBeDisabled();
  });

  it('keeps the draft and names the other editor on a conflict', async () => {
    const user = userEvent.setup();
    setup({
      [SAVE_PATH]: [codedProblem(409, 'timeline_conflict', { savedAt: '2026-12-19T08:30:00Z', savedBy: 'Minh' })],
    });
    await user.click(within(panel()).getByRole('button', { name: 'Xoá câu' }));
    await user.click(saveButton());
    expect(await screen.findByText(/Bài này vừa được Minh sửa lúc .+\. Thay đổi của bạn vẫn còn ở đây/)).toBeInTheDocument();
    expect(rows()).toHaveLength(2);
    expect(saveButton()).toBeEnabled();
  });

  it('says the lesson no longer exists when the save answers 404', async () => {
    const user = userEvent.setup();
    setup({ [SAVE_PATH]: [codedProblem(404, 'not_found')] });
    await user.click(within(panel()).getByRole('button', { name: 'Xoá câu' }));
    await user.click(saveButton());
    expect(await screen.findByText('Bài học này không còn tồn tại.')).toBeInTheDocument();
    expect(rows()).toHaveLength(2);
  });

  it('shows the api problems of a 422 answer', async () => {
    const user = userEvent.setup();
    setup({
      [SAVE_PATH]: [
        codedProblem(422, 'invalid_timeline', {
          problems: [{ index: 0, code: 'outside_media', detail: 'outside' }],
        }),
      ],
    });
    await user.click(within(panel()).getByRole('button', { name: 'Xoá câu' }));
    await user.click(saveButton());
    expect(await screen.findByRole('button', { name: 'Câu 1: Ngoài độ dài bài' })).toBeInTheDocument();
  });

  it('plays the selected sentence with the learner padding, and nudges with the keyboard', async () => {
    const user = userEvent.setup();
    setup();
    const play = within(panel()).getByRole('button', { name: 'Nghe' });
    await waitFor(() => expect(play).toBeEnabled());
    await user.click(play);
    // 1 s start − 0.2 s padding, not reaching back past 0.
    expect(fakePlayer.calls).toContain('seek 0.80');

    fireEvent.keyDown(document.body, { key: ']' });
    expect(within(panel()).getByRole('textbox', { name: 'Đầu câu' })).toHaveValue('0:01,10');
    fireEvent.keyDown(document.body, { key: '}' });
    expect(within(panel()).getByRole('textbox', { name: 'Cuối câu' })).toHaveValue('0:04,10');

    // "S" splits at the word gap nearest to the play position.
    fakePlayer.time = 2.2;
    fireEvent.keyDown(document.body, { key: 's' });
    expect(rows()).toHaveLength(4);
    expect(rows()[0]).toHaveTextContent('Hello there');
  });

  it('shows the timeline and the learner page player error when the video cannot play', async () => {
    vi.mocked(createYouTubePlayer).mockImplementation(() => Promise.reject(new Error('gone')));
    setup();
    expect(
      await screen.findByText(
        'Không phát được video này. Video có thể đã bị xoá, để riêng tư hoặc không cho phép nhúng.',
      ),
    ).toBeInTheDocument();
    expect(rows()).toHaveLength(3);
    expect(within(panel()).getByRole('button', { name: 'Nghe' })).toBeDisabled();
    await act(async () => {});
  });

  it('shows only rows that need a look with the filter', async () => {
    const user = userEvent.setup();
    setup();
    await user.click(rows()[2]!);
    await user.click(screen.getByRole('checkbox', { name: 'Chỉ hiện câu cần xem' }));
    // Row 1 has reports, row 3 stays because it is selected; row 2 has no mark.
    expect(rows().map((r) => r.textContent?.slice(0, 1))).toEqual(['1', '3']);
  });
});
