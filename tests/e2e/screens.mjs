// Visits every tool and the important states at three window sizes, saves a
// screenshot of each, and fails on console errors, blocked requests or
// sideways overflow. Usage: node tests/e2e/screens.mjs [out-dir] [filter]
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { launch } from './browser.mjs';
import { serve } from './server.mjs';
import { samplePdf, samplePng } from './samples.mjs';

const out = process.argv[2] ?? 'test-results/screens';
const only = process.argv[3] ? new RegExp(process.argv[3]) : /./;
mkdirSync(out, { recursive: true });
const SIZES = { desk: [1280, 800], wide: [1440, 900], compact: [900, 640] };
const pdf = { name: 'semester-report.pdf', mimeType: 'application/pdf', buffer: await samplePdf(6) };
const png = { name: 'scan.png', mimeType: 'image/png', buffer: samplePng };

const settle = (page) => page.waitForTimeout(350);
const TOOLS = ['pdf/merge', 'pdf/convert', 'pdf/split', 'pdf/compress', 'pdf/sign', 'pdf/protect', 'pdf/markdown', 'qr/make', 'qr/scan', 'image/compress', 'image/optimize', 'image/crop', 'ocr/ocr', 'media/download', 'media/trim', 'reel/visualize', 'transcript/make', 'clipboard/history', 'dev/auto', 'dev/json', 'dev/convert', 'dev/jwt', 'dev/diff', 'dev/regex', 'dev/gen', 'dev/bits', 'dev/cron', 'dev/color', 'dev/card', 'api', 'whiteboard', 'activity'];
const DAY = 86400e3;
const SEEDED = {
  'mk.recent': JSON.stringify([
    { id: 'a', kind: 'pdf', title: 'semester-report-compressed.pdf', path: '/home/mehul/Documents/semester-report-compressed.pdf', module: 'pdf', tool: 'compress', at: Date.now() - 3 * 60e3 },
    { id: 'b', kind: 'video', title: 'Building a bookshelf from two planks.mp4', path: '/home/mehul/Downloads/shelf.mp4', module: 'media', tool: 'download', at: Date.now() - 5 * 3600e3 },
    { id: 'c', kind: 'image', title: 'passport-photo-3x4.jpg', path: '/home/mehul/Pictures/passport.jpg', module: 'image', tool: 'crop', at: Date.now() - 2 * DAY },
  ]),
  'mk.pins': JSON.stringify(['pdf/compress', 'media/download', 'ocr/ocr']),
};

const SCREENS = [
  ['home', '', async () => {}],
  ['home-light', '', async () => {}, { 'mk.theme': 'light' }],
  ['home-empty', '', async () => {}, { 'mk.recent': '[]', 'mk.pins': '[]' }],
  ['palette', '', async (p) => {
    await p.keyboard.press('Control+k');
    await p.keyboard.type('comp');
  }],
  ['palette-light', '', (p) => p.keyboard.press('Control+k'), { 'mk.theme': 'light' }],
  ['pdf-loaded', 'pdf/compress', (p) => p.locator('input[type=file]').first().setInputFiles(pdf)],
  ['pdf-loaded-light', 'pdf/compress', (p) => p.locator('input[type=file]').first().setInputFiles(pdf), { 'mk.theme': 'light' }],
  ['merge-loaded', 'pdf/merge', (p) => p.locator('input[type=file]').first().setInputFiles(pdf)],
  ['split-loaded', 'pdf/split', (p) => p.locator('input[type=file]').first().setInputFiles(pdf)],
  ['protect-loaded', 'pdf/protect', (p) => p.locator('input[type=file]').first().setInputFiles(pdf)],
  ['sign-loaded', 'pdf/sign', (p) => p.locator('input[type=file]').first().setInputFiles(pdf)],
  ['image-loaded', 'image/compress', async (p) => {
    await p.locator('input[type=file]').first().setInputFiles(png);
    await p.waitForTimeout(1500);
  }],
  ['crop-loaded', 'image/crop', (p) => p.locator('input[type=file]').first().setInputFiles(png)],
  ['optimize-loaded', 'image/optimize', (p) => p.locator('input[type=file]').first().setInputFiles(png)],
  ['ocr-loaded', 'ocr/ocr', (p) => p.locator('input[type=file]').first().setInputFiles(png)],
  ['trim-running', 'media/trim', async (p) => {
    await p.getByText('Drop a video or audio file').click();
    await p.getByRole('button', { name: 'Trim video' }).click();
    await p.evaluate(() => {
      const id = window.mock.calls.findLast((c) => c.cmd === 'start_ffmpeg_job').args.req.id;
      window.mock.emit('ffmpeg-progress', { id, status: 'running', percent: 42, speed: '3.1x', output: null, size: null, message: null });
    });
  }],
  ['trim-error', 'media/trim', async (p) => {
    await p.getByText('Drop a video or audio file').click();
    await p.getByRole('button', { name: 'Trim video' }).click();
    await p.evaluate(() => {
      const id = window.mock.calls.findLast((c) => c.cmd === 'start_ffmpeg_job').args.req.id;
      window.mock.emit('ffmpeg-progress', { id, status: 'error', percent: 12, speed: null, output: null, size: null, message: 'The disk is full. Free some space or choose another folder, then try again.' });
    });
  }],
  ['trim-done', 'media/trim', async (p) => {
    await p.getByText('Drop a video or audio file').click();
    await p.getByRole('button', { name: 'Trim video' }).click();
    await p.evaluate(() => {
      const id = window.mock.calls.findLast((c) => c.cmd === 'start_ffmpeg_job').args.req.id;
      window.mock.emit('ffmpeg-progress', { id, status: 'done', percent: 100, speed: null, output: '/home/mehul/Downloads/MK-Toolbox/lecture-recording-trim.mp4', size: 41e6, message: null });
    });
  }],
  ['download-preview', 'media/download', async (p) => {
    await p.getByTestId('media-url').fill('https://www.youtube.com/watch?v=x');
    await p.keyboard.press('Enter');
  }],
  ['download-running', 'media/download', async (p) => {
    await p.getByTestId('media-url').fill('https://www.youtube.com/watch?v=x');
    await p.keyboard.press('Enter');
    await p.getByTestId('start-download').click();
    await p.evaluate(() => {
      const id = window.mock.calls.findLast((c) => c.cmd === 'start_download').args.req.id;
      window.mock.emit('download-progress', { id, status: 'downloading', percent: 63.4, downloaded: 121e6, total: 191e6, speed: 8.4e6, eta: 9, title: null, item: null, filepath: null, files: [], message: null });
    });
    await p.getByTestId('queue-row').scrollIntoViewIfNeeded();
  }],
  ['download-error', 'media/download', async (p) => {
    await p.evaluate(() => (window.mock.answers.inspect_url = () => Promise.reject('This video is private or was removed.')));
    await p.getByTestId('media-url').fill('https://www.youtube.com/watch?v=x');
    await p.keyboard.press('Enter');
  }],
  ['api-error', 'api', (p) => p.getByRole('button', { name: 'Send', exact: true }).click()],
  ['api-result', 'api', async (p) => {
    await p.evaluate(() => (window.mock.answers.http_request = () => ({ status: 200, statusText: 'OK', httpVersion: 'HTTP/2', url: '', headers: [['content-type', 'application/json']], body: '{"args":{"hello":"world"},"note":"<img src=x onerror=alert(1)>","ok":true,"n":12}', binary: false, truncated: false, size: 82, ttfbMs: 80, timeMs: 92 })));
    await p.getByRole('button', { name: 'Send', exact: true }).click();
  }],
  ['confirm', 'transcript/make', async (p) => {
    await p.goto(p.url().split('#')[0] + '#settings');
    await p.reload();
    await p.getByTestId('settings-tab-transcription').click();
    await p.getByRole('button', { name: 'Delete model' }).first().click();
  }],
  ...['general', 'environment', 'transcription', 'downloader', 'security', 'updates', 'diagnostics', 'about'].map((t) => [`settings-${t}`, 'settings', (p) => p.getByTestId(`settings-tab-${t}`).click()]),
  ['settings-environment-light', 'settings', (p) => p.getByTestId('settings-tab-environment').click(), { 'mk.theme': 'light' }],
  ...TOOLS.map((t) => [`tool-${t.replace('/', '-')}`, t, (p) => p.waitForTimeout(t === 'whiteboard' ? 1500 : 150)]),
];

const site = await serve();
const browser = await launch();
const problems = [];
let shots = 0;
for (const [size, [width, height]] of Object.entries(SIZES)) {
  await Promise.all(
    [0, 1, 2].map(async (lane) => {
      for (const [name, hash, act, extra] of SCREENS.filter((s) => only.test(`${size}-${s[0]}`)).filter((_, i) => i % 3 === lane)) {
        const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1, reducedMotion: 'reduce' });
        const page = await ctx.newPage();
        const where = `${size}-${name}`;
        page.on('console', (m) => (m.type() === 'error' || /violat/i.test(m.text())) && !/asset:\/\/|ERR_UNKNOWN_URL_SCHEME/.test(m.text() + m.location().url) && problems.push(`${where}: console: ${m.text().slice(0, 300)}`));
        page.on('pageerror', (e) => problems.push(`${where}: uncaught: ${e.message.slice(0, 300)}`));
        page.on('request', (r) => !/^(http:\/\/127\.0\.0\.1|data:|blob:|asset:)/.test(r.url()) && problems.push(`${where}: outside request: ${r.url()}`));
        await page.addInitScript({ path: fileURLToPath(new URL('./mock.js', import.meta.url)) });
        await page.addInitScript((seed) => {
          for (const [k, v] of Object.entries(seed)) if (localStorage.getItem(k) === null) localStorage.setItem(k, v);
        }, { 'mk.devtools': '1', ...SEEDED, ...extra });
        try {
          await page.goto(site.url + (hash ? `#${hash}` : '#home'));
          await page.locator('main, [role=main]').first().waitFor({ timeout: 8000 });
          await settle(page);
          page.setDefaultTimeout(8000);
          await act(page);
          await settle(page);
          await page.waitForTimeout(250);
          const wide = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
          if (wide > 0) problems.push(`${where}: page is ${wide}px too wide`);
          const cut = await page.evaluate(() =>
            [...document.querySelectorAll('button, [role=tab], [role=radio], h1, h2')]
              .filter((el) => el.checkVisibility() && el.clientWidth > 1 && el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).textOverflow !== 'ellipsis' && !el.querySelector('.truncate, .line-clamp-2') && !el.matches('.sr-only'))
              .map((el) => el.textContent.trim().slice(0, 40)),
          );
          if (cut.length) problems.push(`${where}: text cut off: ${cut.join(' | ')}`);
        } catch (e) {
          problems.push(`${where}: ${e.message.split('\n').slice(0, 3).join(' ')}`);
        }
        await page.screenshot({ path: `${out}/${where}.png` });
        shots++;
        await ctx.close();
      }
    }),
  );
}
await browser.close();
site.close();
console.log(`${shots} screenshots in ${out}`);
if (problems.length) {
  console.log(problems.join('\n'));
  process.exit(1);
}
console.log('no console errors, outside requests, overflow or cut-off labels');
