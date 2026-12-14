// pdf.js (rendering, text) + pdf-lib (editing) helpers. Everything runs
// locally in the webview; nothing is uploaded anywhere.
import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { PDFDict, PDFDocument, PDFName } from '@cantoo/pdf-lib';

// pdf.js (~1 MB) and its worker load on first use, not when PDF Studio opens.
let pdfjsLib: Promise<typeof import('pdfjs-dist')> | null = null;
function loadPdfJs() {
  pdfjsLib ??= import('pdfjs-dist').then((m) => {
    m.GlobalWorkerOptions.workerSrc = workerUrl;
    return m;
  });
  return pdfjsLib;
}

const assetBase = () => new URL('/pdfjs/', window.location.href).href;

export async function readFile(file: File): Promise<Uint8Array> {
  return new Uint8Array(await file.arrayBuffer());
}

export function isPdf(file: File) {
  return file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
}
export function isImage(file: File) {
  return file.type.startsWith('image/') || /\.(png|jpe?g|webp|gif|bmp|avif)$/i.test(file.name);
}

/** Open with pdf.js. A copy is passed because pdf.js detaches the buffer. */
export async function openPdfJs(bytes: Uint8Array, password?: string): Promise<PDFDocumentProxy> {
  const base = assetBase();
  const pdfjs = await loadPdfJs();
  const task = pdfjs.getDocument({
    data: bytes.slice(),
    password,
    cMapUrl: `${base}cmaps/`,
    cMapPacked: true,
    standardFontDataUrl: `${base}standard_fonts/`,
    wasmUrl: `${base}wasm/`,
    iccUrl: `${base}iccs/`,
  });
  const doc = await task.promise;
  tasks.set(doc, task);
  return doc;
}

const tasks = new WeakMap<PDFDocumentProxy, { destroy(): Promise<void> }>();

/** Release a document opened with openPdfJs (pdf.js v6 disposes via its loading task). */
export function closePdf(doc: PDFDocumentProxy | null | undefined): void {
  if (!doc) return;
  void tasks.get(doc)?.destroy();
  tasks.delete(doc);
}

export function isPasswordError(e: unknown): boolean {
  return !!e && typeof e === 'object' && 'name' in e && (e as { name: string }).name === 'PasswordException';
}

export async function renderPage(page: PDFPageProxy, scale: number, rotation = 0): Promise<HTMLCanvasElement> {
  const viewport = page.getViewport({ scale, rotation: (page.rotate + rotation) % 360 });
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.floor(viewport.width));
  canvas.height = Math.max(1, Math.floor(viewport.height));
  const ctx = canvas.getContext('2d', { alpha: false })!;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvas, canvasContext: ctx, viewport }).promise;
  return canvas;
}

/**
 * Pixel density for canvases (PDF pages, QR previews). Capped at 2: a 3x/4x
 * phone screen would otherwise allocate 2-4x the memory for no visible gain,
 * and large multi-page PDFs can run the Android WebView out of memory.
 */
export const renderDpr = () => Math.min(typeof window === 'undefined' ? 1 : window.devicePixelRatio || 1, 2);

// Thumbnails render one at a time: dozens of pages scrolled into view at
// once would otherwise decode in parallel and spike memory on phones.
let thumbQueue: Promise<unknown> = Promise.resolve();

/** Render a page so that its longest side is `px` pixels; returns a data URL. */
export function thumbnail(doc: PDFDocumentProxy, pageNo: number, px = 220): Promise<string> {
  const job = thumbQueue.then(async () => {
    const page = await doc.getPage(pageNo);
    const vp = page.getViewport({ scale: 1 });
    const scale = px / Math.max(vp.width, vp.height);
    const canvas = await renderPage(page, scale * Math.min(renderDpr(), 1.5));
    const url = canvas.toDataURL('image/jpeg', 0.82);
    // Release the bitmap right away instead of waiting for GC.
    canvas.width = canvas.height = 0;
    page.cleanup();
    return url;
  });
  thumbQueue = job.catch(() => {});
  return job;
}

export function canvasToBlob(canvas: HTMLCanvasElement, type: string, quality?: number): Promise<Blob> {
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error(`Encoding ${type} failed`))), type, quality),
  );
}

export async function canvasToBytes(canvas: HTMLCanvasElement, type: string, quality?: number): Promise<Uint8Array> {
  return new Uint8Array(await (await canvasToBlob(canvas, type, quality)).arrayBuffer());
}

/**
 * Parse "1-3, 5, 8-12" (1-based, inclusive; "7-" means to the end) into groups
 * of 0-based page indices. Throws on invalid input.
 */
export function parseRanges(spec: string, pageCount: number): number[][] {
  const groups: number[][] = [];
  for (const raw of spec.split(/[,;]+/)) {
    const part = raw.trim();
    if (!part) continue;
    const m = part.match(/^(\d+)?\s*(?:-\s*(\d+)?)?$/);
    if (!m || (!m[1] && !m[2])) throw new Error(`Invalid range “${part}”`);
    const isRange = part.includes('-');
    const a = m[1] ? Number(m[1]) : 1;
    const b = isRange ? (m[2] ? Number(m[2]) : pageCount) : a;
    if (a < 1 || b < 1 || a > pageCount || b > pageCount) throw new Error(`“${part}” is outside 1–${pageCount}`);
    const step = a <= b ? 1 : -1;
    const g: number[] = [];
    for (let i = a; step > 0 ? i <= b : i >= b; i += step) g.push(i - 1);
    groups.push(g);
  }
  if (!groups.length) throw new Error('Enter at least one page or range');
  return groups;
}

export async function loadPdfLib(bytes: Uint8Array, opts: { password?: string; updateMetadata?: boolean } = {}): Promise<PDFDocument> {
  try {
    const doc = await PDFDocument.load(bytes, { password: opts.password, updateMetadata: opts.updateMetadata ?? false });
    if (opts.password !== undefined) stripEncryption(doc);
    return doc;
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (/encrypted/i.test(msg)) throw new Error('This PDF is password-protected. Unlock it first in Protect & Unlock.');
    if (/password incorrect/i.test(msg)) throw new Error('Incorrect password');
    throw e;
  }
}

/**
 * After opening an encrypted PDF with its password, remove every remnant of
 * the old security handler (trailer /Encrypt, old xref-stream dicts that still
 * reference it, and the encryption dictionary itself) so the saved file opens
 * without a password everywhere.
 */
export function stripEncryption(doc: PDFDocument) {
  const ctx = doc.context;
  delete (ctx.trailerInfo as { Encrypt?: unknown }).Encrypt;
  const XRef = PDFName.of('XRef');
  const Standard = PDFName.of('Standard');
  for (const [ref, obj] of ctx.enumerateIndirectObjects()) {
    const inner = (obj as unknown as { dict?: unknown }).dict;
    const dict = obj instanceof PDFDict ? obj : inner instanceof PDFDict ? inner : null;
    if (!dict) continue;
    const isXref = dict.get(PDFName.of('Type')) === XRef;
    const isTrailerLike = obj instanceof PDFDict && dict.has(PDFName.of('Root')) && dict.has(PDFName.of('Size'));
    const isEncryptDict = obj instanceof PDFDict && dict.get(PDFName.of('Filter')) === Standard && dict.has(PDFName.of('O'));
    if (isXref || isTrailerLike || isEncryptDict) ctx.delete(ref);
  }
}

export async function savePdf(doc: PDFDocument): Promise<Uint8Array> {
  return doc.save({ useObjectStreams: true });
}

export const PDF_FILTER = [{ name: 'PDF', extensions: ['pdf'] }];
