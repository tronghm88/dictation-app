// Fast change #20261210-104042: compact lesson page. Sentence list in the right column and kept
// centred, one row of controls, two speeds, range mode of the time bar.
import { devices, expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { FakeBackend, answerBox, counter, lessonUrl, prepare, seg } from './support';

const ytCalls = (page: Page) =>
  page.evaluate(() => (window as unknown as { __ytCalls: string[] }).__ytCalls.slice());

function longLesson(): FakeBackend {
  const segments = Array.from({ length: 30 }, (_, i) => {
    const s = seg(1, 1 + i * 3, 2.5 + i * 3, `Sentence number ${i + 1}.`, `Câu số ${i + 1}.`);
    return { ...s, id: `22222222-2222-4222-8222-${String(i + 1).padStart(12, '0')}`, idx: i };
  });
  return new FakeBackend(segments);
}

test('@fast-20261210-104042 compact lesson page: layout, two speeds and range mode', async ({ browser }) => {
  const backend = longLesson();
  const context = await browser.newContext({
    ...devices['Desktop Chrome'],
    viewport: { width: 1440, height: 900 },
  });
  await prepare(context, backend);
  const page = await context.newPage();
  await page.goto(lessonUrl);
  await expect(page.getByText('Câu 1 / 30')).toBeVisible();

  // The sentence list is right of the practice column, under the shortcut panel.
  const outline = page.getByRole('navigation', { name: 'Các câu trong bài' });
  const help = page.getByRole('complementary', { name: 'Phím tắt' });
  const answerBoxBox = await answerBox(page).boundingBox();
  const outlineBox = await outline.boundingBox();
  const helpBox = await help.boundingBox();
  if (!answerBoxBox || !outlineBox || !helpBox) throw new Error('layout not rendered');
  expect(outlineBox.x).toBeGreaterThan(answerBoxBox.x + answerBoxBox.width);
  expect(outlineBox.y).toBeGreaterThan(helpBox.y + helpBox.height - 1);
  // The sentence title is vertically centred with the control row.
  const titleBox = await page.getByRole('heading', { name: 'Câu 1 / 30' }).boundingBox();
  const playBox = await page.getByRole('button', { name: 'Nghe lại câu' }).boundingBox();
  if (!titleBox || !playBox) throw new Error('control row not rendered');
  expect(Math.abs(titleBox.y + titleBox.height / 2 - (playBox.y + playBox.height / 2))).toBeLessThanOrEqual(
    2,
  );
  // The answer box is in view without scrolling the page.
  await expect(answerBox(page)).toBeInViewport();

  // Going to sentence 15 keeps it in the middle of the list.
  await outline.getByRole('button', { name: /^Câu 15\b/ }).click();
  await expect(page.getByText('Câu 15 / 30')).toBeVisible();
  const list = outline.getByRole('list');
  await expect
    .poll(async () => {
      const listBox = await list.boundingBox();
      const itemBox = await outline.getByRole('button', { name: /^Câu 15\b/ }).boundingBox();
      if (!listBox || !itemBox) return Infinity;
      return Math.abs(itemBox.y + itemBox.height / 2 - (listBox.y + listBox.height / 2));
    })
    .toBeLessThan(40);

  // Two speeds: play uses the primary one, Shift+Tab the secondary one.
  await page.getByRole('combobox', { name: 'Tốc độ phụ' }).selectOption('0.5');
  await page.getByRole('button', { name: 'Nghe lại câu' }).click(); // first play: not counted
  await expect.poll(() => ytCalls(page)).toContain('rate 1');
  await answerBox(page).press('Shift+Tab');
  await expect.poll(() => ytCalls(page)).toContain('rate 0.5');
  await expect(counter(page)).toHaveText('nghe lại 1 lần / kiểm tra 0 lần');

  // Range mode: a narrowed range is highlighted and played by play; it does not count.
  const reset = page.getByRole('button', { name: 'Chọn lại cả câu' });
  await expect(reset).toBeDisabled();
  await page.getByRole('slider', { name: 'Bắt đầu đoạn' }).focus();
  await page.keyboard.press('Shift+ArrowRight');
  await expect(reset).toHaveAttribute('data-active', 'true');
  await page.getByRole('button', { name: 'Nghe lại câu' }).click();
  // Sentence 15 starts at 43 s: range start 43.5 s minus the 0.2 s pad.
  await expect.poll(() => ytCalls(page)).toContain('seek 43.30');
  await expect(counter(page)).toHaveText('nghe lại 1 lần / kiểm tra 0 lần');
  await reset.click();
  await expect(reset).toBeDisabled();
  await expect(page.getByRole('slider', { name: 'Bắt đầu đoạn' })).toHaveAttribute('aria-valuenow', '0');
  await context.close();
});

test('@fast-20261223-064848 the shortcut panel starts collapsed and expands on click', async ({ browser }) => {
  const context = await browser.newContext({
    ...devices['Desktop Chrome'],
    viewport: { width: 1440, height: 900 },
  });
  await prepare(context, longLesson());
  const page = await context.newPage();
  await page.goto(lessonUrl);
  await expect(page.getByText('Câu 1 / 30')).toBeVisible();

  const help = page.getByRole('complementary', { name: 'Phím tắt' });
  await expect(help.getByText('Phím tắt')).toBeVisible();
  await expect(help.getByText('Shift+Enter')).toBeHidden();
  await help.getByText('Phím tắt').click();
  await expect(help.getByText('Shift+Enter')).toBeVisible();
  await help.getByText('Phím tắt').click();
  await expect(help.getByText('Shift+Enter')).toBeHidden();
  await context.close();
});

test('@fast-20261223-104558 Alt+1…9 pick a 2-second range and play it; Alt+0 resets', async ({ browser }) => {
  const context = await browser.newContext({ ...devices['Desktop Chrome'] });
  // One 7-second sentence (1 s – 8 s).
  await prepare(context, new FakeBackend([seg(1, 1, 8, 'A rather long sentence for ranges.', 'Một câu dài.')]));
  const page = await context.newPage();
  await page.goto(lessonUrl);
  await expect(page.getByText('Câu 1 / 1')).toBeVisible();

  const start = page.getByRole('slider', { name: 'Bắt đầu đoạn' });
  const end = page.getByRole('slider', { name: 'Kết thúc đoạn' });
  const reset = page.getByRole('button', { name: 'Chọn lại cả câu' });
  await answerBox(page).focus();
  await page.keyboard.press('Alt+Digit2');
  await expect(start).toHaveAttribute('aria-valuenow', '2');
  await expect(end).toHaveAttribute('aria-valuenow', '4');
  await expect(reset).toHaveAttribute('data-active', 'true');
  await expect.poll(() => ytCalls(page)).toContain('seek 2.80');
  await expect(answerBox(page)).toHaveValue('');
  await expect(counter(page)).toHaveText('nghe lại 0 lần / kiểm tra 0 lần');

  await page.keyboard.press('Alt+Digit4');
  await expect(start).toHaveAttribute('aria-valuenow', '6');
  await expect(end).toHaveAttribute('aria-valuenow', '7');

  await page.keyboard.press('Alt+Digit0');
  await expect(start).toHaveAttribute('aria-valuenow', '0');
  await expect(end).toHaveAttribute('aria-valuenow', '7');
  await expect(reset).toHaveAttribute('data-active', 'false');

  const help = page.getByRole('complementary', { name: 'Phím tắt' });
  await help.getByText('Phím tắt').click();
  await expect(help.getByText('Alt+1…9')).toBeVisible();
  await expect(help.getByText('Alt+0')).toBeVisible();
  await context.close();
});

test('@fast-20261223-131105 Tab only replays and focuses the answer box, also when it is locked', async ({
  browser,
}) => {
  const context = await browser.newContext({ ...devices['Desktop Chrome'] });
  await prepare(
    context,
    new FakeBackend([seg(1, 1, 4, 'Good morning.', 'Chào.'), seg(2, 5, 8, 'See you.', 'Gặp lại.')]),
  );
  const page = await context.newPage();
  await page.goto(lessonUrl);
  await expect(page.getByText('Câu 1 / 2')).toBeVisible();

  await page.getByRole('button', { name: 'Ẩn video' }).focus();
  await page.keyboard.press('Tab');
  await expect(answerBox(page)).toBeFocused();
  await expect.poll(() => ytCalls(page)).toContain('seek 0.80');

  await page.keyboard.type('Good morning.');
  await page.keyboard.press('Enter');
  await expect(answerBox(page)).not.toBeEditable();
  await page.keyboard.press('Tab');
  await expect(answerBox(page)).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(answerBox(page)).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByText('Câu 2 / 2')).toBeVisible();
  await context.close();
});
