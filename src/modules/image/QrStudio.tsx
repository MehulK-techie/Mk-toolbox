import { useEffect, useMemo, useState } from 'react';
import QRCode from 'qrcode';
import jsQR from 'jsqr';
import { ClipboardPaste, Eye, EyeOff, FileCode2, FileImage, IndianRupee, Link2, ScanLine, Type, Wifi } from 'lucide-react';
import { Badge, Button, CopyButton, Dropzone, Field, Segmented, Switch, useToast } from '../../components/ui';
import { useInbox } from '../../lib/inbox';
import { useIntent, useNav } from '../../lib/nav';
import { readClipboardImage } from '../../lib/clipboardImage';
import { openExternal, revealPath, saveBytes } from '../../lib/tauri';
import { errMsg } from '../../lib/format';
import { shortcut } from '../../lib/platform';

type Mode = 'link' | 'text' | 'wifi' | 'upi' | 'scan';
type Ecc = 'L' | 'M' | 'Q' | 'H';

/** Wi-Fi QR fields escape \ ; , : " with a backslash. */
const wifiEsc = (s: string) => s.replace(/([\\;,:"])/g, '\\$1');

function payloadFor(mode: Mode, f: Record<string, string>, hidden: boolean): string {
  switch (mode) {
    case 'link': {
      const u = f.url.trim();
      return u && !/^[a-z][a-z0-9+.-]*:/i.test(u) ? `https://${u}` : u;
    }
    case 'text':
      return f.text;
    case 'wifi':
      if (!f.ssid) return '';
      return `WIFI:T:${f.security === 'nopass' ? 'nopass' : f.security};S:${wifiEsc(f.ssid)};${f.security === 'nopass' ? '' : `P:${wifiEsc(f.password)};`}${hidden ? 'H:true;' : ''};`;
    case 'upi': {
      if (!f.vpa.trim()) return '';
      const q = new URLSearchParams({ pa: f.vpa.trim() });
      if (f.payee.trim()) q.set('pn', f.payee.trim());
      if (f.amount.trim()) q.set('am', Number(f.amount).toFixed(2));
      q.set('cu', 'INR');
      if (f.note.trim()) q.set('tn', f.note.trim());
      return `upi://pay?${q.toString().replace(/\+/g, '%20')}`;
    }
    default:
      return '';
  }
}

/** Decode a QR from an image, retrying at smaller scales (big photos defeat jsQR). */
async function scanImage(blob: Blob): Promise<string | null> {
  const bmp = await createImageBitmap(blob);
  try {
    for (const max of [1600, 1000, 640, 2400]) {
      const scale = Math.min(1, max / Math.max(bmp.width, bmp.height));
      const w = Math.max(1, Math.round(bmp.width * scale));
      const h = Math.max(1, Math.round(bmp.height * scale));
      const c = new OffscreenCanvas(w, h);
      const ctx = c.getContext('2d', { willReadFrequently: true })!;
      ctx.drawImage(bmp, 0, 0, w, h);
      const data = ctx.getImageData(0, 0, w, h);
      const hit = jsQR(data.data, w, h, { inversionAttempts: 'attemptBoth' });
      if (hit?.data) return hit.data;
    }
    return null;
  } finally {
    bmp.close();
  }
}

function describe(text: string): { kind: string; fields?: [string, string][]; url?: string } {
  if (/^https?:\/\//i.test(text)) return { kind: 'Link', url: text };
  if (/^WIFI:/i.test(text)) {
    const get = (k: string) => text.match(new RegExp(`[:;]${k}:((?:\\\\.|[^;])*)`, 'i'))?.[1]?.replace(/\\(.)/g, '$1') ?? '';
    return { kind: 'Wi-Fi', fields: [['Network', get('S')], ['Password', get('P')], ['Security', get('T') || 'none']] };
  }
  if (/^upi:\/\/pay/i.test(text)) {
    const q = new URLSearchParams(text.split('?')[1] ?? '');
    return { kind: 'UPI payment', fields: [['UPI ID', q.get('pa') ?? ''], ['Name', q.get('pn') ?? ''], ['Amount', q.get('am') ? `₹${q.get('am')}` : 'any'], ['Note', q.get('tn') ?? '']] };
  }
  if (/^(mailto|tel|sms):/i.test(text)) return { kind: text.split(':')[0].toLowerCase(), url: text };
  return { kind: 'Text' };
}

export default function QrStudio() {
  const toast = useToast();
  const nav = useNav();
  const intent = useIntent('image');
  const [mode, setMode] = useState<Mode>('link');
  const [f, setF] = useState<Record<string, string>>({
    url: 'https://github.com',
    text: '',
    ssid: '',
    password: '',
    security: 'WPA',
    vpa: '',
    payee: '',
    amount: '',
    note: '',
  });
  const [hidden, setHidden] = useState(false);
  const [showPw, setShowPw] = useState(false);
  const [ecc, setEcc] = useState<Ecc>('M');
  const [fg, setFg] = useState('#0b0b0f');
  const [bg, setBg] = useState('#ffffff');
  const [png, setPng] = useState<'512' | '1024' | '2048'>('1024');
  const [svg, setSvg] = useState('');
  const [genErr, setGenErr] = useState<string | null>(null);
  const [scan, setScan] = useState<{ url: string; text: string | null } | null>(null);
  const [scanning, setScanning] = useState(false);

  useEffect(() => {
    const m = intent?.data.mode as Mode | undefined;
    if (m && ['link', 'text', 'wifi', 'upi', 'scan'].includes(m)) setMode(m);
  }, [intent?.seq, intent?.data.mode]);

  const payload = useMemo(() => payloadFor(mode, f, hidden), [mode, f, hidden]);

  useEffect(() => {
    if (mode === 'scan' || !payload) {
      setSvg('');
      setGenErr(null);
      return;
    }
    let live = true;
    QRCode.toString(payload, { type: 'svg', errorCorrectionLevel: ecc, margin: 2, color: { dark: fg, light: bg } })
      .then((s) => {
        if (!live) return;
        setSvg(s);
        setGenErr(null);
      })
      .catch((e) => live && setGenErr(errMsg(e)));
    return () => {
      live = false;
    };
  }, [payload, ecc, fg, bg, mode]);

  const decode = async (blob: Blob) => {
    setScanning(true);
    setScan((old) => {
      if (old) URL.revokeObjectURL(old.url);
      return { url: URL.createObjectURL(blob), text: null };
    });
    try {
      const text = await scanImage(blob);
      setScan((s) => (s ? { ...s, text } : s));
      if (!text) toast.info('No QR code found. Try a sharper or tighter crop.');
    } catch (e) {
      toast.error(`Could not read image: ${errMsg(e)}`);
    } finally {
      setScanning(false);
    }
  };

  useInbox('image:qr', (files) => {
    setMode('scan');
    void decode(files[0]);
  });

  // Ctrl+V an image while the scanner is open.
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      if (nav.module !== 'image' || nav.tools.image !== 'qr' || mode !== 'scan') return;
      const file = Array.from(e.clipboardData?.files ?? []).find((x) => x.type.startsWith('image/'));
      if (file) {
        e.preventDefault();
        void decode(file);
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  });

  const name = (mode === 'wifi' ? `wifi-${f.ssid}` : mode === 'upi' ? `upi-${f.vpa}` : 'qr-code').replace(/[^\w.-]+/g, '_').slice(0, 60);

  const savePng = async () => {
    const size = Number(png);
    const canvas = document.createElement('canvas');
    await QRCode.toCanvas(canvas, payload, { errorCorrectionLevel: ecc, margin: 2, width: size, color: { dark: fg, light: bg } });
    const blob = await new Promise<Blob>((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error('PNG encode failed'))), 'image/png'));
    const p = await saveBytes(`${name}.png`, new Uint8Array(await blob.arrayBuffer()), [{ name: 'PNG', extensions: ['png'] }]);
    if (p) toast.ok('PNG saved', { label: 'Show', run: () => void revealPath(p) });
  };
  const saveSvg = async () => {
    const p = await saveBytes(`${name}.svg`, svg, [{ name: 'SVG', extensions: ['svg'] }]);
    if (p) toast.ok('SVG saved', { label: 'Show', run: () => void revealPath(p) });
  };

  const set = (k: string) => (e: { target: { value: string } }) => setF((o) => ({ ...o, [k]: e.target.value }));
  const info = scan?.text ? describe(scan.text) : null;

  return (
    <div className="flex min-h-0 flex-1">
      <div className="flex min-w-0 flex-1 flex-col gap-4 overflow-y-auto p-6">
        <Segmented
          value={mode}
          onChange={setMode}
          options={[
            { value: 'link', label: 'Link', icon: <Link2 className="size-3.5" /> },
            { value: 'text', label: 'Text', icon: <Type className="size-3.5" /> },
            { value: 'wifi', label: 'Wi-Fi', icon: <Wifi className="size-3.5" /> },
            { value: 'upi', label: 'UPI', icon: <IndianRupee className="size-3.5" /> },
            { value: 'scan', label: 'Scan', icon: <ScanLine className="size-3.5" /> },
          ]}
        />

        {mode === 'link' && (
          <Field label="Link">
            <input className="input" value={f.url} onChange={set('url')} placeholder="https://example.com" />
          </Field>
        )}
        {mode === 'text' && (
          <Field label="Text" hint={`${f.text.length} chars`}>
            <textarea className="textarea h-32" value={f.text} onChange={set('text')} placeholder="Any text, a phone number, a note…" />
          </Field>
        )}
        {mode === 'wifi' && (
          <div className="grid grid-cols-2 gap-3">
            <Field label="Network name (SSID)">
              <input className="input" value={f.ssid} onChange={set('ssid')} placeholder="Home-WiFi" />
            </Field>
            <Field label="Security">
              <Segmented full size="sm" value={f.security as 'WPA'} onChange={(v) => setF((o) => ({ ...o, security: v }))} options={[{ value: 'WPA', label: 'WPA/WPA2/3' }, { value: 'WEP', label: 'WEP' }, { value: 'nopass', label: 'Open' }]} />
            </Field>
            {f.security !== 'nopass' && (
              <Field label="Password">
                <div className="relative">
                  <input className="input pr-8" type={showPw ? 'text' : 'password'} value={f.password} onChange={set('password')} />
                  <button type="button" className="absolute top-1/2 right-2 -translate-y-1/2 text-subtle hover:text-fg" onClick={() => setShowPw((s) => !s)} title={showPw ? 'Hide' : 'Show'}>
                    {showPw ? <EyeOff className="size-3.5" /> : <Eye className="size-3.5" />}
                  </button>
                </div>
              </Field>
            )}
            <div className="flex items-end pb-1">
              <Switch checked={hidden} onChange={setHidden} label="Hidden network" />
            </div>
          </div>
        )}
        {mode === 'upi' && (
          <div className="grid grid-cols-2 gap-3">
            <Field label="UPI ID (VPA)">
              <input className="input" value={f.vpa} onChange={set('vpa')} placeholder="name@bank" />
            </Field>
            <Field label="Payee name">
              <input className="input" value={f.payee} onChange={set('payee')} placeholder="Shown in the payer's app" />
            </Field>
            <Field label="Amount (₹)" hint="Blank = payer chooses">
              <input className="input" inputMode="decimal" value={f.amount} onChange={(e) => setF((o) => ({ ...o, amount: e.target.value.replace(/[^\d.]/g, '') }))} placeholder="0.00" />
            </Field>
            <Field label="Note">
              <input className="input" value={f.note} onChange={set('note')} placeholder="Dinner split" maxLength={50} />
            </Field>
            {f.vpa && !/^[\w.-]{2,}@[a-z][\w]{1,}$/i.test(f.vpa.trim()) && <div className="col-span-2 text-[11.5px] text-warn">That doesn't look like a UPI ID (format: name@bank).</div>}
          </div>
        )}

        {mode !== 'scan' && payload && (
          <div className="animate-reveal flex flex-col gap-1.5">
            <span className="label">Encoded payload</span>
            <div className="flex items-center gap-2">
              <code className="selectable min-w-0 flex-1 truncate rounded-lg border border-line bg-panel px-2.5 py-1.5 font-mono text-[11.5px] text-muted">{payload}</code>
              <CopyButton text={payload} />
            </div>
          </div>
        )}

        {mode === 'scan' && (
          <div className="flex flex-col gap-4">
            <Dropzone accept="image/*" multiple={false} compact={!!scan} onFiles={(fs) => void decode(fs[0])} title={scan ? 'Scan another image' : 'Drop a screenshot or photo with a QR code'} subtitle={`or press ${shortcut('V')}. Decoding happens on this device`} icon={<ScanLine className="size-4" />} />
            <Button
              className="self-start"
              icon={<ClipboardPaste className="size-3.5" />}
              onClick={async () => {
                try {
                  await decode(await readClipboardImage());
                } catch {
                  toast.error('No image on the clipboard');
                }
              }}
            >
              Scan clipboard image
            </Button>
            {scan && (
              <div className="animate-rise grid grid-cols-[180px_1fr] gap-4 rounded-xl border border-line bg-panel p-4">
                <div className="checker flex aspect-square items-center justify-center overflow-hidden rounded-lg">
                  <img src={scan.url} alt="" className="max-h-full max-w-full object-contain" />
                </div>
                <div className="flex min-w-0 flex-col gap-2">
                  {scanning ? (
                    <span className="text-[12.5px] text-subtle">Looking for a QR code…</span>
                  ) : scan.text && info ? (
                    <>
                      <div className="flex items-center gap-2">
                        <Badge tone="ok">Found</Badge>
                        <Badge>{info.kind}</Badge>
                      </div>
                      <pre className="selectable max-h-40 overflow-auto rounded-lg border border-line bg-bg p-2.5 font-mono text-[12px] whitespace-pre-wrap break-all">{scan.text}</pre>
                      {info.fields && (
                        <div className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-[12px]">
                          {info.fields.map(([k, v]) => (
                            <div key={k} className="contents">
                              <span className="text-subtle">{k}</span>
                              <span className="selectable font-mono">{v || '—'}</span>
                            </div>
                          ))}
                        </div>
                      )}
                      <div className="flex gap-2">
                        <CopyButton text={scan.text} />
                        {info.url && (
                          <Button size="sm" icon={<Link2 className="size-3.5" />} onClick={() => void openExternal(info.url!)}>
                            Open
                          </Button>
                        )}
                      </div>
                    </>
                  ) : (
                    <span className="text-[12.5px] text-subtle">No QR code found in this image.</span>
                  )}
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {mode !== 'scan' && (
        <aside className="flex w-[320px] shrink-0 flex-col gap-4 overflow-y-auto border-l border-line bg-[#0c0c0e] p-5">
          {svg ? (
            <div
              className="animate-spring-in flex aspect-square items-center justify-center overflow-hidden rounded-2xl border border-line p-3 [&>svg]:h-full [&>svg]:w-full"
              style={{ background: bg }}
              dangerouslySetInnerHTML={{ __html: svg }}
            />
          ) : (
            <div className="flex aspect-square items-center justify-center rounded-2xl border border-dashed border-line-strong text-[12px] text-subtle">{genErr ?? 'Fill in the details'}</div>
          )}
          <Field label="Error correction" hint={{ L: '7%', M: '15%', Q: '25%', H: '30%' }[ecc] + ' damage'}>
            <Segmented full size="sm" value={ecc} onChange={setEcc} options={(['L', 'M', 'Q', 'H'] as Ecc[]).map((v) => ({ value: v, label: v }))} />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Dots">
              <label className="input flex items-center gap-2">
                <input type="color" value={fg} onChange={(e) => setFg(e.target.value)} className="size-5 cursor-pointer rounded border-0 bg-transparent p-0" />
                <span className="font-mono text-[11.5px]">{fg}</span>
              </label>
            </Field>
            <Field label="Background">
              <label className="input flex items-center gap-2">
                <input type="color" value={bg} onChange={(e) => setBg(e.target.value)} className="size-5 cursor-pointer rounded border-0 bg-transparent p-0" />
                <span className="font-mono text-[11.5px]">{bg}</span>
              </label>
            </Field>
          </div>
          <Field label="PNG size">
            <Segmented full size="sm" value={png} onChange={setPng} options={[{ value: '512', label: '512 px' }, { value: '1024', label: '1024 px' }, { value: '2048', label: '2048 px' }]} />
          </Field>
          <div className="mt-auto flex gap-2">
            <Button className="flex-1" variant="primary" icon={<FileImage className="size-3.5" />} disabled={!svg} onClick={() => void savePng().catch((e) => toast.error(errMsg(e)))}>
              Save PNG
            </Button>
            <Button className="flex-1" icon={<FileCode2 className="size-3.5" />} disabled={!svg} onClick={() => void saveSvg()}>
              Save SVG
            </Button>
          </div>
        </aside>
      )}
    </div>
  );
}
