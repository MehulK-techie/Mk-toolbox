// Copies offline assets into public/ (OCR in public/tesseract, pdf.js data in
// public/pdfjs, whiteboard fonts in public/excalidraw) so that the app never needs a network connection:
//   - a self-built classic web worker (tesseract.js v7 ships no prebuilt one)
//   - the LSTM-only WASM cores (OEM 1 is the only mode the app uses)
//   - English + Hindi (Devanagari) "best_int" trained data
import { build } from 'vite';
import { cpSync, existsSync, mkdirSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const nm = join(root, 'node_modules');
const out = join(root, 'public', 'tesseract');
const coreOut = join(out, 'core');
const langOut = join(out, 'lang');
mkdirSync(coreOut, { recursive: true });
mkdirSync(langOut, { recursive: true });

const coreDir = join(nm, 'tesseract.js-core');
for (const f of readdirSync(coreDir)) {
  if (/^tesseract-core(-simd|-relaxedsimd)?-lstm\.wasm\.js$/.test(f)) {
    cpSync(join(coreDir, f), join(coreOut, f));
  }
}

for (const lang of ['eng', 'hin']) {
  const src = join(nm, '@tesseract.js-data', lang, '4.0.0_best_int', `${lang}.traineddata.gz`);
  if (!existsSync(src)) throw new Error(`Missing OCR language data: ${src}`);
  cpSync(src, join(langOut, `${lang}.traineddata.gz`));
}

// pdf.js runtime data (standard fonts, CJK cmaps, ICC profiles, JPX/JBIG2
// wasm decoders) so every PDF renders without network access.
const pdfjsOut = join(root, 'public', 'pdfjs');
for (const dir of ['cmaps', 'standard_fonts', 'iccs', 'wasm']) {
  const src = join(nm, 'pdfjs-dist', dir);
  if (existsSync(src)) cpSync(src, join(pdfjsOut, dir), { recursive: true });
}

// Excalidraw hand-drawn fonts for the offline whiteboard (served from
// /excalidraw/fonts via window.EXCALIDRAW_ASSET_PATH). Xiaolai (13 MB CJK
// fallback) is skipped; CJK text falls back to system fonts.
const exSrc = join(nm, '@excalidraw', 'excalidraw', 'dist', 'prod', 'fonts');
if (existsSync(exSrc)) {
  for (const f of readdirSync(exSrc)) {
    if (f !== 'Xiaolai') cpSync(join(exSrc, f), join(root, 'public', 'excalidraw', 'fonts', f), { recursive: true });
  }
}

await build({
  configFile: false,
  logLevel: 'warn',
  define: { global: 'self', 'process.env.NODE_ENV': '"production"' },
  build: {
    outDir: out,
    emptyOutDir: false,
    minify: true,
    copyPublicDir: false,
    lib: {
      entry: join(nm, 'tesseract.js', 'src', 'worker-script', 'browser', 'index.js'),
      formats: ['iife'],
      name: 'TesseractWorker',
      fileName: () => 'worker.min.js',
    },
  },
});

console.log('[copy-assets] OCR worker, cores and eng+hin language data ready in public/tesseract');
