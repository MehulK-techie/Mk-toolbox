import { useEffect, useMemo, useState } from 'react';
import { useIntent } from '../../lib/nav';
import { CheckCircle2, Clock, RefreshCw, ShieldAlert, XCircle } from 'lucide-react';
import { Badge, Button, CopyButton, Field, Panel, Segmented, Slider } from '../../components/ui';

const SAMPLE =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIiwibmFtZSI6Ik1LIFRvb2xib3giLCJpYXQiOjE3MDAwMDAwMDAsImV4cCI6MTkwMDAwMDAwMH0.lJnJhAJm4_eUN6mDj4o2fGUL6WtFaL9vSAvJrT2b1yQ';

function b64urlToBytes(s: string): Uint8Array {
  const b64 = s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4);
  const bin = atob(b64);
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}
function bytesToB64url(b: Uint8Array): string {
  return btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');

function decodePart(s: string): { json?: Record<string, unknown>; error?: string } {
  try {
    return { json: JSON.parse(new TextDecoder().decode(b64urlToBytes(s))) };
  } catch {
    return { error: 'Not valid base64url-encoded JSON' };
  }
}

const TIME_CLAIMS = ['exp', 'iat', 'nbf', 'auth_time'];

function uuidv7(): string {
  const b = crypto.getRandomValues(new Uint8Array(16));
  const ts = BigInt(Date.now());
  for (let i = 0; i < 6; i++) b[i] = Number((ts >> BigInt(8 * (5 - i))) & 0xffn);
  b[6] = (b[6] & 0x0f) | 0x70;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = hex(b);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

export default function JwtTool() {
  const intent = useIntent('dev', 'jwt');
  const [token, setToken] = useState(SAMPLE);
  useEffect(() => {
    if (intent?.data.token) setToken(intent.data.token);
  }, [intent?.seq]);
  const [secret, setSecret] = useState('');
  const [verify, setVerify] = useState<'idle' | 'valid' | 'invalid' | 'unsupported'>('idle');

  const parts = token.trim().split('.');
  const decoded = useMemo(() => {
    if (parts.length < 2) return null;
    return { header: decodePart(parts[0]), payload: decodePart(parts[1]), sig: parts[2] ?? '' };
  }, [token]);

  const now = Date.now() / 1000;
  const exp = decoded?.payload.json?.exp as number | undefined;
  const nbf = decoded?.payload.json?.nbf as number | undefined;
  const alg = decoded?.header.json?.alg as string | undefined;

  const doVerify = async () => {
    const hashes: Record<string, string> = { HS256: 'SHA-256', HS384: 'SHA-384', HS512: 'SHA-512' };
    if (!alg || !hashes[alg]) return setVerify('unsupported');
    try {
      const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: hashes[alg] }, false, ['verify']);
      const ok = await crypto.subtle.verify('HMAC', key, b64urlToBytes(parts[2] ?? '') as Uint8Array<ArrayBuffer>, new TextEncoder().encode(`${parts[0]}.${parts[1]}`));
      setVerify(ok ? 'valid' : 'invalid');
    } catch {
      setVerify('invalid');
    }
  };

  return (
    <div className="flex-1 overflow-y-auto p-6">
      <div className="grid gap-5 xl:grid-cols-[1fr_380px]">
        <div className="flex flex-col gap-4">
          <Field label="JWT" hint="Decoded locally — never sent anywhere">
            <textarea
              className="textarea h-28 break-all"
              value={token}
              onChange={(e) => {
                setToken(e.target.value);
                setVerify('idle');
              }}
              spellCheck={false}
              placeholder="eyJhbGciOi…"
            />
          </Field>
          {decoded ? (
            <>
              <div className="flex flex-wrap gap-2">
                {alg && <Badge tone="accent">alg: {alg}</Badge>}
                {exp != null && (exp < now ? <Badge tone="err">Expired {new Date(exp * 1000).toLocaleString()}</Badge> : <Badge tone="ok">Valid until {new Date(exp * 1000).toLocaleString()}</Badge>)}
                {nbf != null && nbf > now && <Badge tone="warn">Not valid before {new Date(nbf * 1000).toLocaleString()}</Badge>}
                {alg === 'none' && (
                  <Badge tone="err">
                    <ShieldAlert className="size-3" /> Unsigned token
                  </Badge>
                )}
              </div>
              <div className="grid grid-cols-2 gap-4">
                <JsonPanel title="Header" part={decoded.header} />
                <JsonPanel title="Payload" part={decoded.payload} />
              </div>
              {decoded.payload.json && (
                <Panel title="Time claims">
                  <div className="flex flex-col divide-y divide-line">
                    {TIME_CLAIMS.filter((c) => typeof decoded.payload.json![c] === 'number').map((c) => {
                      const v = decoded.payload.json![c] as number;
                      return (
                        <div key={c} className="flex items-center gap-3 px-4 py-2 text-[12px]">
                          <Clock className="size-3.5 text-subtle" />
                          <span className="w-16 font-mono text-muted">{c}</span>
                          <span className="font-mono">{v}</span>
                          <span className="ml-auto text-subtle">{new Date(v * 1000).toLocaleString()}</span>
                        </div>
                      );
                    })}
                    {!TIME_CLAIMS.some((c) => typeof decoded.payload.json![c] === 'number') && <div className="px-4 py-3 text-[12px] text-subtle">No exp / iat / nbf claims</div>}
                  </div>
                </Panel>
              )}
              <Panel title="Signature" actions={decoded.sig && <CopyButton text={hex(b64urlToBytes(decoded.sig))} label="Copy hex" />}>
                <div className="flex flex-col gap-3 p-4">
                  <div className="selectable font-mono text-[11.5px] break-all text-muted">{decoded.sig || '(empty)'}</div>
                  <div className="flex gap-2">
                    <input className="input font-mono" type="password" value={secret} onChange={(e) => setSecret(e.target.value)} placeholder="HMAC secret to verify (HS256/384/512)" />
                    <Button onClick={() => void doVerify()} disabled={!secret}>
                      Verify
                    </Button>
                  </div>
                  {verify === 'valid' && (
                    <span className="flex items-center gap-1.5 text-[12px] text-ok">
                      <CheckCircle2 className="size-3.5" /> Signature verified
                    </span>
                  )}
                  {verify === 'invalid' && (
                    <span className="flex items-center gap-1.5 text-[12px] text-err">
                      <XCircle className="size-3.5" /> Invalid signature
                    </span>
                  )}
                  {verify === 'unsupported' && <span className="text-[12px] text-warn">Only HMAC (HS*) tokens can be verified with a shared secret.</span>}
                </div>
              </Panel>
            </>
          ) : (
            token.trim() && <div className="text-[12px] text-err">A JWT has three dot-separated parts.</div>
          )}
        </div>
        <Generators />
      </div>
    </div>
  );
}

function JsonPanel({ title, part }: { title: string; part: { json?: Record<string, unknown>; error?: string } }) {
  const text = part.json ? JSON.stringify(part.json, null, 2) : '';
  return (
    <Panel title={title} actions={<CopyButton text={text} />}>
      {part.error ? (
        <div className="p-4 text-[12px] text-err">{part.error}</div>
      ) : (
        <pre className="selectable max-h-80 overflow-auto p-4 font-mono text-[12px] leading-relaxed text-fg">{text}</pre>
      )}
    </Panel>
  );
}

function Generators() {
  const [bytes, setBytes] = useState(32);
  const [enc, setEnc] = useState<'hex' | 'b64' | 'b64url'>('hex');
  const [seed, setSeed] = useState(0);
  const [uuidKind, setUuidKind] = useState<'v4' | 'v7'>('v4');
  const [count, setCount] = useState(5);

  const secret = useMemo(() => {
    const b = crypto.getRandomValues(new Uint8Array(bytes));
    return enc === 'hex' ? hex(b) : enc === 'b64' ? btoa(String.fromCharCode(...b)) : bytesToB64url(b);
  }, [bytes, enc, seed]);
  const uuids = useMemo(
    () => Array.from({ length: count }, () => (uuidKind === 'v4' ? crypto.randomUUID() : uuidv7())).join('\n'),
    [count, uuidKind, seed],
  );

  return (
    <div className="flex flex-col gap-4">
      <Panel
        title="Random secret"
        actions={
          <>
            <Button size="sm" variant="ghost" icon={<RefreshCw className="size-3.5" />} onClick={() => setSeed((s) => s + 1)}>
              New
            </Button>
            <CopyButton text={secret} />
          </>
        }
      >
        <div className="flex flex-col gap-4 p-4">
          <div className="selectable rounded-lg border border-line bg-bg p-3 font-mono text-[12px] break-all text-fg">{secret}</div>
          <Slider label="Length" min={16} max={128} step={8} value={bytes} onChange={setBytes} format={(v) => `${v} bytes · ${v * 8} bits`} />
          <Segmented
            full
            size="sm"
            value={enc}
            onChange={setEnc}
            options={[
              { value: 'hex', label: 'Hex' },
              { value: 'b64', label: 'Base64' },
              { value: 'b64url', label: 'Base64url' },
            ]}
          />
        </div>
      </Panel>
      <Panel
        title="UUID generator"
        actions={
          <>
            <Button size="sm" variant="ghost" icon={<RefreshCw className="size-3.5" />} onClick={() => setSeed((s) => s + 1)}>
              New
            </Button>
            <CopyButton text={uuids} label="Copy all" />
          </>
        }
      >
        <div className="flex flex-col gap-4 p-4">
          <div className="flex gap-3">
            <Segmented
              size="sm"
              value={uuidKind}
              onChange={setUuidKind}
              options={[
                { value: 'v4', label: 'v4 random' },
                { value: 'v7', label: 'v7 time-ordered' },
              ]}
            />
          </div>
          <Slider label="Count" min={1} max={50} value={count} onChange={setCount} />
          <pre className="selectable max-h-56 overflow-auto rounded-lg border border-line bg-bg p-3 font-mono text-[12px] leading-relaxed text-fg">{uuids}</pre>
        </div>
      </Panel>
    </div>
  );
}
