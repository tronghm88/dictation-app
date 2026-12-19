// Spec 005 US3 (T071): the "Thông tin bài học" section of the lesson editor.
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../api';
import type { Problem } from '../../api';
import type { EditorApi, EditorLesson, EditorVideo, InfoOptions, InfoSaveRequest } from './editorApi';
import { InfoTab } from './InfoTab';

const VID = '11111111-1111-4111-8111-111111111111';
const TRAVEL = { id: '22222222-2222-4222-8222-222222222222', name: 'Travel' };
const WORK = { id: '33333333-3333-4333-8333-333333333333', name: 'Work' };

const VIDEO: EditorVideo = {
  id: VID,
  source: 'youtube',
  youtubeId: 'abc',
  durationS: 60,
  title: 'Ted Talk',
  cefrLevel: 'B1',
  categoryId: TRAVEL.id,
  tags: ['habits'],
  levelEstimate: { level: 'B2', reasons: ['Fast speech', 'Many idioms'] },
  infoUpdatedAt: '2026-12-19T08:00:00Z',
};

const LESSON: EditorLesson = {
  video: VIDEO,
  timeline: { version: 3, savedAt: null, savedBy: null, sentences: [] },
  config: { longSentenceS: 15, longSentenceWords: 25, silenceS: 2, gapS: 3, nudgeS: 0.1, minWordS: 0.05 },
};

const OPTIONS: InfoOptions = { categories: [TRAVEL, WORK], tags: ['habits', 'health', 'history'] };

const problemError = (status: number, code: string, extra: Record<string, unknown> = {}) =>
  new ApiError(status, { type: `urn:dictation:problem:${code}`, title: code, status, code, ...extra } as Problem);

function fakeApi(over: Partial<EditorApi> = {}) {
  const saveInfo = vi.fn((_id: string, body: InfoSaveRequest) =>
    Promise.resolve({ ...VIDEO, ...body, infoUpdatedAt: '2026-12-19T09:00:00Z' }),
  );
  const timeline = vi.fn();
  const api: EditorApi = {
    kind: 'moderator',
    load: vi.fn(),
    saveInfo,
    saveTimeline: timeline,
    history: vi.fn(),
    reports: vi.fn(),
    reportCount: vi.fn(),
    setReportStatus: vi.fn(),
    infoOptions: () => Promise.resolve(OPTIONS),
    ...over,
  };
  return { api, saveInfo, timeline };
}

function setup(over: Partial<EditorApi> = {}, lesson: EditorLesson = LESSON) {
  const fake = fakeApi(over);
  const onDirtyChange = vi.fn();
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const utils = render(
    <QueryClientProvider client={queryClient}>
      <InfoTab api={fake.api} videoId={VID} lesson={lesson} onDirtyChange={onDirtyChange} />
    </QueryClientProvider>,
  );
  return { ...utils, ...fake, onDirtyChange, user: userEvent.setup() };
}

const title = () => screen.getByRole('textbox', { name: 'Tiêu đề' });
const level = () => screen.getByRole('combobox', { name: 'Trình độ (CEFR)' });
const category = () => screen.getByRole('combobox', { name: 'Chủ đề' });
const save = () => screen.getByRole('button', { name: 'Lưu' });
const discard = () => screen.getByRole('button', { name: 'Bỏ thay đổi' });

describe('InfoTab (spec 005 US3, T071)', () => {
  it('shows the title, level with the AI estimate and its reasons, category and tags', async () => {
    setup();
    expect(title()).toHaveValue('Ted Talk');
    expect(level()).toHaveValue('B1');
    expect(screen.getByText('AI ước lượng: B2')).toBeInTheDocument();
    const reasons = screen.getByRole('list', { name: 'Lý do' });
    expect(within(reasons).getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      'Fast speech',
      'Many idioms',
    ]);
    await within(category()).findByRole('option', { name: 'Work' });
    expect(category()).toHaveValue(TRAVEL.id);
    expect(within(category()).getAllByRole('option').map((o) => o.textContent)).toEqual([
      'Chưa phân loại',
      'Travel',
      'Work',
    ]);
    const tags = screen.getByRole('list', { name: 'Thẻ của bài' });
    expect(within(tags).getAllByRole('listitem').map((li) => li.textContent?.replace('×', '').trim())).toEqual([
      'habits',
    ]);
    // Nothing changed yet: Save and Discard are off.
    expect(save()).toBeDisabled();
    expect(discard()).toBeDisabled();
  });

  it('uses the AI level with one click', async () => {
    const { user, onDirtyChange } = setup();
    await user.click(screen.getByRole('button', { name: 'Dùng trình độ này' }));
    expect(level()).toHaveValue('B2');
    expect(onDirtyChange).toHaveBeenLastCalledWith(true);
  });

  it('saves only the info, with the loaded infoUpdatedAt, and is clean again', async () => {
    const { user, saveInfo, timeline, onDirtyChange } = setup();
    await within(category()).findByRole('option', { name: 'Work' });
    await user.clear(title());
    await user.type(title(), '  Ted Talk – Habits ');
    await user.selectOptions(level(), 'B2');
    await user.selectOptions(category(), WORK.id);
    await user.type(screen.getByRole('combobox', { name: /^Thẻ/ }), ' Daily  Life {Enter}');
    expect(onDirtyChange).toHaveBeenLastCalledWith(true);
    await user.click(save());
    await waitFor(() => expect(saveInfo).toHaveBeenCalledTimes(1));
    expect(saveInfo).toHaveBeenCalledWith(VID, {
      baseUpdatedAt: '2026-12-19T08:00:00Z',
      title: 'Ted Talk – Habits',
      cefrLevel: 'B2',
      categoryId: WORK.id,
      tags: ['habits', 'daily life'],
    });
    expect(timeline).not.toHaveBeenCalled();
    expect(await screen.findByText('Đã lưu.')).toBeInTheDocument();
    expect(onDirtyChange).toHaveBeenLastCalledWith(false);
    expect(save()).toBeDisabled();

    // The next save sends the new infoUpdatedAt.
    await user.selectOptions(level(), 'C1');
    await user.click(save());
    await waitFor(() => expect(saveInfo).toHaveBeenCalledTimes(2));
    expect(saveInfo.mock.calls[1]![1]).toMatchObject({ baseUpdatedAt: '2026-12-19T09:00:00Z', cefrLevel: 'C1' });
  });

  it('refuses an empty title or one longer than 200 characters without calling the api', async () => {
    const { user, saveInfo } = setup();
    await user.clear(title());
    await user.type(title(), '   ');
    await user.click(save());
    expect(screen.getByRole('alert')).toHaveTextContent('Tiêu đề phải có từ 1 đến 200 ký tự.');
    expect(title()).toHaveAttribute('aria-invalid', 'true');

    await user.clear(title());
    await user.click(title());
    await user.paste('x'.repeat(201));
    await user.click(save());
    expect(screen.getByRole('alert')).toHaveTextContent('Tiêu đề phải có từ 1 đến 200 ký tự.');
    expect(saveInfo).not.toHaveBeenCalled();

    await user.clear(title());
    await user.paste('x'.repeat(200));
    await user.click(save());
    await waitFor(() => expect(saveInfo).toHaveBeenCalledTimes(1));
  });

  it('discards the changes', async () => {
    const { user, onDirtyChange } = setup();
    await user.clear(title());
    await user.type(title(), 'Other');
    await user.click(screen.getByRole('button', { name: 'Bỏ thẻ habits' }));
    await user.click(discard());
    expect(title()).toHaveValue('Ted Talk');
    expect(screen.getByRole('list', { name: 'Thẻ của bài' })).toHaveTextContent('habits');
    expect(onDirtyChange).toHaveBeenLastCalledWith(false);
  });

  it('keeps the changes and explains an info_conflict', async () => {
    const { user } = setup({ saveInfo: vi.fn(() => Promise.reject(problemError(409, 'info_conflict', { savedAt: '2026-12-19T08:30:00Z' }))) });
    await user.clear(title());
    await user.type(title(), 'Mine');
    await user.click(save());
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(/^Bài này vừa được sửa lúc .+\. Thay đổi của bạn vẫn còn ở đây; hãy tải lại và làm lại\.$/);
    expect(title()).toHaveValue('Mine');
    expect(save()).toBeEnabled();
  });

  it('says when the role is gone or the lesson was removed', async () => {
    const { user } = setup({ saveInfo: vi.fn(() => Promise.reject(problemError(403, 'not_moderator'))) });
    await user.selectOptions(level(), 'A2');
    await user.click(save());
    expect(await screen.findByRole('alert')).toHaveTextContent('Bạn không còn quyền sửa bài học.');
  });

  it('limits tags to 10 and 40 characters, and ignores duplicates', async () => {
    const many = { ...LESSON, video: { ...VIDEO, tags: Array.from({ length: 10 }, (_, i) => `t${i}`) } };
    const { user } = setup({}, many);
    const input = screen.getByRole('combobox', { name: /^Thẻ/ });
    await user.type(input, 'new{Enter}');
    expect(screen.getByRole('alert')).toHaveTextContent('Mỗi bài có tối đa 10 thẻ.');
    await user.clear(input);
    await user.type(input, 'T1{Enter}');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(within(screen.getByRole('list', { name: 'Thẻ của bài' })).getAllByRole('listitem')).toHaveLength(10);
    await user.click(screen.getByRole('button', { name: 'Bỏ thẻ t0' }));
    await user.type(input, 'y'.repeat(41) + '{Enter}');
    expect(screen.getByRole('alert')).toHaveTextContent('Mỗi thẻ tối đa 40 ký tự.');
  });

  it('works without info options: only the lesson category is offered', () => {
    setup({ infoOptions: undefined });
    expect(within(category()).getAllByRole('option').map((o) => o.textContent)).toEqual(['Chưa phân loại', '…']);
    expect(category()).toHaveValue(TRAVEL.id);
  });
});
