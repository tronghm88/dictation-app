// US3 end to end (T089): the hint ladder on one sentence with the stubbed player and backend.
// Replays to 2 / 4 / 6 / 8 unlock the levels (#20261223-102117; was 5 / 8 / 11 / 14); the replay number changes colour; hints, a
// revealed word, "Xem cả câu" (score 0) and a completion with a revealed word (score 84).
import { devices, expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { FakeBackend, answerBox, counter, lessonUrl, prepare, result, seg } from './support';

const MARIA =
  "Maria was the only person who believed the strange story about the captain's ship.";

/** REPLAY_LEVEL_COLORS of the app as computed colours, level 0..4. */
const LEVEL_RGB = [
  'rgb(21, 128, 61)',
  'rgb(161, 98, 7)',
  'rgb(180, 83, 9)',
  'rgb(194, 65, 12)',
  'rgb(185, 28, 28)',
];
const REVEALED_RGB = 'rgb(29, 78, 216)';

const replayNumber = (page: Page) => counter(page).locator('b').first();
const panel = (page: Page) => page.getByTestId('hint-panel');
const slot = (page: Page, i: number) => panel(page).locator(`[data-slot-index="${i}"]`);
const unlockMessage = (page: Page) => page.getByRole('status').filter({ hasText: 'Đã mở thêm gợi ý' });

/** No thresholds, level names, progress bars or percentages anywhere on the page (FR-044). */
async function expectNoLevelInfo(page: Page) {
  const text = await page.locator('main, body').first().innerText();
  expect(text).not.toMatch(/Khung từ|Từ bất kỳ vị trí|Chữ cái đầu|Gõ tự do|bậc \d|level \d|\d+\s*%/i);
  await expect(page.getByRole('progressbar')).toHaveCount(0);
}

/** Replays with Tab in the answer box until the counter shows `n`. */
async function replayTo(page: Page, n: number) {
  await answerBox(page).focus();
  const current = Number(await replayNumber(page).innerText());
  for (let k = current; k < n; k++) await page.keyboard.press('Tab');
  await expect(replayNumber(page)).toHaveText(String(n));
}

test('hint ladder: levels by replays, colours, hints, reveal, show full sentence → score 0', async ({
  browser,
}) => {
  const backend = new FakeBackend([seg(1, 1, 6, MARIA, 'Maria là người duy nhất tin…', ['Maria'])]);
  const context = await browser.newContext({ ...devices['Desktop Chrome'] });
  await prepare(context, backend);
  const page = await context.newPage();
  await page.goto(lessonUrl);
  await expect(page.getByText('Câu 1 / 1')).toBeVisible();

  // Level 0: proper-noun chip, only "correct / incorrect" (H-03, H-09).
  await expect(page.getByRole('list', { name: 'Gợi ý tên riêng' })).toHaveText('Maria');
  await page.getByRole('button', { name: 'Nghe lại câu' }).click(); // first play: not counted
  await replayTo(page, 1);
  await expect(replayNumber(page)).toHaveCSS('color', LEVEL_RGB[0] ?? '');
  await answerBox(page).fill('maria was');
  await answerBox(page).press('Enter');
  await expect(page.getByText('Chưa đúng')).toBeVisible();
  await expect(panel(page)).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Xem cả câu' })).toBeDisabled();

  // 2 replays → level 1: colour changes, "Đã mở thêm gợi ý", slots from the current text (H-04).
  await replayTo(page, 2);
  await expect(replayNumber(page)).toHaveCSS('color', LEVEL_RGB[1] ?? '');
  await expect(unlockMessage(page)).toBeVisible();
  await expectNoLevelInfo(page);
  await expect(slot(page, 0)).toHaveText('Maria'); // the original word, as written
  await expect(slot(page, 1)).toHaveText('was');
  await expect(slot(page, 2)).toHaveText('___');
  await expect(slot(page, 2)).toHaveAttribute('data-slot', 'empty');

  // Ordered matching, near miss in yellow with ‸ (H-05, H-06).
  await answerBox(page).fill('maria was the only persn');
  await answerBox(page).press('Enter');
  await expect(slot(page, 4)).toHaveAttribute('data-slot', 'nearMiss');
  await expect(slot(page, 4)).toHaveText('pers‸n');
  await expect(slot(page, 4)).toHaveCSS('color', 'rgb(180, 83, 9)');
  await expect(slot(page, 5)).toHaveAttribute('data-slot', 'empty');

  // Editing after a check fades the hints (H-04).
  await answerBox(page).pressSequentially(' x');
  await expect(panel(page)).toHaveAttribute('data-stale', 'true');
  await expect(panel(page)).toContainText('Enter để kiểm tra lại');
  await expect(panel(page)).toHaveCSS('opacity', '0.5');

  // 4 replays → level 2: words typed out of order show at their positions (H-07).
  await replayTo(page, 4);
  await expect(replayNumber(page)).toHaveCSS('color', LEVEL_RGB[2] ?? '');
  await answerBox(page).fill('story ship person the');
  await answerBox(page).press('Enter');
  await expect(panel(page)).toHaveAttribute('data-stale', 'false');
  await expect(panel(page).locator('[data-slot="correct"], [data-slot="anyPosition"]')).toHaveCount(4);
  await expect(panel(page).locator('[data-slot="anyPosition"]').first()).toHaveCSS(
    'text-decoration-style',
    'dotted',
  );
  await answerBox(page).fill('story ship person the the');
  await answerBox(page).press('Enter');
  const shown = panel(page).locator('[data-slot="correct"], [data-slot="anyPosition"]');
  await expect(shown).toHaveCount(5);
  await expect(shown.filter({ hasText: /^the$/ })).toHaveCount(2);

  // Hover a placeholder: the eye icon is drawn above it and its width does not change (H-08).
  const was = slot(page, 1);
  await expect(was).toHaveText('___');
  const before = await was.boundingBox();
  await was.hover();
  const after = await was.boundingBox();
  expect(after?.width).toBe(before?.width);
  const eye = await was.evaluate((el) => getComputedStyle(el, '::after').backgroundImage);
  expect(eye).toContain('svg');
  await expect(was).toHaveText('___');

  // Click reveals the word in blue; it is saved with hintsUsed.
  await was.click();
  await expect(slot(page, 1)).toHaveAttribute('data-slot', 'revealed');
  await expect(slot(page, 1)).toHaveText('was');
  await expect(slot(page, 1)).toHaveCSS('color', REVEALED_RGB);
  await expect(answerBox(page)).toBeFocused();
  await expect
    .poll(() => backend.attempts[0]?.revealedWordIdx ?? [], { timeout: 5000 })
    .toEqual([1]);

  // 6 replays → level 3: first letters in the placeholders.
  await replayTo(page, 6);
  await expect(replayNumber(page)).toHaveCSS('color', LEVEL_RGB[3] ?? '');
  await expect(slot(page, 5)).toHaveText('w__'); // "who"
  await expect(page.getByRole('button', { name: 'Xem cả câu' })).toBeDisabled();

  // 8 replays → level 4: red number, "Xem cả câu" → outcome revealed, score 0.
  await replayTo(page, 8);
  await expect(replayNumber(page)).toHaveCSS('color', LEVEL_RGB[4] ?? '');
  await expectNoLevelInfo(page);
  await page.getByRole('button', { name: 'Xem cả câu' }).click();
  await expect(result(page).getByText('Đã xem đáp án')).toBeVisible();
  await expect(result(page).getByText(MARIA)).toBeVisible();
  await expect.poll(() => backend.finishes.length).toBe(1);
  expect(backend.finishes[0]).toMatchObject({
    outcome: 'revealed',
    finalProgress: { replaysFull: 8, hintLevel: 4, revealedWordIdx: [1] },
  });
  expect(backend.attempts[0]?.score).toBe(0);
  const used = backend.attempts[0]?.hintsUsed ?? [];
  expect(used.filter((h) => h.wordIdx === undefined).map((h) => h.level)).toEqual([1, 2, 3, 4]);
  expect(used.filter((h) => h.wordIdx !== undefined)).toEqual([
    { level: 2, wordIdx: 1, at: expect.any(String) as unknown },
  ]);
  await expect(page.getByRole('navigation', { name: 'Các câu trong bài' })).toContainText('Xem đáp án');
  await context.close();
});

test('the word frame shows the original words: one slot per word, punctuation outside, reveal by word index', async ({
  browser,
}) => {
  const backend = new FakeBackend([seg(1, 1, 4, "Hi, I'm Doug. I'm 20 and I live in Zambia.", 'Chào, tôi là Doug…')]);
  const context = await browser.newContext({ ...devices['Desktop Chrome'] });
  await prepare(context, backend);
  const page = await context.newPage();
  await page.goto(lessonUrl);
  await expect(page.getByText('Câu 1 / 1')).toBeVisible();

  await page.getByRole('button', { name: 'Nghe lại câu' }).click();
  await replayTo(page, 2);
  const words = page.getByTestId('hint-words');
  await expect(panel(page).locator('[data-slot-index]')).toHaveCount(10);
  await expect(words).toHaveText("__, ___ ____. ___ __ ___ _ ____ __ ______.");

  // A contraction is one word and must be typed as a contraction; digits show as written.
  await answerBox(page).fill('hi i am doug');
  await answerBox(page).press('Enter');
  await expect(slot(page, 0)).toHaveText('Hi');
  // "i" is shown wrong in the slot of "I'm" and "am" as an extra word (#20261211-090000).
  await expect(slot(page, 1)).toHaveAttribute('data-slot', 'wrong');
  await expect(slot(page, 1).locator('[data-wrong-typed]')).toHaveText('i');
  await expect(panel(page).locator('[data-extra]')).toHaveText(['am']);
  await answerBox(page).fill("hi i'm doug i'm twenty");
  await answerBox(page).press('Enter');
  await expect(words).toHaveText("Hi, I'm Doug. I'm 20 ___ _ ____ __ ______.");
  await expect(slot(page, 2)).toHaveText('Doug'); // the full stop is outside the slot

  // Reveal "Zambia" (word 9; it was token 11 before 2026-12-10).
  await slot(page, 9).click();
  await expect(slot(page, 9)).toHaveAttribute('data-slot', 'revealed');
  await expect(slot(page, 9)).toHaveText('Zambia');
  await expect.poll(() => backend.attempts[0]?.revealedWordIdx ?? [], { timeout: 5000 }).toEqual([9]);
  await context.close();
});

test('a revealed 2-letter word keeps its dashes on hover and lowers the score (H-08, H-11)', async ({
  browser,
}) => {
  const backend = new FakeBackend([seg(1, 1, 2.5, 'Is that right?', 'Đúng vậy không?')]);
  const context = await browser.newContext({ ...devices['Desktop Chrome'] });
  await prepare(context, backend);
  const page = await context.newPage();
  await page.goto(lessonUrl);
  await expect(page.getByText('Không có gợi ý tên riêng cho câu này.')).toBeVisible();

  await page.getByRole('button', { name: 'Nghe lại câu' }).click();
  await replayTo(page, 2);
  const is = slot(page, 0);
  await expect(is).toHaveText('__');
  await is.hover();
  await expect(is).toHaveText('__');
  await is.click();
  await expect(is).toHaveCSS('color', REVEALED_RGB);

  // The revealed word still has to be typed.
  await answerBox(page).fill('that right');
  await answerBox(page).press('Enter');
  await expect(result(page)).toHaveCount(0);
  await answerBox(page).fill('is that right');
  await answerBox(page).press('Enter');
  await expect(result(page).getByText('Chính xác!')).toBeVisible();
  // 100 − 3 × 2 − 10 × 1
  await expect(result(page).getByText('84', { exact: true })).toBeVisible();
  await expect.poll(() => backend.attempts[0]?.score).toBe(84);
  await context.close();
});

test('wrong and extra typed words are shown struck through in red @fast-20261211-090000', async ({ browser }) => {
  const backend = new FakeBackend([
    seg(1, 1, 4, 'She has been working at this company for almost ten years.', 'Cô ấy đã làm ở công ty này gần mười năm.'),
    seg(2, 4, 6, 'I like cats.', 'Tôi thích mèo.'),
  ]);
  const context = await browser.newContext({ ...devices['Desktop Chrome'] });
  await prepare(context, backend);
  const page = await context.newPage();
  await page.goto(lessonUrl);
  await expect(page.getByText('Câu 1 / 2')).toBeVisible();

  await page.getByRole('button', { name: 'Nghe lại câu' }).click();
  await replayTo(page, 2);
  // An extra word in the middle: every slot is green, "big" is struck through between "this" and "company".
  await answerBox(page).fill('she has been working at this big company for almost ten years');
  await answerBox(page).press('Enter');
  await expect(panel(page).locator('[data-slot="correct"]')).toHaveCount(11);
  await expect(result(page)).toHaveCount(0); // still not correct
  const extra = panel(page).locator('[data-extra]');
  await expect(extra).toHaveText(['big']);
  await expect(extra).toHaveCSS('color', 'rgb(185, 28, 28)');
  await expect(extra).toHaveCSS('text-decoration-line', 'line-through');
  await expect(page.getByTestId('hint-words')).toHaveText(
    'She has been working at this big company for almost ten years.',
  );

  // A wrong word and an extra word in the same place: "dogs" takes the slot of "cats", "big" is extra.
  await page.getByRole('button', { name: 'Câu sau' }).click();
  await expect(page.getByText('Câu 2 / 2')).toBeVisible();
  await page.getByRole('button', { name: 'Nghe lại câu' }).click();
  await replayTo(page, 2);
  await answerBox(page).fill('i like big dogs');
  await answerBox(page).press('Enter');
  await expect(slot(page, 2)).toHaveAttribute('data-slot', 'wrong');
  await expect(slot(page, 2).locator('[data-wrong-typed]')).toHaveText('dogs');
  await expect(slot(page, 2).locator('[data-placeholder]')).toHaveText('____');
  await expect(panel(page).locator('[data-extra]')).toHaveText(['big']);
  await expect(page.getByTestId('hint-words')).toHaveText('I like big dogs____.');
  await page.getByTestId('hint-panel').screenshot({
    path: '../../specs/fast/20261211-090000-hint-wrong-and-extra-words/hint-wrong-extra.png',
  });

  // The wrong slot can still be revealed (H-08).
  await slot(page, 2).click();
  await expect(slot(page, 2)).toHaveAttribute('data-slot', 'revealed');
  await expect(slot(page, 2)).toHaveText('cats');
  await context.close();
});

test('the legend is a tooltip of "(!)" and a wrong word sits on its placeholder @fast-20261211-160449', async ({
  browser,
}) => {
  const backend = new FakeBackend([seg(1, 1, 4, 'I like cats very much.', 'Tôi rất thích mèo.')]);
  const context = await browser.newContext({ ...devices['Desktop Chrome'] });
  await prepare(context, backend);
  const page = await context.newPage();
  await page.goto(lessonUrl);
  await page.getByRole('button', { name: 'Nghe lại câu' }).click();
  await replayTo(page, 2);
  await answerBox(page).fill('i like dogs');
  await answerBox(page).press('Enter');
  await expect(slot(page, 2)).toHaveAttribute('data-slot', 'wrong');

  // The legend is hidden until the "(!)" button is hovered or focused.
  const info = panel(page).getByRole('button', { name: 'Chú thích màu gợi ý' });
  const tip = page.getByRole('tooltip');
  await expect(info).toBeVisible();
  await expect(tip).toBeHidden();
  await info.hover();
  await expect(tip).toBeVisible();
  await expect(tip).toContainText('đỏ gạch ngang từ gõ sai');
  await page.locator('main').screenshot({
    path: '../../specs/fast/20261211-160449-hint-legend-tooltip-and-underline/hint-legend-tooltip.png',
  });
  await page.mouse.move(0, 0);
  await expect(tip).toBeHidden();
  await info.focus();
  await expect(tip).toBeVisible();
  await answerBox(page).focus();
  await expect(tip).toBeHidden();

  // The struck word and its placeholder share one line, on the line of the empty slots' placeholders.
  const box = async (sel: string) => {
    const b = await panel(page).locator(sel).first().boundingBox();
    if (!b) throw new Error(`no box for ${sel}`);
    return b;
  };
  const typed = await box('[data-slot-index="2"] [data-wrong-typed]');
  const under = await box('[data-slot-index="2"] [data-placeholder]');
  const empty = await box('[data-slot-index="3"]');
  expect(Math.abs(typed.y - under.y)).toBeLessThanOrEqual(1);
  expect(Math.abs(under.y + under.height - (empty.y + empty.height))).toBeLessThanOrEqual(1);
  await panel(page).screenshot({
    path: '../../specs/fast/20261211-160449-hint-legend-tooltip-and-underline/hint-wrong-underline.png',
  });

  // Level 3: the first letter of the wrong slot is a small letter before it; empty slots keep "v___".
  await replayTo(page, 6);
  await answerBox(page).press('Enter');
  await expect(slot(page, 2).locator('[data-first-letter]')).toHaveText('c');
  await expect(slot(page, 2).locator('[data-placeholder]')).toHaveText('____');
  await expect(slot(page, 3)).toHaveText('v___');
  await panel(page).screenshot({
    path: '../../specs/fast/20261211-160449-hint-legend-tooltip-and-underline/hint-wrong-level3.png',
  });
  await context.close();
});

test('@fast-20261223-102117 the first hint opens at the 3rd play, or after 2 wrong checks', async ({ browser }) => {
  const context = await browser.newContext({ ...devices['Desktop Chrome'] });
  await prepare(context, new FakeBackend([seg(1, 1, 6, MARIA, 'Maria là người duy nhất tin…', ['Maria'])]));
  const page = await context.newPage();
  await page.goto(lessonUrl);
  await expect(page.getByText('Câu 1 / 1')).toBeVisible();

  // Replays: 1 replay is not enough, the 3rd play (2 replays) opens level 1.
  await page.getByRole('button', { name: 'Nghe lại câu' }).click(); // first play: not counted
  await replayTo(page, 1);
  await expect(panel(page)).toHaveCount(0);
  await replayTo(page, 2);
  await expect(replayNumber(page)).toHaveCSS('color', LEVEL_RGB[1] ?? '');
  await expect(unlockMessage(page)).toBeVisible();
  await expect(panel(page)).toBeVisible();
  await context.close();

  // Wrong checks, no replay: the 2nd wrong check opens level 1.
  const context2 = await browser.newContext({ ...devices['Desktop Chrome'] });
  await prepare(context2, new FakeBackend([seg(1, 1, 6, MARIA, 'Maria là người duy nhất tin…', ['Maria'])]));
  const page2 = await context2.newPage();
  await page2.goto(lessonUrl);
  await expect(page2.getByText('Câu 1 / 1')).toBeVisible();
  await answerBox(page2).fill('maria was');
  await answerBox(page2).press('Enter');
  await expect(page2.getByText('Chưa đúng')).toBeVisible();
  await expect(panel(page2)).toHaveCount(0);
  await answerBox(page2).press('Enter');
  await expect(unlockMessage(page2)).toBeVisible();
  await expect(slot(page2, 0)).toHaveText('Maria');
  await expect(slot(page2, 1)).toHaveText('was');
  await expect(replayNumber(page2)).toHaveText('0');
  await context2.close();
});
