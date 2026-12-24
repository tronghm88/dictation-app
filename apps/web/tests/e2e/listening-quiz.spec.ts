// Spec 007 T077: one full try of the listening quiz (US1) on a desktop and on a phone viewport,
// with a stubbed quiz and player (tests/e2e/support.ts).
import { devices, expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { FakeBackend, FakeQuiz, lessonUrl, prepare } from './support';

const SENTENCE = 'We are sitting in the garden.';

const option = (page: Page, question: RegExp, name: string) =>
  page.getByRole('group', { name: question }).getByRole('radio', { name });
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const scoreCard = (page: Page, name: string) => page.getByText(name, { exact: true }).locator('..');

async function fullTry(page: Page, quiz: FakeQuiz) {
  // The quiz never downloads the lesson with its transcript (FR-021).
  const lessonReads: string[] = [];
  page.on('request', (r) => {
    if (r.url().endsWith('/lesson')) lessonReads.push(r.url());
  });
  await page.goto(lessonUrl);
  // Nothing practised yet: the quiz is the first step.
  await expect(page.getByRole('tab', { name: '1 · Nghe hiểu' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('radio')).toHaveCount(9);
  await expect(page.getByTestId('caption-cover')).toHaveCount(0);
  await expect(page.getByText(SENTENCE)).toHaveCount(0);

  // Listen 1: answers while listening, no seek bar; the media ends by itself.
  await button(page, 'Nghe lượt 1').click();
  await expect(page.getByText('Lượt 1/2')).toBeVisible();
  await expect(button(page, 'Tạm dừng')).toBeVisible();
  await expect(page.getByRole('slider')).toHaveCount(0);
  await option(page, /What is the talk about/, 'Age').check();
  await option(page, /How old is the speaker/, 'Thirty').check();

  // Listen 2 at the slower speed; a changed answer counts for the final score only.
  await expect(button(page, 'Nghe lượt 2')).toBeVisible({ timeout: 10_000 });
  await page.getByRole('combobox', { name: 'Tốc độ' }).selectOption('0.75');
  await button(page, 'Nghe lượt 2').click();
  await expect(page.getByText('Lượt 2/2')).toBeVisible();
  await option(page, /How old is the speaker/, 'Twenty').check();

  // Short parts after listen 2.
  await expect(page.getByText('Còn 3 lần nghe đoạn ngắn')).toBeVisible({ timeout: 10_000 });
  await button(page, '0:00–0:02').click();
  await expect(page.getByText('Còn 2 lần nghe đoạn ngắn')).toBeVisible();

  // One question is left blank: confirm, then submit.
  await button(page, 'Nộp bài').click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('Còn 1 câu chưa trả lời. Nộp bài?');
  await dialog.getByRole('button', { name: 'Nộp bài' }).click();

  await expect(scoreCard(page, 'Điểm lần nghe đầu')).toContainText('33');
  await expect(scoreCard(page, 'Điểm cuối')).toContainText('67');
  await expect(page.getByText(/Đã nghe 2 lượt · 1 lần nghe đoạn ngắn/)).toBeVisible();
  await expect(page.getByTestId('quiz-result-question')).toHaveCount(3);
  await expect(page.getByTestId('quiz-result-question').first()).toContainText('Đáp án đúng: Age');
  await expect(page.getByRole('heading', { name: 'Transcript' })).toBeVisible();
  await expect(page.getByText(SENTENCE).first()).toBeVisible();
  await expect(page.getByTestId('caption-cover')).toHaveCount(0);
  // Free listening now: any part, with a seek bar.
  await expect(page.getByRole('slider', { name: 'Vị trí' })).toBeVisible();

  expect(quiz.results).toHaveLength(1);
  expect(quiz.results[0]).toMatchObject({ listensUsed: 2, shortPlaysUsed: 1 });

  // The result is still there after a reload.
  await page.reload();
  await expect(scoreCard(page, 'Điểm cuối')).toContainText('67');
  expect(lessonReads).toEqual([]);
}

test('desktop: a full try of the listening quiz, then dictation on the other tab', async ({ browser }) => {
  const backend = new FakeBackend();
  backend.quiz = new FakeQuiz();
  const context = await browser.newContext({ ...devices['Desktop Chrome'] });
  await prepare(context, backend);
  const page = await context.newPage();
  await fullTry(page, backend.quiz);

  await page.getByRole('tab', { name: '2 · Nghe chép' }).click();
  await expect(page.getByText('Câu 1 / 3')).toBeVisible();
  await expect(button(page, 'Nghe lại câu')).toBeEnabled();
  await expect.poll(() => backend.quiz?.savedTabs.at(-1)).toBe('dictation');
  await context.close();
});

test('phone: a full try of the listening quiz; dictation asks for a computer', async ({ browser }) => {
  const backend = new FakeBackend();
  backend.quiz = new FakeQuiz();
  const context = await browser.newContext({ ...devices['Pixel 7'] });
  await prepare(context, backend);
  const page = await context.newPage();
  await fullTry(page, backend.quiz);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);

  await page.getByRole('tab', { name: '2 · Nghe chép' }).click();
  await expect(page.getByRole('heading', { name: 'Hãy dùng máy tính để luyện nghe chép' })).toBeVisible();
  await context.close();
});
