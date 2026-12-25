// Learners' own lesson categories end to end (fast 20261226-062710). The backend is an in-memory
// fake (route interception) with the shapes of packages/contracts/openapi.yaml, so no api is needed.
import { expect, test } from '@playwright/test';
import type { Route } from '@playwright/test';
import type { components } from '@dictation/contracts';

type Video = components['schemas']['Video'];
type MyCategory = components['schemas']['MyCategory'];

const json = (route: Route, status: number, body: unknown) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const lesson = (n: number, title: string): Video => ({
  id: `99999999-9999-4999-8999-00000000000${n}`,
  source: 'youtube',
  youtubeId: `abcdefghij${n}`,
  title,
  durationS: 60,
  status: 'ready',
  lastError: null,
  createdAt: '2026-12-26T08:00:00.000Z',
  origin: 'mine',
  myCategoryId: null,
});

class Backend {
  videos: Video[] = [lesson(1, 'Meeting talk'), lesson(2, 'Holiday talk')];
  categories: MyCategory[] = [];
  private next = 0;

  async handle(route: Route) {
    const request = route.request();
    const method = request.method();
    const path = new URL(request.url()).pathname.replace(/^\/api/, '');
    const body = () => request.postDataJSON() as { name?: string; url?: string; categoryId?: string | null };
    if (path === '/auth/refresh') return json(route, 200, { accessToken: 'e2e' });
    if (path === '/me/limits') {
      return json(route, 200, {
        dailyLessonQuota: 5,
        usedToday: 0,
        resetsAt: '2026-12-27T17:00:00.000Z',
        libraryEnabled: false,
        libraryAccess: false,
        maxYoutubeMin: 30,
        maxAudioMb: 50,
        maxAudioMin: 30,
      });
    }
    if (path === '/videos' && method === 'GET') return json(route, 200, this.videos);
    if (path === '/videos' && method === 'POST') {
      const added: Video = { ...lesson(3, 'New talk'), status: 'queued' };
      this.videos = [added, ...this.videos];
      return json(route, 201, added);
    }
    if (path === '/me/categories' && method === 'GET') return json(route, 200, { categories: this.categories });
    if (path === '/me/categories' && method === 'POST') {
      const created = { id: `88888888-8888-4888-8888-00000000000${++this.next}`, name: body().name!.trim() };
      this.categories.push(created);
      return json(route, 201, created);
    }
    const move = /^\/videos\/([^/]+)\/category$/.exec(path);
    if (move && method === 'PUT') {
      const { categoryId } = body();
      this.videos = this.videos.map((v) => (v.id === move[1] ? { ...v, myCategoryId: categoryId ?? null } : v));
      return route.fulfill({ status: 204 });
    }
    const one = /^\/me\/categories\/([^/]+)$/.exec(path);
    if (one && method === 'DELETE') {
      this.categories = this.categories.filter((c) => c.id !== one[1]);
      this.videos = this.videos.map((v) => (v.myCategoryId === one[1] ? { ...v, myCategoryId: null } : v));
      return route.fulfill({ status: 204 });
    }
    return json(route, 200, {});
  }
}

test('@fast-20261226-062710 a learner makes categories, adds into one and organises lessons', async ({
  context,
  page,
}) => {
  const backend = new Backend();
  await context.route(/^https?:\/\/(?!localhost)/, (route) => route.abort());
  await context.route(
    (url) => url.pathname.startsWith('/api/'),
    (route) => backend.handle(route),
  );
  await page.goto('/videos');

  // create two categories
  await page.getByRole('button', { name: 'Quản lý chủ đề' }).click();
  const manage = page.getByRole('dialog', { name: 'Chủ đề của tôi' });
  for (const name of ['Work', 'Travel']) {
    await manage.getByLabel('Tên chủ đề mới').fill(name);
    await manage.getByRole('button', { name: 'Thêm chủ đề' }).click();
    await expect(manage.getByRole('button', { name: `Xóa: ${name}` })).toBeVisible();
  }
  await manage.getByRole('button', { name: 'Đóng' }).click();

  // organise an existing lesson
  const filters = page.getByRole('group', { name: 'Lọc theo chủ đề' });
  await page.getByRole('combobox', { name: 'Chủ đề của bài: Meeting talk' }).selectOption({ label: 'Work' });
  await filters.getByRole('button', { name: 'Work (1)' }).click();
  const list = page.getByRole('list', { name: 'Bài học' });
  await expect(list.getByRole('listitem')).toHaveCount(1);
  await expect(list).toContainText('Meeting talk');

  // add a new lesson into the shown category
  await page.getByRole('button', { name: 'Thêm bài học' }).click();
  const add = page.getByRole('dialog', { name: 'Thêm bài học' });
  await add.getByLabel('Link YouTube', { exact: true }).fill('https://youtu.be/newvideo123');
  await add.getByRole('button', { name: 'Thêm video' }).click();
  await expect(filters.getByRole('button', { name: 'Work (2)' })).toBeVisible();

  // delete the category: the lessons stay
  await page.getByRole('button', { name: 'Quản lý chủ đề' }).click();
  await manage.getByRole('button', { name: 'Xóa: Work' }).click();
  await manage.getByRole('button', { name: 'Xóa chủ đề' }).click();
  await manage.getByRole('button', { name: 'Đóng' }).click();
  await expect(filters.getByRole('button', { name: 'Chưa phân loại (3)' })).toBeVisible();
});
