// Styled QR renderer: module matrix from `qrcode`, drawn as a crisp SVG with
// custom dot shapes, corner eyes, gradients, a logo safe zone and an optional
// frame + label. PNG export rasterizes the same SVG, so both always match.
import QRCode from 'qrcode';

export type DotStyle = 'square' | 'rounded' | 'dots' | 'classy' | 'extra-rounded';
export type EyeStyle = 'square' | 'rounded' | 'dot';
export type Gradient = 'none' | 'linear' | 'radial';
export type FrameStyle = 'none' | 'label' | 'box' | 'pill';
export type LogoPlate = 'white' | 'tinted' | 'none';
export type Ecc = 'L' | 'M' | 'Q' | 'H';

export interface QrLogo {
  href: string;
  /** Natural aspect ratio (w / h). */
  aspect: number;
  /** Logo box as a fraction of the code width (0.12–0.3). */
  scale: number;
  /** Corner radius of the logo plate, 0–50 (% of its size). */
  radius: number;
  plate: LogoPlate;
}

export interface QrDesign {
  fg: string;
  fg2: string;
  bg: string;
  gradient: Gradient;
  angle: number;
  /** Separate eye color, or '' to use the dot fill. */
  eyeColor: string;
  dots: DotStyle;
  eyes: EyeStyle;
  transparent: boolean;
  margin: number;
  frame: FrameStyle;
  label: string;
  frameColor: string;
}

export const DEFAULT_DESIGN: QrDesign = {
  fg: '#0b0c0f',
  fg2: '#4f46e5',
  bg: '#ffffff',
  gradient: 'none',
  angle: 135,
  eyeColor: '',
  dots: 'rounded',
  eyes: 'rounded',
  transparent: false,
  margin: 3,
  frame: 'none',
  label: 'SCAN ME',
  frameColor: '#0b0c0f',
};

export const PRESETS: { id: string; name: string; design: Partial<QrDesign> }[] = [
  { id: 'obsidian', name: 'Minimal Obsidian', design: { fg: '#0b0c0f', bg: '#ffffff', gradient: 'none', dots: 'rounded', eyes: 'rounded', eyeColor: '', frameColor: '#0b0c0f' } },
  { id: 'neon', name: 'Midnight Neon', design: { fg: '#a5b4fc', fg2: '#22d3ee', bg: '#0b0c0f', gradient: 'linear', angle: 135, dots: 'dots', eyes: 'dot', eyeColor: '#e0e7ff', frameColor: '#6366f1' } },
  { id: 'paper', name: 'Paper Ink', design: { fg: '#1f2a44', bg: '#f6f1e7', gradient: 'none', dots: 'classy', eyes: 'square', eyeColor: '#8a3b12', frameColor: '#1f2a44' } },
  { id: 'sunset', name: 'Sunset Gradient', design: { fg: '#c2410c', fg2: '#be185d', bg: '#ffffff', gradient: 'linear', angle: 45, dots: 'extra-rounded', eyes: 'rounded', eyeColor: '', frameColor: '#be185d' } },
  { id: 'ocean', name: 'Ocean Glass', design: { fg: '#075985', fg2: '#0f766e', bg: '#ecfeff', gradient: 'radial', dots: 'rounded', eyes: 'dot', eyeColor: '', frameColor: '#075985' } },
];

// ---------------------------------------------------------------- payloads

export type PayloadKind = 'url' | 'text' | 'wifi' | 'vcard' | 'upi';

const wifiEsc = (s: string) => s.replace(/([\\;,:"])/g, '\\$1');
const vEsc = (s: string) => s.replace(/\\/g, '\\\\').replace(/([,;])/g, '\\$1').replace(/\n/g, '\\n');

export function buildPayload(kind: PayloadKind, f: Record<string, string>): string {
  switch (kind) {
    case 'url': {
      const u = (f.url ?? '').trim();
      return u && !/^[a-z][a-z0-9+.-]*:/i.test(u) ? `https://${u}` : u;
    }
    case 'text':
      return f.text ?? '';
    case 'wifi': {
      if (!f.ssid) return '';
      const sec = f.security || 'WPA';
      return `WIFI:T:${sec};S:${wifiEsc(f.ssid)};${sec === 'nopass' ? '' : `P:${wifiEsc(f.password ?? '')};`}${f.hidden === '1' ? 'H:true;' : ''};`;
    }
    case 'vcard': {
      const first = (f.first ?? '').trim();
      const last = (f.last ?? '').trim();
      if (!first && !last && !f.phone && !f.email) return '';
      const lines = ['BEGIN:VCARD', 'VERSION:3.0', `N:${vEsc(last)};${vEsc(first)};;;`, `FN:${vEsc([first, last].filter(Boolean).join(' '))}`];
      if (f.org) lines.push(`ORG:${vEsc(f.org)}`);
      if (f.title) lines.push(`TITLE:${vEsc(f.title)}`);
      if (f.phone) lines.push(`TEL;TYPE=CELL:${f.phone.replace(/[^\d+]/g, '')}`);
      if (f.email) lines.push(`EMAIL:${vEsc(f.email.trim())}`);
      if (f.site) lines.push(`URL:${vEsc(f.site.trim())}`);
      lines.push('END:VCARD');
      return lines.join('\n');
    }
    case 'upi': {
      const vpa = (f.vpa ?? '').trim();
      if (!vpa) return '';
      const q = new URLSearchParams({ pa: vpa });
      if (f.payee?.trim()) q.set('pn', f.payee.trim());
      if (f.amount?.trim() && Number(f.amount) > 0) q.set('am', Number(f.amount).toFixed(2));
      q.set('cu', 'INR');
      if (f.note?.trim()) q.set('tn', f.note.trim());
      return `upi://pay?${q.toString().replace(/\+/g, '%20')}`;
    }
  }
}

// ------------------------------------------------------------------ colors

function hexToRgb(hex: string): [number, number, number] {
  let h = hex.replace('#', '').trim();
  if (h.length === 3 || h.length === 4) h = Array.from(h.slice(0, 3), (c) => c + c).join('');
  const n = parseInt(h.slice(0, 6), 16);
  return Number.isNaN(n) ? [0, 0, 0] : [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function luminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex).map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrastRatio(a: string, b: string): number {
  const [l1, l2] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (l1 + 0.05) / (l2 + 0.05);
}

export function mix(a: string, b: string, t: number): string {
  const x = hexToRgb(a);
  const y = hexToRgb(b);
  return `#${x.map((v, i) => Math.round(v + (y[i] - v) * t).toString(16).padStart(2, '0')).join('')}`;
}

/** Black or white, whichever reads better on `bg`. */
export const inkOn = (bg: string) => (luminance(bg) > 0.4 ? '#0b0c0f' : '#ffffff');

export interface Scanability {
  level: 'good' | 'fair' | 'poor';
  ratio: number;
  inverted: boolean;
  message: string;
}

/** Worst-case contrast between any dot color and the background. */
export function scanability(d: QrDesign): Scanability {
  const bg = d.transparent ? '#ffffff' : d.bg;
  const stops = [d.fg, ...(d.gradient !== 'none' ? [d.fg2] : []), ...(d.eyeColor ? [d.eyeColor] : [])];
  const ratio = Math.min(...stops.map((s) => contrastRatio(s, bg)));
  const inverted = stops.some((s) => luminance(s) > luminance(bg));
  const level = ratio >= 4 ? 'good' : ratio >= 2.6 ? 'fair' : 'poor';
  const message =
    level === 'poor'
      ? 'Contrast is too low. Darken the dots or lighten the background.'
      : level === 'fair'
        ? 'Readable by most phones, but more contrast is safer for print.'
        : inverted
          ? 'Light-on-dark: modern phone cameras read it, some older scanners may not.'
          : 'Strong contrast. Scans reliably.';
  return { level, ratio, inverted, message };
}

// ------------------------------------------------------------------ render

const U = 10; // SVG units per module

interface Corners {
  tl: number;
  tr: number;
  br: number;
  bl: number;
}

function roundedRect(x: number, y: number, w: number, h: number, c: Corners): string {
  const { tl, tr, br, bl } = c;
  let p = `M${x + tl} ${y}H${x + w - tr}`;
  if (tr) p += `A${tr} ${tr} 0 0 1 ${x + w} ${y + tr}`;
  p += `V${y + h - br}`;
  if (br) p += `A${br} ${br} 0 0 1 ${x + w - br} ${y + h}`;
  p += `H${x + bl}`;
  if (bl) p += `A${bl} ${bl} 0 0 1 ${x} ${y + h - bl}`;
  p += `V${y + tl}`;
  if (tl) p += `A${tl} ${tl} 0 0 1 ${x + tl} ${y}`;
  return `${p}Z`;
}

const rr = (x: number, y: number, s: number, r: number) => roundedRect(x, y, s, s, { tl: r, tr: r, br: r, bl: r });
const circle = (cx: number, cy: number, r: number) => `M${cx - r} ${cy}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0Z`;

function eyePaths(style: EyeStyle, x: number, y: number): { outer: string; inner: string } {
  const s7 = 7 * U;
  if (style === 'dot') {
    const c = 3.5 * U;
    return { outer: circle(x + c, y + c, 3.5 * U) + circle(x + c, y + c, 2.5 * U), inner: circle(x + c, y + c, 1.5 * U) };
  }
  if (style === 'rounded') {
    return { outer: rr(x, y, s7, 2.2 * U) + rr(x + U, y + U, 5 * U, 1.4 * U), inner: rr(x + 2 * U, y + 2 * U, 3 * U, 0.9 * U) };
  }
  return { outer: rr(x, y, s7, 0) + rr(x + U, y + U, 5 * U, 0), inner: rr(x + 2 * U, y + 2 * U, 3 * U, 0) };
}

export interface RenderInput {
  text: string;
  design: QrDesign;
  ecc: Ecc;
  logo?: QrLogo | null;
}

export interface RenderResult {
  svg: string;
  width: number;
  height: number;
  modules: number;
  version: number;
}

/** Centres of the alignment patterns for a QR version (ISO 18004 table). */
function alignmentCentres(version: number): number[] {
  if (version < 2) return [];
  const count = Math.floor(version / 7) + 2;
  const size = version * 4 + 17;
  const step = version === 32 ? 26 : Math.ceil((version * 4 + 4) / (count * 2 - 2)) * 2;
  const out = [6];
  for (let pos = size - 7; out.length < count; pos -= step) out.splice(1, 0, pos);
  return out;
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

export function renderQr({ text, design: d, ecc, logo }: RenderInput): RenderResult {
  const qr = QRCode.create(text, { errorCorrectionLevel: logo ? 'H' : ecc });
  const N = qr.modules.size;
  const data = qr.modules.data;
  const dark = (r: number, c: number) => r >= 0 && c >= 0 && r < N && c < N && !!data[r * N + c];
  const inFinder = (r: number, c: number) => (r < 7 && c < 7) || (r < 7 && c >= N - 7) || (r >= N - 7 && c < 7);
  // Alignment patterns stay solid in every style: scanners locate them by
  // their ring shape, and isolated dots there break detection on v2+ codes.
  const centres = alignmentCentres(qr.version);
  const inAlign = (r: number, c: number) =>
    centres.some((ar) => Math.abs(r - ar) <= 2 && centres.some((ac) => Math.abs(c - ac) <= 2 && !inFinder(ar, ac)));

  const m = Math.max(0, d.margin);
  const qrSize = (N + 2 * m) * U;
  const off = m * U;

  // Logo safe zone (in module coordinates), centred.
  let hole: { x0: number; y0: number; x1: number; y1: number } | null = null;
  let logoBox: { x: number; y: number; w: number; h: number; plateR: number } | null = null;
  if (logo) {
    const side = Math.max(0.08, Math.min(0.32, logo.scale)) * N;
    const w = logo.aspect >= 1 ? side : side * logo.aspect;
    const h = logo.aspect >= 1 ? side / logo.aspect : side;
    const pad = 0.6;
    const cx = N / 2;
    hole = { x0: cx - w / 2 - pad, y0: cx - h / 2 - pad, x1: cx + w / 2 + pad, y1: cx + h / 2 + pad };
    logoBox = { x: off + (cx - w / 2) * U, y: off + (cx - h / 2) * U, w: w * U, h: h * U, plateR: (Math.min(w, h) + 2 * pad) * U * (logo.radius / 100) };
  }
  const inHole = (r: number, c: number) => !!hole && c + 0.5 > hole.x0 && c + 0.5 < hole.x1 && r + 0.5 > hole.y0 && r + 0.5 < hole.y1;
  const on = (r: number, c: number) => dark(r, c) && !inFinder(r, c) && !inHole(r, c);

  let dots = '';
  for (let r = 0; r < N; r++) {
    for (let c = 0; c < N; c++) {
      if (!on(r, c)) continue;
      const x = off + c * U;
      const y = off + r * U;
      if (d.dots === 'square') {
        dots += `M${x} ${y}h${U}v${U}h${-U}Z`;
      } else if (d.dots === 'dots' && !inAlign(r, c)) {
        dots += circle(x + U / 2, y + U / 2, U * 0.42);
      } else {
        const t = on(r - 1, c);
        const b = on(r + 1, c);
        const l = on(r, c - 1);
        const rt = on(r, c + 1);
        const R = d.dots === 'rounded' || d.dots === 'dots' ? U * 0.32 : U / 2;
        const corners: Corners =
          d.dots === 'classy'
            ? { tl: !t && !l ? U / 2 : 0, tr: 0, br: !b && !rt ? U / 2 : 0, bl: 0 }
            : { tl: !t && !l ? R : 0, tr: !t && !rt ? R : 0, br: !b && !rt ? R : 0, bl: !b && !l ? R : 0 };
        dots += roundedRect(x, y, U, U, corners);
      }
    }
  }

  let eyesOuter = '';
  let eyesInner = '';
  for (const [r, c] of [
    [0, 0],
    [0, N - 7],
    [N - 7, 0],
  ]) {
    const e = eyePaths(d.eyes, off + c * U, off + r * U);
    eyesOuter += e.outer;
    eyesInner += e.inner;
  }

  // Frame geometry
  const pad = d.frame === 'box' ? U * 1.6 : 0;
  const labelH = d.frame === 'none' ? 0 : Math.round(qrSize * (d.frame === 'pill' ? 0.2 : 0.17));
  const W = qrSize + pad * 2;
  const H = qrSize + pad * 2 + labelH;
  const fill = d.gradient === 'none' ? d.fg : 'url(#qrg)';
  const eyeFill = d.eyeColor || fill;
  const bgFill = d.transparent ? 'none' : d.bg;

  let defs = '';
  if (d.gradient === 'linear') {
    const a = ((d.angle - 90) * Math.PI) / 180;
    const cx = off + (N * U) / 2;
    const half = (N * U) / 2;
    const dx = Math.cos(a) * half;
    const dy = Math.sin(a) * half;
    defs = `<linearGradient id="qrg" gradientUnits="userSpaceOnUse" x1="${(cx - dx).toFixed(1)}" y1="${(cx - dy).toFixed(1)}" x2="${(cx + dx).toFixed(1)}" y2="${(cx + dy).toFixed(1)}"><stop offset="0" stop-color="${d.fg}"/><stop offset="1" stop-color="${d.fg2}"/></linearGradient>`;
  } else if (d.gradient === 'radial') {
    const cx = off + (N * U) / 2;
    defs = `<radialGradient id="qrg" gradientUnits="userSpaceOnUse" cx="${cx}" cy="${cx}" r="${(N * U * 0.72).toFixed(1)}"><stop offset="0" stop-color="${d.fg}"/><stop offset="1" stop-color="${d.fg2}"/></radialGradient>`;
  }

  const parts: string[] = [];
  const frameInk = inkOn(d.frameColor);
  const label = esc(d.label.trim().slice(0, 32));
  const fontStack = `Inter, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif`;
  if (d.frame === 'box') {
    parts.push(`<rect x="0" y="0" width="${W}" height="${H}" rx="${U * 2.4}" fill="${d.frameColor}"/>`);
    parts.push(`<rect x="${pad}" y="${pad}" width="${qrSize}" height="${qrSize}" rx="${U * 1.2}" fill="${d.transparent ? '#ffffff' : d.bg}"/>`);
    if (label)
      parts.push(
        `<text x="${W / 2}" y="${qrSize + pad * 2 + labelH * 0.46}" text-anchor="middle" dominant-baseline="middle" font-family="${fontStack}" font-weight="800" font-size="${labelH * 0.42}" letter-spacing="${labelH * 0.04}" fill="${frameInk}">${label}</text>`,
      );
  } else {
    if (!d.transparent) parts.push(`<rect x="0" y="0" width="${W}" height="${H}" rx="${d.frame === 'none' ? 0 : U * 1.6}" fill="${bgFill}"/>`);
    if (d.frame === 'label' && label) {
      parts.push(
        `<text x="${W / 2}" y="${qrSize + labelH * 0.32}" text-anchor="middle" dominant-baseline="middle" font-family="${fontStack}" font-weight="800" font-size="${labelH * 0.46}" letter-spacing="${labelH * 0.05}" fill="${d.frameColor}">${label}</text>`,
      );
    } else if (d.frame === 'pill' && label) {
      const pw = Math.min(W - 4 * U, Math.max(qrSize * 0.5, label.length * labelH * 0.34 + 4 * U));
      const ph = labelH * 0.62;
      parts.push(`<rect x="${(W - pw) / 2}" y="${qrSize - U * 0.6}" width="${pw}" height="${ph}" rx="${ph / 2}" fill="${d.frameColor}"/>`);
      parts.push(
        `<text x="${W / 2}" y="${qrSize - U * 0.6 + ph / 2}" text-anchor="middle" dominant-baseline="central" font-family="${fontStack}" font-weight="800" font-size="${ph * 0.5}" letter-spacing="${ph * 0.05}" fill="${frameInk}">${label}</text>`,
      );
    }
  }

  const g: string[] = [];
  g.push(`<path d="${dots}" fill="${fill}"/>`);
  g.push(`<path d="${eyesOuter}" fill="${eyeFill}" fill-rule="evenodd"/>`);
  g.push(`<path d="${eyesInner}" fill="${eyeFill}"/>`);
  if (logo && logoBox) {
    const plate = logo.plate === 'white' ? '#ffffff' : logo.plate === 'tinted' ? mix(d.transparent ? '#ffffff' : d.bg, d.fg, 0.1) : null;
    const p = 0.45 * U;
    if (plate)
      g.push(
        `<rect x="${logoBox.x - p}" y="${logoBox.y - p}" width="${logoBox.w + 2 * p}" height="${logoBox.h + 2 * p}" rx="${logoBox.plateR}" fill="${plate}"/>`,
      );
    const clipR = Math.max(0, logoBox.plateR - p);
    g.push(
      `<clipPath id="qrlogo"><rect x="${logoBox.x}" y="${logoBox.y}" width="${logoBox.w}" height="${logoBox.h}" rx="${clipR}"/></clipPath><image href="${logo.href}" x="${logoBox.x}" y="${logoBox.y}" width="${logoBox.w}" height="${logoBox.h}" preserveAspectRatio="xMidYMid meet" clip-path="url(#qrlogo)"/>`,
    );
  }

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" shape-rendering="geometricPrecision">${defs ? `<defs>${defs}</defs>` : ''}${parts.join('')}<g transform="translate(${pad} ${pad})">${g.join('')}</g></svg>`;
  return { svg, width: W, height: H, modules: N, version: qr.version };
}

/** Rasterize an SVG string to a PNG blob `width` pixels wide. */
export async function svgToPng(svg: string, width: number, height: number, outWidth: number): Promise<Blob> {
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
  try {
    const img = new Image();
    img.decoding = 'async';
    img.src = url;
    await img.decode();
    const scale = outWidth / width;
    const c = document.createElement('canvas');
    c.width = Math.round(width * scale);
    c.height = Math.round(height * scale);
    const g = c.getContext('2d')!;
    g.imageSmoothingEnabled = true;
    g.drawImage(img, 0, 0, c.width, c.height);
    return await new Promise<Blob>((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('PNG encode failed'))), 'image/png'));
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Decode a QR from an image blob on-device (tries several scales). */
export async function decodeQr(blob: Blob, invert: 'attemptBoth' | 'dontInvert' = 'attemptBoth'): Promise<string | null> {
  const { default: jsQR } = await import('jsqr');
  const bmp = await createImageBitmap(blob);
  try {
    for (const max of [1000, 640, 1600, 2400]) {
      const scale = Math.min(1, max / Math.max(bmp.width, bmp.height));
      const w = Math.max(1, Math.round(bmp.width * scale));
      const h = Math.max(1, Math.round(bmp.height * scale));
      const c = document.createElement('canvas');
      c.width = w;
      c.height = h;
      const ctx = c.getContext('2d', { willReadFrequently: true })!;
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, w, h);
      ctx.drawImage(bmp, 0, 0, w, h);
      const hit = jsQR(ctx.getImageData(0, 0, w, h).data, w, h, { inversionAttempts: invert });
      if (hit?.data) return hit.data;
    }
    return null;
  } finally {
    bmp.close();
  }
}
