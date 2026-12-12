// TeX → standalone SVG (glyphs as paths, no fonts needed) via MathJax, used
// for PNG/SVG export. KaTeX renders the live preview; its HTML/CSS output
// cannot be rasterized reliably in WebKit webviews, MathJax's SVG can.
import { mathjax } from 'mathjax-full/js/mathjax.js';
import { TeX } from 'mathjax-full/js/input/tex.js';
import { SVG } from 'mathjax-full/js/output/svg.js';
import { liteAdaptor } from 'mathjax-full/js/adaptors/liteAdaptor.js';
import { RegisterHTMLHandler } from 'mathjax-full/js/handlers/html.js';
import 'mathjax-full/js/input/tex/base/BaseConfiguration.js';
import 'mathjax-full/js/input/tex/ams/AmsConfiguration.js';
import 'mathjax-full/js/input/tex/newcommand/NewcommandConfiguration.js';
import 'mathjax-full/js/input/tex/noundefined/NoUndefinedConfiguration.js';
import 'mathjax-full/js/input/tex/boldsymbol/BoldsymbolConfiguration.js';
import 'mathjax-full/js/input/tex/cancel/CancelConfiguration.js';
import 'mathjax-full/js/input/tex/color/ColorConfiguration.js';
import 'mathjax-full/js/input/tex/braket/BraketConfiguration.js';

const adaptor = liteAdaptor();
RegisterHTMLHandler(adaptor);
const doc = mathjax.document('', {
  InputJax: new TeX({ packages: ['base', 'ams', 'newcommand', 'noundefined', 'boldsymbol', 'cancel', 'color', 'braket'] }),
  OutputJax: new SVG({ fontCache: 'none' }),
});

/** 1ex in CSS px at a 16px font size (MathJax's default metrics). */
const EX_PX = 8;

export interface MathSvg {
  svg: string;
  /** Natural size in CSS px at 16px font size. */
  width: number;
  height: number;
}

export function texToSvg(tex: string, opts: { display?: boolean; color?: string } = {}): MathSvg {
  const node = doc.convert(tex, { display: opts.display ?? true, em: 16, ex: EX_PX, containerWidth: 80 * 16 });
  let svg = adaptor.innerHTML(node);
  doc.clear(); // the document caches every converted node otherwise
  if (/data-mjx-error/.test(svg) || /<g data-mml-node="merror"/.test(svg)) {
    const msg = /data-mjx-error="([^"]*)"/.exec(svg)?.[1];
    throw new Error(msg ? msg.replace(/&quot;/g, '"').replace(/&amp;/g, '&') : 'Invalid LaTeX');
  }
  const exVal = (attr: string) => Number(new RegExp(`${attr}="([\\d.]+)ex"`).exec(svg)?.[1] ?? 0);
  const width = exVal('width') * EX_PX;
  const height = exVal('height') * EX_PX;
  if (opts.color) svg = svg.replace(/currentColor/g, opts.color);
  if (!/xmlns=/.test(svg)) svg = svg.replace('<svg', '<svg xmlns="http://www.w3.org/2000/svg"');
  return { svg, width, height };
}

/** Rasterize to a transparent PNG at `scale`× the natural size (2 ≈ 192 DPI). */
export async function texToPng(tex: string, opts: { display?: boolean; color?: string; scale?: number; padding?: number } = {}): Promise<{ png: Blob; width: number; height: number }> {
  const scale = opts.scale ?? 4;
  const pad = opts.padding ?? 4;
  const { svg, width, height } = texToSvg(tex, opts);
  const w = Math.ceil((width + pad * 2) * scale);
  const h = Math.ceil((height + pad * 2) * scale);
  const sized = svg.replace(/width="[\d.]+ex"/, `width="${width * scale}"`).replace(/height="[\d.]+ex"/, `height="${height * scale}"`);
  const url = URL.createObjectURL(new Blob([sized], { type: 'image/svg+xml' }));
  try {
    const img = new Image();
    img.decoding = 'async';
    img.src = url;
    await img.decode();
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    canvas.getContext('2d')!.drawImage(img, pad * scale, pad * scale, width * scale, height * scale);
    const png = await new Promise<Blob>((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error('PNG encode failed'))), 'image/png'));
    return { png, width: w, height: h };
  } finally {
    URL.revokeObjectURL(url);
  }
}
