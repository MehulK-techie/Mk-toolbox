// Offline OCR. Uses the native `tesseract` CLI when installed (fast), else the
// bundled tesseract.js (WASM + eng/hin data shipped in /public/tesseract).
// tesseract.js itself is imported on first use so it never weighs on startup.
import type { Worker } from 'tesseract.js';
import { errMsg, uid } from './format';
import { api, invokeRaw, isTauri } from './tauri';

export type OcrLang = 'eng' | 'hin';
export type OcrEngine = 'auto' | 'bundled' | 'native';

export interface OcrBox {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}
export interface OcrWord {
  text: string;
  bbox: OcrBox;
}
export interface OcrLine {
  words: OcrWord[];
  bbox: OcrBox;
  /** Index of the paragraph this line belongs to (blank line between paragraphs). */
  para: number;
}

export interface OcrResult {
  text: string;
  engine: 'bundled' | 'native';
  confidence?: number;
  note?: string;
  /** Word boxes in image pixels (only when `layout` was requested). */
  lines?: OcrLine[];
  /** Size of the recognized image in pixels (only with `layout`). */
  size?: { w: number; h: number };
}

let worker: Worker | null = null;
let workerLangs = '';
let progressCb: ((p: number, status: string) => void) | null = null;

async function getWorker(langs: string): Promise<Worker> {
  if (worker && workerLangs === langs) return worker;
  const { createWorker, OEM } = await import('tesseract.js');
  const base = new URL('/tesseract/', window.location.href).href;
  if (worker) {
    await worker.reinitialize(langs, OEM.LSTM_ONLY);
    workerLangs = langs;
    return worker;
  }
  // tesseract.js never settles when loading fails; it only calls errorHandler.
  let fail: (e: Error) => void = () => {};
  const failed = new Promise<never>((_, reject) => (fail = reject));
  const created = createWorker(langs.split('+'), OEM.LSTM_ONLY, {
    workerPath: `${base}worker.min.js`,
    corePath: `${base}core/`,
    langPath: `${base}lang`,
    workerBlobURL: false,
    gzip: true,
    cacheMethod: 'none',
    logger: (m: { status: string; progress: number }) => progressCb?.(m.progress, m.status),
    errorHandler: (e: unknown) => fail(new Error(`The text engine could not start: ${errMsg(e)}`)),
  });
  worker = await Promise.race([created, failed]);
  workerLangs = langs;
  return worker;
}

export async function imageToPngBytes(src: Blob | HTMLCanvasElement): Promise<Uint8Array> {
  let canvas: HTMLCanvasElement;
  if (src instanceof HTMLCanvasElement) canvas = src;
  else {
    const bmp = await createImageBitmap(src);
    canvas = document.createElement('canvas');
    canvas.width = bmp.width;
    canvas.height = bmp.height;
    canvas.getContext('2d')!.drawImage(bmp, 0, 0);
    bmp.close();
  }
  const blob = await new Promise<Blob>((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error('PNG encode failed'))), 'image/png'));
  return new Uint8Array(await blob.arrayBuffer());
}

async function imageSize(src: Blob | HTMLCanvasElement): Promise<{ w: number; h: number }> {
  if (src instanceof HTMLCanvasElement) return { w: src.width, h: src.height };
  const bmp = await createImageBitmap(src);
  const size = { w: bmp.width, h: bmp.height };
  bmp.close();
  return size;
}

/** One load at a time: a run started while a cancelled one is still loading waits for the same engine. */
let loading: Promise<unknown> = Promise.resolve();
function sharedWorker(langs: string): Promise<Worker> {
  const next = loading.then(() => getWorker(langs));
  loading = next.catch(() => {});
  return next;
}

/** Reject as soon as the signal fires, after running `stop`. */
function stoppable<T>(work: Promise<T>, signal: AbortSignal | undefined, stop: () => void): Promise<T> {
  if (!signal) return work;
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => {
      stop();
      reject(new DOMException('Cancelled', 'AbortError'));
    };
    if (signal.aborted) return onAbort();
    signal.addEventListener('abort', onAbort, { once: true });
    work.then(resolve, reject).finally(() => signal.removeEventListener('abort', onAbort));
  });
}

/** Ends the engine's web worker; the next page starts a fresh one. */
function stopWorker() {
  void worker?.terminate().catch(() => {});
  worker = null;
}

export async function recognize(
  image: Blob | HTMLCanvasElement,
  opts: {
    langs: OcrLang[];
    engine: OcrEngine;
    nativeAvailable: boolean;
    onProgress?: (p: number, status: string) => void;
    /** Keep runs of spaces between words (code, tables). */
    preserveSpaces?: boolean;
    /** Also return word boxes (forces the bundled engine: the CLI path returns text only). */
    layout?: boolean;
    /** Stops the engine at once. */
    signal?: AbortSignal;
  },
): Promise<OcrResult> {
  const langs = (opts.langs.length ? opts.langs : ['eng']).join('+');
  const useNative = !opts.layout && isTauri && opts.nativeAvailable && (opts.engine === 'native' || opts.engine === 'auto');
  if (opts.engine === 'native' && !opts.nativeAvailable) throw new Error('Native tesseract is not installed; use the bundled engine.');

  if (useNative) {
    opts.onProgress?.(0.15, 'running native tesseract');
    try {
      const png = await imageToPngBytes(image);
      const id = uid('ocr');
      const job = invokeRaw<{ text: string; languages: string; missing: string[] }>('ocr_native', png, {
        'x-job-id': id,
        'x-ocr-langs': langs,
        'x-ocr-preserve-spaces': opts.preserveSpaces ? '1' : '0',
      });
      const res = await stoppable(job, opts.signal, () => void api.cancelJob(id));
      opts.onProgress?.(1, 'done');
      return {
        text: res.text.trim(),
        engine: 'native',
        note: res.missing.length ? `Native tesseract is missing language data: ${res.missing.join(', ')} (used ${res.languages}).` : undefined,
      };
    } catch (e) {
      if (opts.signal?.aborted || opts.engine === 'native') throw e;
      // auto: fall back to bundled engine
    }
  }

  progressCb = opts.onProgress ?? null;
  try {
    const w = await stoppable(sharedWorker(langs), opts.signal, () => {});
    await w.setParameters({ preserve_interword_spaces: opts.preserveSpaces ? '1' : '0' });
    const { data } = await stoppable(w.recognize(image, {}, { text: true, blocks: !!opts.layout }), opts.signal, stopWorker);
    const res: OcrResult = { text: data.text.trim(), engine: 'bundled', confidence: data.confidence };
    if (opts.layout) {
      const lines: OcrLine[] = [];
      let para = 0;
      for (const b of data.blocks ?? [])
        for (const p of b.paragraphs) {
          for (const l of p.lines) {
            const words = l.words.filter((wd) => wd.text.trim()).map((wd) => ({ text: wd.text, bbox: wd.bbox }));
            if (words.length) lines.push({ words, bbox: l.bbox, para });
          }
          para++;
        }
      res.lines = lines;
      res.size = await imageSize(image);
    }
    return res;
  } finally {
    progressCb = null;
  }
}

/**
 * Rebuild text from word boxes with leading indentation restored (tesseract's
 * plain text drops it), which keeps code snippets and nested lists readable.
 */
export function layoutText(lines: OcrLine[]): string {
  if (!lines.length) return '';
  const widths: number[] = [];
  for (const l of lines) for (const w of l.words) if (w.text.length >= 2) widths.push((w.bbox.x1 - w.bbox.x0) / w.text.length);
  widths.sort((a, b) => a - b);
  const charW = widths[Math.floor(widths.length / 2)] || 10;
  const left = Math.min(...lines.map((l) => l.bbox.x0));
  const out: string[] = [];
  let prevPara = lines[0].para;
  for (const l of lines) {
    if (l.para !== prevPara) out.push('');
    prevPara = l.para;
    let s = ' '.repeat(Math.max(0, Math.round((l.bbox.x0 - left) / charW)));
    l.words.forEach((w, i) => {
      if (i > 0) s += ' '.repeat(Math.max(1, Math.round((w.bbox.x0 - l.words[i - 1].bbox.x1) / charW)));
      s += w.text;
    });
    out.push(s.trimEnd());
  }
  return out.join('\n');
}
