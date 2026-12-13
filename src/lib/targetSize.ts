// "Compress to target size": find the best quality (and, if needed, the
// largest dimensions) whose encoded file still fits under a byte budget.
// Built for strict college / exam / job portal upload limits.
import { encodeCanvas } from './imageCodec';

export type TargetFormat = 'jpeg' | 'webp';

export interface TargetResult {
  bytes: Uint8Array;
  mime: string;
  width: number;
  height: number;
  quality: number;
  /** True when the image had to be downscaled to fit. */
  resized: boolean;
}

async function encodeAt(bmp: ImageBitmap, w: number, h: number, format: TargetFormat, q: number): Promise<Uint8Array> {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d', { willReadFrequently: format === 'webp' })!;
  g.imageSmoothingEnabled = true;
  g.imageSmoothingQuality = 'high';
  g.fillStyle = '#ffffff'; // portals expect flat JPGs: no alpha
  g.fillRect(0, 0, w, h);
  g.drawImage(bmp, 0, 0, w, h);
  const out = await encodeCanvas(c, format, Math.round(q * 100));
  c.width = c.height = 0;
  return out;
}

/**
 * Binary-searches quality (8 steps) at the current size; if even the lowest
 * acceptable quality is too big, scales the image down and tries again.
 * The result is guaranteed to be ≤ targetBytes, or it throws.
 */
export async function compressToTarget(
  file: Blob,
  targetBytes: number,
  opts: { format: TargetFormat; maxDim?: number; minQuality?: number; signal?: { cancelled: boolean }; onStep?: (msg: string) => void },
): Promise<TargetResult> {
  const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
  try {
    const minQ = opts.minQuality ?? 0.35;
    let scale = Math.min(1, (opts.maxDim ?? Infinity) / Math.max(bmp.width, bmp.height));
    for (let round = 0; round < 14; round++) {
      if (opts.signal?.cancelled) throw new Error('cancelled');
      const w = Math.max(16, Math.round(bmp.width * scale));
      const h = Math.max(16, Math.round(bmp.height * scale));
      opts.onStep?.(`Trying ${w}×${h}…`);
      const top = await encodeAt(bmp, w, h, opts.format, 0.92);
      if (top.length <= targetBytes) return { bytes: top, mime: `image/${opts.format}`, width: w, height: h, quality: 0.92, resized: scale < 1 };
      let lo = minQ;
      let hi = 0.92;
      let best: { bytes: Uint8Array; q: number } | null = null;
      let lowSize = Infinity;
      for (let i = 0; i < 8; i++) {
        if (opts.signal?.cancelled) throw new Error('cancelled');
        const mid = (lo + hi) / 2;
        const out = await encodeAt(bmp, w, h, opts.format, mid);
        if (out.length <= targetBytes) {
          best = { bytes: out, q: mid };
          lo = mid;
        } else {
          hi = mid;
          lowSize = Math.min(lowSize, out.length);
        }
        if (hi - lo < 0.02) break;
      }
      if (!best) {
        const floor = await encodeAt(bmp, w, h, opts.format, minQ);
        if (floor.length <= targetBytes) best = { bytes: floor, q: minQ };
        else lowSize = floor.length;
      }
      if (best) return { bytes: best.bytes, mime: `image/${opts.format}`, width: w, height: h, quality: best.q, resized: scale < 1 };
      // File size scales roughly with pixel count: shrink toward the budget.
      const factor = Math.sqrt(targetBytes / lowSize) * 0.94;
      scale *= Math.max(0.5, Math.min(0.92, factor));
      if (w <= 32 && h <= 32) break;
    }
    throw new Error('Could not reach that size. Try a larger target.');
  } finally {
    bmp.close();
  }
}
