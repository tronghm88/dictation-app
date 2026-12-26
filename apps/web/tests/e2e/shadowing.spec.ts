// Spec 008: shadowing in a real browser, with Chromium's fake microphone, its real MediaRecorder
// and its real IndexedDB.
import { devices, expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { FakeBackend, lessonUrl, prepare } from './support';

test.use({
  permissions: ['microphone'],
  launchOptions: { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] },
});

const url = `${lessonUrl}?tab=shadowing`;

function shadowingBackend(maxMinutes = 30) {
  const backend = new FakeBackend();
  backend.shadowing = { maxMinutes };
  return backend;
}

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const saved = (page: Page) => page.getByRole('region', { name: 'Bản ghi' });

async function record(page: Page) {
  await button(page, 'Ghi').click();
  await expect(page.getByText('● Đang ghi')).toBeVisible();
}

/**
 * Seconds the saved audio really plays: it is loaded and its position moves. A recorded file can
 * take most of a second to start in headless Chromium, so wait for the position, not for a time.
 */
async function playsAudio(page: Page): Promise<number> {
  const audio = saved(page).locator('audio');
  await expect(audio).toHaveAttribute('src', /^blob:/);
  return audio.evaluate(async (el: HTMLAudioElement) => {
    await el.play();
    const deadline = performance.now() + 5000;
    while (el.currentTime <= 0.5 && performance.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    el.pause();
    return el.currentTime;
  });
}

test('record, pause, resume, stop, play, and keep it after a reload', async ({ page, context }) => {
  const backend = shadowingBackend();
  await prepare(context, backend);
  await page.goto(url);
  await record(page);
  await page.waitForTimeout(2000);
  await button(page, 'Tạm dừng').click();
  await expect(page.getByText('❚❚ Đã tạm dừng')).toBeVisible();
  await button(page, 'Tiếp tục').click();
  await expect(page.getByText('● Đang ghi')).toBeVisible();
  await page.waitForTimeout(5500);
  await button(page, 'Dừng').click();
  await expect(saved(page)).toContainText(/Bản ghi dài 0:0[6-9] · đoạn 0:00–0:0\d/);
  expect(await playsAudio(page)).toBeGreaterThan(0.5);

  await page.reload();
  await expect(saved(page)).toBeVisible();
  expect(await playsAudio(page)).toBeGreaterThan(0.5);

  // Recorded time is study time; no call carries audio (FR-011, FR-013).
  expect(backend.activity.every((a) => a.kind === 'shadowing')).toBe(true);
  expect(backend.activity.reduce((sum, a) => sum + a.activeSeconds, 0)).toBeGreaterThanOrEqual(5);
  expect(Math.max(...backend.requests.map((r) => r.body?.length ?? 0))).toBeLessThan(500);
});

test('a take that was cut off by closing the page is still there and plays (FR-009)', async ({ context }) => {
  await prepare(context, shadowingBackend());
  const page = await context.newPage();
  await page.goto(url);
  await record(page);
  await page.waitForTimeout(6500); // one 5 s part is saved
  await page.close();

  const again = await context.newPage();
  await again.goto(url);
  await expect(saved(again)).toContainText(/Bản ghi dài 0:0[5-7]/);
  expect(await playsAudio(again)).toBeGreaterThan(0.5);
});

test('record again replaces the recording after a confirm; delete removes it (FR-008)', async ({ page, context }) => {
  await prepare(context, shadowingBackend());
  await page.goto(url);
  await record(page);
  await page.waitForTimeout(6000);
  await button(page, 'Dừng').click();
  await expect(saved(page)).toContainText(/Bản ghi dài 0:0[5-7]/);

  await button(page, 'Ghi lại').click();
  await page.getByRole('dialog').getByRole('button', { name: 'Ghi lại' }).click();
  await expect(page.getByText('● Đang ghi')).toBeVisible();
  await page.waitForTimeout(1500);
  await button(page, 'Dừng').click();
  await expect(saved(page)).toContainText(/Bản ghi dài 0:0[1-2]/);

  await button(page, 'Xóa').click();
  await page.getByRole('dialog').getByRole('button', { name: 'Xóa' }).click();
  await expect(saved(page)).toHaveCount(0);
  await page.reload();
  await expect(button(page, 'Ghi')).toBeEnabled();
  await expect(saved(page)).toHaveCount(0);
});

test('a recording stops at the limit and is kept (FR-005)', async ({ page, context }) => {
  test.setTimeout(120_000);
  await prepare(context, shadowingBackend(1));
  await page.goto(url);
  await record(page);
  await expect(page.getByRole('alert')).toHaveText('Đã đủ 1 phút. Bản ghi đã được lưu.', { timeout: 70_000 });
  await expect(saved(page)).toContainText(/Bản ghi dài 1:00/);
});

test('phone: asks for a computer', async ({ browser }) => {
  const context = await browser.newContext({ ...devices['Pixel 7'] });
  const backend = shadowingBackend();
  await prepare(context, backend);
  const page = await context.newPage();
  await page.goto(url);
  await expect(page.getByRole('heading', { name: /Hãy dùng máy tính/ })).toBeVisible();
  await context.close();
});
