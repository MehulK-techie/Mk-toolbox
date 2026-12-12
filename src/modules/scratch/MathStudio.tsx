import { useEffect, useMemo, useRef, useState } from 'react';
import { FileCode2, FileImage, NotebookPen, Sigma } from 'lucide-react';
import { Button, CopyButton, cx, Field, Segmented, Spinner, useToast } from '../../components/ui';
import { errMsg } from '../../lib/format';
import { revealPath, saveBytes } from '../../lib/tauri';
import { sendToScratchpad } from '../../lib/scratchInbox';
import { useNav } from '../../lib/nav';

type MathLib = typeof import('../../lib/math');

/** `|` marks where the cursor lands after inserting. */
const PALETTE: { group: string; items: { tex: string; insert: string; title?: string }[] }[] = [
  {
    group: 'Greek',
    items: ['alpha', 'beta', 'gamma', 'delta', 'epsilon', 'theta', 'lambda', 'mu', 'pi', 'rho', 'sigma', 'tau', 'phi', 'omega', 'Gamma', 'Delta', 'Theta', 'Lambda', 'Sigma', 'Phi', 'Omega'].map((g) => ({
      tex: `\\${g}`,
      insert: `\\${g} `,
    })),
  },
  {
    group: 'Operators',
    items: [
      { tex: '\\frac{a}{b}', insert: '\\frac{|}{}' },
      { tex: 'x^{n}', insert: '^{|}' },
      { tex: 'x_{i}', insert: '_{|}' },
      { tex: '\\sqrt{x}', insert: '\\sqrt{|}' },
      { tex: '\\sqrt[n]{x}', insert: '\\sqrt[|]{}' },
      { tex: '\\pm', insert: '\\pm ' },
      { tex: '\\times', insert: '\\times ' },
      { tex: '\\div', insert: '\\div ' },
      { tex: '\\cdot', insert: '\\cdot ' },
      { tex: '\\infty', insert: '\\infty ' },
      { tex: '\\partial', insert: '\\partial ' },
      { tex: '\\nabla', insert: '\\nabla ' },
      { tex: '\\binom{n}{k}', insert: '\\binom{|}{}' },
      { tex: '\\log_{b}', insert: '\\log_{|}' },
    ],
  },
  {
    group: 'Calculus',
    items: [
      { tex: '\\int', insert: '\\int ' },
      { tex: '\\int_a^b', insert: '\\int_{|}^{} ' },
      { tex: '\\iint', insert: '\\iint ' },
      { tex: '\\oint', insert: '\\oint ' },
      { tex: '\\sum_{i=1}^{n}', insert: '\\sum_{i=1}^{n} |' },
      { tex: '\\prod', insert: '\\prod_{|}^{} ' },
      { tex: '\\lim_{x\\to 0}', insert: '\\lim_{x \\to |} ' },
      { tex: '\\frac{dy}{dx}', insert: '\\frac{d|}{dx}' },
      { tex: '\\frac{\\partial f}{\\partial x}', insert: '\\frac{\\partial |}{\\partial x}' },
      { tex: "f'(x)", insert: "f'(|)" },
    ],
  },
  {
    group: 'Relations',
    items: ['le', 'ge', 'ne', 'approx', 'equiv', 'propto', 'sim', 'in', 'notin', 'subset', 'subseteq', 'cup', 'cap', 'forall', 'exists', 'to', 'Rightarrow', 'iff', 'mapsto'].map((r) => ({
      tex: `\\${r}`,
      insert: `\\${r} `,
    })),
  },
  {
    group: 'Matrices',
    items: [
      { tex: '\\begin{pmatrix}a&b\\\\c&d\\end{pmatrix}', insert: '\\begin{pmatrix}\n  | & b \\\\\n  c & d\n\\end{pmatrix}', title: '2×2 matrix (parentheses)' },
      { tex: '\\begin{bmatrix}1&0&0\\\\0&1&0\\\\0&0&1\\end{bmatrix}', insert: '\\begin{bmatrix}\n  | & 0 & 0 \\\\\n  0 & 1 & 0 \\\\\n  0 & 0 & 1\n\\end{bmatrix}', title: '3×3 matrix (brackets)' },
      { tex: '\\begin{vmatrix}a&b\\\\c&d\\end{vmatrix}', insert: '\\begin{vmatrix}\n  | & b \\\\\n  c & d\n\\end{vmatrix}', title: 'Determinant' },
      { tex: 'f=\\begin{cases}a\\\\b\\end{cases}', insert: 'f(x) = \\begin{cases}\n  | & x \\ge 0 \\\\\n  -x & x < 0\n\\end{cases}', title: 'Piecewise (cases)' },
      { tex: '\\begin{aligned}a&=b\\\\&=c\\end{aligned}', insert: '\\begin{aligned}\n  | &= b \\\\\n    &= c\n\\end{aligned}', title: 'Aligned equations' },
    ],
  },
  {
    group: 'Accents',
    items: [
      { tex: '\\vec{v}', insert: '\\vec{|}' },
      { tex: '\\hat{x}', insert: '\\hat{|}' },
      { tex: '\\bar{x}', insert: '\\bar{|}' },
      { tex: '\\dot{x}', insert: '\\dot{|}' },
      { tex: '\\overline{AB}', insert: '\\overline{|}' },
      { tex: '\\underbrace{x}_{n}', insert: '\\underbrace{|}_{}' },
      { tex: '\\lfloor x\\rfloor', insert: '\\lfloor | \\rfloor' },
      { tex: '\\lvert x\\rvert', insert: '\\lvert | \\rvert' },
      { tex: '\\text{abc}', insert: '\\text{|}' },
      { tex: '\\mathbb{R}', insert: '\\mathbb{|}' },
    ],
  },
];

const COLORS = [
  { value: '#000000', label: 'Black' },
  { value: '#ffffff', label: 'White' },
  { value: '#1d4ed8', label: 'Blue' },
  { value: '#b91c1c', label: 'Red' },
];

const DEFAULT = '\\int_{0}^{\\infty} e^{-x^2}\\,dx = \\frac{\\sqrt{\\pi}}{2}';

export default function MathStudio() {
  const toast = useToast();
  const nav = useNav();
  const [tex, setTex] = useState(() => localStorage.getItem('mk.math.tex') ?? DEFAULT);
  const [lib, setLib] = useState<MathLib | null>(null);
  const [display, setDisplay] = useState<'display' | 'inline'>('display');
  const [color, setColor] = useState('#000000');
  const [scale, setScale] = useState<'2' | '4' | '8'>('4');
  const [bg, setBg] = useState<'light' | 'dark'>('light');
  const [busy, setBusy] = useState<'png' | 'svg' | null>(null);
  const area = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    void import('../../lib/math').then(setLib);
  }, []);
  useEffect(() => localStorage.setItem('mk.math.tex', tex), [tex]);

  const preview = useMemo(() => (lib ? lib.renderTex(tex || '\\square', display === 'display') : ''), [lib, tex, display]);
  const error = useMemo(() => (lib && tex.trim() ? lib.texError(tex) : null), [lib, tex]);
  const chips = useMemo(() => (lib ? PALETTE.map((g) => g.items.map((i) => lib.renderTex(i.tex, false))) : null), [lib]);

  const insert = (snippet: string) => {
    const t = area.current;
    const s = t?.selectionStart ?? tex.length;
    const e = t?.selectionEnd ?? tex.length;
    const caret = snippet.indexOf('|');
    const clean = snippet.replace('|', '');
    // With a selection, wrap it: \frac{|}{} on "a" → \frac{a}{}
    const selected = tex.slice(s, e);
    const body = caret >= 0 && selected ? clean.slice(0, caret) + selected + clean.slice(caret) : clean;
    setTex(tex.slice(0, s) + body + tex.slice(e));
    const at = s + (caret >= 0 ? caret + selected.length : body.length);
    requestAnimationFrame(() => {
      t?.focus();
      t?.setSelectionRange(at, at);
    });
  };

  const exportAs = async (kind: 'png' | 'svg') => {
    if (!tex.trim()) return;
    setBusy(kind);
    try {
      const m = await import('../../lib/mathSvg');
      const opts = { display: display === 'display', color };
      const name = `equation-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}`;
      let path: string | null;
      if (kind === 'svg') {
        const { svg } = m.texToSvg(tex, opts);
        path = await saveBytes(`${name}.svg`, `<?xml version="1.0" encoding="UTF-8"?>\n${svg}\n`, [{ name: 'SVG', extensions: ['svg'] }]);
      } else {
        const { png, width, height } = await m.texToPng(tex, { ...opts, scale: Number(scale) });
        path = await saveBytes(`${name}.png`, new Uint8Array(await png.arrayBuffer()), [{ name: 'PNG', extensions: ['png'] }]);
        if (path) toast.ok(`Saved ${width}×${height} transparent PNG`, { label: 'Show', run: () => void revealPath(path!) });
        return;
      }
      if (path) toast.ok('Saved SVG', { label: 'Show', run: () => void revealPath(path!) });
    } catch (e) {
      toast.error(`Export failed: ${errMsg(e)}`);
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="@container flex min-h-0 flex-1 flex-col overflow-y-auto">
      <div className="grid min-h-0 flex-1 gap-0 @3xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        {/* Editor + palette */}
        <div className="flex min-h-0 flex-col gap-4 border-line p-6 @3xl:border-r">
          <Field label="LaTeX" hint={error ? <span className="text-err">{error}</span> : 'Live preview as you type'}>
            <textarea
              ref={area}
              className={cx('textarea h-36 text-[14px]', error && 'border-err/50')}
              value={tex}
              spellCheck={false}
              onChange={(e) => setTex(e.target.value)}
              placeholder="\\frac{a}{b} + \\sqrt{x^2 + y^2}"
            />
          </Field>
          <div className="flex flex-col gap-3">
            {PALETTE.map((g, gi) => (
              <div key={g.group} className="flex flex-col gap-1.5">
                <span className="label">{g.group}</span>
                <div className="flex flex-wrap gap-1">
                  {g.items.map((it, ii) => (
                    <button
                      key={it.tex}
                      type="button"
                      title={it.title ?? it.insert.replace('|', '').trim()}
                      onClick={() => insert(it.insert)}
                      className="flex h-8 min-w-8 items-center justify-center rounded-lg border border-line bg-panel-2 px-2 text-[12px] text-fg transition-[border-color,background-color,transform] duration-150 hover:border-line-strong hover:bg-panel-3 active:scale-95"
                    >
                      {chips ? <span className="pointer-events-none scale-[0.85]" dangerouslySetInnerHTML={{ __html: chips[gi][ii] }} /> : <span className="font-mono">{it.tex}</span>}
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Preview + export */}
        <div className="flex min-h-0 flex-col gap-4 p-6">
          <div className="flex items-center justify-between gap-2">
            <Segmented
              size="sm"
              value={display}
              onChange={setDisplay}
              options={[
                { value: 'display', label: 'Display' },
                { value: 'inline', label: 'Inline' },
              ]}
            />
            <Segmented
              size="sm"
              value={bg}
              onChange={setBg}
              options={[
                { value: 'light', label: 'Paper' },
                { value: 'dark', label: 'Dark' },
              ]}
            />
          </div>
          <div
            className={cx(
              'selectable flex min-h-[180px] items-center justify-center overflow-auto rounded-xl border border-line px-6 py-8 text-[22px] transition-colors',
              bg === 'light' ? 'bg-white text-[#111]' : 'checker text-fg',
            )}
            style={{ color: bg === 'light' ? (color === '#ffffff' ? '#111' : color) : color === '#000000' ? undefined : color }}
          >
            {lib ? <div dangerouslySetInnerHTML={{ __html: preview }} /> : <Spinner />}
          </div>

          <div className="grid grid-cols-2 gap-4">
            <Field label="Ink colour">
              <div className="flex gap-1.5">
                {COLORS.map((c) => (
                  <button
                    key={c.value}
                    type="button"
                    title={c.label}
                    onClick={() => setColor(c.value)}
                    className={cx('size-7 rounded-lg border transition-transform active:scale-90', color === c.value ? 'border-accent ring-2 ring-accent/40' : 'border-line-strong')}
                    style={{ background: c.value }}
                  />
                ))}
                <input type="color" value={color} onChange={(e) => setColor(e.target.value)} title="Custom colour" className="size-7 cursor-default rounded-lg border border-line-strong bg-transparent" />
              </div>
            </Field>
            <Field label="PNG resolution">
              <Segmented
                full
                size="sm"
                value={scale}
                onChange={setScale}
                options={[
                  { value: '2', label: '2×' },
                  { value: '4', label: '4×' },
                  { value: '8', label: '8×' },
                ]}
              />
            </Field>
          </div>

          <div className="flex flex-wrap gap-2">
            <Button variant="primary" icon={<FileImage className="size-3.5" />} disabled={!tex.trim() || !!error} loading={busy === 'png'} onClick={() => void exportAs('png')}>
              Save PNG
            </Button>
            <Button icon={<FileCode2 className="size-3.5" />} disabled={!tex.trim() || !!error} loading={busy === 'svg'} onClick={() => void exportAs('svg')}>
              Save SVG
            </Button>
            <CopyButton text={tex} label="Copy LaTeX" size="md" />
            <CopyButton text={display === 'display' ? `$$\n${tex}\n$$` : `$${tex}$`} label={display === 'display' ? 'Copy $$…$$' : 'Copy $…$'} size="md" />
            <Button
              icon={<NotebookPen className="size-3.5" />}
              disabled={!tex.trim()}
              onClick={() => {
                sendToScratchpad(display === 'display' ? `$$\n${tex}\n$$` : `$${tex}$`);
                nav.go('scratch', 'notes');
              }}
            >
              Send to Scratchpad
            </Button>
          </div>
          <p className="flex items-start gap-2 text-[11.5px] leading-relaxed text-subtle">
            <Sigma className="mt-0.5 size-3.5 shrink-0" />
            PNG exports are transparent and high-DPI (4× ≈ 384 DPI). SVG keeps every glyph as vector paths, so it pastes cleanly into Word, Google Docs, Inkscape and LaTeX-free slides.
          </p>
        </div>
      </div>
    </div>
  );
}
