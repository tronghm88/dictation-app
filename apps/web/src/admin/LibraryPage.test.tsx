import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { codedProblem, json, mockBackend, problem, renderApp } from '../test/renderApp';

const SESSION = { email: 'admin@example.com', idleTimeoutMin: 30, maxSessionH: 8 };
const ID_1 = 'aaaaaaaa-0000-4000-8000-000000000001';
const ID_2 = 'aaaaaaaa-0000-4000-8000-000000000002';

const item = (over: Record<string, unknown> = {}) => ({
  id: ID_1,
  title: 'Job interview basics',
  source: 'youtube',
  durationS: 612.4,
  status: 'ready',
  origin: 'admin_link',
  movedFrom: null,
  category: null,
  cefrLevel: null,
  tags: [],
  levelEstimate: null,
  learnersStarted: 3,
  createdAt: '2026-12-12T08:00:00Z',
  removedAt: null,
  ...over,
});

const BUSINESS = {
  id: 'cccccccc-0000-4000-8000-000000000001',
  name: 'Business',
  position: 1,
  lessonCount: 0,
};

const ITEMS = [
  item(),
  item({ id: ID_2, title: 'Unit 3', source: 'audio', durationS: 95, status: 'queued', learnersStarted: 0 }),
];
const page = (items: unknown[], extra: object = {}) =>
  json(200, { items, page: 1, pageSize: 50, total: items.length, ...extra });

function renderAdmin(path: string, routes: Parameters<typeof mockBackend>[0] = {}) {
  const fetch = mockBackend({
    'POST /auth/refresh': [problem(401, 'Unauthorized')],
    'GET /admin/session': [json(200, SESSION)],
    'GET /admin/library': [page(ITEMS)],
    'GET /admin/categories': [json(200, { items: [BUSINESS] })],
    ...routes,
  });
  vi.stubGlobal('fetch', fetch);
  return { fetch, ...renderApp(path, fetch) };
}

const calls = (fetch: ReturnType<typeof mockBackend>, method: string, path: string) =>
  fetch.mock.calls.filter(
    ([u, i]) => (i as RequestInit).method === method && String(u).split('?')[0] === path,
  );

const row = async (title: string) => (await screen.findByRole('link', { name: title })).closest('tr')!;

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('LibraryPage (spec 004 US1, T023)', () => {
  it('has a nav link in the admin layout', async () => {
    renderAdmin('/admin/library');
    const nav = await screen.findByRole('navigation', { name: 'Quản trị' });
    expect(within(nav).getByRole('link', { name: 'Thư viện' })).toHaveAttribute('href', '/admin/library');
    expect(within(nav).getByRole('link', { name: 'Người dùng' })).toHaveAttribute('href', '/admin/users');
  });

  it('lists title, type, length, status and learners started', async () => {
    renderAdmin('/admin/library');
    expect(await screen.findByRole('heading', { level: 1, name: 'Thư viện bài học' })).toBeInTheDocument();
    const first = await row('Job interview basics');
    for (const h of ['Tiêu đề', 'Loại', 'Độ dài', 'Trạng thái', 'Người học đã bắt đầu']) {
      expect(screen.getByRole('columnheader', { name: h })).toBeInTheDocument();
    }
    expect(within(first).getByText('YouTube')).toBeInTheDocument();
    expect(within(first).getByText('10:12')).toBeInTheDocument();
    expect(within(first).getByText('Sẵn sàng')).toBeInTheDocument();
    expect(within(first).getByText('3')).toBeInTheDocument();
    const second = await row('Unit 3');
    expect(within(second).getByText('Audio')).toBeInTheDocument();
    expect(within(second).getByText('1:35')).toBeInTheDocument();
    expect(within(second).getByText('Đang chờ')).toBeInTheDocument();
  });

  it('adds a YouTube link and reloads the list', async () => {
    const { fetch } = renderAdmin('/admin/library', {
      'POST /admin/library/youtube': [json(201, item({ id: ID_2, status: 'queued', title: null }))],
    });
    const user = userEvent.setup();
    await row('Job interview basics');
    await user.type(screen.getByLabelText('Link YouTube'), '  https://youtu.be/dQw4w9WgXcQ ');
    await user.click(screen.getByRole('button', { name: 'Thêm vào thư viện' }));
    expect(await screen.findByRole('status')).toHaveTextContent('Đã thêm vào thư viện.');
    const post = calls(fetch, 'POST', '/api/admin/library/youtube')[0];
    expect(JSON.parse(String(post?.[1].body))).toEqual({ url: 'https://youtu.be/dQw4w9WgXcQ' });
    expect(screen.getByLabelText('Link YouTube')).toHaveValue('');
    await waitFor(() => expect(calls(fetch, 'GET', '/api/admin/library').length).toBeGreaterThan(1));
  });

  it('shows the already_in_library message with a link to the existing lesson', async () => {
    renderAdmin('/admin/library', {
      'POST /admin/library/youtube': [codedProblem(409, 'already_in_library', { videoId: ID_1 })],
    });
    const user = userEvent.setup();
    await row('Job interview basics');
    await user.type(screen.getByLabelText('Link YouTube'), 'https://youtu.be/dQw4w9WgXcQ');
    await user.click(screen.getByRole('button', { name: 'Thêm vào thư viện' }));
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Video này đã có trong thư viện.');
    expect(within(alert).getByRole('link', { name: 'Mở bài đã có' })).toHaveAttribute(
      'href',
      `/admin/library/${ID_1}`,
    );
  });

  it('asks for a link before calling the api', async () => {
    const { fetch } = renderAdmin('/admin/library');
    const user = userEvent.setup();
    await row('Job interview basics');
    await user.click(screen.getByRole('button', { name: 'Thêm vào thư viện' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Hãy dán link video YouTube.');
    expect(calls(fetch, 'POST', '/api/admin/library/youtube')).toHaveLength(0);
  });
});

describe('category of many lessons (fast 20261216-212457)', () => {
  const PUT = 'PUT /admin/library/category';
  const putBodies = (fetch: ReturnType<typeof mockBackend>) =>
    calls(fetch, 'PUT', '/api/admin/library/category').map(([, i]) =>
      JSON.parse(String((i as RequestInit).body)),
    );
  const box = (name: string) => screen.getByRole('checkbox', { name });
  const categorySelect = () => screen.getByLabelText('Chủ đề cho các bài đã chọn');

  it('sets one category for a YouTube and an audio lesson, reloads the list and clears the selection', async () => {
    const { fetch } = renderAdmin('/admin/library', { [PUT]: [json(200, { updated: 2 })] });
    const user = userEvent.setup();
    await row('Job interview basics');
    expect(screen.getByRole('button', { name: 'Đặt chủ đề cho 0 bài' })).toBeDisabled();
    await user.click(box('Chọn Job interview basics'));
    await user.click(box('Chọn Unit 3'));
    await screen.findByRole('option', { name: 'Business' });
    await user.selectOptions(categorySelect(), 'Business');
    await user.click(screen.getByRole('button', { name: 'Đặt chủ đề cho 2 bài' }));
    expect(await screen.findByRole('status')).toHaveTextContent('Đã đặt chủ đề “Business” cho 2 bài.');
    expect(putBodies(fetch)).toEqual([{ videoIds: [ID_1, ID_2], categoryId: BUSINESS.id }]);
    await waitFor(() => expect(calls(fetch, 'GET', '/api/admin/library').length).toBeGreaterThan(1));
    expect(box('Chọn Unit 3')).not.toBeChecked();
  });

  it('selects all lessons of the page and can remove their category', async () => {
    const { fetch } = renderAdmin('/admin/library', { [PUT]: [json(200, { updated: 0 })] });
    const user = userEvent.setup();
    await row('Job interview basics');
    const all = box('Chọn tất cả bài trong trang này');
    await user.click(all);
    expect(box('Chọn Job interview basics')).toBeChecked();
    expect(box('Chọn Unit 3')).toBeChecked();
    await user.click(all);
    expect(box('Chọn Unit 3')).not.toBeChecked();
    await user.click(all);
    await user.selectOptions(categorySelect(), 'Chưa phân loại');
    await user.click(screen.getByRole('button', { name: 'Đặt chủ đề cho 2 bài' }));
    expect(await screen.findByRole('status')).toHaveTextContent('Đã đặt chủ đề “Chưa phân loại” cho 2 bài.');
    expect(putBodies(fetch)).toEqual([{ videoIds: [ID_1, ID_2], categoryId: null }]);
  });

  it('asks for a category before calling the api', async () => {
    const { fetch } = renderAdmin('/admin/library');
    const user = userEvent.setup();
    await row('Unit 3');
    await user.click(box('Chọn Unit 3'));
    await user.click(screen.getByRole('button', { name: 'Đặt chủ đề cho 1 bài' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Hãy chọn chủ đề.');
    expect(putBodies(fetch)).toHaveLength(0);
  });

  it.each([
    ['not_found', 'Có bài không còn trong thư viện. Chưa có gì thay đổi; hãy chọn lại.'],
    ['category_not_found', 'Chủ đề này không còn nữa. Hãy chọn chủ đề khác.'],
  ])('says when the api answers %s and reloads', async (code, text) => {
    const { fetch } = renderAdmin('/admin/library', { [PUT]: [codedProblem(404, code)] });
    const user = userEvent.setup();
    await row('Unit 3');
    await user.click(box('Chọn Unit 3'));
    await user.selectOptions(categorySelect(), 'Chưa phân loại');
    await user.click(screen.getByRole('button', { name: 'Đặt chủ đề cho 1 bài' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(text);
    await waitFor(() => expect(calls(fetch, 'GET', '/api/admin/library').length).toBeGreaterThan(1));
  });

  it('clears the selection when another page opens', async () => {
    renderAdmin('/admin/library', {
      'GET /admin/library': [page(ITEMS, { total: 60 })],
    });
    const user = userEvent.setup();
    await row('Unit 3');
    await user.click(box('Chọn Unit 3'));
    await user.click(screen.getByRole('button', { name: 'Trang sau' }));
    await waitFor(() => expect(box('Chọn Unit 3')).not.toBeChecked());
  });
});

describe('LibraryLessonPage (spec 004 US1, T023)', () => {
  it('opens from the list and shows the sentences in order with their translation', async () => {
    renderAdmin('/admin/library', {
      [`GET /admin/library/${ID_1}`]: [
        json(200, {
          ...item(),
          sentences: [
            { idx: 1, text: 'Tell me about yourself.', translationVi: 'Hãy kể về bản thân bạn.' },
            { idx: 0, text: 'Good morning.', translationVi: null },
          ],
        }),
      ],
    });
    const user = userEvent.setup();
    await user.click(await screen.findByRole('link', { name: 'Job interview basics' }));
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Job interview basics' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Các câu (2)' })).toBeInTheDocument();
    const items = within(screen.getByRole('list', { name: 'Các câu trong bài' })).getAllByRole('listitem');
    expect(items[0]).toHaveTextContent('Good morning.');
    expect(items[1]).toHaveTextContent('Tell me about yourself.');
    expect(items[1]).toHaveTextContent('Hãy kể về bản thân bạn.');
    expect(screen.getByRole('link', { name: '← Thư viện' })).toHaveAttribute('href', '/admin/library');
  });

  it('says when the lesson does not exist', async () => {
    renderAdmin(`/admin/library/${ID_2}`, { [`GET /admin/library/${ID_2}`]: [problem(404, 'Not found')] });
    expect(await screen.findByRole('alert')).toHaveTextContent('Không tìm thấy bài học này.');
  });
});

describe('LibraryPage editor entry (spec 005 T083)', () => {
  it('has "Báo lỗi bài học" in the nav with the open count, and "Sửa bài học" on ready rows', async () => {
    renderAdmin('/admin/library', {
      'GET /admin/reports/count': [json(200, { open: 4, byVideo: { [ID_1]: 3 } })],
    });
    const nav = await screen.findByRole('navigation', { name: 'Quản trị' });
    const reports = within(nav).getByRole('link', { name: /^Báo lỗi bài học/ });
    expect(reports).toHaveAttribute('href', '/admin/reports');
    await waitFor(() => expect(within(reports).getByTestId('open-reports')).toHaveTextContent('4'));

    const ready = await row('Job interview basics');
    const edit = within(ready).getByRole('link', { name: /^Sửa bài học/ });
    expect(edit).toHaveAttribute('href', `/admin/library/${ID_1}/edit`);
    expect(within(edit).getByTestId('open-reports')).toHaveTextContent('3');
    // A queued lesson cannot be edited yet.
    expect(within(await row('Unit 3')).queryByRole('link', { name: /^Sửa bài học/ })).not.toBeInTheDocument();
  });

  it('shows no badge when the count cannot be read', async () => {
    renderAdmin('/admin/library');
    const nav = await screen.findByRole('navigation', { name: 'Quản trị' });
    await row('Job interview basics');
    expect(within(nav).getByRole('link', { name: 'Báo lỗi bài học' })).toBeInTheDocument();
    expect(screen.queryByTestId('open-reports')).not.toBeInTheDocument();
  });
});

describe('LibraryPage design system (fast 20261220-192028, admin-ui)', () => {
  it('shows status with icon and text, level and category as badges, and the table in a scroll card', async () => {
    renderAdmin('/admin/library', {
      'GET /admin/library': [
        page([
          item({ category: { id: BUSINESS.id, name: 'Business' }, cefrLevel: 'B1' }),
          ITEMS[1],
          item({ id: 'aaaaaaaa-0000-4000-8000-000000000003', title: 'Broken', status: 'failed' }),
        ]),
      ],
    });
    const first = await row('Job interview basics');
    expect(screen.getByRole('heading', { level: 1, name: 'Thư viện bài học' })).toBeInTheDocument();
    for (const [title, text, tone] of [
      ['Job interview basics', 'Sẵn sàng', 'success'],
      ['Unit 3', 'Đang chờ', 'warning'],
      ['Broken', 'Lỗi', 'error'],
    ] as const) {
      const status = within(await row(title)).getByText(text);
      expect(status).toHaveAttribute('data-tone', tone);
      expect(status.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
    }
    expect(within(first).getByText('B1').className).toMatch(/brand-blue/);
    expect(within(first).getByText('Business').className).toMatch(/brand-meadow/);
    const table = screen.getByRole('table');
    expect(table.parentElement?.className).toMatch(/tableWrap/);
    expect(table.closest('section')?.className).toMatch(/card/);
  });
});
