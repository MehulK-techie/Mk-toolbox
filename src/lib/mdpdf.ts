// Markdown / HTML → clean, selectable-text PDF. A small layout engine:
// marked → DOMPurify → walk the DOM into blocks → pdf-lib drawing with
// embedded Liberation Sans (Unicode Latin/Greek/Cyrillic) and Courier for code.
import { marked } from 'marked';
import DOMPurify from 'dompurify';
import fontkit from '@cantoo/fontkit';
import { PDFDocument, PDFName, PDFString, rgb, StandardFonts, type PDFFont, type PDFImage, type PDFPage } from '@cantoo/pdf-lib';

export interface MdPdfOptions {
  pageSize: 'a4' | 'letter';
  fontSize: number;
  margin: number;
  pageNumbers: boolean;
  title?: string;
}

// ---------------------------------------------------------------- model

interface Run {
  text: string;
  bold?: boolean;
  italic?: boolean;
  code?: boolean;
  strike?: boolean;
  href?: string;
}
type Block =
  | { t: 'heading'; level: number; runs: Run[] }
  | { t: 'para'; runs: Run[] }
  | { t: 'list'; ordered: boolean; start: number; items: Block[][] }
  | { t: 'quote'; blocks: Block[] }
  | { t: 'code'; text: string }
  | { t: 'hr' }
  | { t: 'table'; head: Run[][]; rows: Run[][][] }
  | { t: 'image'; src: string; alt: string; scale?: number; center?: boolean };

/** <img data-scale="0.25" data-align="center">: hi-DPI images (e.g. rendered equations). */
const imageBlock = (img: Element): Block => ({
  t: 'image',
  src: img.getAttribute('src') ?? '',
  alt: img.getAttribute('alt') ?? '',
  scale: Number(img.getAttribute('data-scale')) || undefined,
  center: img.getAttribute('data-align') === 'center',
});

const BLOCK_TAGS = new Set(['P', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'UL', 'OL', 'BLOCKQUOTE', 'PRE', 'HR', 'TABLE', 'DIV', 'SECTION', 'ARTICLE', 'MAIN', 'HEADER', 'FOOTER', 'FIGURE', 'IMG', 'DL', 'DETAILS']);

function inlineRuns(node: Node, style: Omit<Run, 'text'> = {}, out: Run[] = []): Run[] {
  node.childNodes.forEach((n) => {
    if (n.nodeType === Node.TEXT_NODE) {
      const text = (n.textContent ?? '').replace(/\s+/g, ' ');
      if (text) out.push({ ...style, text });
      return;
    }
    if (!(n instanceof HTMLElement)) return;
    const tag = n.tagName;
    if (tag === 'BR') return void out.push({ ...style, text: '\n' });
    if (tag === 'INPUT' && (n as HTMLInputElement).type === 'checkbox') return void out.push({ ...style, text: (n as HTMLInputElement).checked ? '[x] ' : '[ ] ' });
    if (tag === 'IMG') return void out.push({ ...style, italic: true, text: `[${(n as HTMLImageElement).alt || 'image'}]` });
    const s = { ...style };
    if (tag === 'STRONG' || tag === 'B' || tag === 'TH') s.bold = true;
    if (tag === 'EM' || tag === 'I' || tag === 'CITE') s.italic = true;
    if (tag === 'CODE' || tag === 'KBD' || tag === 'SAMP') s.code = true;
    if (tag === 'DEL' || tag === 'S' || tag === 'STRIKE') s.strike = true;
    if (tag === 'A' && (n as HTMLAnchorElement).getAttribute('href')) s.href = (n as HTMLAnchorElement).getAttribute('href')!;
    inlineRuns(n, s, out);
  });
  return out;
}

function trimRuns(runs: Run[]): Run[] {
  const r = runs.filter((x) => x.text);
  if (r.length) {
    r[0] = { ...r[0], text: r[0].text.replace(/^ +/, '') };
    r[r.length - 1] = { ...r[r.length - 1], text: r[r.length - 1].text.replace(/ +$/, '') };
  }
  return r.filter((x) => x.text);
}

function toBlocks(parent: Node): Block[] {
  const blocks: Block[] = [];
  let pending: Run[] = [];
  const flush = () => {
    const runs = trimRuns(pending);
    if (runs.length) blocks.push({ t: 'para', runs });
    pending = [];
  };
  parent.childNodes.forEach((n) => {
    if (n.nodeType === Node.TEXT_NODE) {
      if (n.textContent?.trim()) pending.push({ text: n.textContent.replace(/\s+/g, ' ') });
      return;
    }
    if (!(n instanceof HTMLElement)) return;
    const tag = n.tagName;
    if (!BLOCK_TAGS.has(tag) && tag !== 'LI') {
      inlineRuns({ childNodes: [n] } as unknown as Node, {}, pending);
      return;
    }
    flush();
    if (/^H[1-6]$/.test(tag)) blocks.push({ t: 'heading', level: Number(tag[1]), runs: trimRuns(inlineRuns(n)) });
    else if (tag === 'P') {
      const runs = trimRuns(inlineRuns(n));
      if (runs.length) blocks.push({ t: 'para', runs });
      n.querySelectorAll(':scope > img').forEach((img) => blocks.push(imageBlock(img)));
    } else if (tag === 'UL' || tag === 'OL')
      blocks.push({
        t: 'list',
        ordered: tag === 'OL',
        start: Number(n.getAttribute('start') ?? 1) || 1,
        items: Array.from(n.children)
          .filter((c) => c.tagName === 'LI')
          .map((li) => toBlocks(li)),
      });
    else if (tag === 'BLOCKQUOTE') blocks.push({ t: 'quote', blocks: toBlocks(n) });
    else if (tag === 'PRE') blocks.push({ t: 'code', text: (n.textContent ?? '').replace(/\n$/, '') });
    else if (tag === 'HR') blocks.push({ t: 'hr' });
    else if (tag === 'IMG') blocks.push(imageBlock(n));
    else if (tag === 'TABLE') {
      const rows = Array.from(n.querySelectorAll('tr'));
      const cells = (tr: Element) => Array.from(tr.children).map((c) => trimRuns(inlineRuns(c, c.tagName === 'TH' ? { bold: true } : {})));
      const headRow = rows.find((r) => r.parentElement?.tagName === 'THEAD') ?? (rows[0]?.querySelector('th') ? rows[0] : undefined);
      blocks.push({ t: 'table', head: headRow ? cells(headRow) : [], rows: rows.filter((r) => r !== headRow).map(cells) });
    } else blocks.push(...toBlocks(n)); // div, section, li content…
  });
  flush();
  return blocks;
}

export function parseDocument(source: string, format: 'markdown' | 'html'): Block[] {
  const html = format === 'markdown' ? (marked.parse(source, { async: false, gfm: true }) as string) : source;
  const clean = DOMPurify.sanitize(html, { USE_PROFILES: { html: true }, FORBID_TAGS: ['style', 'script', 'iframe', 'form'] });
  const doc = new DOMParser().parseFromString(`<body>${clean}</body>`, 'text/html');
  return toBlocks(doc.body);
}

// ---------------------------------------------------------------- render

interface Fonts {
  regular: PDFFont;
  bold: PDFFont;
  italic: PDFFont;
  boldItalic: PDFFont;
  mono: PDFFont;
  monoBold: PDFFont;
}

const INK = rgb(0.1, 0.1, 0.12);
const MUTED = rgb(0.38, 0.38, 0.42);
const RULE = rgb(0.86, 0.86, 0.89);
const CODE_BG = rgb(0.955, 0.958, 0.965);
const LINK = rgb(0.03, 0.47, 0.6);
const SIZES: Record<string, [number, number]> = { a4: [595.28, 841.89], letter: [612, 792] };

async function fetchBytes(url: string): Promise<Uint8Array> {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`Missing font ${url}`);
  return new Uint8Array(await r.arrayBuffer());
}

export async function renderPdf(blocks: Block[], opts: MdPdfOptions): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  pdf.registerFontkit(fontkit);
  const base = '/pdfjs/standard_fonts/LiberationSans';
  const [r, b, i, bi] = await Promise.all(['-Regular', '-Bold', '-Italic', '-BoldItalic'].map((s) => fetchBytes(`${base}${s}.ttf`)));
  const fonts: Fonts = {
    regular: await pdf.embedFont(r, { subset: true }),
    bold: await pdf.embedFont(b, { subset: true }),
    italic: await pdf.embedFont(i, { subset: true }),
    boldItalic: await pdf.embedFont(bi, { subset: true }),
    mono: await pdf.embedFont(StandardFonts.Courier),
    monoBold: await pdf.embedFont(StandardFonts.CourierBold),
  };
  const charsets = new Map<PDFFont, Set<number>>();
  /** Replace characters the font cannot draw (e.g. Devanagari, emoji). */
  const safe = (font: PDFFont, text: string) => {
    let set = charsets.get(font);
    if (!set) charsets.set(font, (set = new Set(font.getCharacterSet())));
    let out = '';
    for (const ch of text) {
      const cp = ch.codePointAt(0)!;
      out += set.has(cp) ? ch : cp === 0x2022 && set.has(0x2d) ? '-' : cp < 32 ? ' ' : '?';
    }
    return out;
  };

  const [W, H] = SIZES[opts.pageSize];
  const M = opts.margin;
  const fs = opts.fontSize;
  const lineH = (size: number) => size * 1.42;
  let page: PDFPage = pdf.addPage([W, H]);
  let y = H - M;
  const newPage = () => {
    page = pdf.addPage([W, H]);
    y = H - M;
  };
  const ensure = (h: number) => {
    if (y - h < M) newPage();
  };

  const fontFor = (run: Run, boldAll = false): PDFFont => {
    const bold = run.bold || boldAll;
    if (run.code) return bold ? fonts.monoBold : fonts.mono;
    if (bold && run.italic) return fonts.boldItalic;
    if (bold) return fonts.bold;
    if (run.italic) return fonts.italic;
    return fonts.regular;
  };

  type Piece = { text: string; run: Run; font: PDFFont; w: number };

  /** Greedy line breaking over styled runs. */
  const layoutRuns = (runs: Run[], size: number, width: number, boldAll = false): Piece[][] => {
    const lines: Piece[][] = [[]];
    let lineW = 0;
    const push = (p: Piece) => {
      lines[lines.length - 1].push(p);
      lineW += p.w;
    };
    const newline = () => {
      const last = lines[lines.length - 1];
      if (last.length && last[last.length - 1].text === ' ') lineW -= last.pop()!.w;
      lines.push([]);
      lineW = 0;
    };
    for (const run of runs) {
      const font = fontFor(run, boldAll);
      const sz = run.code ? size * 0.92 : size;
      for (const token of safe(font, run.text).split(/(\n| )/)) {
        if (!token) continue;
        if (token === '\n') {
          newline();
          continue;
        }
        if (token === ' ') {
          if (lineW > 0) push({ text: ' ', run, font, w: font.widthOfTextAtSize(' ', sz) });
          continue;
        }
        let word = token;
        let w = font.widthOfTextAtSize(word, sz);
        if (lineW + w > width && lineW > 0) newline();
        while (w > width) {
          // A single very long word (URL, hash): break it by characters.
          let cut = word.length - 1;
          while (cut > 1 && font.widthOfTextAtSize(word.slice(0, cut), sz) > width - lineW) cut--;
          push({ text: word.slice(0, cut), run, font, w: font.widthOfTextAtSize(word.slice(0, cut), sz) });
          newline();
          word = word.slice(cut);
          w = font.widthOfTextAtSize(word, sz);
        }
        push({ text: word, run, font, w });
      }
    }
    return lines.filter((l, idx) => l.length || idx < lines.length - 1);
  };

  const addLink = (x: number, yy: number, w: number, h: number, href: string) => {
    if (!/^(https?:|mailto:)/i.test(href)) return;
    const annot = pdf.context.obj({
      Type: 'Annot',
      Subtype: 'Link',
      Rect: [x, yy, x + w, yy + h],
      Border: [0, 0, 0],
      A: { Type: 'Action', S: 'URI', URI: PDFString.of(href) },
    });
    page.node.addAnnot(pdf.context.register(annot));
  };

  const drawLines = (lines: Piece[][], x: number, size: number, color = INK, gap = lineH(size)) => {
    for (const line of lines) {
      ensure(gap);
      y -= gap;
      let cx = x;
      for (const p of line) {
        const sz = p.run.code ? size * 0.92 : size;
        if (p.run.code && p.text.trim()) page.drawRectangle({ x: cx - 1, y: y - sz * 0.28, width: p.w + 2, height: sz * 1.25, color: CODE_BG });
        page.drawText(p.text, { x: cx, y, size: sz, font: p.font, color: p.run.href ? LINK : color });
        if (p.run.href && p.text.trim()) {
          page.drawLine({ start: { x: cx, y: y - 1.5 }, end: { x: cx + p.w, y: y - 1.5 }, thickness: 0.5, color: LINK });
          addLink(cx, y - 3, p.w, sz + 3, p.run.href);
        }
        if (p.run.strike) page.drawLine({ start: { x: cx, y: y + sz * 0.3 }, end: { x: cx + p.w, y: y + sz * 0.3 }, thickness: 0.6, color });
        cx += p.w;
      }
    }
  };

  const images = new Map<string, PDFImage | null>();
  const embedImage = async (src: string): Promise<PDFImage | null> => {
    if (images.has(src)) return images.get(src)!;
    let img: PDFImage | null = null;
    try {
      const m = /^data:image\/(png|jpe?g);base64,(.+)$/i.exec(src);
      if (m) {
        const bytes = Uint8Array.from(atob(m[2]), (c) => c.charCodeAt(0));
        img = m[1].toLowerCase() === 'png' ? await pdf.embedPng(bytes) : await pdf.embedJpg(bytes);
      }
    } catch {
      img = null;
    }
    images.set(src, img);
    return img;
  };

  const renderBlocks = async (list: Block[], x: number, width: number, color = INK) => {
    for (const blk of list) {
      switch (blk.t) {
        case 'heading': {
          const size = [0, fs * 2.1, fs * 1.65, fs * 1.35, fs * 1.15, fs, fs * 0.9][blk.level];
          y -= blk.level <= 2 ? fs * 1.1 : fs * 0.7;
          const lines = layoutRuns(blk.runs, size, width, true);
          ensure(lineH(size) * Math.min(lines.length, 2) + fs * 2); // keep with next
          drawLines(lines, x, size, color, size * 1.25);
          if (blk.level <= 2) {
            y -= 5;
            page.drawLine({ start: { x, y }, end: { x: x + width, y }, thickness: blk.level === 1 ? 1 : 0.6, color: RULE });
          }
          y -= fs * 0.45;
          break;
        }
        case 'para':
          drawLines(layoutRuns(blk.runs, fs, width), x, fs, color);
          y -= fs * 0.65;
          break;
        case 'list': {
          for (let n = 0; n < blk.items.length; n++) {
            const marker = blk.ordered ? `${blk.start + n}.` : '•';
            const mf = fonts.regular;
            const mw = blk.ordered ? Math.max(14, mf.widthOfTextAtSize(`${blk.start + blk.items.length}.`, fs) + 5) : 12;
            ensure(lineH(fs));
            const top = y;
            page.drawText(safe(mf, marker), { x: x + (blk.ordered ? 0 : 2), y: top - lineH(fs), size: fs, font: mf, color: MUTED });
            await renderBlocks(blk.items[n], x + mw, width - mw, color);
            y += fs * 0.45; // tighter spacing between items
          }
          y -= fs * 0.4;
          break;
        }
        case 'quote': {
          const startPage = page;
          const top = y;
          await renderBlocks(blk.blocks, x + 14, width - 14, MUTED);
          const bottom = page === startPage ? y + fs * 0.5 : M;
          // The accent bar covers the quote on its first page (continuations stay clean).
          startPage.drawRectangle({ x, y: bottom, width: 2.5, height: Math.max(0, top - bottom - 2), color: rgb(0.13, 0.83, 0.93) });
          break;
        }
        case 'code': {
          const size = fs * 0.86;
          const lh = size * 1.45;
          const pad = 8;
          const font = fonts.mono;
          const maxChars = Math.max(10, Math.floor((width - pad * 2) / font.widthOfTextAtSize('M', size)));
          const lines = safe(font, blk.text.replace(/\t/g, '    '))
            .split('\n')
            .flatMap((l) => (l.length <= maxChars ? [l] : l.match(new RegExp(`.{1,${maxChars}}`, 'g')) ?? ['']));
          y -= 2;
          let idx = 0;
          while (idx < lines.length) {
            ensure(lh + pad * 2);
            const fit = Math.max(1, Math.min(lines.length - idx, Math.floor((y - M - pad * 2) / lh)));
            const h = fit * lh + pad * 2;
            page.drawRectangle({ x, y: y - h, width, height: h, color: CODE_BG, borderColor: RULE, borderWidth: 0.5 });
            let ly = y - pad - size;
            for (const l of lines.slice(idx, idx + fit)) {
              page.drawText(l, { x: x + pad, y: ly, size, font, color: INK });
              ly -= lh;
            }
            y -= h;
            idx += fit;
          }
          y -= fs * 0.8;
          break;
        }
        case 'hr':
          ensure(fs * 1.5);
          y -= fs * 0.7;
          page.drawLine({ start: { x, y }, end: { x: x + width, y }, thickness: 0.8, color: RULE });
          y -= fs * 0.8;
          break;
        case 'image': {
          const img = await embedImage(blk.src);
          if (!img) {
            drawLines(layoutRuns([{ text: `[${blk.alt || 'image'}]`, italic: true }], fs, width), x, fs, MUTED);
            y -= fs * 0.5;
            break;
          }
          const scale = Math.min(blk.scale ?? 1, width / img.width, (H - M * 2) / img.height);
          const w = img.width * scale;
          const h = img.height * scale;
          ensure(h + 6);
          y -= h;
          page.drawImage(img, { x: blk.center ? x + (width - w) / 2 : x, y, width: w, height: h });
          y -= fs * 0.8;
          break;
        }
        case 'table': {
          const cols = Math.max(blk.head.length, ...blk.rows.map((r) => r.length));
          if (!cols) break;
          const size = fs * 0.9;
          const pad = 5;
          // Column widths proportional to content length, with a floor.
          const weight = Array.from({ length: cols }, (_, c) =>
            Math.max(4, ...[blk.head, ...blk.rows].map((r) => Math.min(60, (r[c] ?? []).reduce((n, run) => n + run.text.length, 0)))),
          );
          const total = weight.reduce((a, b2) => a + b2, 0);
          const widths = weight.map((w) => (w / total) * width);
          const drawRow = (cells: Run[][], header: boolean) => {
            const laid = widths.map((cw, c) => layoutRuns(cells[c] ?? [], size, cw - pad * 2, header));
            const h = Math.max(1, ...laid.map((l) => l.length)) * lineH(size) + pad * 2;
            ensure(h);
            if (header) page.drawRectangle({ x, y: y - h, width, height: h, color: CODE_BG });
            let cx = x;
            const top = y;
            laid.forEach((lines, c) => {
              y = top - pad + lineH(size) * 0.2;
              drawLines(lines, cx + pad, size, INK, lineH(size));
              cx += widths[c];
            });
            y = top - h;
            page.drawLine({ start: { x, y }, end: { x: x + width, y }, thickness: 0.5, color: RULE });
          };
          y -= 4;
          page.drawLine({ start: { x, y }, end: { x: x + width, y }, thickness: 0.5, color: RULE });
          if (blk.head.length) drawRow(blk.head, true);
          blk.rows.forEach((row) => drawRow(row, false));
          y -= fs * 0.9;
          break;
        }
      }
    }
  };

  await renderBlocks(blocks, M, W - M * 2);

  const pages = pdf.getPages();
  if (opts.pageNumbers && pages.length > 0) {
    pages.forEach((p, n) => {
      const label = `${n + 1} / ${pages.length}`;
      const w = fonts.regular.widthOfTextAtSize(label, 8.5);
      p.drawText(label, { x: (W - w) / 2, y: M / 2 - 3, size: 8.5, font: fonts.regular, color: MUTED });
    });
  }
  const title = opts.title?.trim() || firstHeading(blocks);
  if (title) {
    pdf.setTitle(title);
    pdf.catalog.set(PDFName.of('ViewerPreferences'), pdf.context.obj({ DisplayDocTitle: true }));
  }
  pdf.setCreator('MK Toolbox');
  pdf.setProducer('MK Toolbox');
  return pdf.save();
}

function firstHeading(blocks: Block[]): string {
  const h = blocks.find((b) => b.t === 'heading') as Extract<Block, { t: 'heading' }> | undefined;
  return h ? h.runs.map((r) => r.text).join('') : '';
}
