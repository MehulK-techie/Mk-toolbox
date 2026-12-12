// Build a searchable PDF from OCR results: each page is the scanned image
// with an invisible, selectable text layer placed over the recognized words.
import { PDFDocument, StandardFonts, type PDFFont } from '@cantoo/pdf-lib';
import type { OcrLine } from './ocr';
import { canvasToBytes, loadPdfLib } from './pdf';

export type SearchablePage =
  /** A page that already has real text: copied from the source PDF unchanged. */
  | { type: 'copy'; index: number }
  | {
      type: 'ocr';
      /** Page size in points. */
      width: number;
      height: number;
      image: HTMLCanvasElement | Blob;
      /** Pixel size of the image the word boxes refer to. */
      imgW: number;
      imgH: number;
      lines: OcrLine[];
    };

/** Drop characters the standard font cannot encode (e.g. Devanagari). */
function encodable(font: PDFFont, s: string): string {
  try {
    font.encodeText(s);
    return s;
  } catch {
    return Array.from(s)
      .filter((ch) => {
        try {
          font.encodeText(ch);
          return true;
        } catch {
          return false;
        }
      })
      .join('');
  }
}

export async function buildSearchablePdf(pages: SearchablePage[], source?: { bytes: Uint8Array; password?: string }): Promise<{ bytes: Uint8Array; skippedChars: boolean }> {
  const out = await PDFDocument.create();
  const font = await out.embedFont(StandardFonts.Helvetica);
  const src = pages.some((p) => p.type === 'copy') && source ? await loadPdfLib(source.bytes, { password: source.password }) : null;
  let skippedChars = false;

  for (const p of pages) {
    if (p.type === 'copy') {
      if (!src) continue;
      const [copied] = await out.copyPages(src, [p.index]);
      out.addPage(copied);
      continue;
    }
    let img;
    if (p.image instanceof Blob && /jpe?g/i.test(p.image.type)) img = await out.embedJpg(new Uint8Array(await p.image.arrayBuffer()));
    else if (p.image instanceof Blob && p.image.type === 'image/png') img = await out.embedPng(new Uint8Array(await p.image.arrayBuffer()));
    else {
      let canvas: HTMLCanvasElement;
      if (p.image instanceof HTMLCanvasElement) canvas = p.image;
      else {
        const bmp = await createImageBitmap(p.image);
        canvas = document.createElement('canvas');
        canvas.width = bmp.width;
        canvas.height = bmp.height;
        const g = canvas.getContext('2d')!;
        g.fillStyle = '#fff';
        g.fillRect(0, 0, canvas.width, canvas.height);
        g.drawImage(bmp, 0, 0);
        bmp.close();
      }
      img = await out.embedJpg(await canvasToBytes(canvas, 'image/jpeg', 0.85));
    }
    const page = out.addPage([p.width, p.height]);
    page.drawImage(img, { x: 0, y: 0, width: p.width, height: p.height });
    const sx = p.width / p.imgW;
    const sy = p.height / p.imgH;
    for (const line of p.lines)
      for (const w of line.words) {
        const text = encodable(font, w.text);
        if (text !== w.text) skippedChars = true;
        if (!text.trim()) continue;
        const boxW = (w.bbox.x1 - w.bbox.x0) * sx;
        const boxH = (w.bbox.y1 - w.bbox.y0) * sy;
        let size = Math.max(2, boxH * 0.92);
        const tw = font.widthOfTextAtSize(text, size);
        if (tw > 0) size = Math.max(2, Math.min(size * 1.6, size * (boxW / tw)));
        page.drawText(text, { x: w.bbox.x0 * sx, y: p.height - w.bbox.y1 * sy + boxH * 0.18, size, font, opacity: 0 });
      }
  }
  out.setCreator('MK Toolbox');
  out.setProducer('MK Toolbox OCR');
  return { bytes: await out.save({ useObjectStreams: true }), skippedChars };
}
