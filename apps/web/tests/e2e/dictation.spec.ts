// US2 end to end (T065): desktop dictation at hint level 0 with a stubbed YouTube player and a
// stubbed backend (route interception), so it runs without the api and without the internet.
import { devices, expect, test } from '@playwright/test';
import { FakeBackend, SEG, answerBox, counter, lessonUrl, prepare, result, seg } from './support';

test('desktop dictation: check, skip, correct the answer, resume in a new browser @fast-20261223-105847', async ({ browser }) => {
  const backend = new FakeBackend();
  const desktop = await browser.newContext({ ...devices['Desktop Chrome'] });
  await prepare(desktop, backend);
  const page = await desktop.newPage();
  await page.goto(lessonUrl);

  await expect(page.getByRole('heading', { level: 1, name: 'Small talk' })).toBeVisible();
  await expect(page.getByText('Câu 1 / 3')).toBeVisible();
  // Captions are off in the player (H-10).
  await expect(page.getByTestId('yt-stub')).toHaveAttribute('data-vars', /"cc_load_policy":0/);

  // Sentence 1: play (first play is not counted), type "I am twenty", Enter → correct.
  // (Contractions are kept since 2026-12-10, so "I'm twenty" would not match "I am 20.")
  await page.getByRole('button', { name: 'Nghe lại câu' }).click();
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __ytCalls: string[] }).__ytCalls))
    .toContain('seek 0.80');
  await expect(counter(page)).toHaveText('nghe lại 0 lần / kiểm tra 0 lần');
  await answerBox(page).fill('I am twenty');
  await answerBox(page).press('Enter');
  await expect.poll(() => backend.finishes.length).toBe(1);
  expect(backend.finishes[0]).toMatchObject({ outcome: 'completed', firstSubmitText: 'I am twenty' });

  // Correct → the result stays to be read (#20261223-105847); Enter opens the next sentence,
  // which plays after 1 s (#20261210-104042).
  await expect(result(page).getByText('Chính xác!')).toBeVisible();
  await page.waitForTimeout(1500);
  await expect(page.getByText('Câu 1 / 3')).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(page.getByText('Câu 2 / 3')).toBeVisible();
  await expect(page.getByRole('status', { name: 'Kết quả câu trước' })).toHaveText(
    '✅ Câu 1 chính xác · 100 điểm',
  );
  await expect.poll(() => backend.currentSegmentIdx).toBe(1);
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __ytCalls: string[] }).__ytCalls))
    .toContain('seek 2.80');
  await expect(counter(page)).toHaveText('nghe lại 0 lần / kiểm tra 0 lần');

  // Sentence 2: skip, then correct the answer to 6 words.
  await page.getByRole('button', { name: 'Bỏ qua' }).click();
  await expect(result(page).getByText('Đã bỏ qua')).toBeVisible();
  await expect(result(page).getByText('She sells sea shells.')).toBeVisible();
  await page.getByRole('button', { name: 'Sửa đáp án' }).click();
  await page.getByRole('textbox', { name: 'Đáp án đúng' }).fill('She sells shells on the shore.');
  await page.getByRole('button', { name: 'Lưu đáp án' }).click();
  await expect(result(page).getByText('She sells shells on the shore.')).toBeVisible();
  expect(backend.segmentPatches).toEqual([{ editedText: 'She sells shells on the shore.' }]);

  // Redo the corrected sentence: grading uses the corrected answer (F-16).
  await page.getByRole('button', { name: 'Làm lại câu này' }).click();
  await answerBox(page).fill('she sells shells on the shore');
  await answerBox(page).press('Enter');
  await page.getByRole('button', { name: 'Tiếp theo ⏎' }).click();

  // Sentence 3 (reached by the correct answer): the automatic play is its first play;
  // then one replay and one wrong check (still level 0: 2 replays would open the first hint,
  // #20261223-102117), then leave.
  await expect(page.getByText('Câu 3 / 3')).toBeVisible();
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __ytCalls: string[] }).__ytCalls))
    .toContain('seek 5.80');
  await page.getByRole('button', { name: 'Nghe lại câu' }).click();
  await expect(counter(page)).toHaveText('nghe lại 1 lần / kiểm tra 0 lần');
  await answerBox(page).fill('the whether is');
  await answerBox(page).press('Enter');
  await expect(page.getByText('Chưa đúng')).toBeVisible();
  await expect(counter(page)).toHaveText('nghe lại 1 lần / kiểm tra 1 lần');
  await expect
    .poll(() => backend.patches.some((p) => p.replaysFull === 1 && p.submits === 1), { timeout: 5000 })
    .toBe(true);
  // Typed text is never saved while practising (clarification Q3).
  expect(JSON.stringify(backend.patches)).not.toContain('whether');
  await desktop.close();

  // Long practice of sentence 3 with a replayed range, saved before leaving.
  const open = backend.attempts.find((a) => a.segmentId === SEG(3) && a.status === 'in_progress');
  if (!open) throw new Error('No open attempt for sentence 3');
  Object.assign(open, { replaysPartial: 1, partialRanges: [{ fromS: 6.2, toS: 7 }], timeSpentMs: 600_000 });

  // Another browser: same sentence, counts restored, empty input (FR-032, FR-032b).
  const other = await browser.newContext({ ...devices['Desktop Chrome'] });
  await prepare(other, backend);
  const page2 = await other.newPage();
  await page2.goto(lessonUrl);
  await expect(page2.getByText('Câu 3 / 3')).toBeVisible();
  await expect(counter(page2)).toHaveText('nghe lại 1 lần / kiểm tra 1 lần');
  await expect(answerBox(page2)).toHaveValue('');
  // The next save continues the saved time and ranges instead of this browser's values only.
  const before = backend.patches.length;
  await page2.getByRole('button', { name: 'Nghe lại câu' }).click();
  await expect(counter(page2)).toHaveText('nghe lại 2 lần / kiểm tra 1 lần');
  await expect.poll(() => backend.patches.length, { timeout: 5000 }).toBeGreaterThan(before);
  const resumed = backend.patches.at(-1) ?? {};
  expect(resumed).toMatchObject({ replaysFull: 2, partialRanges: [{ fromS: 6.2, toS: 7 }] });
  expect(Number(resumed.timeSpentMs)).toBeGreaterThanOrEqual(600_000);
  await other.close();
});

test('scores after reload; restart lesson starts a new pass and keeps old attempts (FR-032a)', async ({
  browser,
}) => {
  const backend = new FakeBackend();
  const desktop = await browser.newContext({ ...devices['Desktop Chrome'] });
  await prepare(desktop, backend);
  const page = await desktop.newPage();
  await page.goto(lessonUrl);
  const outline = page.getByRole('navigation', { name: 'Các câu trong bài' });

  // Finish the lesson: sentence 1 correct, sentences 2 and 3 skipped.
  await expect(page.getByText('Câu 1 / 3')).toBeVisible();
  await answerBox(page).fill('I am twenty');
  await answerBox(page).press('Enter');
  await page.getByRole('button', { name: 'Tiếp theo ⏎' }).click();
  await expect(page.getByText('Câu 2 / 3')).toBeVisible();
  await page.getByRole('button', { name: 'Bỏ qua', exact: true }).click();
  await expect(result(page).getByText('Đã bỏ qua')).toBeVisible();
  await page.getByRole('button', { name: 'Tiếp theo ⏎' }).click();
  await expect(page.getByText('Câu 3 / 3')).toBeVisible();
  await page.getByRole('button', { name: 'Bỏ qua', exact: true }).click();
  await expect(page.getByText('Bạn đã hoàn thành bài học này!')).toBeVisible();
  await expect.poll(() => backend.finishes.length).toBe(3);

  // Reload: the score comes from the lesson (segmentScore).
  await page.reload();
  await expect(page.getByText('Câu 3 / 3')).toBeVisible();
  await expect(outline.getByRole('heading')).toHaveText('Các câu (3/3)');
  await expect(outline.getByRole('listitem').first()).toContainText('100 điểm');
  await outline.getByRole('button', { name: /^Câu 1 / }).click();
  await expect(page.getByText('Câu 1 / 3')).toBeVisible();
  await expect(result(page).getByText('100')).toBeVisible();

  // Restart: the api starts a new pass; the page shows it from the server.
  await page.getByRole('button', { name: 'Bắt đầu lại bài học' }).click();
  await expect.poll(() => backend.restarts).toBe(1);
  await expect(outline.getByRole('heading')).toHaveText('Các câu (0/3)');
  await expect(page.getByText('Câu 1 / 3')).toBeVisible();
  await expect(counter(page)).toHaveText('nghe lại 0 lần / kiểm tra 0 lần');
  await expect(outline).not.toContainText('điểm');
  expect(backend.attempts).toHaveLength(3);

  // The new pass survives a reload; old attempts are still there.
  await page.reload();
  await expect(outline.getByRole('heading')).toHaveText('Các câu (0/3)');
  await expect(page.getByText('Câu 1 / 3')).toBeVisible();
  expect(backend.attempts.every((a) => a.status !== 'in_progress')).toBe(true);
  await desktop.close();
});

test('phone: shows the desktop-only message and no player or input (FR-082)', async ({ browser }) => {
  const backend = new FakeBackend();
  const phone = await browser.newContext({ ...devices['Pixel 7'] });
  await prepare(phone, backend);
  const page = await phone.newPage();
  await page.goto(lessonUrl);

  await expect(page.getByRole('heading', { name: 'Hãy dùng máy tính để luyện nghe chép' })).toBeVisible();
  await expect(page.getByRole('textbox')).toHaveCount(0);
  await expect(page.getByTestId('yt-stub')).toHaveCount(0);
  await phone.close();
});

test('@fast-20261211-165505 the padding stops at the middle of a short silence between sentences', async ({
  browser,
}) => {
  // "dog," ends at 2.10 s and "it" starts at 2.18 s: with a fixed 200 ms padding sentence 1 played
  // "it" and sentence 2 replayed the end of "dog".
  const backend = new FakeBackend([
    seg(1, 1, 2.1, 'I like this big dog,', 'Tôi thích con chó to này,'),
    seg(2, 2.18, 4, 'it is my first present from my mom.', 'nó là món quà đầu tiên mẹ tặng tôi.'),
  ]);
  const context = await browser.newContext({ ...devices['Desktop Chrome'] });
  await prepare(context, backend);
  const page = await context.newPage();
  await page.goto(lessonUrl);

  await page.getByRole('button', { name: 'Nghe lại câu' }).click();
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __ytCalls: string[] }).__ytCalls))
    .toContain('seek 0.80'); // first sentence: full padding before it
  await answerBox(page).fill('I like this big dog');
  await answerBox(page).press('Enter');

  // Sentence 2 plays by itself and starts at 2.14 s, not at 1.98 s.
  await page.getByRole('button', { name: 'Tiếp theo ⏎' }).click();
  await expect(page.getByText('Câu 2 / 2')).toBeVisible();
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __ytCalls: string[] }).__ytCalls))
    .toContain('seek 2.14');
  const calls = await page.evaluate(() => (window as unknown as { __ytCalls: string[] }).__ytCalls);
  expect(calls).not.toContain('seek 1.98');
});
