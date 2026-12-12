// Text out of a PDF page: plain text, or Markdown with headings, lists and
// paragraphs rebuilt from font sizes and line spacing.
import type { PDFPageProxy } from 'pdfjs-dist';
import type { TextItem } from 'pdfjs-dist/types/src/display/api';

interface Line {
  y: number;
  /** x of the first glyph and just past the last one. */
  x: number;
  end: number;
  size: number;
  text: string;
}

async function lines(page: PDFPageProxy): Promise<Line[]> {
  const tc = await page.getTextContent();
  const items = tc.items.filter((i): i is TextItem => 'str' in i && i.str.length > 0);
  const out: Line[] = [];
  for (const it of items) {
    const [, , c, d, e, f] = it.transform as number[];
    const size = Math.hypot(c, d) || it.height || 10;
    const last = out[out.length - 1];
    if (last && Math.abs(last.y - f) < size * 0.5) {
      // Same baseline: insert a space only where the glyphs leave a visible gap.
      const space = e - last.end > size * 0.15 && !last.text.endsWith(' ') && !it.str.startsWith(' ');
      last.text += (space ? ' ' : '') + it.str;
      last.end = e + it.width;
      last.size = Math.max(last.size, size);
    } else out.push({ y: f, x: e, end: e + it.width, size, text: it.str });
  }
  return out.map((l) => ({ ...l, text: l.text.replace(/\s+/g, ' ').trim() })).filter((l) => l.text);
}

export async function pageText(page: PDFPageProxy): Promise<string> {
  const tc = await page.getTextContent();
  let s = '';
  for (const it of tc.items) if ('str' in it) s += it.str + (it.hasEOL ? '\n' : '');
  return s.replace(/[ \t]+\n/g, '\n').trim();
}

const BULLET = /^[•◦▪‣·●○■□–-]\s*/;

export async function pageMarkdown(page: PDFPageProxy): Promise<string> {
  const ls = await lines(page);
  if (!ls.length) return '';
  // Body size = the size carrying the most characters.
  const weight = new Map<number, number>();
  for (const l of ls) weight.set(Math.round(l.size), (weight.get(Math.round(l.size)) ?? 0) + l.text.length);
  const body = [...weight.entries()].sort((a, b) => b[1] - a[1])[0][0];
  const gaps = ls.slice(1).map((l, i) => ls[i].y - l.y).filter((g) => g > 0).sort((a, b) => a - b);
  const lead = gaps[Math.floor(gaps.length / 2)] || body * 1.2;

  const out: string[] = [];
  let para = '';
  let listX: number | null = null; // left edge of the current list item's marker
  const flush = () => {
    if (para) out.push(para);
    para = '';
    listX = null;
  };
  ls.forEach((l, i) => {
    const r = l.size / body;
    const heading = l.text.length < 120 ? (r >= 1.6 ? '# ' : r >= 1.3 ? '## ' : r >= 1.12 ? '### ' : '') : '';
    const gap = i > 0 ? ls[i - 1].y - l.y : 0;
    if (heading) {
      flush();
      out.push(heading + l.text);
      return;
    }
    if (BULLET.test(l.text) || /^\d{1,3}[.)]\s/.test(l.text)) {
      flush();
      para = BULLET.test(l.text) ? `- ${l.text.replace(BULLET, '')}` : l.text;
      listX = l.x;
      return;
    }
    // A list item only continues on a hanging indent; a line back at the margin starts a paragraph.
    const leftList = listX != null && l.x <= listX + l.size * 0.4;
    if (!para || leftList || gap > lead * 1.45 || gap < 0) {
      flush();
      para = l.text;
    } else para = /[A-Za-z]-$/.test(para) && /^[a-z]/.test(l.text) ? para.slice(0, -1) + l.text : `${para} ${l.text}`;
  });
  flush();
  return out.join('\n\n');
}
