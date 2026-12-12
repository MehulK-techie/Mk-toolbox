import { useEffect, useMemo, useState } from 'react';
import YAML from 'yaml';
import Papa from 'papaparse';
import { ArrowRight, FileDown, Repeat } from 'lucide-react';
import { Badge, Button, CopyButton, IconButton, Segmented, Switch } from '../../components/ui';
import { useInbox } from '../../lib/inbox';
import { useIntent } from '../../lib/nav';
import { revealPath, saveBytes } from '../../lib/tauri';
import { errMsg } from '../../lib/format';

type Fmt = 'json' | 'yaml' | 'csv';

const SAMPLES: Record<Fmt, string> = {
  json: '[\n  { "name": "Asha", "city": "Pune", "score": 91, "tags": ["pdf", "ocr"] },\n  { "name": "Ravi", "city": "Delhi", "score": 84, "tags": ["media"] }\n]',
  yaml: 'app: MK Toolbox\nversion: 1.0.0\nmodules:\n  - pdf\n  - media\n  - ocr\noffline: true\n',
  csv: 'name,city,score\nAsha,Pune,91\nRavi,Delhi,84\n',
};

/** Flatten nested objects into dot.keys so they fit in CSV columns. */
function flatten(obj: unknown, prefix = '', out: Record<string, unknown> = {}): Record<string, unknown> {
  if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
    for (const [k, v] of Object.entries(obj)) flatten(v, prefix ? `${prefix}.${k}` : k, out);
  } else if (Array.isArray(obj)) {
    out[prefix] = obj.every((x) => x === null || typeof x !== 'object') ? obj.join('; ') : JSON.stringify(obj);
  } else out[prefix] = obj;
  return out;
}

function parse(text: string, fmt: Fmt, delimiter: string): unknown {
  if (fmt === 'json') return JSON.parse(text);
  if (fmt === 'yaml') return YAML.parse(text);
  const res = Papa.parse<Record<string, unknown>>(text.trim(), { header: true, dynamicTyping: true, skipEmptyLines: true, delimiter: delimiter === 'auto' ? '' : delimiter });
  if (res.errors.length && !res.data.length) throw new Error(res.errors[0].message);
  return res.data;
}

function serialize(value: unknown, fmt: Fmt, indent: number, delimiter: string): string {
  if (fmt === 'json') return JSON.stringify(value, null, indent);
  if (fmt === 'yaml') return YAML.stringify(value, { indent });
  const rows = Array.isArray(value) ? value : [value];
  if (!rows.length) return '';
  return Papa.unparse(
    rows.map((r) => (r && typeof r === 'object' ? flatten(r) : { value: r })),
    { delimiter: delimiter === 'auto' ? ',' : delimiter },
  );
}

const guess = (name: string): Fmt => (/\.ya?ml$/i.test(name) ? 'yaml' : /\.(csv|tsv)$/i.test(name) ? 'csv' : 'json');

export default function ConvertTool() {
  const intent = useIntent('dev');
  const [from, setFrom] = useState<Fmt>('json');
  const [to, setTo] = useState<Fmt>('yaml');
  const [input, setInput] = useState(SAMPLES.json);
  const [indent, setIndent] = useState<'2' | '4'>('2');
  const [delimiter, setDelimiter] = useState<'auto' | ',' | ';' | '\t'>('auto');
  const [live, setLive] = useState(true);

  useEffect(() => {
    if (intent?.data.from === 'csv') {
      setFrom('csv');
      setTo('json');
      setInput(SAMPLES.csv);
    }
  }, [intent?.seq, intent?.data.from]);

  useInbox('dev:convert', (files) => {
    const f = files[0];
    void f.text().then((text) => {
      const fmt = guess(f.name);
      setFrom(fmt);
      setTo(fmt === 'json' ? 'yaml' : 'json');
      if (/\.tsv$/i.test(f.name)) setDelimiter('\t');
      setInput(text);
    });
  });

  const result = useMemo(() => {
    if (!input.trim()) return { text: '' };
    try {
      const value = parse(input, from, delimiter);
      return { text: serialize(value, to, Number(indent), delimiter), rows: Array.isArray(value) ? value.length : undefined };
    } catch (e) {
      return { text: '', error: errMsg(e) };
    }
  }, [input, from, to, indent, delimiter]);
  const [snapshot, setSnapshot] = useState(result);
  const shown = live ? result : snapshot;

  const fmtOpts = [
    { value: 'json' as const, label: 'JSON' },
    { value: 'yaml' as const, label: 'YAML' },
    { value: 'csv' as const, label: 'CSV' },
  ];

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 p-6">
      <div className="flex flex-wrap items-center gap-3">
        <Segmented size="sm" value={from} onChange={(v) => { setFrom(v); if (v === to) setTo(v === 'json' ? 'yaml' : 'json'); }} options={fmtOpts} />
        <ArrowRight className="size-4 text-subtle" />
        <Segmented size="sm" value={to} onChange={setTo} options={fmtOpts.filter((o) => o.value !== from)} />
        <IconButton
          label="Swap"
          disabled={!result.text}
          onClick={() => {
            setInput(result.text);
            setFrom(to);
            setTo(from);
          }}
        >
          <Repeat className="size-3.5" />
        </IconButton>
        <div className="mx-1 h-5 w-px bg-line" />
        {to !== 'csv' && <Segmented size="sm" value={indent} onChange={setIndent} options={[{ value: '2', label: '2 spaces' }, { value: '4', label: '4 spaces' }]} />}
        {(from === 'csv' || to === 'csv') && (
          <Segmented size="sm" value={delimiter} onChange={setDelimiter} options={[{ value: 'auto', label: 'Auto' }, { value: ',', label: ',' }, { value: ';', label: ';' }, { value: '\t', label: 'Tab' }]} />
        )}
        <div className="ml-auto">
          <Switch checked={live} onChange={(v) => { setLive(v); setSnapshot(result); }} label="Live" />
        </div>
      </div>
      <div className="grid min-h-0 flex-1 grid-cols-2 gap-3">
        <div className="flex min-h-0 flex-col gap-1.5">
          <div className="flex items-center justify-between">
            <span className="label">{from.toUpperCase()} input</span>
            <Button size="sm" variant="ghost" onClick={() => setInput(SAMPLES[from])}>
              Sample
            </Button>
          </div>
          <textarea
            className="textarea min-h-0 flex-1"
            spellCheck={false}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              const f = e.dataTransfer.files[0];
              if (!f) return;
              e.preventDefault();
              void f.text().then((t) => {
                setFrom(guess(f.name));
                setInput(t);
              });
            }}
            placeholder="Paste or drop a .json, .yaml or .csv file"
          />
        </div>
        <div className="flex min-h-0 flex-col gap-1.5">
          <div className="flex items-center justify-between gap-2">
            <span className="label">{to.toUpperCase()} output</span>
            <div className="flex items-center gap-2">
              {shown.error ? <Badge tone="err">invalid {from.toUpperCase()}</Badge> : shown.rows != null && <Badge>{shown.rows} rows</Badge>}
              {!live && <Button size="sm" variant="subtle" onClick={() => setSnapshot(result)}>Convert</Button>}
              <CopyButton text={shown.text} />
              <Button
                size="sm"
                icon={<FileDown className="size-3.5" />}
                disabled={!shown.text}
                onClick={async () => {
                  const p = await saveBytes(`converted.${to === 'yaml' ? 'yaml' : to}`, shown.text);
                  if (p) void revealPath(p);
                }}
              >
                Save
              </Button>
            </div>
          </div>
          {shown.error ? (
            <div className="selectable rounded-lg border border-err/25 bg-err/[0.06] p-3 font-mono text-[12px] text-err">{shown.error}</div>
          ) : (
            <textarea className="textarea min-h-0 flex-1 text-muted" readOnly value={shown.text} spellCheck={false} />
          )}
        </div>
      </div>
    </div>
  );
}
