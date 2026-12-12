// Spike T002 (spec 002, research R4, SC-007): seek and stop accuracy of the playback copy in
// Chromium, Firefox and WebKit (Safari's engine), driven by Playwright.
//
//   node measure.mjs <fixtures-dir> [browsers]     e.g. node measure.mjs /tmp/fx chromium,firefox
//
// For each file and each of 10 ranges (3 s + 0.2 s padding, spread over 10 minutes):
//   offset    = heard position − currentTime (median over the range). source.wav is the
//               reference: its offset is only the audio-graph latency, so "drift" = offset of
//               the file − offset of source.wav at the same range is the real seek error.
//   overshoot = currentTime after pause − (end + pad): how late the stop rule stops.
import { spawn } from 'node:child_process';
import { chromium, firefox, webkit } from '@playwright/test';

const [fixtures, which = 'chromium,firefox,webkit'] = process.argv.slice(2);
const PORT = 8787;
const FILES = ['source.wav', 'orig.m4a', 'cbr.m4a', 'vbr.m4a', 'cbr.mp3', 'vbr.mp3'];
const STARTS = Array.from({ length: 10 }, (_, i) => 15 + i * 58 + 0.37);
const ENGINES = {
  chromium: () => chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] }),
  firefox: () =>
    firefox.launch({ firefoxUserPrefs: { 'media.autoplay.default': 0, 'media.autoplay.blocking_policy': 0 } }),
  webkit: () => webkit.launch(),
};

const ms = (s) => (s === null || s === undefined ? null : Math.round(s * 1000));
const stats = (xs) => {
  const v = xs.filter((x) => x !== null).map(Math.abs).sort((a, b) => a - b);
  return v.length ? { median: v[Math.floor(v.length / 2)], max: v[v.length - 1], n: v.length } : null;
};

const server = spawn(process.execPath, [new URL('./server.mjs', import.meta.url).pathname, fixtures, String(PORT)], {
  stdio: 'inherit',
});
await new Promise((r) => setTimeout(r, 500));

const report = {};
try {
  for (const name of which.split(',')) {
    const browser = await ENGINES[name]();
    const page = await browser.newPage();
    await page.goto(`http://127.0.0.1:${PORT}/page.html`);
    await page.click('#go'); // a real user gesture for the AudioContext and play()
    const raw = {};
    for (const f of FILES) {
      try {
        raw[f] = await page.evaluate(([file, starts]) => window.measure(file, starts), [f, STARTS]);
      } catch (e) {
        raw[f] = { error: String(e).slice(0, 200) };
      }
    }
    await browser.close();
    const ref = raw['source.wav'].ranges ?? [];
    report[name] = Object.fromEntries(
      FILES.map((f) => {
        if (raw[f].error) return [f, { error: raw[f].error }];
        const drift = raw[f].ranges.map((r, i) =>
          r.offset === null || ref[i]?.offset == null ? null : ms(r.offset - ref[i].offset),
        );
        return [
          f,
          {
            driftMs: stats(drift),
            overshootMs: stats(raw[f].ranges.map((r) => ms(r.overshoot))),
            refLatencyMs: f === 'source.wav' ? stats(raw[f].ranges.map((r) => ms(r.offset))) : undefined,
            perRangeDriftMs: drift,
          },
        ];
      }),
    );
    console.log(JSON.stringify({ [name]: report[name] }, null, 1));
  }
} finally {
  server.kill();
}
