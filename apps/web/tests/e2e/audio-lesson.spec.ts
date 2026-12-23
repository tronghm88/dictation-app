// Spec 002 US2 end to end (T044): an audio lesson plays from the (stubbed) audio store with a
// real `<audio>` element and the same controller, controls, hints and resume as a video lesson.
// The backend and the store are stubbed by route interception (support.ts); no api is needed.
import { devices, expect, test } from '@playwright/test';
import type { BrowserContext, Page } from '@playwright/test';
import { FakeBackend, answerBox, counter, lessonUrl, prepare } from './support';

/** Records every `currentTime` assignment of media elements in `window.__audioSeeks`. */
const RECORD_SEEKS = `
(() => {
  window.__audioSeeks = [];
  const d = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'currentTime');
  Object.defineProperty(HTMLMediaElement.prototype, 'currentTime', {
    configurable: true,
    get() { return d.get.call(this); },
    set(v) { window.__audioSeeks.push(Math.round(v * 100) / 100); d.set.call(this, v); },
  });
})();
`;

interface AudioState {
  t: number;
  paused: boolean;
  rate: number;
  seeks: number[];
}

const audioState = (page: Page) =>
  page.evaluate((): AudioState => {
    const a = document.querySelector('audio');
    return {
      t: a?.currentTime ?? -1,
      paused: a?.paused ?? true,
      rate: a?.playbackRate ?? 0,
      seeks: (window as unknown as { __audioSeeks: number[] }).__audioSeeks.slice(),
    };
  });

async function openAudioLesson(context: BrowserContext, backend: FakeBackend) {
  await prepare(context, backend);
  await context.addInitScript(RECORD_SEEKS);
  const page = await context.newPage();
  const youtubeRequests: string[] = [];
  page.on('request', (r) => {
    if (new URL(r.url()).hostname.endsWith('youtube.com')) youtubeRequests.push(r.url());
  });
  await page.goto(lessonUrl);
  await expect(page.getByRole('heading', { level: 1, name: 'Small talk' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Nghe lại câu' })).toBeEnabled();
  return { page, youtubeRequests };
}

test('audio lesson: placeholder, sentence stop, speeds, range, shortcuts, check and resume', async ({
  browser,
}) => {
  const backend = new FakeBackend();
  backend.source = 'audio';
  const desktop = await browser.newContext({ ...devices['Desktop Chrome'] });
  const { page, youtubeRequests } = await openAudioLesson(desktop, backend);

  // Placeholder with the title where the video is; no YouTube player, no caption cover.
  const placeholder = page.getByTestId('audio-placeholder');
  await expect(placeholder).toBeVisible();
  await expect(placeholder.getByText('Small talk')).toBeVisible();
  await expect(page.getByTestId('yt-stub')).toHaveCount(0);
  await expect(page.getByTestId('caption-cover')).toHaveCount(0);
  expect(youtubeRequests).toEqual([]);
  expect(backend.audioUrlRequests).toBe(1);

  // Sentence 1 (1.0–2.5 s, next at 3.0 s): plays from 0.8 s and stops at 2.7 s (pad 0.2 s).
  await page.getByRole('button', { name: 'Nghe lại câu' }).click();
  await expect.poll(async () => (await audioState(page)).seeks).toContain(0.8);
  await expect
    .poll(async () => {
      const s = await audioState(page);
      return s.paused && s.t > 2.6;
    })
    .toBe(true);
  expect((await audioState(page)).t).toBeLessThan(2.85);
  await expect(counter(page)).toHaveText('nghe lại 0 lần / kiểm tra 0 lần');

  // Tab replays at the primary speed; Shift+Tab at the secondary speed. Both count.
  await page.getByRole('combobox', { name: 'Tốc độ phụ' }).selectOption('0.5');
  await answerBox(page).focus();
  await page.keyboard.press('Tab');
  await expect(counter(page)).toHaveText('nghe lại 1 lần / kiểm tra 0 lần');
  await expect.poll(async () => (await audioState(page)).rate).toBe(1);
  await page.keyboard.press('Shift+Tab');
  await expect(counter(page)).toHaveText('nghe lại 2 lần / kiểm tra 0 lần');
  await expect.poll(async () => (await audioState(page)).rate).toBe(0.5);

  // Range: start moved by 0.5 s → plays from 1.5 − 0.2 = 1.3 s.
  await page.getByRole('slider', { name: 'Bắt đầu đoạn' }).focus();
  await page.keyboard.press('Shift+ArrowRight');
  await page.getByRole('button', { name: 'Nghe lại câu' }).click();
  await expect.poll(async () => (await audioState(page)).seeks).toContain(1.3);
  await expect
    .poll(async () => {
      const s = await audioState(page);
      return s.paused && s.t > 2.6;
    })
    .toBe(true);
  await page.getByRole('button', { name: 'Chọn lại cả câu' }).click();

  // "Hide video" hides the placeholder and shows it again.
  await page.getByRole('button', { name: 'Ẩn video' }).click();
  await expect(placeholder).toHaveCount(0);
  await page.getByRole('button', { name: 'Ẩn video' }).click();
  await expect(page.getByTestId('audio-placeholder')).toBeVisible();

  // Check: correct → stays; "Tiếp theo" opens the next sentence, which plays from 2.8 s.
  await answerBox(page).fill('I am twenty');
  await answerBox(page).press('Enter');
  await expect.poll(() => backend.finishes.length).toBe(1);
  expect(backend.finishes[0]).toMatchObject({ outcome: 'completed' });
  await expect(page.getByText('Câu 1 / 3')).toBeVisible();
  await page.getByRole('button', { name: 'Tiếp theo ⏎' }).click();
  await expect(page.getByText('Câu 2 / 3')).toBeVisible();
  await expect.poll(async () => (await audioState(page)).seeks).toContain(2.8);
  await expect.poll(() => backend.currentSegmentIdx).toBe(1);

  // Alt+↑ goes back to the previous sentence, Alt+↓ forward again.
  await answerBox(page).press('Alt+ArrowUp');
  await expect(page.getByText('Câu 1 / 3')).toBeVisible();
  await answerBox(page).press('Alt+ArrowDown');
  await expect(page.getByText('Câu 2 / 3')).toBeVisible();
  await expect.poll(() => backend.currentSegmentIdx).toBe(1);
  await desktop.close();

  // Another browser: the lesson continues at sentence 2 with the audio placeholder.
  const other = await browser.newContext({ ...devices['Desktop Chrome'] });
  const resumed = await openAudioLesson(other, backend);
  await expect(resumed.page.getByText('Câu 2 / 3')).toBeVisible();
  await expect(resumed.page.getByTestId('audio-placeholder')).toBeVisible();
  await resumed.page.getByRole('button', { name: 'Nghe lại câu' }).click();
  await expect.poll(async () => (await audioState(resumed.page)).seeks).toContain(2.8);
  await other.close();
});
