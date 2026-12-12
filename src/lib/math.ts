// KaTeX rendering + a Markdown renderer that understands $inline$ and
// $$display$$ math. Imported lazily (it pulls in KaTeX and its fonts).
import katex from 'katex';
import 'katex/dist/katex.min.css';
import { Marked, type TokenizerAndRendererExtension } from 'marked';
import DOMPurify from 'dompurify';

export function renderTex(tex: string, display: boolean): string {
  return katex.renderToString(tex, { displayMode: display, throwOnError: false, strict: 'ignore', trust: false, output: 'htmlAndMathml' });
}

/** Parse error for `tex`, or null when it renders cleanly. */
export function texError(tex: string): string | null {
  try {
    katex.renderToString(tex, { displayMode: true, throwOnError: true, strict: 'ignore' });
    return null;
  } catch (e) {
    return e instanceof Error ? e.message.replace(/^KaTeX parse error:\s*/, '') : String(e);
  }
}

const blockMath: TokenizerAndRendererExtension = {
  name: 'mathBlock',
  level: 'block',
  start: (src) => src.match(/^\s*\$\$/m)?.index,
  tokenizer(src) {
    const m = /^ {0,3}\$\$([\s\S]+?)\$\$[ \t]*(?:\n+|$)/.exec(src);
    if (m) return { type: 'mathBlock', raw: m[0], text: m[1].trim() };
  },
  renderer: (t) => `<div class="math-block">${renderTex(t.text as string, true)}</div>\n`,
};

const inlineMath: TokenizerAndRendererExtension = {
  name: 'mathInline',
  level: 'inline',
  start: (src) => src.indexOf('$'),
  tokenizer(src) {
    // $x$ but not prices like "$5 and $10": no space just inside, no digit right after.
    const m = /^\$(?!\s)((?:\\.|[^\\$\n])+?)(?<!\s)\$(?!\d)/.exec(src) ?? /^\$\$((?:\\.|[^\\$])+?)\$\$/.exec(src);
    if (m) return { type: 'mathInline', raw: m[0], text: m[1] };
  },
  renderer: (t) => renderTex(t.text as string, (t.raw as string).startsWith('$$')),
};

const md = new Marked({ gfm: true, breaks: true }, { extensions: [blockMath, inlineMath] });

/** Markdown (with math) → sanitized HTML. */
export function renderMarkdown(src: string): string {
  return DOMPurify.sanitize(md.parse(src, { async: false }) as string, {
    ADD_TAGS: ['semantics', 'annotation', 'math', 'mrow', 'mi', 'mo', 'mn', 'msup', 'msub', 'mfrac', 'msqrt', 'mroot', 'mtext', 'mspace', 'mtable', 'mtr', 'mtd', 'munder', 'mover', 'munderover', 'mstyle', 'mpadded', 'menclose', 'mphantom'],
    ADD_ATTR: ['encoding', 'aria-hidden'],
  });
}
