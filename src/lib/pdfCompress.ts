// PDF size reduction by re-encoding embedded raster images (text and vector
// content stay untouched and selectable), plus an optional "flatten" mode that
// rasterizes every page (strongest compression, full grayscale).
import { decodePDFRawStream, PDFArray, PDFDict, PDFDocument, PDFName, PDFNumber, PDFRawStream, PDFRef, type PDFContext } from '@cantoo/pdf-lib';
import { canvasToBytes, closePdf, openPdfJs, renderPage } from './pdf';

export interface CompressOptions {
  quality: number; // JPEG quality 0..1
  maxDim: number; // longest image side in pixels
  grayscale: boolean;
  dpi: number; // used by flatten mode
}

export const PRESETS: Record<'high' | 'balanced' | 'max', CompressOptions> = {
  high: { quality: 0.82, maxDim: 2400, grayscale: false, dpi: 170 },
  balanced: { quality: 0.65, maxDim: 1600, grayscale: false, dpi: 130 },
  max: { quality: 0.45, maxDim: 1100, grayscale: false, dpi: 96 },
};

const N = (s: string) => PDFName.of(s);

function num(ctx: PDFContext, v: unknown): number | null {
  const o = v instanceof PDFRef ? ctx.lookup(v) : v;
  return o instanceof PDFNumber ? o.asNumber() : null;
}

function filters(ctx: PDFContext, dict: PDFDict): string[] {
  const f = dict.lookup(N('Filter'));
  if (!f) return [];
  if (f instanceof PDFName) return [f.decodeText()];
  if (f instanceof PDFArray) return f.asArray().map((x) => (ctx.lookup(x) as PDFName).decodeText());
  return ['?'];
}

/** Number of colour components for supported colour spaces, else null. */
function components(ctx: PDFContext, dict: PDFDict): number | null {
  const cs = dict.lookup(N('ColorSpace'));
  if (cs instanceof PDFName) {
    const n = cs.decodeText();
    return n === 'DeviceRGB' || n === 'CalRGB' ? 3 : n === 'DeviceGray' || n === 'CalGray' ? 1 : null;
  }
  if (cs instanceof PDFArray && cs.size() >= 2) {
    const kind = (ctx.lookup(cs.get(0)) as PDFName).decodeText?.();
    if (kind === 'ICCBased') {
      const icc = ctx.lookup(cs.get(1));
      const n = icc instanceof PDFRawStream ? num(ctx, icc.dict.get(N('N'))) : null;
      return n === 1 || n === 3 ? n : null;
    }
    if (kind === 'CalRGB') return 3;
    if (kind === 'CalGray') return 1;
  }
  return null;
}

function toGray(img: ImageData) {
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const y = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
    d[i] = d[i + 1] = d[i + 2] = y;
  }
}

async function reencode(ctx: PDFContext, stream: PDFRawStream, opts: CompressOptions): Promise<PDFRawStream | null> {
  const dict = stream.dict;
  if (dict.lookup(N('ImageMask'))?.toString() === 'true') return null;
  if (dict.has(N('Decode'))) return null;
  const w = num(ctx, dict.get(N('Width')));
  const h = num(ctx, dict.get(N('Height')));
  const bpc = num(ctx, dict.get(N('BitsPerComponent')));
  if (!w || !h || w * h < 96 * 96) return null;
  const comps = components(ctx, dict);
  const f = filters(ctx, dict);

  let source: ImageBitmap | ImageData;
  if (f.length === 1 && f[0] === 'DCTDecode' && comps !== null) {
    source = await createImageBitmap(new Blob([stream.contents as Uint8Array<ArrayBuffer>], { type: 'image/jpeg' }));
  } else if (f.every((x) => x === 'FlateDecode' || x === 'LZWDecode') && f.length > 0 && bpc === 8 && comps !== null) {
    const parms = dict.lookup(N('DecodeParms'));
    if (parms instanceof PDFDict && (num(ctx, parms.get(N('Predictor'))) ?? 1) > 1) return null;
    const raw = decodePDFRawStream(stream).decode();
    if (raw.length < w * h * comps) return null;
    const rgba = new ImageData(w, h);
    const out = rgba.data;
    for (let i = 0, j = 0; i < w * h; i++, j += comps) {
      const o = i * 4;
      if (comps === 3) {
        out[o] = raw[j];
        out[o + 1] = raw[j + 1];
        out[o + 2] = raw[j + 2];
      } else out[o] = out[o + 1] = out[o + 2] = raw[j];
      out[o + 3] = 255;
    }
    source = rgba;
  } else return null;

  const scale = Math.min(1, opts.maxDim / Math.max(w, h));
  const nw = Math.max(1, Math.round(w * scale));
  const nh = Math.max(1, Math.round(h * scale));
  const canvas = document.createElement('canvas');
  canvas.width = nw;
  canvas.height = nh;
  const g = canvas.getContext('2d', { willReadFrequently: opts.grayscale })!;
  g.imageSmoothingQuality = 'high';
  if (source instanceof ImageData) {
    const tmp = document.createElement('canvas');
    tmp.width = w;
    tmp.height = h;
    tmp.getContext('2d')!.putImageData(source, 0, 0);
    g.drawImage(tmp, 0, 0, nw, nh);
  } else {
    g.drawImage(source, 0, 0, nw, nh);
    source.close();
  }
  if (opts.grayscale) {
    const id = g.getImageData(0, 0, nw, nh);
    toGray(id);
    g.putImageData(id, 0, 0);
  }
  const jpeg = await canvasToBytes(canvas, 'image/jpeg', opts.quality);
  // Keep the original if re-encoding doesn't pay off.
  if (!opts.grayscale && jpeg.length >= stream.contents.length * 0.92) return null;

  const nd = dict.clone(ctx);
  for (const k of ['Filter', 'DecodeParms', 'Length', 'ColorSpace', 'BitsPerComponent', 'Decode', 'Intent']) nd.delete(N(k));
  nd.set(N('Width'), PDFNumber.of(nw));
  nd.set(N('Height'), PDFNumber.of(nh));
  nd.set(N('Filter'), N('DCTDecode'));
  nd.set(N('ColorSpace'), N('DeviceRGB'));
  nd.set(N('BitsPerComponent'), PDFNumber.of(8));
  return PDFRawStream.of(nd, jpeg);
}

export async function compressPdf(
  bytes: Uint8Array,
  opts: CompressOptions,
  onProgress?: (p: number) => void,
): Promise<{ bytes: Uint8Array; images: number; reencoded: number }> {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false });
  const ctx = doc.context;
  // Soft masks / masks must stay as-is (they need DeviceGray, exact sizes).
  const maskRefs = new Set<string>();
  const images: [PDFRef, PDFRawStream][] = [];
  for (const [ref, obj] of ctx.enumerateIndirectObjects()) {
    if (obj instanceof PDFRawStream && obj.dict.get(N('Subtype')) === N('Image')) {
      images.push([ref, obj]);
      for (const k of ['SMask', 'Mask']) {
        const m = obj.dict.get(N(k));
        if (m instanceof PDFRef) maskRefs.add(m.toString());
      }
    }
  }
  let reencoded = 0;
  for (let i = 0; i < images.length; i++) {
    const [ref, stream] = images[i];
    if (!maskRefs.has(ref.toString())) {
      try {
        const next = await reencode(ctx, stream, opts);
        if (next) {
          ctx.assign(ref, next);
          reencoded++;
        }
      } catch {
        /* unsupported image: keep original */
      }
    }
    onProgress?.((i + 1) / Math.max(1, images.length));
  }
  const out = await doc.save({ useObjectStreams: true });
  return { bytes: out, images: images.length, reencoded };
}

/** Rasterize every page to a JPEG (optionally grayscale) in a new PDF. */
export async function flattenPdf(bytes: Uint8Array, opts: CompressOptions, onProgress?: (p: number) => void): Promise<Uint8Array> {
  const src = await openPdfJs(bytes);
  const out = await PDFDocument.create();
  try {
    for (let n = 1; n <= src.numPages; n++) {
      const page = await src.getPage(n);
      const vp = page.getViewport({ scale: 1 });
      const canvas = await renderPage(page, opts.dpi / 72);
      if (opts.grayscale) {
        const g = canvas.getContext('2d')!;
        const id = g.getImageData(0, 0, canvas.width, canvas.height);
        toGray(id);
        g.putImageData(id, 0, 0);
      }
      const img = await out.embedJpg(await canvasToBytes(canvas, 'image/jpeg', opts.quality));
      const p = out.addPage([vp.width, vp.height]);
      p.drawImage(img, { x: 0, y: 0, width: vp.width, height: vp.height });
      page.cleanup();
      canvas.width = canvas.height = 0;
      onProgress?.(n / src.numPages);
    }
  } finally {
    closePdf(src);
  }
  return out.save({ useObjectStreams: true });
}
