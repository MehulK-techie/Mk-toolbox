/// <reference lib="webworker" />
// Off-main-thread WebP/AVIF encoding with the jsquash WASM codecs (works the
// same on WebView2 and WebKitGTK, unlike canvas.toBlob('image/webp'|'avif')).
import encodeWebp from '@jsquash/webp/encode';
import encodeAvif from '@jsquash/avif/encode';

export interface EncodeJob {
  id: number;
  format: 'webp' | 'avif';
  quality: number;
  lossless: boolean;
  width: number;
  height: number;
  pixels: Uint8ClampedArray<ArrayBuffer>;
}

self.onmessage = async (e: MessageEvent<EncodeJob>) => {
  const job = e.data;
  try {
    const image = new ImageData(job.pixels, job.width, job.height);
    let out: ArrayBuffer;
    if (job.format === 'webp') {
      out = await encodeWebp(image, { quality: job.quality, lossless: job.lossless ? 1 : 0, method: 4 });
    } else {
      out = await encodeAvif(image, { quality: job.lossless ? 100 : job.quality, lossless: job.lossless, speed: 6 });
    }
    (self as unknown as DedicatedWorkerGlobalScope).postMessage({ id: job.id, ok: true, data: out }, [out]);
  } catch (err) {
    (self as unknown as DedicatedWorkerGlobalScope).postMessage({ id: job.id, ok: false, error: err instanceof Error ? err.message : String(err) });
  }
};
