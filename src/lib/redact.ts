// The API Tester keeps a request history on disk. Credentials are removed
// before anything is written, so tokens never end up in a JSON file.
import type { z } from 'zod/mini';
import type { apiHistory } from './schema';

type Req = z.output<typeof apiHistory>[number]['req'];

/** Names of headers, query parameters and body fields that usually hold a credential. */
const SENSITIVE = /auth|cookie|token|secret|passw|passphrase|pwd|api[-_]?key|access[-_]?key|private[-_]?key|session|credential|signature|^sig$|^key$|^code$/i;
export const isSensitiveName = (name: string) => SENSITIVE.test(name.trim());

/** Drop user:password@ and blank sensitive query values. Works on incomplete URLs too. */
export function redactUrl(url: string): string {
  const [rest, hash] = url.split(/#(.*)/s);
  const [base, query] = rest.split(/\?(.*)/s);
  const clean = base.replace(/^([a-z][a-z0-9+.-]*:\/\/)[^/?#]*@/i, '$1');
  const qs = query?.split('&').map((kv) => {
    const k = kv.split('=')[0];
    let name = k;
    try {
      name = decodeURIComponent(k);
    } catch {
      /* use it as typed */
    }
    return isSensitiveName(name) ? `${k}=` : kv;
  });
  return clean + (qs ? `?${qs.join('&')}` : '') + (hash && !/[=&]/.test(hash) ? `#${hash}` : '');
}

function redactJson(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(redactJson);
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, isSensitiveName(k) ? '' : redactJson(x)]));
  return v;
}

function redactBody(kind: Req['bodyKind'], body: string): string {
  if (kind === 'form') return redactUrl(`?${body}`).slice(1);
  try {
    const parsed: unknown = JSON.parse(body);
    const clean = redactJson(parsed);
    return JSON.stringify(clean) === JSON.stringify(parsed) ? body : JSON.stringify(clean, null, 2);
  } catch {
    // Free text: blank "name: value" and "name=value" pairs that look like credentials.
    return body.replace(/([\w-]*(?:auth|cookie|token|secret|passw|api[-_]?key|session|credential)[\w-]*["']?\s*[:=]\s*)("[^"]*"|'[^']*'|[^\r\n,;&}]+)/gi, '$1');
  }
}

export function redactRequest<T extends Req>(req: T): T {
  const rows = (rs: Req['headers']) => rs.map((r) => (isSensitiveName(r.key) ? { ...r, value: '' } : r));
  return { ...req, url: redactUrl(req.url), token: '', pass: '', headers: rows(req.headers), params: rows(req.params), body: redactBody(req.bodyKind, req.body) };
}
