// Drives the production build through real work: PDF compression, OCR,
// cancelling, damaged storage, crashes and keyboard use.
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { launch } from './browser.mjs';
import { samplePdf } from './samples.mjs';
import { serve } from './server.mjs';

const only = process.argv[2] ? new RegExp(process.argv[2]) : /./;
const site = await serve();
const browser = await launch();
const mock = fileURLToPath(new URL('./mock.js', import.meta.url));
const pdf = async (n) => ({ name: 'report.pdf', mimeType: 'application/pdf', buffer: await samplePdf(n) });

const tests = {
  async 'palette works from the keyboard'(p, open) {
    await open('home');
    await p.keyboard.press('Control+k');
    await p.keyboard.type('jwt');
    await p.keyboard.press('Enter');
    await p.getByRole('heading', { name: 'JWT decoder' }).waitFor();
    await p.keyboard.press('Control+k');
    const first = await p.locator('[role=option][aria-selected=true]').textContent();
    await p.keyboard.press('ArrowDown');
    assert.notEqual(await p.locator('[role=option][aria-selected=true]').textContent(), first);
    await p.keyboard.press('Escape');
    await p.getByRole('dialog').waitFor({ state: 'detached' });
  },

  async 'every stop of the Tab key is visible'(p, open) {
    await open('pdf/compress');
    for (let i = 0; i < 25; i++) {
      await p.keyboard.press('Tab');
      const el = await p.evaluate(() => {
        const e = document.activeElement;
        if (!e || e === document.body) return null;
        const s = getComputedStyle(e);
        const r = e.getBoundingClientRect();
        return { name: e.getAttribute('aria-label') ?? e.textContent.trim(), ring: s.outlineStyle !== 'none' || s.boxShadow !== 'none', shown: r.width > 0 && r.height > 0 };
      });
      if (el) assert.ok(el.name && el.ring && el.shown, `stop ${i}: ${JSON.stringify(el)}`);
    }
  },

  async 'compresses a PDF and saves it'(p, open) {
    await open('pdf/compress');
    await p.locator('input[type=file]').first().setInputFiles(await pdf(4));
    await p.getByTestId('pdf-compress-run').click();
    await p.getByTestId('pdf-compress-save').click();
    await p.waitForFunction(() => window.mock.calls.some((c) => c.cmd === 'save_file' && c.args.bytes > 500));
    await p.getByText('Activity', { exact: true }).click();
    await p.getByText('Compress report.pdf').first().waitFor();
  },

  async 'cancels a long PDF job'(p, open) {
    await open('pdf/convert');
    await p.getByText('PDF → Images').click();
    await p.locator('input[type=file]').last().setInputFiles(await pdf(60));
    await p.getByRole('button', { name: /^Export all/ }).click();
    await p.getByText(/Page \d+ of 60/).waitFor();
    await p.locator('footer, [data-testid=status-bar]').getByRole('button', { name: 'Cancel' }).click();
    await p.getByText('Cancelled').first().waitFor();
    const n = await p.evaluate(() => window.mock.calls.filter((c) => c.cmd === 'write_in_folder').length);
    await p.waitForTimeout(400);
    assert.equal(await p.evaluate(() => window.mock.calls.filter((c) => c.cmd === 'write_in_folder').length), n, 'nothing is written after Cancel');
    assert.ok(n < 60);
  },

  async 'reads text with the bundled OCR engine, also after a cancel'(p, open) {
    await open('ocr/ocr');
    const png = await p.evaluate(() => {
      const c = document.createElement('canvas');
      c.width = 900;
      c.height = 300;
      const g = c.getContext('2d');
      g.fillStyle = '#fff';
      g.fillRect(0, 0, 900, 300);
      g.fillStyle = '#000';
      g.font = '48px sans-serif';
      g.fillText('Invoice number 48213', 60, 110);
      g.fillText('Total due on Friday', 60, 210);
      return c.toDataURL('image/png').split(',')[1];
    });
    await p.locator('input[type=file]').first().setInputFiles({ name: 'invoice.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') });
    const run = p.getByRole('button', { name: 'Extract text' });
    await run.click();
    await p.locator('footer, [data-testid=status-bar]').getByRole('button', { name: 'Cancel' }).click();
    await p.getByText('Cancelled').first().waitFor();
    await run.click();
    await p.waitForFunction(() => [...document.querySelectorAll('textarea')].some((t) => /Invoice number 48213/.test(t.value) && /Friday/.test(t.value)), null, { timeout: 40000 });
  },

  async 'cancelling a conversion reaches the backend job'(p, open) {
    await open('media/trim');
    await p.getByText('Drop a video or audio file').click();
    await p.getByRole('button', { name: 'Trim video' }).click();
    await p.getByRole('button', { name: 'Cancel' }).first().click();
    const [job, cancel] = await p.evaluate(() => ['start_ffmpeg_job', 'cancel_job'].map((n) => window.mock.calls.findLast((c) => c.cmd === n)?.args));
    assert.equal(cancel.id, job.req.id);
  },

  async 'starts with every saved value damaged'(p, open) {
    const bad = Object.fromEntries(['recent', 'pins', 'activity', 'tools', 'module', 'theme', 'media.queue', 'media.dir', 'media.cookies', 'clip.history', 'transcript.prefs', 'transcript.engine', 'sidebar', 'devtools'].map((k) => [`mk.${k}`, '{"half": [']));
    await open('home', { ...bad, 'mk.devtools': '1' });
    await p.getByText('Quick tasks').waitFor();
    for (const t of ['media/download', 'transcript/make', 'activity', 'settings', 'clipboard/history']) {
      await p.evaluate((h) => (location.hash = h), t);
      await p.reload();
      await p.locator('main').waitFor();
      assert.equal(await p.getByText('stopped working').count(), 0, t);
    }
  },

  async 'a damaged request history is kept and reported'(p, open) {
    await p.addInitScript(() => (window.mock.store['api-history.json'] = '[{"req":'));
    await open('api');
    await p.getByText(/history was damaged/).waitFor();
    assert.ok(await p.evaluate(() => window.mock.calls.some((c) => c.cmd === 'store_set_aside')));
  },

  async 'a drawing that cannot be read is never overwritten'(p, open) {
    await p.addInitScript(() => (window.mock.answers.store_read = ({ name }) => (name.startsWith('canvas') ? Promise.reject('Permission denied') : null)));
    await open('whiteboard');
    await p.getByText('Your drawing could not be opened').waitFor();
    await p.waitForTimeout(1200);
    assert.equal(await p.evaluate(() => window.mock.calls.filter((c) => c.cmd === 'store_write' && c.args.name.startsWith('canvas')).length), 0);
  },

  async 'API tokens are sent but not saved'(p, open) {
    await p.addInitScript(() => (window.mock.answers.http_request = () => ({ status: 200, statusText: 'OK', httpVersion: 'HTTP/2', url: '', headers: [], body: 'ok', binary: false, truncated: false, size: 2, ttfbMs: 1, timeMs: 1 })));
    await open('api');
    await p.getByText('Auth', { exact: true }).click();
    await p.getByText('Bearer token').click();
    await p.getByLabel('Bearer token').last().fill('S3CRET-TOKEN');
    await p.getByRole('button', { name: 'Send', exact: true }).click();
    await p.waitForFunction(() => window.mock.store['api-history.json']);
    const r = await p.evaluate(() => ({ sent: JSON.stringify(window.mock.calls.find((c) => c.cmd === 'http_request').args), saved: JSON.stringify(window.mock.store) + JSON.stringify({ ...localStorage }) }));
    assert.match(r.sent, /Bearer S3CRET-TOKEN/);
    assert.doesNotMatch(r.saved, /S3CRET/);
  },

  async 'a crash stays inside its tool'(p, open, problems) {
    await p.addInitScript(() => (window.mock.answers.whisper_status = () => ({ builtin: true, models: null })));
    await open('settings');
    await p.getByTestId('settings-tab-transcription').click();
    await p.getByRole('button', { name: /try again|retry/i }).waitFor();
    await p.getByText('Home', { exact: true }).click();
    await p.getByText('Quick tasks').waitFor();
    problems.length = 0; // the crash itself is expected
  },

  async 'background errors are reported once'(p, open, problems) {
    await open('home');
    await p.evaluate(() => [1, 2, 3].forEach(() => void Promise.reject(new Error('IPC failed'))));
    await p.getByText('Something went wrong in the background').waitFor();
    assert.equal(await p.getByText('Something went wrong in the background').count(), 1);
    assert.ok(await p.evaluate(() => window.mock.calls.some((c) => c.cmd === 'log_event')));
    problems.length = 0;
  },

  async 'hostile document markup does not run'(p, open) {
    await open('pdf/markdown');
    await p.locator('textarea').first().fill('# Hi\n<img src=x onerror="window.pwned=1"><script>window.pwned=1</script>\n[x](javascript:window.pwned=1)\n<img src="https://evil.test/a.png">');
    await p.locator('.md-preview h1').waitFor();
    await p.locator('.md-preview a').click({ force: true }).catch(() => {});
    assert.equal(await p.evaluate(() => window.pwned), undefined);
  },

  async 'scripts from data: and blob: are blocked by the CSP'(p, open, problems) {
    await open('home');
    const ran = await p.evaluate(async () => {
      for (const src of ['data:text/javascript,window.pwned=1', URL.createObjectURL(new Blob(['window.pwned=1'], { type: 'text/javascript' }))]) {
        const s = document.createElement('script');
        s.src = src;
        document.head.append(s);
      }
      const inline = document.createElement('script');
      inline.textContent = 'window.pwned=1';
      document.head.append(inline);
      // From a timer: code run directly by the test driver may use eval.
      setTimeout(() => (0, eval)('window.pwned=1'));
      await new Promise((r) => setTimeout(r, 200));
      return window.pwned;
    });
    assert.equal(ran, undefined);
    problems.length = 0;
  },
};

let failed = 0;
const queue = Object.entries(tests).filter(([n]) => only.test(n));
await Promise.all(
  [0, 1, 2].map(async () => {
    for (let t; (t = queue.shift()); ) {
      const [name, run] = t;
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
      const page = await ctx.newPage();
      page.setDefaultTimeout(8000);
      const problems = [];
      page.on('pageerror', (e) => problems.push(`uncaught: ${e.message}`));
      page.on('console', (m) => m.type() === 'error' && !/asset:\/\/|Parameter not found/.test(m.text() + m.location().url) && problems.push(m.text()));
      page.on('request', (r) => !/^(http:\/\/127\.0\.0\.1|data:|blob:|asset:)/.test(r.url()) && problems.push(`outside request: ${r.url()}`));
      await page.addInitScript({ path: mock });
      const open = async (hash, seed = {}) => {
        await page.addInitScript((s) => {
          for (const [k, v] of Object.entries(s)) if (localStorage.getItem(k) === null) localStorage.setItem(k, v);
        }, { 'mk.devtools': '1', ...seed });
        await page.goto(`${site.url}#${hash}`);
        await page.locator('main').waitFor();
        await page.waitForTimeout(250);
      };
      try {
        await run(page, open, problems);
        assert.deepEqual(problems, []);
        console.log(`ok    ${name}`);
      } catch (e) {
        failed++;
        console.log(`FAIL  ${name}\n      ${e.message.split('\n').slice(0, 12).join('\n      ')}`);
        if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name.replace(/\W+/g, '-')}.png` });
      }
      await ctx.close();
    }
  }),
);
await browser.close();
site.close();
process.exit(failed ? 1 : 0);
