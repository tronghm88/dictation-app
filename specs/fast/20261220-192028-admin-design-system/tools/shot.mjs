// Screenshot an admin page against the Vite dev server with a stubbed backend.
// Usage (from apps/web, dev server on :5173):
//   node ../../specs/fast/20261220-192028-admin-design-system/tools/shot.mjs /admin/users out.png [--dark] [--width=1440] [--mocks=extra.json] [--port=5173] [--click=<button name>]
// Mocks: tools/mocks.json plus optional extra file; keys "METHOD /path" (no /api), values = JSON body
// (or {"$status": 204} / {"$status": 4xx, "$body": {...}}). Unknown routes answer 404.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(join(process.cwd(), 'package.json'));
const { chromium } = require('@playwright/test');
const here = dirname(fileURLToPath(import.meta.url));
const [path = '/admin/users', out = 'shot.png', ...flags] = process.argv.slice(2);
const flag = (n) => flags.find((f) => f.startsWith(`--${n}`));
const width = Number(flag('width')?.split('=')[1] ?? 1440);
const mocks = JSON.parse(readFileSync(join(here, 'mocks.json'), 'utf8'));
const extra = flag('mocks')?.split('=')[1];
if (extra) Object.assign(mocks, JSON.parse(readFileSync(extra, 'utf8')));

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width, height: 900 } });
page.on('console', (m) => m.type() === 'error' && console.error('[console]', m.text()));
page.on('pageerror', (e) => console.error('[pageerror]', e.message));
if (flag('dark')) await page.addInitScript(() => localStorage.setItem('dictation.admin.theme', 'dark'));
await page.route(
  (u) => u.pathname.startsWith('/api/'),
  (route) => {
    const url = new URL(route.request().url());
    const key = `${route.request().method()} ${url.pathname.replace(/^\/api/, '')}`;
    const m = mocks[key];
    if (m === undefined)
      return route.fulfill({
        status: 404,
        contentType: 'application/problem+json',
        body: JSON.stringify({ title: `No mock for ${key}`, status: 404 }),
      });
    if (m && typeof m === 'object' && '$status' in m)
      return route.fulfill({
        status: m.$status,
        contentType: 'application/json',
        body: m.$body ? JSON.stringify(m.$body) : '',
      });
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(m) });
  },
);
const port = flag('port')?.split('=')[1] ?? '5173';
await page.goto(`http://localhost:${port}${path}`);
await page.waitForLoadState('networkidle');
const click = flags.find((f) => f.startsWith('--click='))?.slice('--click='.length);
if (click) await page.getByRole('button', { name: click }).first().click();
await page.waitForTimeout(400);
await page.screenshot({ path: out, fullPage: true });
await browser.close();
console.log(`saved ${out}`);
