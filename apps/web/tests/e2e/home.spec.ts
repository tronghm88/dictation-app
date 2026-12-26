// Spec 010 end to end (T058): the home page with a stubbed backend and YouTube player.
import { devices, expect, test, type Browser } from '@playwright/test';
import { FakeBackend, VIDEO_ID, prepare } from './support';

const suggestion = {
  videoId: VIDEO_ID,
  title: 'Small talk',
  youtubeId: 'dQw4w9WgXcQ',
  source: 'youtube' as const,
  exercise: 'dictation' as const,
  done: 1,
  total: 3,
};

async function openHome(browser: Browser, backend: FakeBackend, device = 'Desktop Chrome') {
  const { defaultBrowserType: _browser, ...options } = devices[device]!;
  const context = await browser.newContext(options);
  await prepare(context, backend);
  const page = await context.newPage();
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1, name: 'Trang chủ' })).toBeVisible();
  return page;
}

test('continues the unfinished dictation at its sentence in one click', async ({ browser }) => {
  const backend = new FakeBackend();
  backend.currentSegmentIdx = 1;
  backend.home = { ...backend.home, main: suggestion, cardsDue: 8 };
  const page = await openHome(browser, backend);

  await expect(page.getByRole('region', { name: 'Nhịp học' })).toContainText('42 ngày đã học');
  await expect(page.getByRole('region', { name: 'Tuần này so với tuần trước' })).toContainText('tuần trước: 8');
  await expect.poll(() => backend.homeEvents).toEqual(['visit']);
  await page.getByRole('region', { name: 'Việc chính' }).getByRole('link', { name: 'Tiếp tục' }).click();

  await expect(page.getByText('Câu 2 / 3')).toBeVisible();
  await expect.poll(() => backend.homeEvents).toEqual(['visit', 'exercise']);
});

test('on a phone offers no dictation, only the fire, the cards and the waiting text', async ({ browser }) => {
  const backend = new FakeBackend();
  backend.home = {
    ...backend.home,
    cardsDue: 8,
    waitingDictation: { videoId: VIDEO_ID, title: 'Small talk', youtubeId: 'dQw4w9WgXcQ', source: 'youtube' },
  };
  const page = await openHome(browser, backend, 'Pixel 7');

  await expect(page.getByText('Bài nghe chép “Small talk” đang chờ bạn trên máy tính.')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Tiếp tục' })).toHaveCount(0);
  await expect(page.getByRole('list', { name: 'Tuần này' })).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Tuần này so với tuần trước' })).toHaveCount(0);
  // the fire comes before the tasks, and the first task is on the first screen of a small phone
  const fire = await page.getByRole('region', { name: 'Nhịp học' }).boundingBox();
  const cards = await page.getByRole('region', { name: 'Thẻ đến hạn' }).boundingBox();
  expect(fire!.y).toBeLessThan(cards!.y);
  expect(fire!.height).toBeLessThan(200);
  // no sideways scroll
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test('a new learner sees how to start and one button', async ({ browser }) => {
  const backend = new FakeBackend();
  backend.home = { ...backend.home, newLearner: true };
  backend.study = { ...backend.study, dayCount: 0, fire: 0, todayActiveMinutes: 0 };
  const page = await openHome(browser, backend);

  await expect(page.getByText('Học 10 phút hoặc xong một bài')).toBeVisible();
  await expect(page.getByRole('region', { name: 'Ba kiểu luyện tập' })).toBeVisible();
  await page.getByRole('region', { name: 'Việc chính' }).getByRole('link', { name: 'Luyện tập' }).click();
  await expect(page).toHaveURL('/videos');
});

test('on a small phone "Tiếp tục" is visible without scrolling', async ({ browser }) => {
  const backend = new FakeBackend();
  backend.home = { ...backend.home, main: { ...suggestion, exercise: 'quiz', done: 0, total: 0 } };
  const page = await openHome(browser, backend, 'iPhone SE');
  await expect(page.getByRole('link', { name: 'Tiếp tục' })).toBeInViewport({ ratio: 1 });
});

// `dictation` follows touch or mouse, not width: a wide touch screen is a "phone" for the page
for (const device of ['iPad (gen 7)', 'iPad (gen 7) landscape']) {
  test(`on a touch ${device} the tasks are not squeezed beside the fire`, async ({ browser }) => {
    const backend = new FakeBackend();
    backend.home = { ...backend.home, main: { ...suggestion, exercise: 'quiz', done: 0, total: 0 } };
    const page = await openHome(browser, backend, device);
    const fire = await page.getByRole('region', { name: 'Nhịp học' }).boundingBox();
    const task = await page.getByRole('region', { name: 'Việc chính' }).boundingBox();
    expect(fire!.y + fire!.height).toBeLessThanOrEqual(task!.y);
    expect(task!.width).toBeGreaterThan(400);
  });
}
