import { Fragment, useEffect, useMemo, useState, type ReactNode } from 'react';
import { ArrowDownUp, FileUp } from 'lucide-react';
import { Badge, Button, CopyButton, cx, Panel, Segmented } from '../../components/ui';
import { useIntent } from '../../lib/nav';
import { formatBytes } from '../../lib/format';

const FLAGS = [
  { f: 'g', label: 'global' },
  { f: 'i', label: 'ignore case' },
  { f: 'm', label: 'multiline' },
  { f: 's', label: 'dotAll' },
  { f: 'u', label: 'unicode' },
  { f: 'y', label: 'sticky' },
];
const HL = ['bg-accent/30', 'bg-ok/25', 'bg-warn/25', 'bg-pink-400/25'];

export default function RegexTool() {
  return (
    <div className="flex-1 overflow-y-auto p-6">
      <div className="grid gap-5 2xl:grid-cols-2">
        <RegexTester />
        <Encoders />
      </div>
    </div>
  );
}

function RegexTester() {
  const [pattern, setPattern] = useState('(?<user>[\\w.+-]+)@(?<domain>[\\w-]+\\.[\\w.]+)');
  const [flags, setFlags] = useState('g');
  const [text, setText] = useState('Contact: mk@example.com, support@mk-toolbox.dev\nInvalid: not-an-email@\nAnother: hello.world+test@mail.co.in');
  const [replace, setReplace] = useState('');

  const result = useMemo(() => {
    if (!pattern) return { matches: [] as RegExpMatchArray[] };
    try {
      const re = new RegExp(pattern, flags.includes('g') ? flags : flags + 'g');
      const matches: RegExpMatchArray[] = [];
      for (const m of text.matchAll(re)) {
        matches.push(m);
        if (matches.length >= 1000) break;
        if (!flags.includes('g')) break;
      }
      let replaced: string | null = null;
      if (replace) replaced = text.replace(new RegExp(pattern, flags), replace);
      return { matches, replaced };
    } catch (e) {
      return { matches: [] as RegExpMatchArray[], error: e instanceof Error ? e.message : String(e) };
    }
  }, [pattern, flags, text, replace]);

  const highlighted = useMemo(() => {
    const out: ReactNode[] = [];
    let last = 0;
    result.matches.forEach((m, i) => {
      const start = m.index ?? 0;
      const end = start + m[0].length;
      if (start > last) out.push(text.slice(last, start));
      out.push(
        <mark key={i} className={cx('rounded-[3px] text-fg', HL[i % HL.length])} title={`Match ${i + 1}`}>
          {m[0] || '​'}
        </mark>,
      );
      last = Math.max(last, end);
    });
    out.push(text.slice(last));
    return out;
  }, [result.matches, text]);

  return (
    <Panel title="Regex tester" actions={result.error ? <Badge tone="err">Invalid</Badge> : <Badge tone={result.matches.length ? 'ok' : 'neutral'}>{result.matches.length} match{result.matches.length === 1 ? '' : 'es'}</Badge>}>
      <div className="flex flex-col gap-3 p-4">
        <div className="flex items-center gap-2 rounded-lg border border-line bg-panel-2 px-2.5 font-mono focus-within:border-accent/60">
          <span className="text-subtle">/</span>
          <input className="h-9 flex-1 bg-transparent text-[13px] outline-none" value={pattern} onChange={(e) => setPattern(e.target.value)} spellCheck={false} />
          <span className="text-subtle">/{flags}</span>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {FLAGS.map(({ f, label }) => (
            <button
              key={f}
              type="button"
              onClick={() => setFlags((fl) => (fl.includes(f) ? fl.replace(f, '') : fl + f))}
              className={cx(
                'h-6 rounded-md border px-2 font-mono text-[11px] transition-colors',
                flags.includes(f) ? 'border-accent/50 bg-accent/10 text-fg' : 'border-line text-subtle hover:text-fg',
              )}
            >
              {f} <span className="font-sans text-subtle">{label}</span>
            </button>
          ))}
        </div>
        {result.error && <div className="font-mono text-[12px] text-err">{result.error}</div>}
        <div className="relative">
          <div className="selectable pointer-events-none absolute inset-0 overflow-hidden rounded-lg border border-transparent p-3 font-mono text-[12.5px] leading-relaxed break-words whitespace-pre-wrap text-transparent" aria-hidden>
            {highlighted}
          </div>
          <textarea className="textarea relative h-40 bg-transparent" value={text} onChange={(e) => setText(e.target.value)} spellCheck={false} />
        </div>
        <input className="input font-mono" value={replace} onChange={(e) => setReplace(e.target.value)} placeholder="Replacement (optional) — $1, $<name>" />
        {result.replaced != null && (
          <div className="flex items-start gap-2">
            <pre className="selectable max-h-32 flex-1 overflow-auto rounded-lg border border-line bg-bg p-3 font-mono text-[12px] whitespace-pre-wrap">{result.replaced}</pre>
            <CopyButton text={result.replaced} />
          </div>
        )}
        {result.matches.length > 0 && (
          <div className="selectable max-h-64 overflow-auto rounded-lg border border-line">
            <table className="w-full font-mono text-[11.5px]">
              <tbody>
                {result.matches.slice(0, 200).map((m, i) => (
                  <Fragment key={i}>
                    <tr className="border-t border-line first:border-t-0">
                      <td className="w-10 px-3 py-1.5 align-top text-subtle">#{i + 1}</td>
                      <td className="px-3 py-1.5 text-fg">
                        <span className={cx('rounded px-1', HL[i % HL.length])}>{m[0]}</span>
                        <span className="ml-2 text-subtle">@{m.index}</span>
                      </td>
                    </tr>
                    {m.slice(1).map((g, gi) => {
                      const name = m.groups ? Object.entries(m.groups).find(([, v]) => v === g)?.[0] : undefined;
                      return (
                        <tr key={gi}>
                          <td />
                          <td className="px-3 pb-1 text-muted">
                            <span className="text-subtle">{name ? `${name}` : `$${gi + 1}`}:</span> {g ?? <span className="text-subtle">undefined</span>}
                          </td>
                        </tr>
                      );
                    })}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </Panel>
  );
}

// ---------------------------------------------------------------- encoders

type Op = 'b64' | 'url' | 'hash';

function utf8ToB64(s: string) {
  const bytes = new TextEncoder().encode(s);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}
function b64ToUtf8(s: string) {
  const clean = s.trim().replace(/-/g, '+').replace(/_/g, '/').replace(/\s+/g, '');
  const bin = atob(clean + '==='.slice((clean.length + 3) % 4));
  return new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
}
async function digest(alg: string, data: BufferSource) {
  const h = new Uint8Array(await crypto.subtle.digest(alg, data));
  return Array.from(h, (b) => b.toString(16).padStart(2, '0')).join('');
}

function Encoders() {
  const intent = useIntent('dev', 'regex');
  const [op, setOp] = useState<Op>('b64');
  const [dir, setDir] = useState<'encode' | 'decode'>('encode');
  const [input, setInput] = useState('Hello, MK Toolbox! नमस्ते 👋');
  const [hashes, setHashes] = useState<Record<string, string>>({});
  const [fileInfo, setFileInfo] = useState<{ name: string; size: number } | null>(null);

  useEffect(() => {
    const o = intent?.data.op;
    if (o === 'b64' || o === 'url' || o === 'hash') setOp(o);
    if (intent?.data.text) {
      setInput(intent.data.text);
      if (o === 'b64' || o === 'url') setDir('decode');
    }
  }, [intent?.seq]);

  const out = useMemo(() => {
    if (op === 'hash') return { text: '' };
    try {
      if (op === 'b64') return { text: dir === 'encode' ? utf8ToB64(input) : b64ToUtf8(input) };
      return { text: dir === 'encode' ? encodeURIComponent(input) : decodeURIComponent(input.replace(/\+/g, ' ')) };
    } catch {
      return { text: '', error: dir === 'decode' ? `Input is not valid ${op === 'b64' ? 'Base64' : 'URL-encoded'} text` : 'Encoding failed' };
    }
  }, [op, dir, input]);

  useEffect(() => {
    if (op !== 'hash' || fileInfo) return;
    let cancelled = false;
    const data = new TextEncoder().encode(input);
    void Promise.all(['SHA-1', 'SHA-256', 'SHA-384', 'SHA-512'].map(async (a) => [a, await digest(a, data)] as const)).then((r) => {
      if (!cancelled) setHashes(Object.fromEntries(r));
    });
    return () => {
      cancelled = true;
    };
  }, [op, input, fileInfo]);

  const hashFile = async (f: File) => {
    setFileInfo({ name: f.name, size: f.size });
    setHashes({});
    const buf = await f.arrayBuffer();
    const r = await Promise.all(['SHA-1', 'SHA-256', 'SHA-384', 'SHA-512'].map(async (a) => [a, await digest(a, buf)] as const));
    setHashes(Object.fromEntries(r));
  };

  return (
    <Panel
      title="Encoding & hashing"
      actions={
        <Segmented
          size="sm"
          value={op}
          onChange={(v) => {
            setOp(v);
            setFileInfo(null);
          }}
          options={[
            { value: 'b64', label: 'Base64' },
            { value: 'url', label: 'URL' },
            { value: 'hash', label: 'SHA hash' },
          ]}
        />
      }
    >
      <div className="flex flex-col gap-3 p-4">
        {op !== 'hash' && (
          <div className="flex items-center gap-2">
            <Segmented
              size="sm"
              value={dir}
              onChange={setDir}
              options={[
                { value: 'encode', label: 'Encode' },
                { value: 'decode', label: 'Decode' },
              ]}
            />
            <Button
              size="sm"
              variant="ghost"
              icon={<ArrowDownUp className="size-3.5" />}
              disabled={!out.text}
              onClick={() => {
                setInput(out.text);
                setDir((d) => (d === 'encode' ? 'decode' : 'encode'));
              }}
            >
              Swap
            </Button>
          </div>
        )}
        {fileInfo ? (
          <div className="flex items-center gap-2 rounded-lg border border-line bg-panel-2 px-3 py-2 text-[12px]">
            <span className="min-w-0 flex-1 truncate">{fileInfo.name}</span>
            <span className="font-mono text-subtle">{formatBytes(fileInfo.size)}</span>
            <Button size="sm" variant="ghost" onClick={() => setFileInfo(null)}>
              Use text
            </Button>
          </div>
        ) : (
          <textarea className="textarea h-32" value={input} onChange={(e) => setInput(e.target.value)} spellCheck={false} placeholder="Input" />
        )}
        {op === 'hash' ? (
          <>
            <label className="inline-flex w-fit items-center gap-2 rounded-lg border border-line px-2.5 py-1.5 text-[12px] text-muted hover:text-fg">
              <FileUp className="size-3.5" /> Hash a file…
              <input type="file" hidden onChange={(e) => e.target.files?.[0] && void hashFile(e.target.files[0])} />
            </label>
            <div className="flex flex-col gap-2">
              {['SHA-256', 'SHA-512', 'SHA-384', 'SHA-1'].map((a) => (
                <div key={a} className="flex items-start gap-2">
                  <span className="w-16 shrink-0 pt-2 font-mono text-[11px] text-subtle">{a}</span>
                  <div className="selectable min-h-8 flex-1 rounded-lg border border-line bg-bg px-2.5 py-1.5 font-mono text-[11.5px] break-all">{hashes[a] ?? '…'}</div>
                  <CopyButton text={hashes[a] ?? ''} label="" />
                </div>
              ))}
            </div>
          </>
        ) : (
          <>
            {out.error && <div className="text-[12px] text-err">{out.error}</div>}
            <div className="flex items-start gap-2">
              <textarea className="textarea h-32 flex-1" value={out.text} readOnly placeholder="Output" />
              <CopyButton text={out.text} />
            </div>
          </>
        )}
      </div>
    </Panel>
  );
}
