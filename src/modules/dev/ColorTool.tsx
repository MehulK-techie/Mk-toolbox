import { useEffect, useMemo, useState } from 'react';
import { Badge, CopyButton, cx, Field } from '../../components/ui';
import { useIntent } from '../../lib/nav';
import { contrast, hslToRgb, parseColor, toCmyk, toHex, toHsl, type Rgb } from '../../lib/color';
import { copyText } from '../../lib/tauri';

const WHITE: Rgb = { r: 255, g: 255, b: 255, a: 1 };
const BLACK: Rgb = { r: 0, g: 0, b: 0, a: 1 };

export default function ColorTool() {
  const intent = useIntent('dev', 'color');
  const [input, setInput] = useState('#818cf8');
  const [copied, setCopied] = useState<string | null>(null);
  useEffect(() => {
    if (intent?.data.color) setInput(intent.data.color);
  }, [intent?.seq]);

  const c = useMemo(() => parseColor(input), [input]);
  const rows = useMemo(() => {
    if (!c) return [];
    const [h, s, l] = toHsl(c);
    const [cc, m, y, k] = toCmyk(c);
    return [
      ['HEX', toHex(c)],
      ['RGB', c.a < 1 ? `rgba(${c.r}, ${c.g}, ${c.b}, ${c.a})` : `rgb(${c.r}, ${c.g}, ${c.b})`],
      ['HSL', `hsl(${h} ${s}% ${l}%)`],
      ['CMYK', `${cc}% ${m}% ${y}% ${k}%`],
      ['Tailwind', `[${toHex(c)}]`],
    ] as [string, string][];
  }, [c]);

  const scale = useMemo(() => {
    if (!c) return [];
    const [h, s] = toHsl(c);
    return [95, 90, 80, 70, 60, 50, 40, 30, 20, 12].map((l) => toHex(hslToRgb(h, s, l)));
  }, [c]);

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto p-4 md:p-6">
      <div className="mx-auto grid w-full max-w-4xl gap-4 md:grid-cols-[280px_1fr]">
        <div className="flex flex-col gap-3">
          <div className="checker aspect-square overflow-hidden rounded-2xl border border-line">
            <div className="h-full w-full" style={{ background: c ? toHex(c) : 'transparent' }} />
          </div>
          <Field label="Any CSS color">
            <div className="flex gap-2">
              <input type="color" className="swatch h-8 w-10 shrink-0 max-md:h-11" value={c ? toHex({ ...c, a: 1 }) : '#000000'} onChange={(e) => setInput(e.target.value)} aria-label="Pick color" />
              <input className="input font-mono" spellCheck={false} value={input} onChange={(e) => setInput(e.target.value)} placeholder="#818cf8, rgb(…), hsl(…), rebeccapurple" />
            </div>
          </Field>
          {!c && <span className="text-[12px] text-err">Not a color the browser understands.</span>}
        </div>
        <div className="flex min-w-0 flex-col gap-4">
          <div className="card divide-y divide-line">
            {rows.map(([k, v]) => (
              <div key={k} className="flex items-center gap-3 px-3 py-2">
                <span className="label w-16 shrink-0">{k}</span>
                <span className="selectable min-w-0 flex-1 truncate font-mono text-[12.5px]">{v}</span>
                <CopyButton text={v} />
              </div>
            ))}
          </div>
          {c && (
            <div className="grid grid-cols-2 gap-3">
              {[
                ['On white', WHITE],
                ['On black', BLACK],
              ].map(([label, bg]) => {
                const r = contrast(c, bg as Rgb);
                return (
                  <div key={label as string} className="card flex flex-col gap-2 p-3">
                    <div className="flex h-12 items-center justify-center rounded-lg text-[15px] font-semibold" style={{ background: toHex(bg as Rgb), color: toHex(c) }}>
                      Aa Text
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 text-[12px]">
                      <span className="font-mono">{r.toFixed(2)}:1</span>
                      <Badge tone={r >= 4.5 ? 'ok' : 'err'}>AA</Badge>
                      <Badge tone={r >= 7 ? 'ok' : 'err'}>AAA</Badge>
                      <span className="text-subtle">{label as string}</span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
          {scale.length > 0 && (
            <div className="flex flex-col gap-1.5">
              <span className="label">Tints & shades (click to copy)</span>
              <div className="grid grid-cols-5 gap-1.5 sm:grid-cols-10">
                {scale.map((hex) => (
                  <button
                    key={hex}
                    type="button"
                    title={hex}
                    onClick={() => {
                      void copyText(hex);
                      setCopied(hex);
                      setTimeout(() => setCopied(null), 1200);
                    }}
                    className={cx('touch-exempt flex h-12 items-end justify-center rounded-lg border border-line pb-1 font-mono text-[9.5px] transition-transform hover:scale-105')}
                    style={{ background: hex, color: parseColor(hex) && contrast(parseColor(hex)!, WHITE) > 3 ? '#fff' : '#111' }}
                  >
                    {copied === hex ? '✓' : hex.slice(1)}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
