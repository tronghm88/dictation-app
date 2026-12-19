// Spec 005 US2 end to end (T062): a moderator opens a library lesson, clicks "Sửa bài học", splits
// a long sentence at a word gap, trims a sentence (nudge and typed time), deletes a silent
// sentence, edits a word and saves; a learner who had the lesson open is told the lesson changed
// (`409 lesson_updated` on the progress save), the lesson reloads and has the new sentences.
// The backend is an in-memory fake (editorSupport.ts); the YouTube player is a stub.
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { lessonUrl } from './support';
import { EditorBackend, SID, openUser, row, sentence, sentenceList, spreadWords } from './editorSupport';

const LONG = 'We went to the market early in the morning and then we walked home together';

function lesson() {
  return new EditorBackend([
    // 18 s: "Quá dài" (longer than 15 s).
    sentence(1, 1, 19, spreadWords(LONG, 1, 19)),
    sentence(2, 20, 22, spreadWords('It was sunny.', 20, 22)),
    // One short word in 4 s: "Có đoạn im lặng".
    sentence(3, 23, 27, [{ w: 'Um', start: 23.1, end: 23.4, score: 0.4 }]),
    sentence(4, 28, 30, spreadWords('The weather is nice todya.', 28, 30)),
  ]);
}

const ytSeeks = (page: Page) =>
  page.evaluate(() =>
    (window as unknown as { __ytCalls: string[] }).__ytCalls
      .filter((c) => c.startsWith('seek '))
      .map((c) => Number(c.slice(5))),
  );

test('a moderator splits, trims, deletes and edits a word, saves; the learner gets the new sentences', async ({
  browser,
}) => {
  const backend = lesson();
  backend.reloadDelayMs = 1500;

  // A learner has the lesson open on the old timeline (version 0).
  const learner = await openUser(browser, backend, false);
  await learner.page.goto(lessonUrl);
  await expect(learner.page.getByText('Câu 1 / 4')).toBeVisible();
  await expect(learner.page.getByRole('link', { name: /^Sửa bài học/ })).toHaveCount(0);

  // The moderator opens the library lesson and its editor.
  const mod = await openUser(browser, backend, true);
  const page = mod.page;
  await page.goto(lessonUrl);
  await page.getByRole('link', { name: /^Sửa bài học/ }).click();
  await expect(page).toHaveURL(/\/edit$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Small talk' })).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Timeline' })).toHaveAttribute('aria-selected', 'true');
  await expect(sentenceList(page).getByRole('option')).toHaveCount(4);
  await expect(row(page, 'market')).toContainText('Quá dài');
  await expect(row(page, 'Um')).toContainText('Có đoạn im lặng');

  // Split the long sentence (selected first) at the gap after "morning".
  await expect(page.getByRole('heading', { level: 2, name: 'Câu 1' })).toBeVisible();
  await page.getByRole('button', { name: 'Tách câu tại đây: sau “morning”' }).click();
  await expect(sentenceList(page).getByRole('option')).toHaveCount(5);
  await expect(row(page, 'market')).not.toContainText('Quá dài');
  await expect(row(page, 'walked home')).toHaveCount(1);
  await expect(page.getByRole('status').filter({ hasText: 'Bạn có thay đổi chưa lưu.' })).toBeVisible();

  // Trim "It was sunny.": start +0,1 s, end typed.
  await row(page, 'It was sunny.').click();
  await expect(page.getByRole('heading', { level: 2, name: 'Câu 3' })).toBeVisible();
  await page.getByRole('button', { name: 'Tiến đầu câu 0,1 giây' }).click();
  await expect(page.getByRole('textbox', { name: 'Đầu câu' })).toHaveValue('0:20,10');
  const end = page.getByRole('textbox', { name: 'Cuối câu' });
  await end.fill('21,8');
  await end.press('Enter');
  await expect(end).toHaveValue('0:21,80');
  await expect(row(page, 'It was sunny.')).toContainText('0:20,10–0:21,80');

  // Delete the silent sentence.
  await row(page, 'Um').click();
  await page.getByRole('button', { name: 'Xoá câu' }).click();
  await expect(sentenceList(page).getByRole('option')).toHaveCount(4);
  await expect(row(page, 'Um')).toHaveCount(0);

  // Edit a word of the last sentence.
  await row(page, 'todya.').click();
  await page.getByRole('button', { name: 'Sửa từ todya.' }).click();
  const word = page.getByRole('textbox', { name: 'Sửa từ', exact: true });
  await word.fill('today.');
  await word.press('Enter');
  await expect(row(page, 'The weather is nice today.')).toHaveCount(1);

  // Save: the whole list with the version the editor loaded.
  await page.getByRole('button', { name: 'Lưu', exact: true }).click();
  await expect(page.getByText('Đã lưu. Học viên sẽ thấy câu mới khi mở lại bài.')).toBeVisible();
  expect(backend.timelinePuts).toHaveLength(1);
  const put = backend.timelinePuts[0]!;
  expect(put.baseVersion).toBe(0);
  expect(
    put.sentences.map((s) => ({ id: s.id, start: s.start, end: s.end, text: s.words.map((w) => w.w).join(' ') })),
  ).toEqual([
    { id: undefined, start: 1, end: put.sentences[0]!.words.at(-1)!.end, text: 'We went to the market early in the morning' },
    { id: undefined, start: put.sentences[1]!.words[0]!.start, end: 19, text: 'and then we walked home together' },
    { id: SID(2), start: 20.1, end: 21.8, text: 'It was sunny.' },
    { id: SID(4), start: 28, end: 30, text: 'The weather is nice today.' },
  ]);
  // The changed word lost its recogniser score; the others keep theirs.
  expect(put.sentences[3]!.words.map((w) => w.score)).toEqual([0.9, 0.9, 0.9, 0.9, null]);
  expect(put.sentences[1]!.words[0]!.start).toBeGreaterThan(put.sentences[0]!.end);
  await expect(page.getByRole('button', { name: 'Lưu', exact: true })).toBeDisabled();
  await mod.context.close();

  // The learner moves on: the position save sends the old timelineVersion and gets
  // `409 lesson_updated`; the page says so and reloads the lesson.
  const lp = learner.page;
  const outline = lp.getByRole('navigation', { name: 'Các câu trong bài' });
  await outline.getByRole('button', { name: /^Câu 2\b/ }).click();
  await expect(lp.getByRole('status').filter({ hasText: 'Bài học vừa được cập nhật. Đang tải lại…' })).toBeVisible();
  expect(backend.progressPuts[0]).toMatchObject({ currentSegmentIdx: 1, timelineVersion: 0 });
  await expect(lp.getByText('Bài học vừa được cập nhật. Đang tải lại…')).toHaveCount(0);
  await expect(lp.getByText('Câu 1 / 4')).toBeVisible();

  // The reloaded lesson has the new sentences: sentence 2 is now the second half of the split.
  await outline.getByRole('button', { name: /^Câu 2\b/ }).click();
  await expect(lp.getByText('Câu 2 / 4')).toBeVisible();
  await expect.poll(() => backend.progressPuts.at(-1)).toMatchObject({ currentSegmentIdx: 1, timelineVersion: 1 });
  await lp.getByRole('button', { name: 'Nghe lại câu' }).click();
  // Old sentence 2 started at 20 s; the new one starts at "and" (about 11.8 s).
  await expect.poll(async () => (await ytSeeks(lp)).at(-1)).toBeLessThan(12.5);
  expect((await ytSeeks(lp)).at(-1)).toBeGreaterThan(11);
  await learner.context.close();
});
