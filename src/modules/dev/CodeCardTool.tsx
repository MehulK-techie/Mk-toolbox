import { useEffect, useMemo, useRef, useState } from 'react';
import { Copy, FileImage } from 'lucide-react';
import { HeaderAction, Button, Field, Segmented, Select, Slider, Switch, useToast } from '../../components/ui';
import { highlight, HL_LANGUAGES } from '../../lib/highlight';
import { revealPath, saveBytes } from '../../lib/tauri';
import { errMsg } from '../../lib/format';

const SAMPLE = `// Offline-first, no uploads.
export async function shrink(pdf: Uint8Array) {
  const doc = await PDFDocument.load(pdf);
  for (const image of doc.images()) {
    await image.recompress({ quality: 0.72 });
  }
  return doc.save({ useObjectStreams: true });
}`;

const BACKGROUNDS = {
  prism: { label: 'Prism', css: 'linear-gradient(135deg,#0e7490 0%,#0f766e 50%,#a16207 100%)', stops: ['#0e7490', '#0f766e', '#a16207'] },
  ocean: { label: 'Ocean', css: 'linear-gradient(135deg,#0ea5e9,#22d3ee 55%,#a7f3d0)', stops: ['#0ea5e9', '#22d3ee', '#a7f3d0'] },
  sunset: { label: 'Sunset', css: 'linear-gradient(135deg,#f97316,#ea580c 50%,#be185d)', stops: ['#f97316', '#ea580c', '#be185d'] },
  midnight: { label: 'Midnight', css: 'linear-gradient(135deg,#1a2233,#0f172a 60%,#111827)', stops: ['#1a2233', '#0f172a', '#111827'] },
  none: { label: 'None', css: 'transparent', stops: [] as string[] },
} as const;
type Bg = keyof typeof BACKGROUNDS;

// Token colours: same palette as the app's .hl theme.
const COLORS: [RegExp, string][] = [
  [/hljs-(keyword|selector-tag|literal|built_in)/, '#fb7185'],
  [/hljs-(string|regexp|addition)/, '#86efac'],
  [/hljs-(number|symbol|bullet)/, '#fbbf24'],
  [/hljs-(attr|attribute|property|variable|template-variable|params)/, '#67e8f9'],
  [/hljs-(title|section|name)/, '#a5b4fc'],
  [/hljs-(type|class)/, '#fda4af'],
  [/hljs-(comment|quote|meta)/, '#71717a'],
  [/hljs-(tag|punctuation)/, '#a1a1aa'],
  [/hljs-deletion/, '#f87171'],
];
const BASE = '#e4e4e7';
const MONO = '"JetBrains Mono", "Cascadia Code", "Fira Code", Consolas, "Liberation Mono", monospace';

type Seg = { text: string; color: string; italic: boolean };

/** Highlighted HTML → lines of coloured segments for canvas drawing. */
function toLines(code: string, lang: string): Seg[][] {
  const html = highlight(code.replace(/\t/g, '  '), lang === 'auto' ? undefined : lang);
  const doc = new DOMParser().parseFromString(`<pre>${html}</pre>`, 'text/html');
  const lines: Seg[][] = [[]];
  const walk = (node: Node, color: string, italic: boolean) => {
    node.childNodes.forEach((n) => {
      if (n.nodeType === Node.TEXT_NODE) {
        const parts = (n.textContent ?? '').split('\n');
        parts.forEach((p, i) => {
          if (i > 0) lines.push([]);
          if (p) lines[lines.length - 1].push({ text: p, color, italic });
        });
      } else if (n instanceof HTMLElement) {
        const cls = n.className;
        const hit = COLORS.find(([re]) => re.test(cls));
        walk(n, hit ? hit[1] : color, italic || /hljs-(comment|quote|emphasis)/.test(cls));
      }
    });
  };
  walk(doc.querySelector('pre')!, BASE, false);
  return lines;
}

interface CardOpts {
  lines: Seg[][];
  title: string;
  bg: Bg;
  padding: number;
  fontSize: number;
  chrome: boolean;
  numbers: boolean;
}

/** Draw the whole card at `scale`× into a fresh canvas. */
function drawCard(o: CardOpts, scale: number): HTMLCanvasElement {
  const meas = document.createElement('canvas').getContext('2d')!;
  meas.font = `${o.fontSize}px ${MONO}`;
  const lh = o.fontSize * 1.6;
  const gutter = o.numbers ? meas.measureText(String(o.lines.length)).width + 22 : 0;
  const codeW = Math.max(240, ...o.lines.map((l) => l.reduce((w, s) => w + meas.measureText(s.text).width, 0)));
  const innerPad = 22;
  const chromeH = o.chrome ? 40 : 10;
  const winW = Math.ceil(gutter + codeW + innerPad * 2);
  const winH = Math.ceil(chromeH + o.lines.length * lh + innerPad);
  const pad = o.bg === 'none' ? 0 : o.padding;
  const W = winW + pad * 2;
  const H = winH + pad * 2;

  const c = document.createElement('canvas');
  c.width = Math.round(W * scale);
  c.height = Math.round(H * scale);
  const ctx = c.getContext('2d')!;
  ctx.scale(scale, scale);

  const bg = BACKGROUNDS[o.bg];
  if (bg.stops.length) {
    const g = ctx.createLinearGradient(0, 0, W, H);
    bg.stops.forEach((s, i) => g.addColorStop(i / (bg.stops.length - 1), s));
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
  }

  // Window with soft shadow.
  ctx.save();
  if (pad) {
    ctx.shadowColor = 'rgba(0,0,0,0.45)';
    ctx.shadowBlur = 40;
    ctx.shadowOffsetY = 18;
  }
  ctx.fillStyle = '#0f0f13';
  ctx.beginPath();
  ctx.roundRect(pad, pad, winW, winH, 14);
  ctx.fill();
  ctx.restore();
  ctx.strokeStyle = 'rgba(255,255,255,0.09)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.roundRect(pad + 0.5, pad + 0.5, winW - 1, winH - 1, 14);
  ctx.stroke();

  if (o.chrome) {
    ['#ff5f57', '#febc2e', '#28c840'].forEach((col, i) => {
      ctx.fillStyle = col;
      ctx.beginPath();
      ctx.arc(pad + 20 + i * 18, pad + 20, 5.5, 0, Math.PI * 2);
      ctx.fill();
    });
    if (o.title) {
      ctx.font = `500 ${Math.round(o.fontSize * 0.85)}px ${MONO}`;
      ctx.fillStyle = '#8b8b94';
      ctx.textAlign = 'center';
      ctx.fillText(o.title, pad + winW / 2, pad + 24);
      ctx.textAlign = 'left';
    }
  }

  ctx.textBaseline = 'alphabetic';
  o.lines.forEach((line, i) => {
    const y = pad + chromeH + lh * i + o.fontSize * 1.15;
    let x = pad + innerPad;
    if (o.numbers) {
      ctx.font = `${o.fontSize}px ${MONO}`;
      ctx.fillStyle = '#3f3f46';
      ctx.textAlign = 'right';
      ctx.fillText(String(i + 1), x + gutter - 22, y);
      ctx.textAlign = 'left';
      x += gutter;
    }
    for (const s of line) {
      ctx.font = `${s.italic ? 'italic ' : ''}${o.fontSize}px ${MONO}`;
      ctx.fillStyle = s.color;
      ctx.fillText(s.text, x, y);
      x += ctx.measureText(s.text).width;
    }
  });
  return c;
}

const toBlob = (c: HTMLCanvasElement) => new Promise<Blob>((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('PNG encode failed'))), 'image/png'));

export default function CodeCardTool() {
  const toast = useToast();
  const [code, setCode] = useState(SAMPLE);
  const [lang, setLang] = useState('typescript');
  const [title, setTitle] = useState('shrink.ts');
  const [bg, setBg] = useState<Bg>('prism');
  const [padding, setPadding] = useState(56);
  const [fontSize, setFontSize] = useState(15);
  const [chrome, setChrome] = useState(true);
  const [numbers, setNumbers] = useState(false);
  const [scale, setScale] = useState<'2' | '3' | '4'>('3');
  const holder = useRef<HTMLDivElement>(null);

  const opts = useMemo<CardOpts>(() => ({ lines: toLines(code, lang), title, bg, padding, fontSize, chrome, numbers }), [code, lang, title, bg, padding, fontSize, chrome, numbers]);

  useEffect(() => {
    const el = holder.current;
    if (!el) return;
    let live = true;
    // Wait for the monospace webfont (if any) so measurements are right.
    void document.fonts.ready.then(() => {
      if (!live) return;
      const c = drawCard(opts, 2);
      c.style.width = `${c.width / 2}px`;
      c.style.maxWidth = '100%';
      c.style.height = 'auto';
      el.replaceChildren(c);
    });
    return () => {
      live = false;
    };
  }, [opts]);

  const exportPng = async () => {
    try {
      const blob = await toBlob(drawCard(opts, Number(scale)));
      const p = await saveBytes(`${(title || 'code').replace(/[^\w.-]+/g, '_')}.png`, new Uint8Array(await blob.arrayBuffer()), [{ name: 'PNG', extensions: ['png'] }]);
      if (p) toast.ok('Code card saved', { label: 'Show', run: () => void revealPath(p) });
    } catch (e) {
      toast.error(errMsg(e));
    }
  };
  const copyPng = async () => {
    try {
      const blob = await toBlob(drawCard(opts, Number(scale)));
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      toast.ok('Image copied to the clipboard');
    } catch {
      toast.error('Copying images is not supported here. Use Save PNG instead.');
    }
  };

  return (
    <div className="flex min-h-0 flex-1">
      <div className="flex min-w-0 flex-1 flex-col gap-3 overflow-y-auto p-6">
        <div className="checker flex min-h-[260px] items-center justify-center overflow-auto rounded-xl border border-line p-6">
          <div ref={holder} className="animate-fade-in" />
        </div>
        <textarea className="textarea min-h-[180px] flex-1" spellCheck={false} value={code} onChange={(e) => setCode(e.target.value)} placeholder="Paste your code" />
      </div>
      <aside className="flex w-[280px] shrink-0 flex-col gap-4 overflow-y-auto border-l border-line bg-sidebar p-5">
        <Field label="Language">
          <Select value={lang} onChange={setLang} options={[{ value: 'auto', label: 'Auto-detect' }, ...HL_LANGUAGES.map((l) => ({ value: l, label: l }))]} />
        </Field>
        <Field label="Window title">
          <input className="input font-mono" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="file name" />
        </Field>
        <Field label="Background">
          <div className="grid grid-cols-5 gap-1.5">
            {(Object.keys(BACKGROUNDS) as Bg[]).map((k) => (
              <button
                key={k}
                type="button"
                title={BACKGROUNDS[k].label}
                onClick={() => setBg(k)}
                className={`checker h-8 rounded-lg border transition-transform hover:scale-105 ${bg === k ? 'border-white ring-2 ring-accent/50' : 'border-line'}`}
              >
                <span className="block h-full w-full rounded-[7px]" style={{ background: BACKGROUNDS[k].css }} />
              </button>
            ))}
          </div>
        </Field>
        <Slider label="Padding" value={padding} min={16} max={128} onChange={setPadding} format={(v) => `${v}px`} />
        <Slider label="Font size" value={fontSize} min={11} max={24} onChange={setFontSize} format={(v) => `${v}px`} />
        <Switch checked={chrome} onChange={setChrome} label="Window controls" />
        <Switch checked={numbers} onChange={setNumbers} label="Line numbers" />
        <Field label="Export resolution">
          <Segmented full size="sm" value={scale} onChange={setScale} options={[{ value: '2', label: '2×' }, { value: '3', label: '3×' }, { value: '4', label: '4×' }]} />
        </Field>
        <div className="mt-auto flex flex-col gap-2">
          <HeaderAction inline>
            <Button variant="primary" icon={<FileImage className="size-4" />} onClick={() => void exportPng()}>
              Save PNG
            </Button>
          </HeaderAction>
          <Button icon={<Copy className="size-3.5" />} onClick={() => void copyPng()}>
            Copy image
          </Button>
        </div>
      </aside>
    </div>
  );
}
