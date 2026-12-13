import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { ArrowRight, ClipboardPaste, Wand2 } from 'lucide-react';
import { Badge, Button, CopyButton, Workbench } from '../../components/ui';
import { useIntent, useNav } from '../../lib/nav';
import { readSystemClipboard } from '../../lib/clipboard';
import { explainCron, nextRuns, parseCron } from '../../lib/cron';
import { parseColor, toHex, toHsl } from '../../lib/color';

type Kind = 'empty' | 'jwt' | 'json' | 'url' | 'color' | 'timestamp' | 'uuid' | 'cron' | 'base64' | 'text';

const SAMPLES: [string, string][] = [
  ['JSON', '{"name":"MK Toolbox","tools":["pdf","qr","ocr"],"offline":true}'],
  ['JWT', 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJtZWh1bCIsIm5hbWUiOiJNSyBUb29sYm94IiwiaWF0IjoxNzY1NjAwMDAwLCJleHAiOjE5MDAwMDAwMDB9.ZmFrZS1zaWduYXR1cmU'],
  ['Base64', 'SGVsbG8sIE1LIFRvb2xib3gh'],
  ['URL', 'https://example.com/search?q=mk%20toolbox&lang=en#top'],
  ['Timestamp', '1765600000'],
  ['Cron', '30 9 * * 1-5'],
  ['Color', '#818cf8'],
];

function b64decode(s: string): string | null {
  try {
    const n = s.replace(/-/g, '+').replace(/_/g, '/').replace(/\s+/g, '');
    const bin = atob(n + '='.repeat((4 - (n.length % 4)) % 4));
    return new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
  } catch {
    return null;
  }
}

function detect(raw: string): Kind {
  const t = raw.trim();
  if (!t) return 'empty';
  if (/^eyJ[\w-]+\.eyJ[\w-]*\.[\w-]*$/.test(t)) return 'jwt';
  if (/^[[{]/.test(t)) {
    try {
      JSON.parse(t);
      return 'json';
    } catch {
      /* not json */
    }
  }
  if (/^[a-z][a-z0-9+.-]*:\/\/\S+$/i.test(t)) return 'url';
  if (/^(#[0-9a-f]{3,8}|rgba?\(.+\)|hsla?\(.+\))$/i.test(t)) return 'color';
  if (/^\d{10}(\d{3})?$/.test(t)) return 'timestamp';
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(t)) return 'uuid';
  if (/^(@\w+|(\S+\s+){4}\S+)$/.test(t)) {
    try {
      parseCron(t);
      return 'cron';
    } catch {
      /* not cron */
    }
  }
  if (t.length >= 8 && /^[A-Za-z0-9+/_-]+={0,2}$/.test(t) && b64decode(t)) return 'base64';
  return 'text';
}

const LABEL: Record<Kind, string> = { empty: '—', jwt: 'JWT', json: 'JSON', url: 'URL', color: 'Color', timestamp: 'Unix timestamp', uuid: 'UUID', cron: 'Cron', base64: 'Base64', text: 'Plain text' };

export default function AutoTool() {
  const intent = useIntent('dev', 'auto');
  const nav = useNav();
  const [input, setInput] = useState(SAMPLES[0][1]);
  const [tab, setTab] = useState<0 | 1>(0);
  useEffect(() => {
    if (intent?.data.text) {
      setInput(intent.data.text);
      setTab(1);
    }
  }, [intent?.seq]);

  const kind = useMemo(() => detect(input), [input]);
  const t = input.trim();

  const out = useMemo((): { blocks: [string, string][]; open?: { label: string; tool: string; data: Record<string, string> } } => {
    switch (kind) {
      case 'json': {
        const v = JSON.parse(t);
        return { blocks: [['Formatted', JSON.stringify(v, null, 2)], ['Minified', JSON.stringify(v)]], open: { label: 'JSON tool', tool: 'json', data: { text: t } } };
      }
      case 'jwt': {
        const [h, p] = t.split('.');
        const fmt = (s: string) => {
          const d = b64decode(s);
          try {
            return d ? JSON.stringify(JSON.parse(d), null, 2) : '(invalid)';
          } catch {
            return d ?? '(invalid)';
          }
        };
        const payload = fmt(p);
        let exp = '';
        try {
          const e = JSON.parse(payload).exp as number | undefined;
          if (e) exp = `${new Date(e * 1000).toLocaleString()} ${e * 1000 < Date.now() ? '(expired)' : '(valid)'}`;
        } catch {
          /* ignore */
        }
        return { blocks: [['Header', fmt(h)], ['Payload', payload], ...(exp ? ([['Expires', exp]] as [string, string][]) : [])], open: { label: 'JWT tool', tool: 'jwt', data: { token: t } } };
      }
      case 'base64': {
        const d = b64decode(t) ?? '';
        return { blocks: [['Decoded', d]], open: { label: 'Encoders', tool: 'regex', data: { op: 'b64', text: t } } };
      }
      case 'url': {
        try {
          const u = new URL(t);
          const q = [...u.searchParams.entries()].map(([k, v]) => `${k} = ${v}`).join('\n');
          return {
            blocks: [
              ['Decoded', decodeURIComponent(t)],
              ['Parts', `protocol  ${u.protocol}\nhost      ${u.host}\npath      ${decodeURIComponent(u.pathname)}${u.hash ? `\nhash      ${u.hash}` : ''}`],
              ...(q ? ([['Query', q]] as [string, string][]) : []),
            ],
          };
        } catch {
          return { blocks: [['Decoded', t]] };
        }
      }
      case 'color': {
        const c = parseColor(t);
        if (!c) return { blocks: [] };
        const [h, s, l] = toHsl(c);
        return { blocks: [['HEX', toHex(c)], ['RGB', `rgb(${c.r}, ${c.g}, ${c.b})`], ['HSL', `hsl(${h} ${s}% ${l}%)`]], open: { label: 'Color tool', tool: 'color', data: { color: t } } };
      }
      case 'timestamp': {
        const ms = t.length === 13 ? Number(t) : Number(t) * 1000;
        const d = new Date(ms);
        const diff = Math.round((ms - Date.now()) / 86400000);
        return {
          blocks: [
            ['Local', d.toLocaleString()],
            ['ISO 8601 (UTC)', d.toISOString()],
            ['Relative', diff === 0 ? 'today' : diff > 0 ? `in ${diff} days` : `${-diff} days ago`],
          ],
          open: { label: 'Time tool', tool: 'bits', data: { view: 'time' } },
        };
      }
      case 'uuid':
        return { blocks: [['Version', `v${t[14]}`], ['Upper case', t.toUpperCase()], ['No dashes', t.replace(/-/g, '')]] };
      case 'cron': {
        const c = parseCron(t);
        return {
          blocks: [['Meaning', explainCron(c)], ['Next runs', nextRuns(c, 5).map((d) => d.toLocaleString(undefined, { weekday: 'short', dateStyle: 'medium', timeStyle: 'short' } as Intl.DateTimeFormatOptions)).join('\n')]],
          open: { label: 'Cron tool', tool: 'cron', data: { expr: t } },
        };
      }
      case 'text': {
        const words = t.split(/\s+/).filter(Boolean).length;
        return {
          blocks: [
            ['Stats', `${input.length} characters · ${words} words · ${input.split('\n').length} lines`],
            ['UPPER', input.toUpperCase()],
            ['lower', input.toLowerCase()],
            ['Slug', t.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')],
          ],
        };
      }
      default:
        return { blocks: [] };
    }
  }, [kind, t, input]);

  const paste = async () => {
    const r = await readSystemClipboard();
    if (r.text) setInput(r.text);
  };

  const left: ReactNode = (
    <div className="flex min-h-0 flex-1 flex-col gap-2">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="label mr-1">Input</span>
        {SAMPLES.map(([label, v]) => (
          <button key={label} type="button" onClick={() => setInput(v)} className="touch-exempt h-6 rounded-md border border-line px-2 text-[11px] text-muted hover:text-fg">
            {label}
          </button>
        ))}
        <Button size="sm" variant="ghost" className="ml-auto" icon={<ClipboardPaste className="size-3.5" />} onClick={() => void paste()}>
          Paste
        </Button>
      </div>
      <textarea className="textarea min-h-[220px] flex-1" spellCheck={false} value={input} onChange={(e) => setInput(e.target.value)} placeholder="Paste JSON, a JWT, Base64, a URL, a timestamp, a cron expression, a color…" />
    </div>
  );

  const right: ReactNode = (
    <div className="flex min-h-0 flex-1 flex-col gap-2">
      <div className="flex items-center gap-2">
        <span className="label">Detected</span>
        <Badge tone={kind === 'text' || kind === 'empty' ? 'neutral' : 'accent'}>
          <Wand2 className="size-3" /> {LABEL[kind]}
        </Badge>
        {kind === 'color' && <span className="size-5 rounded-md border border-line-strong" style={{ background: t }} />}
        {out.open && (
          <Button size="sm" variant="ghost" className="ml-auto" icon={<ArrowRight className="size-3.5" />} onClick={() => nav.go('dev', out.open!.tool, out.open!.data)}>
            Open {out.open.label}
          </Button>
        )}
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto">
        {out.blocks.map(([label, value]) => (
          <div key={label} className="card flex flex-col gap-1.5 p-3">
            <div className="flex items-center justify-between gap-2">
              <span className="label">{label}</span>
              <CopyButton text={value} />
            </div>
            <pre className="selectable max-h-72 overflow-auto font-mono text-[12px] break-all whitespace-pre-wrap text-fg">{value || ' '}</pre>
          </div>
        ))}
        {!out.blocks.length && <div className="py-10 text-center text-[12.5px] text-subtle">Paste something on the left.</div>}
      </div>
    </div>
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto p-4 md:overflow-hidden md:p-6">
      <Workbench left={left} right={right} labels={['Input', 'Output']} mobileTab={tab} onMobileTab={setTab} />
    </div>
  );
}
