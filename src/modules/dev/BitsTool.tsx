import { useEffect, useMemo, useState } from 'react';
import { ArrowLeftRight, Binary, Clock, Sigma, Table2 } from 'lucide-react';
import { Badge, CopyButton, cx, Field, Segmented, Slider, Switch } from '../../components/ui';
import { useIntent } from '../../lib/nav';

type View = 'base' | 'ops' | 'ascii' | 'time';
type Width = '8' | '16' | '32' | '64';
type InBase = 'auto' | '2' | '8' | '10' | '16';

// ------------------------------------------------------------------ math

const DIGITS: Record<number, RegExp> = { 2: /^[01]+$/, 8: /^[0-7]+$/, 10: /^\d+$/, 16: /^[\da-f]+$/i };
const PREFIX: Record<number, string> = { 2: '0b', 8: '0o', 10: '', 16: '0x' };

/** Parse "0xFF", "-42", "0b1010_0101", "777" (in `base`) into a BigInt. */
function parseNum(raw: string, base: InBase): bigint {
  let s = raw.trim().replace(/[\s_',]/g, '');
  if (!s) throw new Error('Enter a number');
  let neg = false;
  if (s.startsWith('-')) {
    neg = true;
    s = s.slice(1);
  }
  let b = base === 'auto' ? 10 : Number(base);
  const m = /^0([xbo])/i.exec(s);
  if (m) {
    b = { x: 16, b: 2, o: 8 }[m[1].toLowerCase() as 'x' | 'b' | 'o'];
    s = s.slice(2);
  } else if (base === 'auto' && /[a-f]/i.test(s)) b = 16;
  if (!DIGITS[b].test(s)) throw new Error(`“${raw.trim()}” is not a valid base-${b} number`);
  const v = BigInt(`${PREFIX[b] || ''}${s}`);
  return neg ? -v : v;
}

const mask = (w: number) => (1n << BigInt(w)) - 1n;
const toUnsigned = (v: bigint, w: number) => v & mask(w);
const toSigned = (u: bigint, w: number) => (u >= 1n << BigInt(w - 1) ? u - (1n << BigInt(w)) : u);
const group = (s: string, n: number, sep = ' ') => s.replace(new RegExp(`\\B(?=(.{${n}})+$)`, 'g'), sep);
const bin = (u: bigint, w: number) => u.toString(2).padStart(w, '0');

function inRange(v: bigint, w: number) {
  const W = BigInt(w);
  return v >= -(1n << (W - 1n)) && v <= (1n << W) - 1n;
}

// ------------------------------------------------------------------- tool

export default function BitsTool() {
  const intent = useIntent('dev');
  const [view, setView] = useState<View>('base');
  const [width, setWidth] = useState<Width>('32');
  useEffect(() => {
    const v = intent?.data.view;
    if (v === 'base' || v === 'ops' || v === 'ascii' || v === 'time') setView(v);
  }, [intent?.seq, intent?.data.view]);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex flex-wrap items-center gap-3 border-b border-line px-6 py-2.5">
        <Segmented
          size="sm"
          value={view}
          onChange={setView}
          options={[
            { value: 'base', label: 'Bases & 2’s complement', icon: <Binary className="size-3.5" /> },
            { value: 'ops', label: 'Bitwise & shifts', icon: <Sigma className="size-3.5" /> },
            { value: 'ascii', label: 'ASCII / Unicode', icon: <Table2 className="size-3.5" /> },
            { value: 'time', label: 'Unix time', icon: <Clock className="size-3.5" /> },
          ]}
        />
        {(view === 'base' || view === 'ops') && (
          <div className="ml-auto flex items-center gap-2">
            <span className="label">Width</span>
            <Segmented
              size="sm"
              value={width}
              onChange={setWidth}
              options={(['8', '16', '32', '64'] as Width[]).map((w) => ({ value: w, label: `${w}-bit` }))}
            />
          </div>
        )}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-6">
        {view === 'base' && <BaseView w={Number(width)} />}
        {view === 'ops' && <OpsView w={Number(width)} />}
        {view === 'ascii' && <AsciiView />}
        {view === 'time' && <TimeView />}
      </div>
    </div>
  );
}

// ------------------------------------------------------------ base convert

function BaseView({ w }: { w: number }) {
  const [raw, setRaw] = useState('-42');
  const [base, setBase] = useState<InBase>('auto');
  const parsed = useMemo(() => {
    try {
      return { v: parseNum(raw, base), err: null };
    } catch (e) {
      return { v: null, err: (e as Error).message };
    }
  }, [raw, base]);

  const u = parsed.v != null ? toUnsigned(parsed.v, w) : null;
  const signed = u != null ? toSigned(u, w) : null;
  const setFrom = (val: bigint) => {
    setBase('auto');
    setRaw(val.toString());
  };

  const rows: { label: string; value: string; base: InBase; prefix: string }[] =
    u == null
      ? []
      : [
          { label: 'Binary', value: group(bin(u, w), 4), base: '2', prefix: '0b' },
          { label: 'Octal', value: u.toString(8), base: '8', prefix: '0o' },
          { label: 'Decimal (unsigned)', value: u.toString(10), base: '10', prefix: '' },
          { label: 'Decimal (signed, 2’s complement)', value: signed!.toString(10), base: '10', prefix: '' },
          { label: 'Hex', value: group(u.toString(16).toUpperCase().padStart(w / 4, '0'), 2), base: '16', prefix: '0x' },
        ];

  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-5">
      <div className="flex flex-wrap items-end gap-3">
        <Field label="Value" className="min-w-[220px] flex-1" hint="Prefixes 0x / 0b / 0o work in Auto">
          <input className={cx('input h-10 font-mono text-[15px]', parsed.err && 'border-err/60')} value={raw} onChange={(e) => setRaw(e.target.value)} spellCheck={false} />
        </Field>
        <Field label="Input base">
          <Segmented
            value={base}
            onChange={setBase}
            options={[
              { value: 'auto', label: 'Auto' },
              { value: '2', label: 'BIN' },
              { value: '8', label: 'OCT' },
              { value: '10', label: 'DEC' },
              { value: '16', label: 'HEX' },
            ]}
          />
        </Field>
      </div>
      {parsed.err && <div className="text-[12px] text-err">{parsed.err}</div>}
      {parsed.v != null && !inRange(parsed.v, w) && <Badge tone="warn">Does not fit in {w} bits: shown truncated to the low {w} bits</Badge>}

      {u != null && (
        <>
          <div className="grid gap-px overflow-hidden rounded-xl border border-line bg-line">
            {rows.map((r) => (
              <div key={r.label} className="flex items-center gap-3 bg-panel px-4 py-2.5">
                <span className="w-56 shrink-0 text-[12px] text-muted">{r.label}</span>
                <code className="selectable min-w-0 flex-1 font-mono text-[13.5px] break-all text-fg">
                  <span className="text-subtle">{r.prefix}</span>
                  {r.value}
                </code>
                <CopyButton text={r.prefix + r.value.replace(/\s/g, '')} label="" />
              </div>
            ))}
          </div>

          <BitGrid u={u} w={w} onToggle={(i) => setFrom(toSigned(u ^ (1n << BigInt(i)), w))} />

          <div className="grid gap-3 md:grid-cols-2">
            <Explain title="One’s complement (~x)" value={toUnsigned(~u, w)} w={w} note="Every bit inverted." />
            <Explain
              title="Two’s complement (−x)"
              value={toUnsigned(-signed!, w)}
              w={w}
              note={`Invert the bits, then add 1. Signed range for ${w} bits: ${(-(1n << BigInt(w - 1))).toString()} … ${((1n << BigInt(w - 1)) - 1n).toString()}`}
            />
          </div>
        </>
      )}
    </div>
  );
}

function BitGrid({ u, w, onToggle }: { u: bigint; w: number; onToggle: (bit: number) => void }) {
  const bits = bin(u, w).split('');
  const bytes: string[][] = [];
  for (let i = 0; i < bits.length; i += 8) bytes.push(bits.slice(i, i + 8));
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between">
        <span className="label">Bits · click to flip</span>
        <span className="text-[11px] text-subtle">MSB (bit {w - 1}) … LSB (bit 0)</span>
      </div>
      <div className="flex flex-wrap gap-2">
        {bytes.map((byte, bi) => (
          <div key={bi} className="flex gap-0.5 rounded-lg border border-line bg-panel p-1">
            {byte.map((b, i) => {
              const idx = w - 1 - (bi * 8 + i);
              return (
                <button
                  key={idx}
                  type="button"
                  title={`bit ${idx} (2^${idx})`}
                  onClick={() => onToggle(idx)}
                  className={cx(
                    'flex h-9 w-6 flex-col items-center justify-center rounded font-mono transition-[background-color,transform] duration-150 active:scale-90',
                    b === '1' ? 'bg-accent/20 text-accent' : 'text-subtle hover:bg-ink/[0.05]',
                    idx === w - 1 && 'ring-1 ring-coral/40',
                  )}
                >
                  <span className="text-[13px] leading-none">{b}</span>
                  <span className="mt-0.5 text-[8px] leading-none opacity-60">{idx}</span>
                </button>
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
}

function Explain({ title, value, w, note }: { title: string; value: bigint; w: number; note: string }) {
  return (
    <div className="flex flex-col gap-1.5 rounded-xl border border-line bg-panel p-4">
      <span className="text-[12.5px] font-medium">{title}</span>
      <code className="selectable font-mono text-[12.5px] break-all text-fg">{group(bin(value, w), 4)}</code>
      <span className="font-mono text-[11.5px] text-muted">
        = 0x{value.toString(16).toUpperCase()} = {toSigned(value, w).toString()} (signed)
      </span>
      <span className="text-[11px] text-subtle">{note}</span>
    </div>
  );
}

// ------------------------------------------------------------ bitwise ops

type Op = 'and' | 'or' | 'xor' | 'nand' | 'nor' | 'xnor' | 'not' | 'shl' | 'sar' | 'shr' | 'rol' | 'ror';
const OPS: { value: Op; label: string; sym: string }[] = [
  { value: 'and', label: 'AND', sym: '&' },
  { value: 'or', label: 'OR', sym: '|' },
  { value: 'xor', label: 'XOR', sym: '^' },
  { value: 'nand', label: 'NAND', sym: '~&' },
  { value: 'nor', label: 'NOR', sym: '~|' },
  { value: 'xnor', label: 'XNOR', sym: '~^' },
  { value: 'not', label: 'NOT', sym: '~' },
  { value: 'shl', label: '<<', sym: '<<' },
  { value: 'sar', label: '>>', sym: '>>' },
  { value: 'shr', label: '>>>', sym: '>>>' },
  { value: 'rol', label: 'ROL', sym: 'rol' },
  { value: 'ror', label: 'ROR', sym: 'ror' },
];
const SHIFTS: Op[] = ['shl', 'sar', 'shr', 'rol', 'ror'];

function OpsView({ w }: { w: number }) {
  const [a, setA] = useState('0b1011_0110');
  const [b, setB] = useState('0x3C');
  const [op, setOp] = useState<Op>('xor');
  const [n, setN] = useState(2);
  const shift = SHIFTS.includes(op);

  const res = useMemo(() => {
    try {
      const A = toUnsigned(parseNum(a, 'auto'), w);
      const B = op === 'not' || shift ? 0n : toUnsigned(parseNum(b, 'auto'), w);
      const M = mask(w);
      const N = BigInt(n);
      const W = BigInt(w);
      let R: bigint;
      switch (op) {
        case 'and': R = A & B; break;
        case 'or': R = A | B; break;
        case 'xor': R = A ^ B; break;
        case 'nand': R = ~(A & B) & M; break;
        case 'nor': R = ~(A | B) & M; break;
        case 'xnor': R = ~(A ^ B) & M; break;
        case 'not': R = ~A & M; break;
        case 'shl': R = (A << N) & M; break;
        case 'sar': R = toUnsigned(toSigned(A, w) >> N, w); break;
        case 'shr': R = A >> N; break;
        case 'rol': R = ((A << (N % W)) | (A >> ((W - (N % W)) % W))) & M; break;
        case 'ror': R = ((A >> (N % W)) | (A << ((W - (N % W)) % W))) & M; break;
      }
      return { A, B, R, err: null };
    } catch (e) {
      return { A: 0n, B: 0n, R: 0n, err: (e as Error).message };
    }
  }, [a, b, op, n, w, shift]);

  // Which bits fell off / were filled in by a shift (for the visualizer).
  const marks = (row: 'A' | 'R') => {
    const out = Array.from<'drop' | 'fill' | null>({ length: w }).fill(null);
    if (!shift || op === 'rol' || op === 'ror') return out;
    for (let i = 0; i < Math.min(n, w); i++) {
      if (op === 'shl') {
        if (row === 'A') out[i] = 'drop'; // leftmost n bits fall off
        else out[w - 1 - i] = 'fill';
      } else {
        if (row === 'A') out[w - 1 - i] = 'drop';
        else out[i] = 'fill';
      }
    }
    return out;
  };

  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-5">
      <div className="grid gap-3 md:grid-cols-2">
        <Field label="A">
          <input className="input h-10 font-mono text-[14px]" value={a} onChange={(e) => setA(e.target.value)} spellCheck={false} />
        </Field>
        {shift ? (
          <Slider label="Shift by" min={0} max={w} value={n} onChange={setN} format={(v) => `${v} bit${v === 1 ? '' : 's'}`} />
        ) : (
          <Field label="B">
            <input className="input h-10 font-mono text-[14px] disabled:opacity-40" value={b} disabled={op === 'not'} onChange={(e) => setB(e.target.value)} spellCheck={false} />
          </Field>
        )}
      </div>
      <div className="flex flex-wrap gap-1">
        {OPS.map((o) => (
          <button
            key={o.value}
            type="button"
            onClick={() => setOp(o.value)}
            className={cx(
              'h-8 min-w-12 rounded-lg border px-2.5 font-mono text-[12.5px] transition-[background-color,border-color,transform] duration-150 active:scale-95',
              op === o.value ? 'border-accent/60 bg-accent/15 text-fg' : 'border-line bg-panel-2 text-muted hover:border-line-strong hover:text-fg',
            )}
          >
            {o.label}
          </button>
        ))}
      </div>
      {res.err ? (
        <div className="text-[12px] text-err">{res.err}</div>
      ) : (
        <div className="flex flex-col gap-1 overflow-x-auto rounded-xl border border-line bg-panel p-4">
          <BitRow label="A" u={res.A} w={w} marks={marks('A')} />
          {!shift && op !== 'not' && <BitRow label="B" u={res.B} w={w} />}
          <div className="my-1 flex items-center gap-2 font-mono text-[11px] text-subtle">
            <ArrowLeftRight className="size-3" />
            {op === 'not' ? '~A' : shift ? `A ${OPS.find((o) => o.value === op)!.sym} ${n}` : `A ${OPS.find((o) => o.value === op)!.sym} B`}
            {op === 'sar' && ' (arithmetic: sign bit copied in)'}
            {op === 'shr' && ' (logical: zeros shifted in)'}
            {(op === 'rol' || op === 'ror') && ' (bits wrap around)'}
          </div>
          <BitRow label="=" u={res.R} w={w} marks={marks('R')} strong />
          <div className="mt-3 flex flex-wrap gap-x-6 gap-y-1 font-mono text-[12px] text-muted">
            <span>
              hex <span className="text-fg">0x{res.R.toString(16).toUpperCase()}</span>
            </span>
            <span>
              unsigned <span className="text-fg">{res.R.toString()}</span>
            </span>
            <span>
              signed <span className="text-fg">{toSigned(res.R, w).toString()}</span>
            </span>
            <span>
              set bits <span className="text-fg">{bin(res.R, w).replace(/0/g, '').length}</span>
            </span>
          </div>
          {shift && (op === 'shl' || op === 'sar' || op === 'shr') && (
            <div className="mt-2 flex gap-4 text-[11px] text-subtle">
              <span className="flex items-center gap-1.5">
                <span className="size-2.5 rounded-sm bg-err/40" /> shifted out
              </span>
              <span className="flex items-center gap-1.5">
                <span className="size-2.5 rounded-sm bg-ok/40" /> shifted in
              </span>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function BitRow({ label, u, w, marks, strong }: { label: string; u: bigint; w: number; marks?: ('drop' | 'fill' | null)[]; strong?: boolean }) {
  const bits = bin(u, w).split('');
  return (
    <div className="flex items-center gap-3">
      <span className="w-5 shrink-0 text-right font-mono text-[12px] text-subtle">{label}</span>
      <div className="flex gap-[3px] font-mono text-[13px]">
        {bits.map((b, i) => (
          <span
            key={i}
            className={cx(
              'flex h-6 w-[18px] items-center justify-center rounded-[4px] transition-colors duration-200',
              i > 0 && i % 8 === 0 && 'ml-2',
              marks?.[i] === 'drop' ? 'bg-err/25 text-err' : marks?.[i] === 'fill' ? 'bg-ok/25 text-ok' : b === '1' ? (strong ? 'bg-accent/25 text-accent' : 'bg-ink/[0.08] text-fg') : 'text-subtle',
            )}
          >
            {b}
          </span>
        ))}
      </div>
    </div>
  );
}

// ------------------------------------------------------------ ascii table

const CONTROL = ['NUL', 'SOH', 'STX', 'ETX', 'EOT', 'ENQ', 'ACK', 'BEL', 'BS', 'TAB', 'LF', 'VT', 'FF', 'CR', 'SO', 'SI', 'DLE', 'DC1', 'DC2', 'DC3', 'DC4', 'NAK', 'SYN', 'ETB', 'CAN', 'EM', 'SUB', 'ESC', 'FS', 'GS', 'RS', 'US'];
const charName = (c: number) => (c < 32 ? CONTROL[c] : c === 32 ? 'SPACE' : c === 127 ? 'DEL' : String.fromCharCode(c));

function utf8Hex(ch: string) {
  return Array.from(new TextEncoder().encode(ch), (b) => b.toString(16).toUpperCase().padStart(2, '0')).join(' ');
}

function AsciiView() {
  const [q, setQ] = useState('');
  const [text, setText] = useState('Hi ₹ π 😀');
  const [codes, setCodes] = useState('72 105 0x20 U+03C0 128512');
  const rows = useMemo(() => {
    const s = q.trim().toLowerCase();
    return Array.from({ length: 128 }, (_, c) => c).filter(
      (c) => !s || charName(c).toLowerCase() === s || String(c) === s || c.toString(16) === s.replace(/^0x/, '') || (s.length === 1 && String.fromCharCode(c) === q.trim()),
    );
  }, [q]);
  const decoded = useMemo(() => {
    try {
      return codes
        .split(/[\s,;]+/)
        .filter(Boolean)
        .map((t) => {
          const m = /^(?:u\+|\\u|0x)([\da-f]+)$/i.exec(t);
          const cp = m ? parseInt(m[1], 16) : /^\d+$/.test(t) ? Number(t) : NaN;
          if (!Number.isFinite(cp) || cp > 0x10ffff) throw new Error(`“${t}” is not a code point`);
          return String.fromCodePoint(cp);
        })
        .join('');
    } catch (e) {
      return { err: (e as Error).message };
    }
  }, [codes]);

  return (
    <div className="mx-auto grid max-w-5xl gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
      <div className="flex min-w-0 flex-col gap-3">
        <input className="input" placeholder="Filter: 65, 0x41, A, LF…" value={q} onChange={(e) => setQ(e.target.value)} />
        <div className="max-h-[560px] overflow-y-auto rounded-xl border border-line">
          <table className="w-full font-mono text-[12px]">
            <thead className="sticky top-0 bg-panel-2 text-[10.5px] text-subtle uppercase">
              <tr>
                {['Dec', 'Hex', 'Oct', 'Bin', 'Char'].map((h) => (
                  <th key={h} className="px-3 py-2 text-left font-medium">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="selectable">
              {rows.map((c) => (
                <tr key={c} className="border-t border-line hover:bg-ink/[0.03]">
                  <td className="px-3 py-1 text-fg">{c}</td>
                  <td className="px-3 py-1 text-muted">{c.toString(16).toUpperCase().padStart(2, '0')}</td>
                  <td className="px-3 py-1 text-muted">{c.toString(8).padStart(3, '0')}</td>
                  <td className="px-3 py-1 text-muted">{c.toString(2).padStart(8, '0')}</td>
                  <td className={cx('px-3 py-1', c < 33 || c === 127 ? 'text-coral' : 'text-accent')}>{charName(c)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      <div className="flex min-w-0 flex-col gap-5">
        <Field label="Text → code points">
          <input className="input font-mono" value={text} onChange={(e) => setText(e.target.value)} />
        </Field>
        <div className="overflow-x-auto rounded-xl border border-line">
          <table className="w-full font-mono text-[12px]">
            <thead className="bg-panel-2 text-[10.5px] text-subtle uppercase">
              <tr>
                {['Char', 'Code point', 'Dec', 'UTF-8 bytes', 'UTF-16'].map((h) => (
                  <th key={h} className="px-3 py-2 text-left font-medium whitespace-nowrap">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="selectable">
              {Array.from(text).slice(0, 200).map((ch, i) => {
                const cp = ch.codePointAt(0)!;
                return (
                  <tr key={i} className="border-t border-line">
                    <td className="px-3 py-1 text-[14px] text-accent">{ch === ' ' ? '␠' : ch}</td>
                    <td className="px-3 py-1 text-fg">U+{cp.toString(16).toUpperCase().padStart(4, '0')}</td>
                    <td className="px-3 py-1 text-muted">{cp}</td>
                    <td className="px-3 py-1 text-muted">{utf8Hex(ch)}</td>
                    <td className="px-3 py-1 text-muted">
                      {Array.from({ length: ch.length }, (_, k) => ch.charCodeAt(k).toString(16).toUpperCase().padStart(4, '0')).join(' ')}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <Field label="Code points → text" hint="Decimal, 0x41, U+1F600 or é">
          <input className="input font-mono" value={codes} onChange={(e) => setCodes(e.target.value)} />
        </Field>
        {typeof decoded === 'string' ? (
          <div className="flex items-center gap-3 rounded-xl border border-line bg-panel px-4 py-3">
            <span className="selectable min-w-0 flex-1 text-[18px] break-all">{decoded || <span className="text-subtle">—</span>}</span>
            <CopyButton text={decoded} />
          </div>
        ) : (
          <div className="text-[12px] text-err">{decoded.err}</div>
        )}
      </div>
    </div>
  );
}

// -------------------------------------------------------------- unix time

function TimeView() {
  const [now, setNow] = useState(() => Date.now());
  const [ts, setTs] = useState(() => String(Math.floor(Date.now() / 1000)));
  const [utc, setUtc] = useState(false);
  const [dt, setDt] = useState(() => toLocalInput(new Date()));
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, []);

  const parsed = useMemo(() => {
    const s = ts.trim();
    if (!/^-?\d+(\.\d+)?$/.test(s)) return null;
    const n = Number(s);
    const digits = s.replace(/^-/, '').split('.')[0].length;
    // ≤11 digits: seconds · 12–14: ms · 15–17: µs · more: ns
    const [ms, unit] = digits <= 11 ? [n * 1000, 'seconds'] : digits <= 14 ? [n, 'milliseconds'] : digits <= 17 ? [n / 1000, 'microseconds'] : [n / 1e6, 'nanoseconds'];
    const d = new Date(ms);
    return Number.isNaN(d.getTime()) ? null : { d, unit };
  }, [ts]);

  const fromDt = useMemo(() => {
    const d = utc ? new Date(`${dt}Z`) : new Date(dt);
    return Number.isNaN(d.getTime()) ? null : d;
  }, [dt, utc]);

  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-6">
      <div className="grid gap-px overflow-hidden rounded-xl border border-line bg-line sm:grid-cols-3">
        {[
          ['Now (seconds)', String(Math.floor(now / 1000))],
          ['Now (milliseconds)', String(now)],
          ['Now (ISO 8601, UTC)', new Date(now).toISOString().replace(/\.\d{3}Z$/, 'Z')],
        ].map(([k, v]) => (
          <div key={k} className="flex items-center gap-2 bg-panel px-4 py-3">
            <div className="min-w-0 flex-1">
              <div className="text-[10.5px] font-medium tracking-wider text-subtle uppercase">{k}</div>
              <div className="selectable truncate font-mono text-[14px] text-fg tabular-nums">{v}</div>
            </div>
            <CopyButton text={v} label="" />
          </div>
        ))}
      </div>

      <section className="flex flex-col gap-3 rounded-xl border border-line bg-panel p-5">
        <Field label="Timestamp → date" hint="Seconds, ms, µs or ns: detected from the length">
          <input className="input h-10 font-mono text-[14px]" value={ts} onChange={(e) => setTs(e.target.value)} />
        </Field>
        {parsed ? (
          <div className="grid gap-2 font-mono text-[12.5px] sm:grid-cols-2">
            <Kv k="Read as" v={parsed.unit} />
            <Kv k="Relative" v={relative(parsed.d.getTime() - now)} />
            <Kv k="UTC" v={parsed.d.toUTCString()} />
            <Kv k="Local" v={parsed.d.toLocaleString(undefined, { dateStyle: 'full', timeStyle: 'long' })} />
            <Kv k="ISO 8601" v={parsed.d.toISOString()} copy />
            <Kv k="RFC 2822-ish" v={parsed.d.toString()} />
          </div>
        ) : (
          <span className="text-[12px] text-err">Enter a whole number of seconds or milliseconds since 1970-01-01 UTC.</span>
        )}
      </section>

      <section className="flex flex-col gap-3 rounded-xl border border-line bg-panel p-5">
        <div className="flex flex-wrap items-end gap-4">
          <Field label="Date → timestamp" className="min-w-[240px] flex-1">
            <input type="datetime-local" step={1} className="input h-10 font-mono" value={dt} onChange={(e) => setDt(e.target.value)} />
          </Field>
          <Switch checked={utc} onChange={setUtc} label="Interpret as UTC" hint={utc ? 'UTC' : `Local (${Intl.DateTimeFormat().resolvedOptions().timeZone})`} />
        </div>
        {fromDt && (
          <div className="grid gap-2 font-mono text-[12.5px] sm:grid-cols-2">
            <Kv k="Seconds" v={String(Math.floor(fromDt.getTime() / 1000))} copy />
            <Kv k="Milliseconds" v={String(fromDt.getTime())} copy />
          </div>
        )}
      </section>
    </div>
  );
}

function Kv({ k, v, copy }: { k: string; v: string; copy?: boolean }) {
  return (
    <div className="flex items-center gap-3 rounded-lg bg-panel-2 px-3 py-2">
      <span className="w-24 shrink-0 font-sans text-[11.5px] text-subtle">{k}</span>
      <span className="selectable min-w-0 flex-1 truncate text-fg">{v}</span>
      {copy && <CopyButton text={v} label="" />}
    </div>
  );
}

function toLocalInput(d: Date) {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

function relative(diffMs: number) {
  const abs = Math.abs(diffMs);
  const units: [number, Intl.RelativeTimeFormatUnit][] = [
    [31536e6, 'year'],
    [2592e6, 'month'],
    [864e5, 'day'],
    [36e5, 'hour'],
    [6e4, 'minute'],
    [1e3, 'second'],
  ];
  const fmt = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' });
  for (const [ms, unit] of units) if (abs >= ms) return fmt.format(Math.round(diffMs / ms), unit);
  return 'now';
}
