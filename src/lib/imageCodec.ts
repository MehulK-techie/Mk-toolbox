// Decode → resize → encode pipeline for the batch image optimizer.
import type { EncodeJob } from './image.worker';

export type OutFormat = 'webp' | 'avif' | 'jpeg' | 'png' | 'ico';
export type ResizeMode = 'none' | 'width' | 'percent';

export interface EncodeSettings {
  format: OutFormat;
  quality: number; // 1..100
  lossless: boolean;
  resize: ResizeMode;
  maxWidth: number;
  percent: number;
}

export interface EncodedImage {
  bytes: Uint8Array;
  width: number;
  height: number;
  mime: string;
}

let worker: Worker | null = null;
let seq = 0;
const pending = new Map<number, { resolve: (b: ArrayBuffer) => void; reject: (e: Error) => void }>();

function getWorker(): Worker {
  if (worker) return worker;
  worker = new Worker(new URL('./image.worker.ts', import.meta.url), { type: 'module' });
  worker.onmessage = (e: MessageEvent<{ id: number; ok: boolean; data?: ArrayBuffer; error?: string }>) => {
    const p = pending.get(e.data.id);
    if (!p) return;
    pending.delete(e.data.id);
    if (e.data.ok && e.data.data) p.resolve(e.data.data);
    else p.reject(new Error(e.data.error ?? 'Encoding failed'));
  };
  worker.onerror = (e) => {
    for (const p of pending.values()) p.reject(new Error(e.message || 'Image worker crashed'));
    pending.clear();
    worker?.terminate();
    worker = null;
  };
  return worker;
}

function encodeInWorker(img: ImageData, format: 'webp' | 'avif', quality: number, lossless: boolean): Promise<ArrayBuffer> {
  const id = ++seq;
  const job: EncodeJob = { id, format, quality, lossless, width: img.width, height: img.height, pixels: img.data as Uint8ClampedArray<ArrayBuffer> };
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    getWorker().postMessage(job, [img.data.buffer]);
  });
}

export function targetSize(w: number, h: number, s: EncodeSettings): [number, number] {
  let scale = 1;
  if (s.resize === 'width' && s.maxWidth > 0 && w > s.maxWidth) scale = s.maxWidth / w;
  if (s.resize === 'percent') scale = Math.max(1, Math.min(100, s.percent)) / 100;
  return [Math.max(1, Math.round(w * scale)), Math.max(1, Math.round(h * scale))];
}

/**
 * Re-encode an image. Decoding applies the EXIF orientation, and re-encoding
 * from raw pixels drops all EXIF/XMP/GPS metadata.
 */
export async function encodeImage(file: Blob, s: EncodeSettings): Promise<EncodedImage> {
  const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
  if (s.format === 'ico') {
    const bytes = await encodeIco(bmp);
    bmp.close();
    return { bytes, width: 256, height: 256, mime: 'image/x-icon' };
  }
  const [w, h] = targetSize(bmp.width, bmp.height, s);
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const g = canvas.getContext('2d', { willReadFrequently: true })!;
  g.imageSmoothingEnabled = true;
  g.imageSmoothingQuality = 'high';
  if (s.format === 'jpeg') {
    g.fillStyle = '#ffffff'; // JPEG has no alpha
    g.fillRect(0, 0, w, h);
  }
  g.drawImage(bmp, 0, 0, w, h);
  bmp.close();

  let bytes: Uint8Array;
  let mime: string;
  if (s.format === 'webp' || s.format === 'avif') {
    const data = g.getImageData(0, 0, w, h);
    bytes = new Uint8Array(await encodeInWorker(data, s.format, s.quality, s.lossless));
    mime = `image/${s.format}`;
  } else {
    mime = s.format === 'jpeg' ? 'image/jpeg' : 'image/png';
    const blob = await new Promise<Blob>((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error('Encoding failed'))), mime, s.quality / 100));
    bytes = new Uint8Array(await blob.arrayBuffer());
  }
  canvas.width = canvas.height = 0;
  return { bytes, width: w, height: h, mime };
}

export const EXT: Record<OutFormat, string> = { webp: 'webp', avif: 'avif', jpeg: 'jpg', png: 'png', ico: 'ico' };

/**
 * Multi-resolution Windows icon (16–256 px). Each entry is a PNG, which every
 * Windows since Vista and every browser accepts; the image is letterboxed to
 * a square on a transparent background.
 */
export async function encodeIco(bmp: ImageBitmap, sizes = [16, 24, 32, 48, 64, 128, 256]): Promise<Uint8Array> {
  const pngs: Uint8Array[] = [];
  for (const size of sizes) {
    const c = document.createElement('canvas');
    c.width = c.height = size;
    const g = c.getContext('2d')!;
    g.imageSmoothingQuality = 'high';
    const scale = Math.min(size / bmp.width, size / bmp.height);
    const w = bmp.width * scale;
    const h = bmp.height * scale;
    g.drawImage(bmp, (size - w) / 2, (size - h) / 2, w, h);
    const blob = await new Promise<Blob>((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('PNG encode failed'))), 'image/png'));
    pngs.push(new Uint8Array(await blob.arrayBuffer()));
  }
  const headerLen = 6 + 16 * sizes.length;
  const total = headerLen + pngs.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(total);
  const dv = new DataView(out.buffer);
  dv.setUint16(2, 1, true); // type: icon
  dv.setUint16(4, sizes.length, true);
  let offset = headerLen;
  sizes.forEach((size, i) => {
    const e = 6 + i * 16;
    out[e] = size >= 256 ? 0 : size;
    out[e + 1] = size >= 256 ? 0 : size;
    dv.setUint16(e + 4, 1, true); // planes
    dv.setUint16(e + 6, 32, true); // bits per pixel
    dv.setUint32(e + 8, pngs[i].length, true);
    dv.setUint32(e + 12, offset, true);
    out.set(pngs[i], offset);
    offset += pngs[i].length;
  });
  return out;
}

/**
 * Encode a canvas. WebP goes through the bundled libwebp encoder because
 * WebKit webviews (macOS, Linux) silently return PNG from toBlob('image/webp').
 */
export async function encodeCanvas(canvas: HTMLCanvasElement, format: 'png' | 'jpeg' | 'webp', quality = 90): Promise<Uint8Array> {
  if (format === 'webp') {
    const data = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height);
    return new Uint8Array(await encodeInWorker(data, 'webp', quality, false));
  }
  const mime = format === 'jpeg' ? 'image/jpeg' : 'image/png';
  const blob = await new Promise<Blob>((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error('Encoding failed'))), mime, quality / 100));
  return new Uint8Array(await blob.arrayBuffer());
}
