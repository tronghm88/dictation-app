// Spec 007: dictation never depends on the quiz (constitution VI). These need a real browser:
// only there can a re-render run between two listeners of one input event.
import { devices, expect, test } from '@playwright/test';
import { answerBox, FakeBackend, lessonUrl, prepare, VIDEO_ID } from './support';

const QUIZ_URL = `**/api/videos/${VIDEO_ID}/quiz`;

const quiz = {
  lesson: { videoId: VIDEO_ID, title: 'Small talk', source: 'youtube', youtubeId: 'abcdefghijk', durationS: 60, level: 'B1', levelIsEstimate: false },
  state: 'ready',
  canRecreate: false,
  lastTab: null,
  hasDictationProgress: false,
  limits: { listens: 2, shortPlays: 3, fullSpeeds: [1], laterSpeeds: [0.75, 1] },
  questions: [],
  openTry: null,
  results: { first: null, latest: null },
};

// `fill` sends an `input` event with no key press before it, like voice input or a paste: a state
// change in an earlier listener of that event once reset the box.
test('text that arrives without a key press is kept when the quiz read fails', async ({ browser }) => {
  const context = await browser.newContext({ ...devices['Desktop Chrome'] });
  await prepare(context, new FakeBackend());
  await context.route(QUIZ_URL, (route) => route.fulfill({ status: 500, contentType: 'application/json', body: '{}' }));
  const page = await context.newPage();
  await page.goto(lessonUrl);
  await expect(page.getByText('Câu 1 / 3')).toBeVisible();
  await expect(answerBox(page)).toBeEnabled();
  await answerBox(page).fill('i am');
  await expect(answerBox(page)).toHaveValue('i am');
  await answerBox(page).pressSequentially(' here');
  await expect(answerBox(page)).toHaveValue('i am here');
  await expect(page.getByRole('tablist')).toHaveCount(0);
  await context.close();
});

test('a late quiz answer does not change the page under a learner who is typing', async ({ browser }) => {
  const context = await browser.newContext({ ...devices['Desktop Chrome'] });
  await prepare(context, new FakeBackend());
  let answer: () => Promise<void> = () => Promise.resolve();
  const asked = new Promise<void>((resolve) => {
    void context.route(QUIZ_URL, (route) => {
      answer = () => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(quiz) });
      resolve();
    });
  });
  const page = await context.newPage();
  await page.goto(lessonUrl);
  await asked;
  // Shown without the quiz after about 3 s.
  await expect(page.getByText('Câu 1 / 3')).toBeVisible({ timeout: 10_000 });
  await expect(answerBox(page)).toBeEnabled();
  await answerBox(page).fill('i am');
  await expect(answerBox(page)).toHaveValue('i am');
  const answered = page.waitForResponse(QUIZ_URL);
  await answer();
  await answered;
  await answerBox(page).pressSequentially(' here');
  await expect(answerBox(page)).toHaveValue('i am here');
  await expect(page.getByRole('tablist')).toHaveCount(0);
  await context.close();
});
