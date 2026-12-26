import { useEffect, useMemo, useState } from 'react';
import { AlignLeft, ArrowLeftRight, CheckCircle2, Minimize, XCircle } from 'lucide-react';
import { Badge, Button, CopyButton, cx, Segmented, Switch } from '../../components/ui';
import { useIntent } from '../../lib/nav';
import { useInbox } from '../../lib/inbox';
import { diffJson, diffLines, parseJson, sortKeys } from '../../lib/diff';
import { formatBytes } from '../../lib/format';

const SAMPLE = '{"name":"MK Toolbox","version":"1.0.0","modules":["pdf","media","image","ocr","dev","notes"],"offline":true}';

export default function JsonTool() {
  const intent = useIntent('dev', 'json');
  const [mode, setMode] = useState<'format' | 'diff'>('format');
  const [incoming, setIncoming] = useState<{ seq: number; text: string } | null>(null);
  useEffect(() => {
    if (intent?.data.mode === 'diff') setMode('diff');
    const text = intent?.data.text;
    if (text) {
      setMode('format');
      setIncoming((p) => ({ seq: (p?.seq ?? 0) + 1, text }));
    }
  }, [intent?.seq]);
  useInbox('dev:json', (files) => {
    void files[0].text().then((text) => {
      setMode('format');
      setIncoming((p) => ({ seq: (p?.seq ?? 0) + 1, text }));
    });
  });

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center gap-3 border-b border-line px-6 py-2.5">
        <Segmented
          size="sm"
          value={mode}
          onChange={setMode}
          options={[
            { value: 'format', label: 'Format & Validate', icon: <AlignLeft className="size-3.5" /> },
            { value: 'diff', label: 'Diff', icon: <ArrowLeftRight className="size-3.5" /> },
          ]}
        />
      </div>
      {mode === 'format' ? <Formatter incoming={incoming} /> : <Differ />}
    </div>
  );
}

function Formatter({ incoming }: { incoming: { seq: number; text: string } | null }) {
  const [input, setInput] = useState(SAMPLE);
  useEffect(() => {
    if (incoming) setInput(incoming.text);
  }, [incoming]);
  const [indent, setIndent] = useState<'2' | '4' | 'tab'>('2');
  const [sort, setSort] = useState(false);
  const [output, setOutput] = useState('');
  const parsed = useMemo(() => (input.trim() ? parseJson(input) : {}), [input]);

  const fmt = (minify: boolean) => {
    if (parsed.error || parsed.value === undefined) return;
    const v = sort ? sortKeys(parsed.value) : parsed.value;
    setOutput(minify ? JSON.stringify(v) : JSON.stringify(v, null, indent === 'tab' ? '\t' : Number(indent)));
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 p-6">
      <div className="flex flex-wrap items-center gap-3">
        <Button variant="primary" icon={<AlignLeft className="size-3.5" />} disabled={!!parsed.error} onClick={() => fmt(false)}>
          Pretty-print
        </Button>
        <Button icon={<Minimize className="size-3.5" />} disabled={!!parsed.error} onClick={() => fmt(true)}>
          Minify
        </Button>
        <Segmented
          size="sm"
          value={indent}
          onChange={setIndent}
          options={[
            { value: '2', label: '2 spaces' },
            { value: '4', label: '4 spaces' },
            { value: 'tab', label: 'Tab' },
          ]}
        />
        <Switch checked={sort} onChange={setSort} label="Sort keys" />
        <div className="ml-auto">
          {input.trim() &&
            (parsed.error ? (
              <Badge tone="err">
                <XCircle className="size-3" /> Invalid
              </Badge>
            ) : (
              <Badge tone="ok">
                <CheckCircle2 className="size-3" /> Valid JSON
              </Badge>
            ))}
        </div>
      </div>
      {parsed.error && <div className="selectable rounded-lg border border-err/20 bg-err/[0.06] px-3 py-2 font-mono text-small text-err">{parsed.error}</div>}
      <div className="grid min-h-0 flex-1 grid-cols-2 gap-4">
        <div className="flex min-h-0 flex-col gap-1.5">
          <div className="flex h-7 items-center justify-between">
            <span className="label">Input</span>
            <span className="font-mono text-caption text-subtle">{formatBytes(new Blob([input]).size)}</span>
          </div>
          <textarea className={cx('textarea flex-1', parsed.error && 'border-err/40')} value={input} onChange={(e) => setInput(e.target.value)} spellCheck={false} placeholder="Paste JSON…" />
        </div>
        <div className="flex min-h-0 flex-col gap-1.5">
          <div className="flex h-7 items-center justify-between">
            <span className="label">Output</span>
            <div className="flex items-center gap-2">
              <span className="font-mono text-caption text-subtle">{output && formatBytes(new Blob([output]).size)}</span>
              <CopyButton text={output} />
            </div>
          </div>
          <textarea className="textarea flex-1" value={output} readOnly spellCheck={false} placeholder="Formatted output" />
        </div>
      </div>
    </div>
  );
}

function Differ() {
  const [left, setLeft] = useState('{\n  "name": "MK Toolbox",\n  "version": "1.0.0",\n  "tags": ["pdf", "media"]\n}');
  const [right, setRight] = useState('{\n  "name": "MK Toolbox",\n  "version": "1.1.0",\n  "tags": ["pdf", "media", "ocr"],\n  "beta": true\n}');
  const [ignoreOrder, setIgnoreOrder] = useState(true);

  const result = useMemo(() => {
    const a = parseJson(left);
    const b = parseJson(right);
    if (a.error || b.error) return { error: a.error ? `Left: ${a.error}` : `Right: ${b.error}` };
    const av = ignoreOrder ? sortKeys(a.value) : a.value;
    const bv = ignoreOrder ? sortKeys(b.value) : b.value;
    try {
      const lines = diffLines(JSON.stringify(av, null, 2).split('\n'), JSON.stringify(bv, null, 2).split('\n'));
      return { changes: diffJson(av, bv), lines };
    } catch (e) {
      return { error: String(e), changes: diffJson(av, bv) };
    }
  }, [left, right, ignoreOrder]);

  // Side-by-side rows built from the line diff.
  const rows = useMemo(() => {
    if (!result.lines) return [];
    const out: { l?: string; r?: string; t: 'same' | 'del' | 'add' | 'mod' }[] = [];
    const ops = result.lines;
    for (let i = 0; i < ops.length; i++) {
      const op = ops[i];
      if (op.type === 'same') out.push({ l: op.text, r: op.text, t: 'same' });
      else if (op.type === 'del') {
        const dels = [op.text];
        while (ops[i + 1]?.type === 'del') dels.push(ops[++i].text);
        const adds: string[] = [];
        while (ops[i + 1]?.type === 'add') adds.push(ops[++i].text);
        for (let k = 0; k < Math.max(dels.length, adds.length); k++)
          out.push({ l: dels[k], r: adds[k], t: dels[k] !== undefined && adds[k] !== undefined ? 'mod' : dels[k] !== undefined ? 'del' : 'add' });
      } else out.push({ r: op.text, t: 'add' });
    }
    return out;
  }, [result.lines]);

  const short = (v: unknown) => {
    const s = JSON.stringify(v);
    return s && s.length > 60 ? s.slice(0, 57) + '…' : s;
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-6">
      <div className="grid grid-cols-2 gap-4">
        <textarea className="textarea h-44" value={left} onChange={(e) => setLeft(e.target.value)} spellCheck={false} placeholder="Original JSON" />
        <textarea className="textarea h-44" value={right} onChange={(e) => setRight(e.target.value)} spellCheck={false} placeholder="Changed JSON" />
      </div>
      <div className="flex items-center gap-3">
        <Switch checked={ignoreOrder} onChange={setIgnoreOrder} label="Ignore key order" />
        {result.changes && (
          <Badge tone={result.changes.length ? 'warn' : 'ok'} className="ml-auto">
            {result.changes.length ? `${result.changes.length} difference(s)` : 'Identical'}
          </Badge>
        )}
      </div>
      {result.error && <div className="rounded-lg border border-err/20 bg-err/[0.06] px-3 py-2 font-mono text-small text-err">{result.error}</div>}
      {result.changes && result.changes.length > 0 && (
        <div className="selectable overflow-hidden rounded-xl border border-line">
          {result.changes.slice(0, 200).map((c, i) => (
            <div key={i} className="flex items-center gap-3 border-b border-line bg-card px-3 py-1.5 font-mono text-small last:border-b-0">
              <Badge tone={c.kind === 'added' ? 'ok' : c.kind === 'removed' ? 'err' : 'warn'}>{c.kind}</Badge>
              <span className="text-fg">{c.path}</span>
              <span className="ml-auto truncate text-subtle">
                {c.kind === 'changed' ? `${short(c.before)} → ${short(c.after)}` : short(c.kind === 'added' ? c.after : c.before)}
              </span>
            </div>
          ))}
        </div>
      )}
      {rows.length > 0 && (
        <div className="selectable grid grid-cols-2 overflow-hidden rounded-xl border border-line font-mono text-small leading-5">
          {rows.map((r, i) => (
            <div key={i} className="contents">
              <div className={cx('min-h-5 border-r border-line px-3 whitespace-pre', r.t === 'del' || r.t === 'mod' ? 'bg-err/10 text-err' : 'text-muted')}>{r.l ?? ''}</div>
              <div className={cx('min-h-5 px-3 whitespace-pre', r.t === 'add' || r.t === 'mod' ? 'bg-ok/10 text-ok' : 'text-muted')}>{r.r ?? ''}</div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
