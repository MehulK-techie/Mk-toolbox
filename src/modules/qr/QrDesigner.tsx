import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AlertTriangle, Check, CheckCircle2, ClipboardPaste, Contact, Copy, Eye, EyeOff, FileCode2, FileImage, ImagePlus, IndianRupee, Link2, Loader2, ShieldCheck, Trash2, Type, Wifi, XCircle } from 'lucide-react';
import { Button, CopyButton, cx, Field, Segmented, Slider, Switch, useToast } from '../../components/ui';
import { useInbox } from '../../lib/inbox';
import { useIntent } from '../../lib/nav';
import { readClipboardImage } from '../../lib/clipboardImage';
import { writeImageBlob } from '../../lib/clipboard';
import { revealPath, saveBytes } from '../../lib/tauri';
import { ShareButton } from '../../components/Share';
import { errMsg } from '../../lib/format';
import {
  buildPayload,
  decodeQr,
  DEFAULT_DESIGN,
  PRESETS,
  renderQr,
  scanability,
  svgToPng,
  type DotStyle,
  type Ecc,
  type EyeStyle,
  type FrameStyle,
  type Gradient,
  type LogoPlate,
  type PayloadKind,
  type QrDesign,
  type QrLogo,
} from '../../lib/qrRender';

const KINDS: { value: PayloadKind; label: string; icon: ReactNode }[] = [
  { value: 'url', label: 'URL', icon: <Link2 className="size-3.5" /> },
  { value: 'wifi', label: 'Wi-Fi', icon: <Wifi className="size-3.5" /> },
  { value: 'vcard', label: 'vCard', icon: <Contact className="size-3.5" /> },
  { value: 'upi', label: 'UPI', icon: <IndianRupee className="size-3.5" /> },
  { value: 'text', label: 'Text', icon: <Type className="size-3.5" /> },
];

const DOTS: { value: DotStyle; label: string }[] = [
  { value: 'square', label: 'Square' },
  { value: 'rounded', label: 'Rounded' },
  { value: 'dots', label: 'Dots' },
  { value: 'classy', label: 'Classy' },
  { value: 'extra-rounded', label: 'Extra Rounded' },
];
const EYES: { value: EyeStyle; label: string }[] = [
  { value: 'square', label: 'Square' },
  { value: 'rounded', label: 'Rounded' },
  { value: 'dot', label: 'Dot' },
];
const FRAMES: { value: FrameStyle; label: string }[] = [
  { value: 'none', label: 'None' },
  { value: 'label', label: 'Label' },
  { value: 'pill', label: 'Pill' },
  { value: 'box', label: 'Box' },
];
const LABELS = ['SCAN ME', 'PORTFOLIO', 'PAY HERE', 'JOIN WI-FI', 'MENU'];

const STORE = 'mk.qr.design';

function loadDesign(): QrDesign {
  try {
    return { ...DEFAULT_DESIGN, ...JSON.parse(localStorage.getItem(STORE) || '{}') };
  } catch {
    return DEFAULT_DESIGN;
  }
}

async function fileToLogo(file: Blob): Promise<QrLogo> {
  const href = await new Promise<string>((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(String(r.result));
    r.onerror = () => rej(r.error);
    r.readAsDataURL(file);
  });
  const img = new Image();
  img.src = href;
  await img.decode().catch(() => {});
  const aspect = img.naturalWidth && img.naturalHeight ? img.naturalWidth / img.naturalHeight : 1;
  return { href, aspect: Math.max(0.4, Math.min(2.5, aspect)), scale: 0.22, radius: 22, plate: 'white' };
}

export default function QrDesigner() {
  const toast = useToast();
  const intent = useIntent('qr');
  const [kind, setKind] = useState<PayloadKind>('url');
  const [f, setF] = useState<Record<string, string>>({ url: 'https://github.com/MehulK-techie/Mk-toolbox', security: 'WPA' });
  const [showPw, setShowPw] = useState(false);
  const [design, setDesign] = useState<QrDesign>(loadDesign);
  const [ecc, setEcc] = useState<Ecc>('M');
  const [logo, setLogo] = useState<QrLogo | null>(null);
  const [verify, setVerify] = useState<'idle' | 'checking' | 'ok' | 'fail'>('idle');
  const [copied, setCopied] = useState(false);
  const logoInput = useRef<HTMLInputElement>(null);

  useEffect(() => localStorage.setItem(STORE, JSON.stringify(design)), [design]);

  useEffect(() => {
    if (!intent) return;
    const d = intent.data;
    const m = d.mode === 'link' ? 'url' : (d.mode as PayloadKind | undefined);
    if (m && KINDS.some((k) => k.value === m)) setKind(m);
    if (d.url) setF((o) => ({ ...o, url: d.url }));
    if (d.text) setF((o) => ({ ...o, text: d.text }));
    if (d.logo && !logo) requestAnimationFrame(() => logoInput.current?.closest('section')?.scrollIntoView({ behavior: 'smooth', block: 'center' }));
  }, [intent?.seq]);

  useInbox('qr:logo', (files) => {
    void fileToLogo(files[0])
      .then(setLogo)
      .catch((e) => toast.error(`Could not read logo: ${errMsg(e)}`));
  });

  const payload = useMemo(() => buildPayload(kind, f), [kind, f]);
  const rendered = useMemo(() => {
    if (!payload) return { result: null, error: null };
    try {
      return { result: renderQr({ text: payload, design, ecc, logo }), error: null };
    } catch (e) {
      return { result: null, error: errMsg(e) };
    }
  }, [payload, design, ecc, logo]);
  const { result } = rendered;
  const scan = scanability(design);

  // Prove it scans: decode our own render on-device (debounced).
  useEffect(() => {
    if (!result) return setVerify('idle');
    setVerify('checking');
    let live = true;
    const t = window.setTimeout(async () => {
      try {
        const png = await svgToPng(result.svg, result.width, result.height, 720);
        const text = await decodeQr(png);
        if (live) setVerify(text === payload ? 'ok' : 'fail');
      } catch {
        if (live) setVerify('fail');
      }
    }, 350);
    return () => {
      live = false;
      window.clearTimeout(t);
    };
  }, [result, payload]);

  const set = (k: string) => (e: { target: { value: string } }) => setF((o) => ({ ...o, [k]: e.target.value }));
  const patch = (p: Partial<QrDesign>) => setDesign((d) => ({ ...d, ...p }));
  const fileBase = (kind === 'wifi' ? `wifi-${f.ssid ?? ''}` : kind === 'upi' ? `upi-${f.vpa ?? ''}` : kind === 'vcard' ? `contact-${f.first ?? ''}` : 'qr-code').replace(/[^\w.-]+/g, '_').slice(0, 60);

  const savePng = async (px: number) => {
    if (!result) return;
    try {
      const blob = await svgToPng(result.svg, result.width, result.height, px);
      const p = await saveBytes(`${fileBase}-${px}.png`, new Uint8Array(await blob.arrayBuffer()), [{ name: 'PNG', extensions: ['png'] }]);
      if (p) toast.ok(`PNG saved (${px}px)`, { label: 'Show', run: () => void revealPath(p) });
    } catch (e) {
      toast.error(errMsg(e));
    }
  };
  const saveSvg = async () => {
    if (!result) return;
    const p = await saveBytes(`${fileBase}.svg`, result.svg, [{ name: 'SVG', extensions: ['svg'] }]);
    if (p) toast.ok('SVG saved', { label: 'Show', run: () => void revealPath(p) });
  };
  const copyPng = async () => {
    if (!result) return;
    try {
      await writeImageBlob(await svgToPng(result.svg, result.width, result.height, 1024));
      setCopied(true);
      setTimeout(() => setCopied(false), 1400);
    } catch (e) {
      toast.error(`Copy failed: ${errMsg(e)}`);
    }
  };
  const pasteLogo = async () => {
    try {
      setLogo(await fileToLogo(await readClipboardImage()));
    } catch {
      toast.error('No image on the clipboard');
    }
  };

  const preview = (
    <div className="card flex flex-col gap-3 p-3 md:p-4" data-testid="qr-preview">
      <div className={cx('relative flex aspect-square items-center justify-center overflow-hidden rounded-xl p-3', design.transparent ? 'checker' : 'bg-panel-2')}>
        {result ? (
          <div
            key={result.svg.length}
            className="animate-fade-in flex h-full w-full items-center justify-center [&>svg]:h-auto [&>svg]:max-h-full [&>svg]:w-auto [&>svg]:max-w-full"
            dangerouslySetInnerHTML={{ __html: result.svg }}
          />
        ) : (
          <span className="px-6 text-center text-[12.5px] text-subtle">{rendered.error ?? 'Fill in the details to generate your code'}</span>
        )}
      </div>
      {/* Scanability */}
      <div
        data-testid="qr-scanability"
        data-level={scan.level}
        className={cx(
          'flex items-start gap-2.5 rounded-lg border px-3 py-2 text-[12px]',
          scan.level === 'good' ? 'border-ok/25 bg-ok/[0.07]' : scan.level === 'fair' ? 'border-warn/30 bg-warn/[0.08]' : 'border-err/30 bg-err/[0.08]',
        )}
      >
        {scan.level === 'good' ? <ShieldCheck className="mt-0.5 size-4 shrink-0 text-ok" /> : <AlertTriangle className={cx('mt-0.5 size-4 shrink-0', scan.level === 'fair' ? 'text-warn' : 'text-err')} />}
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 font-medium">
            <span className={scan.level === 'good' ? 'text-ok' : scan.level === 'fair' ? 'text-warn' : 'text-err'}>{scan.level === 'good' ? 'Great contrast' : scan.level === 'fair' ? 'Fair contrast' : 'Low contrast'}</span>
            <span className="font-mono text-[11px] text-subtle">{scan.ratio.toFixed(1)}:1</span>
          </div>
          <div className="text-subtle">{scan.message}</div>
        </div>
      </div>
      <div className="flex items-center gap-2 px-0.5 text-[11.5px]" data-testid="qr-verify" data-state={verify}>
        {verify === 'checking' && <Loader2 className="size-3.5 animate-spin text-subtle" />}
        {verify === 'ok' && <CheckCircle2 className="size-3.5 text-ok" />}
        {verify === 'fail' && <XCircle className="size-3.5 text-warn" />}
        <span className={cx('flex-1', verify === 'ok' ? 'text-ok' : verify === 'fail' ? 'text-warn' : 'text-subtle')}>
          {verify === 'ok' ? 'Verified: decodes correctly on this device' : verify === 'fail' ? "Our decoder couldn't read it. Test with your phone before printing." : verify === 'checking' ? 'Verifying scan…' : ' '}
        </span>
        {result && <span className="font-mono text-subtle">v{result.version} · ECC {logo ? 'H' : ecc}</span>}
      </div>
      <div className="grid grid-cols-2 gap-2">
        <Button variant="primary" className="col-span-2" size="lg" disabled={!result} icon={copied ? <Check className="size-4" /> : <Copy className="size-4" />} onClick={() => void copyPng()}>
          {copied ? 'Copied ✓' : 'Copy PNG to Clipboard'}
        </Button>
        <Button disabled={!result} icon={<FileImage className="size-3.5" />} onClick={() => void savePng(1024)}>
          PNG 1024
        </Button>
        <Button disabled={!result} icon={<FileImage className="size-3.5" />} onClick={() => void savePng(2048)}>
          PNG 2048
        </Button>
        <Button className="col-span-2" disabled={!result} icon={<FileCode2 className="size-3.5" />} onClick={() => void saveSvg()}>
          Download SVG (vector)
        </Button>
        <ShareButton className="col-span-2" disabled={!result} label="Share PNG" file={async () => (result ? { name: `${fileBase}.png`, data: await svgToPng(result.svg, result.width, result.height, 1024), type: 'image/png' } : null)} />
      </div>
    </div>
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto md:flex-row md:overflow-hidden">
      {/* Mobile: the live preview leads the single column. */}
      <div className="px-4 pt-4 md:hidden">{preview}</div>
      <div className="flex min-w-0 flex-1 flex-col gap-4 p-4 md:overflow-y-auto md:p-6">
        <Card title="Content">
          <Segmented scroll value={kind} onChange={setKind} options={KINDS} />
          {kind === 'url' && (
            <Field label="Link">
              <input className="input" value={f.url ?? ''} onChange={set('url')} placeholder="https://your-portfolio.dev" inputMode="url" />
            </Field>
          )}
          {kind === 'text' && (
            <Field label="Text" hint={`${(f.text ?? '').length} chars`}>
              <textarea className="textarea h-28" value={f.text ?? ''} onChange={set('text')} placeholder="Any text, a phone number, a note…" />
            </Field>
          )}
          {kind === 'wifi' && (
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Network name (SSID)">
                <input className="input" value={f.ssid ?? ''} onChange={set('ssid')} placeholder="Home-WiFi" />
              </Field>
              <Field label="Security">
                <Segmented full size="sm" value={(f.security || 'WPA') as 'WPA'} onChange={(v) => setF((o) => ({ ...o, security: v }))} options={[{ value: 'WPA', label: 'WPA/2/3' }, { value: 'WEP', label: 'WEP' }, { value: 'nopass', label: 'Open' }]} />
              </Field>
              {f.security !== 'nopass' && (
                <Field label="Password">
                  <div className="relative">
                    <input className="input pr-9" type={showPw ? 'text' : 'password'} value={f.password ?? ''} onChange={set('password')} autoComplete="off" />
                    <button type="button" className="touch-exempt absolute top-1/2 right-2 -translate-y-1/2 p-1 text-subtle hover:text-fg" onClick={() => setShowPw((s) => !s)} aria-label={showPw ? 'Hide password' : 'Show password'}>
                      {showPw ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                    </button>
                  </div>
                </Field>
              )}
              <div className="flex items-end pb-1">
                <Switch checked={f.hidden === '1'} onChange={(v) => setF((o) => ({ ...o, hidden: v ? '1' : '' }))} label="Hidden network" />
              </div>
              <p className="text-[11.5px] text-subtle sm:col-span-2">Phones join automatically when they scan it (Android and iOS camera apps).</p>
            </div>
          )}
          {kind === 'vcard' && (
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="First name">
                <input className="input" value={f.first ?? ''} onChange={set('first')} autoComplete="given-name" />
              </Field>
              <Field label="Last name">
                <input className="input" value={f.last ?? ''} onChange={set('last')} autoComplete="family-name" />
              </Field>
              <Field label="Phone">
                <input className="input" value={f.phone ?? ''} onChange={set('phone')} inputMode="tel" placeholder="+91 98765 43210" />
              </Field>
              <Field label="Email">
                <input className="input" value={f.email ?? ''} onChange={set('email')} inputMode="email" />
              </Field>
              <Field label="Organization">
                <input className="input" value={f.org ?? ''} onChange={set('org')} />
              </Field>
              <Field label="Title">
                <input className="input" value={f.title ?? ''} onChange={set('title')} />
              </Field>
              <Field label="Website" className="sm:col-span-2">
                <input className="input" value={f.site ?? ''} onChange={set('site')} inputMode="url" />
              </Field>
            </div>
          )}
          {kind === 'upi' && (
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="UPI ID (VPA)">
                <input className="input" value={f.vpa ?? ''} onChange={set('vpa')} placeholder="name@bank" />
              </Field>
              <Field label="Payee name">
                <input className="input" value={f.payee ?? ''} onChange={set('payee')} />
              </Field>
              <Field label="Amount (₹)" hint="Blank = payer chooses">
                <input className="input" inputMode="decimal" value={f.amount ?? ''} onChange={(e) => setF((o) => ({ ...o, amount: e.target.value.replace(/[^\d.]/g, '') }))} placeholder="0.00" />
              </Field>
              <Field label="Note">
                <input className="input" value={f.note ?? ''} onChange={set('note')} maxLength={50} />
              </Field>
              {f.vpa && !/^[\w.-]{2,}@[a-z][\w]{1,}$/i.test(f.vpa.trim()) && <div className="text-[11.5px] text-warn sm:col-span-2">That doesn't look like a UPI ID (format: name@bank).</div>}
            </div>
          )}
          {payload && (
            <div className="flex items-center gap-2">
              <code className="selectable min-w-0 flex-1 truncate rounded-lg border border-line bg-panel-2 px-2.5 py-1.5 font-mono text-[11.5px] text-muted">{payload.replace(/\n/g, ' ⏎ ')}</code>
              <CopyButton text={payload} />
            </div>
          )}
        </Card>

        <Card title="Style">
          <div className="flex flex-col gap-1.5">
            <span className="label">Presets</span>
            <div className="no-scrollbar -mx-1 flex gap-2 overflow-x-auto px-1 pb-1">
              {PRESETS.map((p) => {
                const d = { ...DEFAULT_DESIGN, ...p.design };
                return (
                  <button
                    key={p.id}
                    type="button"
                    data-testid={`qr-preset-${p.id}`}
                    onClick={() => patch(p.design)}
                    className="group flex w-[104px] shrink-0 flex-col items-center gap-1.5 rounded-xl border border-line bg-panel-2 p-2 text-[11px] text-muted transition-colors hover:border-line-strong hover:text-fg"
                  >
                    <span
                      className="flex size-11 items-center justify-center rounded-lg border border-line"
                      style={{ background: d.bg }}
                    >
                      <span className="size-6 rounded-md" style={{ background: d.gradient === 'none' ? d.fg : `linear-gradient(135deg, ${d.fg}, ${d.fg2})` }} />
                    </span>
                    <span className="w-full truncate text-center">{p.name}</span>
                  </button>
                );
              })}
            </div>
          </div>
          <Field label="Dots">
            <Segmented scroll size="sm" value={design.dots} onChange={(v) => patch({ dots: v })} options={DOTS} />
          </Field>
          <Field label="Corner eyes">
            <Segmented size="sm" value={design.eyes} onChange={(v) => patch({ eyes: v })} options={EYES} />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <ColorField label={design.gradient === 'none' ? 'Foreground' : 'Gradient start'} value={design.fg} onChange={(v) => patch({ fg: v })} />
            <ColorField label="Background" value={design.bg} onChange={(v) => patch({ bg: v })} disabled={design.transparent} />
          </div>
          <Field label="Fill">
            <Segmented<Gradient>
              size="sm"
              value={design.gradient}
              onChange={(v) => patch({ gradient: v })}
              options={[
                { value: 'none', label: 'Solid' },
                { value: 'linear', label: 'Linear' },
                { value: 'radial', label: 'Radial' },
              ]}
            />
          </Field>
          {design.gradient !== 'none' && (
            <div className="animate-reveal grid grid-cols-2 items-end gap-3">
              <ColorField label="Gradient end" value={design.fg2} onChange={(v) => patch({ fg2: v })} />
              {design.gradient === 'linear' && <Slider label="Angle" min={0} max={360} step={15} value={design.angle} onChange={(v) => patch({ angle: v })} format={(v) => `${v}°`} />}
            </div>
          )}
          <div className="grid grid-cols-2 items-end gap-3">
            <ColorField label="Eye color" value={design.eyeColor || design.fg} onChange={(v) => patch({ eyeColor: v })} onReset={design.eyeColor ? () => patch({ eyeColor: '' }) : undefined} />
            <div className="pb-1.5">
              <Switch checked={design.transparent} onChange={(v) => patch({ transparent: v })} label="Transparent" />
            </div>
          </div>
        </Card>

        <Card title="Center logo" right={logo && <Button size="sm" variant="ghost" icon={<Trash2 className="size-3.5" />} onClick={() => setLogo(null)}>Remove</Button>}>
          {!logo ? (
            <div className="flex flex-col gap-2 sm:flex-row">
              <button
                type="button"
                onClick={() => logoInput.current?.click()}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  const file = Array.from(e.dataTransfer.files).find((x) => x.type.startsWith('image/') || /\.svg$/i.test(x.name));
                  if (file) void fileToLogo(file).then(setLogo);
                }}
                className="flex min-h-20 flex-1 items-center justify-center gap-2 rounded-xl border border-dashed border-line-strong bg-panel-2/60 px-4 text-[12.5px] text-muted hover:border-accent/50 hover:text-fg"
              >
                <ImagePlus className="size-4" /> Drop PNG / SVG / JPG or browse
              </button>
              <Button className="sm:h-auto" icon={<ClipboardPaste className="size-3.5" />} onClick={() => void pasteLogo()}>
                Paste logo
              </Button>
            </div>
          ) : (
            <div className="flex flex-col gap-3">
              <div className="flex items-center gap-3">
                <img src={logo.href} alt="" className="size-12 rounded-lg border border-line bg-white object-contain p-1" />
                <p className="text-[11.5px] text-subtle">Error correction is locked to H (30%) so the code still scans with the logo in place.</p>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <Slider label="Logo size" min={12} max={30} value={Math.round(logo.scale * 100)} onChange={(v) => setLogo({ ...logo, scale: v / 100 })} format={(v) => `${v}%`} />
                <Slider label="Corner radius" min={0} max={50} value={logo.radius} onChange={(v) => setLogo({ ...logo, radius: v })} format={(v) => `${v}%`} />
              </div>
              <Field label="Safe zone">
                <Segmented<LogoPlate>
                  size="sm"
                  value={logo.plate}
                  onChange={(v) => setLogo({ ...logo, plate: v })}
                  options={[
                    { value: 'white', label: 'White' },
                    { value: 'tinted', label: 'Tinted' },
                    { value: 'none', label: 'Clear' },
                  ]}
                />
              </Field>
            </div>
          )}
          <input
            ref={logoInput}
            type="file"
            hidden
            accept="image/png,image/jpeg,image/webp,image/svg+xml,.svg"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void fileToLogo(file).then(setLogo);
              e.target.value = '';
            }}
          />
        </Card>

        <Card title="Frame & label">
          <Segmented size="sm" value={design.frame} onChange={(v) => patch({ frame: v })} options={FRAMES} />
          {design.frame !== 'none' && (
            <div className="animate-reveal flex flex-col gap-3">
              <div className="grid grid-cols-[1fr_auto] items-end gap-3">
                <Field label="Label">
                  <input className="input" maxLength={32} value={design.label} onChange={(e) => patch({ label: e.target.value })} />
                </Field>
                <ColorField label="Frame" value={design.frameColor} onChange={(v) => patch({ frameColor: v })} compact />
              </div>
              <div className="flex flex-wrap gap-1.5">
                {LABELS.map((l) => (
                  <button key={l} type="button" onClick={() => patch({ label: l })} className="touch-exempt h-7 rounded-full border border-line px-2.5 text-[11px] font-medium text-muted hover:text-fg">
                    {l}
                  </button>
                ))}
              </div>
            </div>
          )}
          {!logo && (
            <Field label="Error correction" hint={{ L: '7%', M: '15%', Q: '25%', H: '30%' }[ecc] + ' recoverable'}>
              <Segmented size="sm" value={ecc} onChange={setEcc} options={(['L', 'M', 'Q', 'H'] as Ecc[]).map((v) => ({ value: v, label: v }))} />
            </Field>
          )}
        </Card>
      </div>
      <aside className="hidden w-[360px] shrink-0 flex-col gap-4 overflow-y-auto border-l border-line bg-sunken p-5 md:flex lg:w-[400px]">{preview}</aside>
    </div>
  );
}

function Card({ title, children, right }: { title: string; children: ReactNode; right?: ReactNode }) {
  return (
    <section className="card flex flex-col gap-4 p-4">
      <div className="flex items-center justify-between">
        <h3 className="text-[13px] font-semibold">{title}</h3>
        {right}
      </div>
      {children}
    </section>
  );
}

function ColorField({ label, value, onChange, disabled, onReset, compact }: { label: string; value: string; onChange: (v: string) => void; disabled?: boolean; onReset?: () => void; compact?: boolean }) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  return (
    <Field label={label} hint={onReset ? <button type="button" className="touch-exempt text-accent" onClick={onReset}>Reset</button> : undefined}>
      <div className={cx('flex h-8 items-center gap-2 rounded-lg border border-line bg-panel-2 pr-2 pl-1 max-md:h-11', disabled && 'opacity-40', compact && 'w-[120px]')}>
        <input type="color" className="swatch size-6 shrink-0" value={/^#[0-9a-f]{6}$/i.test(value) ? value : '#000000'} disabled={disabled} onChange={(e) => onChange(e.target.value)} aria-label={label} />
        <input
          className="min-w-0 flex-1 bg-transparent font-mono text-[12px] outline-none max-md:text-[16px]"
          value={text}
          disabled={disabled}
          spellCheck={false}
          onChange={(e) => {
            setText(e.target.value);
            if (/^#[0-9a-f]{6}$/i.test(e.target.value)) onChange(e.target.value.toLowerCase());
          }}
        />
      </div>
    </Field>
  );
}
