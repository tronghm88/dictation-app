import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import type { Video } from '../../api';
import { installFakeXhr } from '../../test/fakeXhr';
import { codedProblem, json, mockBackend, noContent, renderApp } from '../../test/renderApp';

// Learners' own lesson categories on "File của tôi" (fast 20261226-062710).

const WORK = { id: 'cccccccc-0000-0000-0000-000000000001', name: 'Work' };
const TRAVEL = { id: 'cccccccc-0000-0000-0000-000000000002', name: 'Travel' };

const video = (over: Partial<Video>): Video => ({
  id: '00000000-0000-0000-0000-000000000000',
  youtubeId: 'dQw4w9WgXcQ',
  title: 'A talk',
  durationS: 605,
  status: 'ready' as const,
  lastError: null,
  createdAt: '2026-12-01T08:00:00Z',
  origin: 'mine',
  myCategoryId: null,
  ...over,
});

const atWork = video({ id: 'aaaaaaaa-0000-0000-0000-000000000001', title: 'Meeting talk', myCategoryId: WORK.id });
const loose = video({ id: 'aaaaaaaa-0000-0000-0000-000000000002', title: 'Loose talk' });

const signedIn = { 'POST /auth/refresh': [json(200, { accessToken: 'tok' })] };
const categories = (...list: Array<typeof WORK>) => json(200, { categories: list });

type Fetch = ReturnType<typeof mockBackend>;
const callsOf = (fetch: Fetch, method: string, path: string) =>
  fetch.mock.calls.filter(([u, init]) => u === `/api${path}` && init.method === method);
const bodyOf = (fetch: Fetch, method: string, path: string) =>
  JSON.parse(String(callsOf(fetch, method, path)[0]?.[1].body)) as unknown;

const filters = () => screen.findByRole('group', { name: 'Lọc theo chủ đề' });
const lessons = () => within(screen.getByRole('list', { name: 'Bài học' })).getAllByRole('listitem');
const titles = () => lessons().map((li) => within(li).getByText(/talk$/).textContent);

describe('own categories on "File của tôi"', () => {
  it('has no filter and no choice on the lessons without a category, only the manage action', async () => {
    const fetch = mockBackend({ ...signedIn, 'GET /videos': [json(200, [loose])], 'GET /me/categories': [categories()] });
    renderApp('/videos', fetch);

    expect(await screen.findByRole('button', { name: 'Quản lý chủ đề' })).toBeInTheDocument();
    await screen.findByText('Loose talk');
    expect(screen.queryByRole('group', { name: 'Lọc theo chủ đề' })).not.toBeInTheDocument();
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
  });

  it('filters by category, with counts, an empty text and the choice kept in the address', async () => {
    const fetch = mockBackend({
      ...signedIn,
      'GET /videos': [json(200, [atWork, loose])],
      'GET /me/categories': [categories(WORK, TRAVEL)],
    });
    const { router } = renderApp('/videos', fetch);
    const user = userEvent.setup();
    const bar = await filters();

    expect(within(bar).getAllByRole('button').map((b) => b.textContent)).toEqual([
      'Tất cả (2)',
      'Work (1)',
      'Travel (0)',
      'Chưa phân loại (1)',
    ]);
    await user.click(within(bar).getByRole('button', { name: 'Work (1)' }));
    expect(titles()).toEqual(['Meeting talk']);
    expect(router.state.location.search).toBe(`?category=${WORK.id}`);
    expect(within(bar).getByRole('button', { name: 'Work (1)' })).toHaveAttribute('aria-pressed', 'true');

    await user.click(within(bar).getByRole('button', { name: 'Chưa phân loại (1)' }));
    expect(titles()).toEqual(['Loose talk']);

    await user.click(within(bar).getByRole('button', { name: 'Travel (0)' }));
    expect(screen.getByText('Chủ đề này chưa có bài nào.')).toBeInTheDocument();
  });

  it('opens on the category of the address, and a lesson link returns there', async () => {
    const fetch = mockBackend({
      ...signedIn,
      'GET /videos': [json(200, [atWork, loose])],
      'GET /me/categories': [categories(WORK)],
    });
    const { router } = renderApp(`/videos?category=${WORK.id}`, fetch);
    const user = userEvent.setup();
    await filters();

    expect(titles()).toEqual(['Meeting talk']);
    await user.click(screen.getByRole('link', { name: 'Meeting talk' }));
    await waitFor(() => expect(router.state.location.pathname).toBe(`/videos/${atWork.id}`));
    expect(router.state.location.state).toEqual({ from: `/videos?category=${WORK.id}` });
  });

  it('moves a lesson to another category', async () => {
    const fetch = mockBackend({
      ...signedIn,
      'GET /videos': [json(200, [loose]), json(200, [{ ...loose, myCategoryId: TRAVEL.id }])],
      'GET /me/categories': [categories(WORK, TRAVEL)],
      [`PUT /videos/${loose.id}/category`]: [noContent()],
    });
    renderApp('/videos', fetch);
    const user = userEvent.setup();
    await filters();

    const choice = screen.getByRole('combobox', { name: 'Chủ đề của bài: Loose talk' });
    expect(choice).toHaveValue('');
    await user.selectOptions(choice, TRAVEL.id);

    await waitFor(() => expect(callsOf(fetch, 'PUT', `/videos/${loose.id}/category`)).toHaveLength(1));
    expect(bodyOf(fetch, 'PUT', `/videos/${loose.id}/category`)).toEqual({ categoryId: TRAVEL.id });
    expect(await screen.findByRole('button', { name: 'Travel (1)' })).toBeInTheDocument();
  });

  it('adds, renames and deletes a category, and shows why a name is refused', async () => {
    const fetch = mockBackend({
      ...signedIn,
      'GET /videos': [json(200, [atWork])],
      'GET /me/categories': [categories(WORK)],
      'POST /me/categories': [codedProblem(409, 'category_exists'), json(201, TRAVEL)],
      [`PATCH /me/categories/${WORK.id}`]: [json(200, { ...WORK, name: 'Job' })],
      [`DELETE /me/categories/${WORK.id}`]: [noContent()],
    });
    renderApp('/videos', fetch);
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: 'Quản lý chủ đề' }));
    const dialog = screen.getByRole('dialog', { name: 'Chủ đề của tôi' });

    const name = within(dialog).getByLabelText('Tên chủ đề mới');
    await user.type(name, ' work ');
    await user.click(within(dialog).getByRole('button', { name: 'Thêm chủ đề' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Bạn đã có chủ đề tên này.');

    await user.clear(name);
    await user.type(name, 'Travel');
    await user.click(within(dialog).getByRole('button', { name: 'Thêm chủ đề' }));
    await waitFor(() => expect(name).toHaveValue(''));

    await user.click(within(dialog).getByRole('button', { name: 'Đổi tên: Work' }));
    const newName = within(dialog).getByLabelText('Tên mới của Work');
    await user.clear(newName);
    await user.type(newName, 'Job');
    await user.click(within(dialog).getByRole('button', { name: 'Lưu' }));
    await waitFor(() => expect(callsOf(fetch, 'PATCH', `/me/categories/${WORK.id}`)).toHaveLength(1));
    expect(bodyOf(fetch, 'PATCH', `/me/categories/${WORK.id}`)).toEqual({ name: 'Job' });

    await user.click(await within(dialog).findByRole('button', { name: 'Xóa: Work' }));
    expect(within(dialog).getByText(/Các bài trong chủ đề vẫn được giữ lại/)).toBeInTheDocument();
    expect(callsOf(fetch, 'DELETE', `/me/categories/${WORK.id}`)).toHaveLength(0);
    await user.click(within(dialog).getByRole('button', { name: 'Xóa chủ đề' }));
    await waitFor(() => expect(callsOf(fetch, 'DELETE', `/me/categories/${WORK.id}`)).toHaveLength(1));
  });
});

describe('choosing a category when adding a lesson', () => {
  const created = video({
    id: 'bbbbbbbb-0000-0000-0000-000000000001',
    title: 'New talk',
    status: 'queued',
  });

  async function openAdd(fetch: Fetch, path = '/videos') {
    renderApp(path, fetch);
    const user = userEvent.setup();
    await filters();
    await user.click(screen.getByRole('button', { name: 'Thêm bài học' }));
    return { user, dialog: screen.getByRole('dialog', { name: 'Thêm bài học' }) };
  }

  it('starts on the shown category and puts the new YouTube lesson into the chosen one', async () => {
    const fetch = mockBackend({
      ...signedIn,
      'GET /videos': [json(200, [atWork]), json(200, [{ ...created, myCategoryId: TRAVEL.id }, atWork])],
      'GET /me/categories': [categories(WORK, TRAVEL)],
      'POST /videos': [json(201, created)],
      [`PUT /videos/${created.id}/category`]: [noContent()],
    });
    const { user, dialog } = await openAdd(fetch, `/videos?category=${WORK.id}`);

    const choice = within(dialog).getByRole('combobox', { name: 'Chủ đề' });
    expect(choice).toHaveValue(WORK.id);
    await user.selectOptions(choice, TRAVEL.id);
    await user.type(within(dialog).getByLabelText('Link YouTube'), 'https://youtu.be/newvideo123');
    await user.click(within(dialog).getByRole('button', { name: 'Thêm video' }));

    await waitFor(() => expect(callsOf(fetch, 'PUT', `/videos/${created.id}/category`)).toHaveLength(1));
    expect(bodyOf(fetch, 'PUT', `/videos/${created.id}/category`)).toEqual({ categoryId: TRAVEL.id });
    // the request that adds the lesson is unchanged
    expect(bodyOf(fetch, 'POST', '/videos')).toEqual({ url: 'https://youtu.be/newvideo123' });
    expect(await screen.findByRole('status')).toHaveTextContent('Đã thêm video');
  });

  it('puts an uploaded audio file into the chosen category', async () => {
    const fetch = mockBackend({
      ...signedIn,
      'GET /videos': [json(200, [atWork])],
      'GET /me/categories': [categories(WORK)],
      'POST /videos/audio': [json(201, { ...created, source: 'audio', youtubeId: null })],
      [`PUT /videos/${created.id}/category`]: [noContent()],
    });
    installFakeXhr(fetch);
    const { user, dialog } = await openAdd(fetch);

    await user.selectOptions(within(dialog).getByRole('combobox', { name: 'Chủ đề' }), WORK.id);
    await user.click(within(dialog).getByRole('tab', { name: 'Từ file audio' }));
    await user.upload(within(dialog).getByLabelText('File audio'), new File(['x'], 'a.mp3', { type: 'audio/mpeg' }));
    await user.click(within(dialog).getByRole('button', { name: 'Tải lên' }));

    await waitFor(() => expect(callsOf(fetch, 'PUT', `/videos/${created.id}/category`)).toHaveLength(1));
    expect(bodyOf(fetch, 'PUT', `/videos/${created.id}/category`)).toEqual({ categoryId: WORK.id });
  });

  it('moves a lesson the learner already has, and sends nothing when no category is chosen', async () => {
    const fetch = mockBackend({
      ...signedIn,
      'GET /videos': [json(200, [atWork])],
      'GET /me/categories': [categories(WORK, TRAVEL)],
      'POST /videos': [json(200, { ...created, id: atWork.id })],
      [`PUT /videos/${atWork.id}/category`]: [noContent()],
    });
    const { user, dialog } = await openAdd(fetch);

    await user.type(within(dialog).getByLabelText('Link YouTube'), 'https://youtu.be/dQw4w9WgXcQ');
    await user.click(within(dialog).getByRole('button', { name: 'Thêm video' }));
    await screen.findByText('Video này đã có trong danh sách.');
    expect(callsOf(fetch, 'PUT', `/videos/${atWork.id}/category`)).toHaveLength(0);

    await user.click(screen.getByRole('button', { name: 'Thêm bài học' }));
    const again = screen.getByRole('dialog', { name: 'Thêm bài học' });
    await user.selectOptions(within(again).getByRole('combobox', { name: 'Chủ đề' }), TRAVEL.id);
    await user.type(within(again).getByLabelText('Link YouTube'), 'https://youtu.be/dQw4w9WgXcQ');
    await user.click(within(again).getByRole('button', { name: 'Thêm video' }));
    await waitFor(() => expect(callsOf(fetch, 'PUT', `/videos/${atWork.id}/category`)).toHaveLength(1));
    expect(bodyOf(fetch, 'PUT', `/videos/${atWork.id}/category`)).toEqual({ categoryId: TRAVEL.id });
  });

  it('keeps the new lesson and says so when the category cannot be saved', async () => {
    const fetch = mockBackend({
      ...signedIn,
      'GET /videos': [json(200, [atWork]), json(200, [created, atWork])],
      'GET /me/categories': [categories(WORK)],
      'POST /videos': [json(201, created)],
      [`PUT /videos/${created.id}/category`]: [codedProblem(404, 'not_found')],
    });
    const { user, dialog } = await openAdd(fetch);

    await user.selectOptions(within(dialog).getByRole('combobox', { name: 'Chủ đề' }), WORK.id);
    await user.type(within(dialog).getByLabelText('Link YouTube'), 'https://youtu.be/newvideo123');
    await user.click(within(dialog).getByRole('button', { name: 'Thêm video' }));

    expect(await screen.findByRole('status')).toHaveTextContent(
      'Chưa lưu được chủ đề. Hãy chọn chủ đề trên bài học.',
    );
    expect(await screen.findByText('New talk')).toBeInTheDocument();
  });
});
