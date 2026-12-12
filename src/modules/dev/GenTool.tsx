import { useCallback, useEffect, useMemo, useState } from 'react';
import { Fingerprint, Hash, KeyRound, RefreshCw } from 'lucide-react';
import { Badge, Button, CopyButton, cx, Dropzone, Field, Segmented, Slider, Switch } from '../../components/ui';
import { errMsg, formatBytes } from '../../lib/format';
import { md5 } from '../../lib/md5';

// ------------------------------------------------------------ randomness

/** Uniform random integer in [0, n) without modulo bias. */
function randInt(n: number): number {
  const limit = Math.floor(0x1_0000_0000 / n) * n;
  const buf = new Uint32Array(1);
  for (;;) {
    crypto.getRandomValues(buf);
    if (buf[0] < limit) return buf[0] % n;
  }
}

const SETS = {
  lower: 'abcdefghijklmnopqrstuvwxyz',
  upper: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ',
  digits: '0123456789',
  symbols: '!@#$%^&*()-_=+[]{};:,.?/~',
};
const AMBIGUOUS = /[Il1O0o|`'"]/g;

function makePassword(len: number, use: Record<keyof typeof SETS, boolean>, noAmbiguous: boolean): string {
  const pools = (Object.keys(SETS) as (keyof typeof SETS)[]).filter((k) => use[k]).map((k) => (noAmbiguous ? SETS[k].replace(AMBIGUOUS, '') : SETS[k]));
  if (!pools.length) return '';
  const all = pools.join('');
  // One from each chosen set, the rest from everything, then shuffle.
  const chars = pools.map((p) => p[randInt(p.length)]);
  while (chars.length < len) chars.push(all[randInt(all.length)]);
  for (let i = chars.length - 1; i > 0; i--) {
    const j = randInt(i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.slice(0, len).join('');
}

function uuidV7(): string {
  const b = new Uint8Array(16);
  crypto.getRandomValues(b);
  const ts = BigInt(Date.now());
  for (let i = 0; i < 6; i++) b[i] = Number((ts >> BigInt(8 * (5 - i))) & 0xffn);
  b[6] = (b[6] & 0x0f) | 0x70;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

// ------------------------------------------------------------------ hash

const ALGOS = ['MD5', 'SHA-1', 'SHA-256', 'SHA-384', 'SHA-512'] as const;
const hex = (buf: ArrayBuffer | Uint8Array) => Array.from(new Uint8Array(buf), (x) => x.toString(16).padStart(2, '0')).join('');

async function hashAll(bytes: Uint8Array): Promise<Record<string, string>> {
  const out: Record<string, string> = { MD5: md5(bytes) };
  for (const a of ALGOS.slice(1)) out[a] = hex(await crypto.subtle.digest(a, bytes as Uint8Array<ArrayBuffer>));
  return out;
}

export default function GenTool() {
  const [tab, setTab] = useState<'password' | 'uuid' | 'hash'>('password');
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-6">
      <Segmented
        value={tab}
        onChange={setTab}
        options={[
          { value: 'password', label: 'Passwords', icon: <KeyRound className="size-3.5" /> },
          { value: 'uuid', label: 'UUIDs', icon: <Fingerprint className="size-3.5" /> },
          { value: 'hash', label: 'Hashes', icon: <Hash className="size-3.5" /> },
        ]}
      />
      <div hidden={tab !== 'password'}>
        <Passwords />
      </div>
      <div hidden={tab !== 'uuid'}>
        <Uuids />
      </div>
      <div hidden={tab !== 'hash'}>
        <Hashes />
      </div>
    </div>
  );
}

function Passwords() {
  const [len, setLen] = useState(20);
  const [use, setUse] = useState({ lower: true, upper: true, digits: true, symbols: true });
  const [noAmb, setNoAmb] = useState(true);
  const [list, setList] = useState<string[]>([]);
  const regen = useCallback(() => setList(Array.from({ length: 6 }, () => makePassword(len, use, noAmb))), [len, use, noAmb]);
  useEffect(regen, [regen]);

  const poolSize = (Object.keys(SETS) as (keyof typeof SETS)[]).filter((k) => use[k]).reduce((n, k) => n + (noAmb ? SETS[k].replace(AMBIGUOUS, '') : SETS[k]).length, 0);
  const bits = poolSize ? Math.round(len * Math.log2(poolSize)) : 0;
  const label = bits >= 128 ? ['Excellent', 'ok'] : bits >= 80 ? ['Strong', 'ok'] : bits >= 60 ? ['Fair', 'warn'] : ['Weak', 'err'];

  return (
    <div className="grid grid-cols-[1fr_300px] gap-5">
      <div className="flex flex-col gap-2">
        {list.map((p, i) => (
          <div key={`${p}-${i}`} style={{ animationDelay: `${i * 30}ms` }} className="animate-rise flex items-center gap-2 rounded-xl border border-line bg-panel px-3 py-2">
            <code className={cx('selectable min-w-0 flex-1 truncate font-mono text-[13.5px] tracking-wide', i === 0 ? 'text-fg' : 'text-muted')}>{p}</code>
            <CopyButton text={p} />
          </div>
        ))}
      </div>
      <div className="flex flex-col gap-4 rounded-xl border border-line bg-panel p-4">
        <Slider label="Length" value={len} min={6} max={128} onChange={setLen} format={(v) => `${v}`} />
        {(Object.keys(SETS) as (keyof typeof SETS)[]).map((k) => (
          <Switch
            key={k}
            checked={use[k]}
            onChange={(v) => setUse((u) => ({ ...u, [k]: v }))}
            label={{ lower: 'Lowercase a–z', upper: 'Uppercase A–Z', digits: 'Digits 0–9', symbols: 'Symbols !@#…' }[k]}
          />
        ))}
        <Switch checked={noAmb} onChange={setNoAmb} label="Avoid look-alikes" hint="No l, 1, I, O, 0" />
        <div className="flex items-center gap-2 text-[12px] text-muted">
          <Badge tone={label[1] as 'ok'}>{label[0]}</Badge>~{bits} bits of entropy
        </div>
        <Button icon={<RefreshCw className="size-3.5" />} onClick={regen}>
          Generate again
        </Button>
      </div>
    </div>
  );
}

function Uuids() {
  const [ver, setVer] = useState<'v4' | 'v7'>('v4');
  const [count, setCount] = useState(5);
  const [upper, setUpper] = useState(false);
  const [hyphens, setHyphens] = useState(true);
  const [seed, setSeed] = useState(0);
  const list = useMemo(() => {
    void seed;
    return Array.from({ length: count }, () => {
      let u = ver === 'v4' ? crypto.randomUUID() : uuidV7();
      if (!hyphens) u = u.replace(/-/g, '');
      return upper ? u.toUpperCase() : u;
    });
  }, [ver, count, upper, hyphens, seed]);
  return (
    <div className="grid grid-cols-[1fr_300px] gap-5">
      <div className="flex flex-col gap-2">
        <div className="flex justify-end">
          <CopyButton text={list.join('\n')} label="Copy all" />
        </div>
        <pre className="selectable rounded-xl border border-line bg-panel p-3 font-mono text-[13px] leading-[1.8]">{list.join('\n')}</pre>
      </div>
      <div className="flex flex-col gap-4 rounded-xl border border-line bg-panel p-4">
        <Field label="Version" hint={ver === 'v7' ? 'Time-ordered, sortable' : 'Fully random'}>
          <Segmented full size="sm" value={ver} onChange={setVer} options={[{ value: 'v4', label: 'v4' }, { value: 'v7', label: 'v7' }]} />
        </Field>
        <Slider label="How many" value={count} min={1} max={50} onChange={setCount} format={(v) => `${v}`} />
        <Switch checked={upper} onChange={setUpper} label="Uppercase" />
        <Switch checked={hyphens} onChange={setHyphens} label="Hyphens" />
        <Button icon={<RefreshCw className="size-3.5" />} onClick={() => setSeed((s) => s + 1)}>
          Generate again
        </Button>
      </div>
    </div>
  );
}

function Hashes() {
  const [text, setText] = useState('Hello, MK Toolbox!');
  const [file, setFile] = useState<{ name: string; size: number } | null>(null);
  const [hashes, setHashes] = useState<Record<string, string>>({});
  const [err, setErr] = useState<string | null>(null);
  const [expect, setExpect] = useState('');

  useEffect(() => {
    if (file) return;
    let live = true;
    void hashAll(new TextEncoder().encode(text)).then((h) => live && setHashes(h));
    return () => {
      live = false;
    };
  }, [text, file]);

  const onFile = async (f: File) => {
    setErr(null);
    if (f.size > 1024 * 1024 * 1024) return setErr('Files over 1 GB are too large to hash in memory');
    setFile({ name: f.name, size: f.size });
    setHashes({});
    try {
      setHashes(await hashAll(new Uint8Array(await f.arrayBuffer())));
    } catch (e) {
      setErr(errMsg(e));
    }
  };

  const want = expect.trim().toLowerCase();
  return (
    <div className="flex flex-col gap-4">
      {file ? (
        <div className="flex items-center gap-3 rounded-xl border border-line bg-panel px-4 py-3">
          <Hash className="size-4 text-accent" />
          <span className="min-w-0 flex-1 truncate text-[13px]">{file.name}</span>
          <span className="font-mono text-[11.5px] text-subtle">{formatBytes(file.size)}</span>
          <Button size="sm" variant="ghost" onClick={() => setFile(null)}>
            Hash text instead
          </Button>
        </div>
      ) : (
        <div className="grid grid-cols-[1fr_260px] gap-3">
          <textarea className="textarea h-24" value={text} onChange={(e) => setText(e.target.value)} placeholder="Text to hash (UTF-8)" />
          <Dropzone compact multiple={false} onFiles={(f) => void onFile(f[0])} title="Or drop a file" subtitle="Checksums computed locally" />
        </div>
      )}
      {err && <div className="text-[12px] text-err">{err}</div>}
      <div className="flex flex-col gap-1.5">
        {ALGOS.map((a) => {
          const h = hashes[a];
          const match = want && h ? h === want : null;
          return (
            <div key={a} className={cx('flex items-center gap-3 rounded-lg border bg-panel px-3 py-2', match === true ? 'border-ok/50' : 'border-line')}>
              <span className="w-16 shrink-0 font-mono text-[11px] text-subtle">{a}</span>
              <code className="selectable min-w-0 flex-1 truncate font-mono text-[12px] text-muted">{h ?? '…'}</code>
              {match === true && <Badge tone="ok">match</Badge>}
              {h && <CopyButton text={h} />}
            </div>
          );
        })}
      </div>
      <Field label="Verify a checksum" hint={want ? (Object.values(hashes).includes(want) ? '✓ matches' : 'no match') : 'paste the expected hash'}>
        <input className="input font-mono" value={expect} onChange={(e) => setExpect(e.target.value)} placeholder="e.g. the SHA-256 from a download page" />
      </Field>
    </div>
  );
}
