// Offline OCR. Uses the native `tesseract` CLI when installed (fast), else the
// bundled tesseract.js (WASM + eng/hin data shipped in /public/tesseract).
import { createWorker, OEM, type Worker } from 'tesseract.js';
import { invokeRaw, isTauri } from './tauri';

export type OcrLang = 'eng' | 'hin';
export type OcrEngine = 'auto' | 'bundled' | 'native';

export interface OcrResult {
  text: string;
  engine: 'bundled' | 'native';
  confidence?: number;
  note?: string;
}

let worker: Worker | null = null;
let workerLangs = '';
let progressCb: ((p: number, status: string) => void) | null = null;

async function getWorker(langs: string): Promise<Worker> {
  if (worker && workerLangs === langs) return worker;
  const base = new URL('/tesseract/', window.location.href).href;
  if (worker) {
    await worker.reinitialize(langs, OEM.LSTM_ONLY);
    workerLangs = langs;
    return worker;
  }
  worker = await createWorker(langs.split('+'), OEM.LSTM_ONLY, {
    workerPath: `${base}worker.min.js`,
    corePath: `${base}core/`,
    langPath: `${base}lang`,
    workerBlobURL: false,
    gzip: true,
    cacheMethod: 'none',
    logger: (m: { status: string; progress: number }) => progressCb?.(m.progress, m.status),
  });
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

export async function recognize(
  image: Blob | HTMLCanvasElement,
  opts: { langs: OcrLang[]; engine: OcrEngine; nativeAvailable: boolean; onProgress?: (p: number, status: string) => void },
): Promise<OcrResult> {
  const langs = (opts.langs.length ? opts.langs : ['eng']).join('+');
  const useNative = isTauri && opts.nativeAvailable && (opts.engine === 'native' || opts.engine === 'auto');
  if (opts.engine === 'native' && !opts.nativeAvailable) throw new Error('Native tesseract is not installed; use the bundled engine.');

  if (useNative) {
    opts.onProgress?.(0.15, 'running native tesseract');
    try {
      const png = await imageToPngBytes(image);
      const res = await invokeRaw<{ text: string; languages: string; missing: string[] }>('ocr_native', png, { 'x-ocr-langs': langs });
      opts.onProgress?.(1, 'done');
      return {
        text: res.text.trim(),
        engine: 'native',
        note: res.missing.length ? `Native tesseract is missing language data: ${res.missing.join(', ')} (used ${res.languages}).` : undefined,
      };
    } catch (e) {
      if (opts.engine === 'native') throw e;
      // auto: fall back to bundled engine
    }
  }

  progressCb = opts.onProgress ?? null;
  try {
    const w = await getWorker(langs);
    const { data } = await w.recognize(image);
    return { text: data.text.trim(), engine: 'bundled', confidence: data.confidence };
  } finally {
    progressCb = null;
  }
}
