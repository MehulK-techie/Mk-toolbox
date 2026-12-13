// Pre-processing for OCR: crop to a region, then optional contrast stretch or
// Otsu black-and-white threshold ("scan" look). Small crops are upscaled 2×,
// which noticeably improves Tesseract accuracy on UI text.
export type Enhance = 'off' | 'contrast' | 'bw';
export interface NormBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

export async function prepareForOcr(blob: Blob, crop: NormBox | null, enhance: Enhance): Promise<Blob | HTMLCanvasElement> {
  if (!crop && enhance === 'off') return blob;
  const bmp = await createImageBitmap(blob, { imageOrientation: 'from-image' });
  const sx = crop ? Math.round(crop.x * bmp.width) : 0;
  const sy = crop ? Math.round(crop.y * bmp.height) : 0;
  const sw = Math.max(1, crop ? Math.round(crop.w * bmp.width) : bmp.width);
  const sh = Math.max(1, crop ? Math.round(crop.h * bmp.height) : bmp.height);
  const up = Math.max(sw, sh) < 1200 ? 2 : 1;
  const c = document.createElement('canvas');
  c.width = sw * up;
  c.height = sh * up;
  const g = c.getContext('2d', { willReadFrequently: true })!;
  g.fillStyle = '#fff';
  g.fillRect(0, 0, c.width, c.height);
  g.imageSmoothingQuality = 'high';
  g.drawImage(bmp, sx, sy, sw, sh, 0, 0, c.width, c.height);
  bmp.close();
  if (enhance !== 'off') {
    const img = g.getImageData(0, 0, c.width, c.height);
    const d = img.data;
    const gray = new Uint8ClampedArray(d.length / 4);
    const hist = new Uint32Array(256);
    for (let i = 0, j = 0; i < d.length; i += 4, j++) {
      const v = (d[i] * 299 + d[i + 1] * 587 + d[i + 2] * 114) / 1000;
      gray[j] = v;
      hist[gray[j]]++;
    }
    if (enhance === 'contrast') {
      // Stretch the 1st–99th percentile to the full range.
      const total = gray.length;
      let lo = 0;
      let hi = 255;
      let below = hist[0];
      while (lo < 255 && below < total * 0.01) below += hist[++lo];
      let above = hist[255];
      while (hi > 0 && above < total * 0.01) above += hist[--hi];
      const span = Math.max(1, hi - lo);
      for (let j = 0; j < gray.length; j++) gray[j] = ((gray[j] - lo) * 255) / span;
    } else {
      // Otsu's threshold.
      const total = gray.length;
      let sum = 0;
      for (let t = 0; t < 256; t++) sum += t * hist[t];
      let sumB = 0;
      let wB = 0;
      let best = 0;
      let threshold = 128;
      for (let t = 0; t < 256; t++) {
        wB += hist[t];
        if (!wB) continue;
        const wF = total - wB;
        if (!wF) break;
        sumB += t * hist[t];
        const mB = sumB / wB;
        const mF = (sum - sumB) / wF;
        const between = wB * wF * (mB - mF) ** 2;
        if (between > best) {
          best = between;
          threshold = t;
        }
      }
      for (let j = 0; j < gray.length; j++) gray[j] = gray[j] > threshold ? 255 : 0;
    }
    for (let i = 0, j = 0; i < d.length; i += 4, j++) d[i] = d[i + 1] = d[i + 2] = gray[j];
    g.putImageData(img, 0, 0);
  }
  return c;
}

/** Light Markdown structure for OCR text: bullets, numbered lists, short ALL-CAPS headings, joined paragraphs. */
export function toMarkdown(text: string): string {
  const out: string[] = [];
  let para: string[] = [];
  const flush = () => {
    if (para.length) out.push(para.join(' '));
    para = [];
  };
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (!line) {
      flush();
      continue;
    }
    if (/^#{1,6}\s/.test(line)) {
      flush();
      out.push(line);
    } else if (/^[•·▪●◦\-*–]\s*/.test(line)) {
      flush();
      out.push(`- ${line.replace(/^[•·▪●◦\-*–]\s*/, '')}`);
    } else if (/^\(?\d{1,3}[.)]\s+/.test(line)) {
      flush();
      out.push(line.replace(/^\(?(\d{1,3})[.)]\s+/, '$1. '));
    } else if (line.length <= 60 && /[A-Z]/.test(line) && line === line.toUpperCase() && !/[.,;]$/.test(line)) {
      flush();
      out.push(`## ${line.charAt(0) + line.slice(1).toLowerCase()}`);
    } else para.push(line);
  }
  flush();
  return out.join('\n\n').replace(/\n\n(- |\d+\. )/g, '\n$1');
}
