import { useEffect, useMemo, useState } from 'react';
import { Clock, History, Plus, Send, Trash2, X } from 'lucide-react';
import { Badge, Button, CopyButton, cx, IconButton, Segmented, Select, ToolHeader, useToast } from '../../components/ui';
import { invoke, isTauri } from '../../lib/tauri';
import { loadJson, saveJson } from '../../lib/store';
import { highlight } from '../../lib/highlight';
import { errMsg, formatBytes } from '../../lib/format';
import { shortcut } from '../../lib/platform';

type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'HEAD' | 'OPTIONS';
type BodyKind = 'none' | 'json' | 'text' | 'form';
type AuthKind = 'none' | 'bearer' | 'basic';

interface Row {
  id: string;
  on: boolean;
  key: string;
  value: string;
}

interface RequestState {
  method: Method;
  url: string;
  params: Row[];
  headers: Row[];
  auth: AuthKind;
  token: string;
  user: string;
  pass: string;
  bodyKind: BodyKind;
  body: string;
}

interface HttpResponse {
  status: number;
  statusText: string;
  httpVersion: string;
  url: string;
  headers: [string, string][];
  body: string;
  binary: boolean;
  truncated: boolean;
  size: number;
  ttfbMs: number;
  timeMs: number;
}

interface HistoryItem {
  id: string;
  at: number;
  req: RequestState;
  status: number | null;
  timeMs: number | null;
}

const METHOD_TONE: Record<Method, string> = {
  GET: 'text-ok',
  POST: 'text-warn',
  PUT: 'text-accent',
  PATCH: 'text-accent',
  DELETE: 'text-err',
  HEAD: 'text-muted',
  OPTIONS: 'text-muted',
};

const rid = () => Math.random().toString(36).slice(2, 10);
const emptyRow = (): Row => ({ id: rid(), on: true, key: '', value: '' });

const DEFAULT: RequestState = {
  method: 'GET',
  url: 'https://httpbin.org/get?hello=world',
  params: [{ id: rid(), on: true, key: 'hello', value: 'world' }, emptyRow()],
  headers: [{ id: rid(), on: true, key: 'Accept', value: 'application/json' }, emptyRow()],
  auth: 'none',
  token: '',
  user: '',
  pass: '',
  bodyKind: 'none',
  body: '{\n  "name": "MK Toolbox"\n}',
};

const HISTORY_FILE = 'api-history.json';

/** Keep the URL's query string and the Params table in sync. */
function splitUrl(url: string): { base: string; params: Row[] } {
  const q = url.indexOf('?');
  if (q < 0) return { base: url, params: [] };
  const base = url.slice(0, q);
  const params = url
    .slice(q + 1)
    .split('&')
    .filter(Boolean)
    .map((kv) => {
      const [k, ...v] = kv.split('=');
      const dec = (s: string) => {
        try {
          return decodeURIComponent(s.replace(/\+/g, ' '));
        } catch {
          return s;
        }
      };
      return { id: rid(), on: true, key: dec(k), value: dec(v.join('=')) };
    });
  return { base, params };
}

function joinUrl(base: string, params: Row[]): string {
  const qs = params
    .filter((p) => p.on && p.key)
    .map((p) => `${encodeURIComponent(p.key)}=${encodeURIComponent(p.value)}`)
    .join('&');
  return qs ? `${base}?${qs}` : base;
}

function langFor(res: HttpResponse): string | undefined {
  const ct = res.headers.find(([k]) => k.toLowerCase() === 'content-type')?.[1] ?? '';
  if (/json/.test(ct)) return 'json';
  if (/html|xml|svg/.test(ct)) return 'xml';
  if (/javascript/.test(ct)) return 'javascript';
  if (/css/.test(ct)) return 'css';
  if (/yaml/.test(ct)) return 'yaml';
  return undefined;
}

export default function ApiLab() {
  const toast = useToast();
  const [req, setReq] = useState<RequestState>(DEFAULT);
  const [tab, setTab] = useState<'params' | 'headers' | 'auth' | 'body'>('params');
  const [res, setRes] = useState<HttpResponse | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [resTab, setResTab] = useState<'pretty' | 'raw' | 'headers'>('pretty');
  const [history, setHistory] = useState<HistoryItem[]>([]);

  useEffect(() => {
    void loadJson<HistoryItem[]>(HISTORY_FILE, []).then((h) => setHistory(Array.isArray(h) ? h : []));
  }, []);

  const patch = (p: Partial<RequestState>) => setReq((r) => ({ ...r, ...p }));

  const setUrl = (url: string) => {
    const { params } = splitUrl(url);
    setReq((r) => ({ ...r, url, params: [...params, emptyRow()] }));
  };
  const setParams = (params: Row[]) => setReq((r) => ({ ...r, params, url: joinUrl(splitUrl(r.url).base, params) }));

  const bodyError = useMemo(() => {
    if (req.bodyKind !== 'json' || !req.body.trim()) return null;
    try {
      JSON.parse(req.body);
      return null;
    } catch (e) {
      return errMsg(e);
    }
  }, [req.body, req.bodyKind]);

  const send = async () => {
    if (!req.url.trim()) return;
    if (!isTauri) return toast.error('API Lab sends requests from the desktop app (no CORS limits there).');
    const url = /^https?:\/\//i.test(req.url.trim()) ? req.url.trim() : `https://${req.url.trim()}`;
    const headers: [string, string][] = req.headers.filter((h) => h.on && h.key.trim()).map((h) => [h.key.trim(), h.value]);
    const has = (name: string) => headers.some(([k]) => k.toLowerCase() === name);
    if (req.auth === 'bearer' && req.token.trim()) headers.push(['Authorization', `Bearer ${req.token.trim()}`]);
    if (req.auth === 'basic' && (req.user || req.pass)) headers.push(['Authorization', `Basic ${btoa(String.fromCharCode(...new TextEncoder().encode(`${req.user}:${req.pass}`)))}`]);
    let body: string | null = null;
    if (req.bodyKind !== 'none' && !['GET', 'HEAD'].includes(req.method)) {
      body = req.body;
      if (!has('content-type'))
        headers.push(['Content-Type', req.bodyKind === 'json' ? 'application/json' : req.bodyKind === 'form' ? 'application/x-www-form-urlencoded' : 'text/plain; charset=utf-8']);
    }
    setBusy(true);
    setErr(null);
    let entry: HistoryItem = { id: rid(), at: Date.now(), req: { ...req, url }, status: null, timeMs: null };
    try {
      const r = await invoke<HttpResponse>('http_request', { req: { method: req.method, url, headers, body, timeoutMs: 30000, followRedirects: true } });
      setRes(r);
      entry = { ...entry, status: r.status, timeMs: r.timeMs };
    } catch (e) {
      setRes(null);
      setErr(errMsg(e));
    } finally {
      setBusy(false);
    }
    setHistory((h) => {
      const next = [entry, ...h.filter((x) => !(x.req.method === entry.req.method && x.req.url === entry.req.url))].slice(0, 60);
      void saveJson(HISTORY_FILE, next).catch(() => {});
      return next;
    });
  };

  const pretty = useMemo(() => {
    if (!res || res.binary) return null;
    const lang = langFor(res);
    let text = res.body;
    if (lang === 'json') {
      try {
        text = JSON.stringify(JSON.parse(res.body), null, 2);
      } catch {
        /* show as-is */
      }
    }
    return { text, html: highlight(text, lang) };
  }, [res]);

  const statusTone = !res ? 'neutral' : res.status < 300 ? 'ok' : res.status < 400 ? 'accent' : 'err';

  return (
    <>
      <ToolHeader title="API Lab" description="Requests go out from the app itself, so there are no CORS errors. History stays on this computer." />
      <div className="flex min-h-0 flex-1">
        {/* History */}
        <aside className="hidden w-[240px] shrink-0 flex-col border-r border-line bg-sunken md:flex">
          <div className="flex h-10 items-center gap-2 border-b border-line px-3">
            <History className="size-3.5 text-subtle" />
            <span className="label flex-1">History</span>
            {history.length > 0 && (
              <IconButton
                label="Clear history"
                onClick={() => {
                  setHistory([]);
                  void saveJson(HISTORY_FILE, []);
                }}
              >
                <Trash2 className="size-3.5" />
              </IconButton>
            )}
          </div>
          <div className="flex-1 overflow-y-auto p-1.5">
            {history.length === 0 && <div className="px-3 py-6 text-center text-[11.5px] text-subtle">Sent requests appear here.</div>}
            {history.map((h) => (
              <button
                key={h.id}
                type="button"
                onClick={() => {
                  setReq({ ...h.req, params: [...splitUrl(h.req.url).params, emptyRow()] });
                  setRes(null);
                  setErr(null);
                }}
                className="group flex w-full flex-col gap-0.5 rounded-lg px-2.5 py-1.5 text-left hover:bg-ink/[0.04]"
              >
                <span className="flex items-center gap-1.5">
                  <span className={cx('font-mono text-[10px] font-semibold', METHOD_TONE[h.req.method])}>{h.req.method}</span>
                  <span className="min-w-0 flex-1 truncate font-mono text-[11px] text-muted group-hover:text-fg">{h.req.url.replace(/^https?:\/\//, '')}</span>
                </span>
                <span className="flex gap-2 font-mono text-[10px] text-subtle">
                  <span className={h.status == null ? 'text-err' : h.status < 400 ? 'text-ok' : 'text-err'}>{h.status ?? 'failed'}</span>
                  {h.timeMs != null && <span>{Math.round(h.timeMs)} ms</span>}
                  <span className="ml-auto">{new Date(h.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                </span>
              </button>
            ))}
          </div>
        </aside>

        <div className="flex min-w-0 flex-1 flex-col">
          {/* Request line */}
          <form
            className="flex flex-wrap gap-2 border-b border-line p-4 sm:flex-nowrap"
            onSubmit={(e) => {
              e.preventDefault();
              void send();
            }}
          >
            <Select
              className="w-[118px]"
              value={req.method}
              onChange={(m) => patch({ method: m })}
              options={(Object.keys(METHOD_TONE) as Method[]).map((m) => ({ value: m, label: <span className={cx('font-mono text-[12px] font-semibold', METHOD_TONE[m])}>{m}</span> }))}
            />
            <input
              className="input h-8 min-w-0 flex-1 basis-full font-mono text-[12.5px] sm:basis-auto"
              value={req.url}
              placeholder="https://api.example.com/v1/items"
              spellCheck={false}
              onChange={(e) => setUrl(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) void send();
              }}
            />
            <Button type="submit" variant="primary" icon={<Send className="size-3.5" />} loading={busy} disabled={!req.url.trim() || !!bodyError}>
              Send
            </Button>
          </form>

          <div className="grid min-h-0 flex-1 grid-rows-[minmax(150px,40%)_1fr]">
            {/* Request editor */}
            <div className="flex min-h-0 min-w-0 flex-col border-b border-line">
              <div className="flex min-w-0 items-center gap-3 px-4 pt-3">
                <Segmented
                  scroll
                  size="sm"
                  value={tab}
                  onChange={setTab}
                  options={[
                    { value: 'params', label: `Params${req.params.filter((p) => p.on && p.key).length ? ` · ${req.params.filter((p) => p.on && p.key).length}` : ''}` },
                    { value: 'headers', label: `Headers${req.headers.filter((p) => p.on && p.key).length ? ` · ${req.headers.filter((p) => p.on && p.key).length}` : ''}` },
                    { value: 'auth', label: req.auth === 'none' ? 'Auth' : `Auth · ${req.auth}` },
                    { value: 'body', label: req.bodyKind === 'none' ? 'Body' : `Body · ${req.bodyKind}` },
                  ]}
                />
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
                {tab === 'params' && <KvTable rows={req.params} onChange={setParams} keyHint="name" />}
                {tab === 'headers' && <KvTable rows={req.headers} onChange={(headers) => patch({ headers })} keyHint="Header-Name" />}
                {tab === 'auth' && (
                  <div className="flex max-w-xl flex-col gap-3">
                    <Segmented size="sm" value={req.auth} onChange={(auth) => patch({ auth })} options={[{ value: 'none', label: 'None' }, { value: 'bearer', label: 'Bearer token' }, { value: 'basic', label: 'Basic' }]} />
                    {req.auth === 'bearer' && <input className="input font-mono" placeholder="eyJhbGciOi…" value={req.token} onChange={(e) => patch({ token: e.target.value })} />}
                    {req.auth === 'basic' && (
                      <div className="flex gap-2">
                        <input className="input" placeholder="Username" value={req.user} onChange={(e) => patch({ user: e.target.value })} />
                        <input className="input" type="password" placeholder="Password" value={req.pass} onChange={(e) => patch({ pass: e.target.value })} />
                      </div>
                    )}
                    {req.auth !== 'none' && <div className="text-[11px] text-subtle">Sent as an Authorization header. Tokens are saved in history on this computer only.</div>}
                  </div>
                )}
                {tab === 'body' && (
                  <div className="flex h-full flex-col gap-2">
                    <div className="flex items-center gap-3">
                      <Segmented
                        size="sm"
                        value={req.bodyKind}
                        onChange={(bodyKind) => patch({ bodyKind })}
                        options={[{ value: 'none', label: 'None' }, { value: 'json', label: 'JSON' }, { value: 'text', label: 'Text' }, { value: 'form', label: 'Form URL-encoded' }]}
                      />
                      {req.bodyKind === 'json' && (bodyError ? <Badge tone="err">invalid JSON</Badge> : req.body.trim() && <Badge tone="ok">valid</Badge>)}
                      {req.bodyKind === 'json' && !bodyError && req.body.trim() && (
                        <Button size="sm" variant="ghost" onClick={() => patch({ body: JSON.stringify(JSON.parse(req.body), null, 2) })}>
                          Beautify
                        </Button>
                      )}
                      {['GET', 'HEAD'].includes(req.method) && req.bodyKind !== 'none' && <span className="text-[11px] text-warn">{req.method} requests are sent without a body</span>}
                    </div>
                    {req.bodyKind !== 'none' && (
                      <textarea className="textarea min-h-[90px] flex-1" spellCheck={false} value={req.body} onChange={(e) => patch({ body: e.target.value })} placeholder={req.bodyKind === 'form' ? 'a=1&b=2' : ''} />
                    )}
                    {bodyError && <div className="font-mono text-[11px] text-err">{bodyError}</div>}
                  </div>
                )}
              </div>
            </div>

            {/* Response */}
            <div className="flex min-h-0 flex-col">
              {!res && !err && !busy && (
                <div className="flex flex-1 flex-col items-center justify-center gap-2 text-center text-[12.5px] text-subtle">
                  <Send className="size-5" />
                  Press Send (or {shortcut('Enter')} in the URL) to see the response here.
                </div>
              )}
              {busy && !res && (
                <div className="flex flex-1 items-center justify-center">
                  <div className="h-1 w-48 overflow-hidden rounded-full bg-ink/[0.06]">
                    <div className="progress-sheen brand-gradient h-full w-full" />
                  </div>
                </div>
              )}
              {err && <div className="selectable m-4 rounded-lg border border-err/25 bg-err/[0.06] p-3 font-mono text-[12px] text-err">{err}</div>}
              {res && (
                <>
                  <div className="animate-fade-in flex flex-wrap items-center gap-2 px-4 pt-3 pb-2">
                    <Badge tone={statusTone}>
                      {res.status} {res.statusText}
                    </Badge>
                    <span className="flex items-center gap-1 font-mono text-[11.5px] text-muted" title={`Server responded in ${res.ttfbMs.toFixed(1)} ms; body downloaded by ${res.timeMs.toFixed(1)} ms`}>
                      <Clock className="size-3" /> {Math.round(res.timeMs)} ms
                      <span className="text-subtle">(first byte {Math.round(res.ttfbMs)} ms)</span>
                    </span>
                    <span className="font-mono text-[11.5px] text-muted">{formatBytes(res.size)}</span>
                    <span className="font-mono text-[11px] text-subtle">{res.httpVersion}</span>
                    {res.truncated && <Badge tone="warn">truncated at 25 MB</Badge>}
                    <div className="ml-auto flex items-center gap-2">
                      <Segmented size="sm" value={resTab} onChange={setResTab} options={[{ value: 'pretty', label: 'Pretty' }, { value: 'raw', label: 'Raw' }, { value: 'headers', label: `Headers · ${res.headers.length}` }]} />
                      <CopyButton text={resTab === 'headers' ? res.headers.map(([k, v]) => `${k}: ${v}`).join('\n') : resTab === 'pretty' ? (pretty?.text ?? res.body) : res.body} />
                    </div>
                  </div>
                  <div className="min-h-0 flex-1 overflow-auto px-4 pb-4">
                    {resTab === 'headers' ? (
                      <table className="selectable w-full font-mono text-[11.5px]">
                        <tbody>
                          {res.headers.map(([k, v], i) => (
                            <tr key={i} className="border-t border-line align-top">
                              <td className="py-1 pr-4 whitespace-nowrap text-accent">{k}</td>
                              <td className="py-1 break-all text-muted">{v}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    ) : res.binary ? (
                      <div className="rounded-lg border border-line bg-panel p-4 text-[12px] text-muted">{res.body}</div>
                    ) : resTab === 'pretty' && pretty ? (
                      <pre className="hl selectable rounded-lg border border-line bg-panel p-3 font-mono text-[12px] leading-relaxed whitespace-pre-wrap break-all" dangerouslySetInnerHTML={{ __html: pretty.html }} />
                    ) : (
                      <pre className="selectable rounded-lg border border-line bg-panel p-3 font-mono text-[12px] leading-relaxed whitespace-pre-wrap break-all text-muted">{res.body}</pre>
                    )}
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      </div>
    </>
  );
}

function KvTable({ rows, onChange, keyHint }: { rows: Row[]; onChange: (rows: Row[]) => void; keyHint: string }) {
  const update = (id: string, p: Partial<Row>) => {
    const next = rows.map((r) => (r.id === id ? { ...r, ...p } : r));
    // Always keep one empty row at the end to type into.
    const last = next[next.length - 1];
    onChange(last && (last.key || last.value) ? [...next, emptyRow()] : next);
  };
  return (
    <div className="flex flex-col gap-1.5">
      {rows.map((r, i) => (
        <div key={r.id} className="flex items-center gap-2">
          <input type="checkbox" className="accent-accent" checked={r.on} onChange={(e) => update(r.id, { on: e.target.checked })} title="Include" />
          <input className="input h-7 flex-1 font-mono text-[12px]" placeholder={keyHint} value={r.key} onChange={(e) => update(r.id, { key: e.target.value })} spellCheck={false} />
          <input className="input h-7 flex-[2] font-mono text-[12px]" placeholder="value" value={r.value} onChange={(e) => update(r.id, { value: e.target.value })} spellCheck={false} />
          {i < rows.length - 1 ? (
            <IconButton label="Remove" onClick={() => onChange(rows.filter((x) => x.id !== r.id))}>
              <X className="size-3.5" />
            </IconButton>
          ) : (
            <span className="flex size-7 items-center justify-center text-subtle">
              <Plus className="size-3.5" />
            </span>
          )}
        </div>
      ))}
    </div>
  );
}
