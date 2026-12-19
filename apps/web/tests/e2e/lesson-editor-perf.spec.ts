// Spec 005 SC-007 check (T063): the Timeline section of a 30-minute lesson with 400 sentences
// (12 words each) opens in under 2 s and scrolls without visible delay. Numbers are printed and
// recorded in specs/005-moderator-lesson-editor/research.md (R10 note).
//
// Method: a warm-up load (Vite compiles the editor chunk once), then 3 measured loads in new
// pages. "Interactive" = the 400 rows are in the DOM, painted (first animation frame after they
// appear, timed from the navigation start) and a click on row 200 selects it (click-to-selected
// time measured separately). Scrolling: the list is scrolled top to bottom and back in steps of
// 120 px per animation frame while the gaps between animation frames are recorded. The same is
// repeated with a 4× CPU slowdown (Chrome DevTools emulation) as a stand-in for a slower laptop.
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { EditorBackend, editorUrl, openUser, sentence, sentenceList, spreadWords } from './editorSupport';

const SENTENCES = 400;
const WORDS = [
  'the', 'people', 'in', 'this', 'small', 'town', 'like', 'to', 'walk', 'along', 'the', 'river',
  'every', 'morning', 'before', 'work', 'and', 'talk', 'about', 'weather', 'news',
];

function longLesson() {
  // 1800 s / 400 = 4.5 s per sentence: 4 s of speech and a 0.5 s pause.
  const list = Array.from({ length: SENTENCES }, (_, i) => {
    const start = i * 4.5;
    const text = Array.from({ length: 12 }, (_, k) => WORDS[(i + k) % WORDS.length]).join(' ');
    return sentence(i + 1, start, start + 4, spreadWords(text, start, start + 4), i % 37 === 0 ? 1 : 0);
  });
  return new EditorBackend(list, 1800);
}

/** Records when the 400th row is first painted (an animation frame after it is in the DOM). */
const WATCH = `
(() => {
  const check = () => {
    if (document.querySelectorAll('[role="listbox"] [role="option"]').length >= ${SENTENCES}) {
      window.__listReadyMs = performance.now();
      return;
    }
    requestAnimationFrame(check);
  };
  requestAnimationFrame(check);
})();
`;

async function openOnce(page: Page) {
  await page.goto(editorUrl());
  await expect(sentenceList(page).getByRole('option')).toHaveCount(SENTENCES);
  await page.waitForFunction(() => typeof (window as unknown as { __listReadyMs?: number }).__listReadyMs === 'number');
  const readyMs = await page.evaluate(() => (window as unknown as { __listReadyMs: number }).__listReadyMs);
  // Click → selected (input to the next painted frame).
  const clickMs = await page.evaluate(
    () =>
      new Promise<number>((resolve) => {
        const target = document.querySelector<HTMLElement>('[role="option"][data-index="199"]')!;
        const t0 = performance.now();
        target.click();
        const wait = () => {
          if (target.getAttribute('aria-selected') === 'true') resolve(performance.now() - t0);
          else requestAnimationFrame(wait);
        };
        requestAnimationFrame(wait);
      }),
  );
  await expect(page.getByRole('heading', { level: 2, name: 'Câu 200' })).toBeVisible();
  return { readyMs, clickMs };
}

/** Scrolls the list end to end and back; returns the gaps between animation frames (ms). */
function scrollFrames(page: Page) {
  return page.evaluate(
    () =>
      new Promise<number[]>((resolve) => {
        const list = document.querySelector<HTMLElement>('[role="listbox"]')!;
        list.scrollTop = 0;
        const gaps: number[] = [];
        let last = performance.now();
        let down = true;
        const step = (now: number) => {
          gaps.push(now - last);
          last = now;
          const max = list.scrollHeight - list.clientHeight;
          if (down) {
            list.scrollTop = Math.min(max, list.scrollTop + 120);
            if (list.scrollTop >= max - 1) down = false;
          } else {
            list.scrollTop = Math.max(0, list.scrollTop - 120);
            if (list.scrollTop <= 0) {
              resolve(gaps.slice(1));
              return;
            }
          }
          requestAnimationFrame(step);
        };
        requestAnimationFrame((t) => {
          last = t;
          requestAnimationFrame(step);
        });
      }),
  );
}

const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]!;
const r1 = (v: number) => Math.round(v * 10) / 10;

test('SC-007: a 400-sentence Timeline opens in under 2 s and scrolls smoothly', async ({ browser }) => {
  test.setTimeout(120_000);
  const backend = longLesson();
  const { context, page } = await openUser(browser, backend, true);
  await context.addInitScript(WATCH);

  // Warm-up: the dev server compiles the editor modules once (the first, "cold" open).
  const cold = await openOnce(page);

  /** Opens 3 times; `cpu` > 1 slows the page's CPU down by that factor (Chrome DevTools). */
  const measure = async (cpu: number) => {
    const runs: Array<{ readyMs: number; clickMs: number }> = [];
    for (let i = 0; i < 3; i++) {
      const p = await context.newPage();
      const cdp = await context.newCDPSession(p);
      await cdp.send('Emulation.setCPUThrottlingRate', { rate: cpu });
      runs.push(await openOnce(p));
      await p.close();
    }
    return runs;
  };
  const runs = await measure(1);
  // A slower laptop: 4× CPU slowdown (informational; the target applies to the unthrottled runs).
  const slow = await measure(4);

  // Scroll check on a fresh page, after the load settled.
  const p = await context.newPage();
  await openOnce(p);
  const list = sentenceList(p);
  const scrollHeight = await list.evaluate((el) => el.scrollHeight);
  const gaps = await scrollFrames(p);
  const slowPage = await context.newPage();
  await (await context.newCDPSession(slowPage)).send('Emulation.setCPUThrottlingRate', { rate: 4 });
  await openOnce(slowPage);
  const slowGaps = await scrollFrames(slowPage);
  const sorted = [...gaps].sort((a, b) => a - b);
  const result = {
    coldOpenMs: r1(cold.readyMs),
    openMs: runs.map((r) => r1(r.readyMs)),
    openMedianMs: r1(median(runs.map((r) => r.readyMs))),
    clickToSelectedMs: runs.map((r) => r1(r.clickMs)),
    scrollFrames: gaps.length,
    scrollHeightPx: scrollHeight,
    frameGapMedianMs: r1(median(gaps)),
    frameGapP95Ms: r1(sorted[Math.floor(sorted.length * 0.95)]!),
    frameGapMaxMs: r1(sorted.at(-1)!),
    framesOver50Ms: gaps.filter((g) => g > 50).length,
    framesOver100Ms: gaps.filter((g) => g > 100).length,
    cpu4x: {
      openMs: slow.map((r) => r1(r.readyMs)),
      clickToSelectedMs: slow.map((r) => r1(r.clickMs)),
      frameGapMedianMs: r1(median(slowGaps)),
      frameGapMaxMs: r1(Math.max(...slowGaps)),
      framesOver50Ms: slowGaps.filter((g) => g > 50).length,
      framesOver100Ms: slowGaps.filter((g) => g > 100).length,
    },
  };
  console.log(`SC-007 ${JSON.stringify(result)}`);
  await test.info().attach('sc-007.json', { body: JSON.stringify(result, null, 2), contentType: 'application/json' });

  expect(result.openMedianMs).toBeLessThan(2000);
  expect(Math.max(...result.clickToSelectedMs)).toBeLessThan(200);
  expect(result.framesOver100Ms).toBe(0);
  await context.close();
});
