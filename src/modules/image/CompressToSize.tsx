import { useEffect, useRef, useState } from 'react';
import { Check, ClipboardPaste, Copy, Download, Gauge, Loader2, Minimize2, Trash2 } from 'lucide-react';
import { HeaderAction, Badge, Button, cx, Dropzone, Field, Segmented, Slider, useToast } from '../../components/ui';
import { useInbox } from '../../lib/inbox';
import { useIntent, useNav } from '../../lib/nav';
import { readClipboardImage } from '../../lib/clipboardImage';
import { writeImageBlob } from '../../lib/clipboard';
import { compressToTarget, type TargetFormat, type TargetResult } from '../../lib/targetSize';
import { errMsg, formatBytes } from '../../lib/format';
import { revealPath, safeFileName, saveBytes, stripExt } from '../../lib/tauri';
import { ShareButton } from '../../components/Share';
import { isImage } from '../../lib/pdf';
import { shortcut } from '../../lib/platform';

const PRESETS = [20, 50, 100, 200, 500];
const DIMS: { value: string; label: string }[] = [
  { value: '0', label: 'Keep' },
  { value: '1920', label: '1920px' },
  { value: '1280', label: '1280px' },
  { value: '800', label: '800px' },
];

interface Source {
  file: File;
  url: string;
  w: number;
  h: number;
}

export default function CompressToSize() {
  const toast = useToast();
  const nav = useNav();
  const intent = useIntent('image', 'compress');
  const [src, setSrc] = useState<Source | null>(null);
  const [kb, setKb] = useState(() => Number(localStorage.getItem('mk.img.kb')) || 100);
  const [kbText, setKbText] = useState(String(kb));
  const [format, setFormat] = useState<TargetFormat>('jpeg');
  const [maxDim, setMaxDim] = useState('0');
  const [result, setResult] = useState<(TargetResult & { url: string }) | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const job = useRef<{ cancelled: boolean }>({ cancelled: false });

  useEffect(() => localStorage.setItem('mk.img.kb', String(kb)), [kb]);
  useEffect(() => {
    const k = Number(intent?.data.kb);
    if (k > 0) {
      setKb(k);
      setKbText(String(k));
    }
  }, [intent?.seq, intent?.data.kb]);

  const load = async (file: File) => {
    if (!isImage(file)) return toast.error('That is not an image');
    try {
      const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
      setSrc((old) => {
        if (old) URL.revokeObjectURL(old.url);
        return { file, url: URL.createObjectURL(file), w: bmp.width, h: bmp.height };
      });
      bmp.close();
    } catch {
      toast.error(`Can't decode ${file.name}`);
    }
  };
  useInbox('image:compress', (files) => void load(files[0]));

  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      if (nav.module !== 'image' || nav.tools.image !== 'compress') return;
      if ((e.target as HTMLElement).closest('input, textarea')) return;
      const file = Array.from(e.clipboardData?.files ?? []).find((f) => f.type.startsWith('image/'));
      if (file) {
        e.preventDefault();
        void load(new File([file], `pasted-${Date.now()}.png`, { type: file.type }));
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  });

  // Live: recompress whenever the target, format or size limit changes.
  useEffect(() => {
    if (!src) return;
    const target = kb * 1024;
    job.current.cancelled = true;
    const mine = { cancelled: false };
    job.current = mine;
    setError(null);
    const t = window.setTimeout(async () => {
      setBusy('Compressing…');
      try {
        const r = await compressToTarget(src.file, target, { format, maxDim: Number(maxDim) || undefined, signal: mine, onStep: (m) => !mine.cancelled && setBusy(m) });
        if (mine.cancelled) return;
        const url = URL.createObjectURL(new Blob([r.bytes as Uint8Array<ArrayBuffer>], { type: r.mime }));
        setResult((old) => {
          if (old) URL.revokeObjectURL(old.url);
          return { ...r, url };
        });
      } catch (e) {
        if (!mine.cancelled) {
          setError(errMsg(e));
          setResult(null);
        }
      } finally {
        if (!mine.cancelled) setBusy(null);
      }
    }, 280);
    return () => {
      window.clearTimeout(t);
      mine.cancelled = true;
    };
  }, [src, kb, format, maxDim]);

  const ext = format === 'jpeg' ? 'jpg' : 'webp';
  const outName = src ? `${safeFileName(stripExt(src.file.name))}-${kb}kb.${ext}` : `image.${ext}`;
  const save = async () => {
    if (!result) return;
    const p = await saveBytes(outName, result.bytes, [{ name: ext.toUpperCase(), extensions: [ext] }]);
    if (p) toast.ok(`Saved ${formatBytes(result.bytes.length)}`, { label: 'Show', run: () => void revealPath(p) });
  };
  const copy = async () => {
    if (!result || !src) return;
    try {
      // Clipboards carry PNG: copy the compressed pixels (re-encoded losslessly).
      const bmp = await createImageBitmap(new Blob([result.bytes as Uint8Array<ArrayBuffer>], { type: result.mime }));
      const c = document.createElement('canvas');
      c.width = bmp.width;
      c.height = bmp.height;
      c.getContext('2d')!.drawImage(bmp, 0, 0);
      bmp.close();
      await writeImageBlob(await new Promise<Blob>((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('encode'))), 'image/png')));
      setCopied(true);
      setTimeout(() => setCopied(false), 1400);
    } catch (e) {
      toast.error(`Copy failed: ${errMsg(e)}`);
    }
  };

  const saved = src && result ? Math.round((1 - result.bytes.length / src.file.size) * 100) : 0;
  const fits = !!result && result.bytes.length <= kb * 1024;

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto md:flex-row md:overflow-hidden">
      <div className="flex min-w-0 flex-1 flex-col gap-4 p-4 md:overflow-y-auto md:p-6">
        {!src ? (
          <div className="mx-auto flex w-full max-w-2xl flex-col gap-3 md:mt-6">
            <Dropzone accept="image/*" multiple={false} onFiles={(f) => void load(f[0])} title="Drop a photo, signature or scan" subtitle={`or press ${shortcut('V')} to paste`} icon={<Minimize2 className="size-4" />} />
            <Button
              className="self-center"
              icon={<ClipboardPaste className="size-3.5" />}
              onClick={async () => {
                try {
                  await load(new File([await readClipboardImage()], `clipboard-${Date.now()}.png`, { type: 'image/png' }));
                } catch {
                  toast.error('No image on the clipboard');
                }
              }}
            >
              Paste image
            </Button>
            <p className="text-center text-small text-subtle">Exam, college and job portals often cap uploads at 50, 100 or 200 KB. Pick a limit and get a file that's guaranteed to fit.</p>
          </div>
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <span className="min-w-0 flex-1 truncate text-body text-muted">{src.file.name}</span>
              {result && (
                <span data-testid="saved-pill" className={cx('rounded-md px-2 py-1 text-small font-medium tabular-nums', fits && saved < 0 ? 'bg-warn/15 text-warn' : fits ? 'bg-ok/15 text-ok' : 'bg-err/15 text-err')}>
                  {saved > 0 ? `${saved}% smaller` : saved < 0 ? 'Larger than the original' : 'Same size'}
                </span>
              )}
              <Button size="sm" variant="ghost" icon={<Trash2 className="size-3.5" />} onClick={() => setSrc(null)}>
                Clear
              </Button>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <Pane label="Before" url={src.url} meta={`${src.w}×${src.h}`} size={formatBytes(src.file.size)} />
              <Pane
                label="After"
                url={result?.url}
                busy={busy}
                error={error}
                meta={result ? `${result.width}×${result.height} · q${Math.round(result.quality * 100)}${result.resized ? ' · resized' : ''}` : ''}
                size={result ? formatBytes(result.bytes.length) : '—'}
                tone={fits ? 'ok' : undefined}
              />
            </div>
          </>
        )}
      </div>

      <aside className="w-full shrink-0 border-t border-line bg-sidebar p-4 md:w-[320px] md:overflow-y-auto md:border-t-0 md:border-l md:p-5">
        <div className="flex flex-col gap-5">
          <Field label="Target size" hint="maximum">
            <div className="grid grid-cols-5 gap-1.5">
              {PRESETS.map((p) => (
                <button
                  key={p}
                  type="button"
                  data-testid={`kb-${p}`}
                  onClick={() => {
                    setKb(p);
                    setKbText(String(p));
                  }}
                  className={cx(
                    'h-9 rounded-lg border font-mono text-small font-medium transition-colors max-md:h-11',
                    kb === p ? 'border-accent/60 bg-accent/15 text-fg' : 'border-line bg-raised text-muted hover:text-fg',
                  )}
                >
                  {p}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-2">
              <input
                className="input font-mono"
                inputMode="numeric"
                aria-label="Target size in KB"
                value={kbText}
                onChange={(e) => {
                  const v = e.target.value.replace(/[^\d]/g, '').slice(0, 5);
                  setKbText(v);
                  if (Number(v) >= 5) setKb(Number(v));
                }}
              />
              <span className="text-small text-subtle">KB</span>
            </div>
            <Slider min={10} max={1000} step={5} value={Math.min(1000, kb)} onChange={(v) => { setKb(v); setKbText(String(v)); }} format={(v) => `${v} KB`} label="Fine-tune" />
          </Field>
          <Field label="Format">
            <Segmented full size="sm" value={format} onChange={setFormat} options={[{ value: 'jpeg', label: 'JPG (portals)' }, { value: 'webp', label: 'WebP' }]} />
          </Field>
          <Field label="Max dimensions" hint="longest side">
            <Segmented full size="sm" value={maxDim} onChange={setMaxDim} options={DIMS} />
          </Field>
          <div className="flex flex-col gap-2">
            <HeaderAction inline>
              <Button variant="primary" icon={<Download className="size-4" />} disabled={!result || !!busy} onClick={() => void save()}>
                Save {result ? formatBytes(result.bytes.length) : ''}
              </Button>
            </HeaderAction>
            <Button size="lg" icon={copied ? <Check className="size-4" /> : <Copy className="size-4" />} disabled={!result || !!busy} onClick={() => void copy()}>
              {copied ? 'Copied' : 'Copy to Clipboard'}
            </Button>
            <ShareButton size="lg" disabled={!result || !!busy} file={async () => (result ? { name: outName, data: result.bytes, type: result.mime } : null)} />
          </div>
          <p className="flex items-start gap-2 text-small text-subtle">
            <Gauge className="mt-0.5 size-3.5 shrink-0" /> Quality is searched first; the photo is only scaled down when even low quality can't fit. EXIF and GPS are removed.
          </p>
        </div>
      </aside>
    </div>
  );
}

function Pane({ label, url, meta, size, busy, error, tone }: { label: string; url?: string; meta: string; size: string; busy?: string | null; error?: string | null; tone?: 'ok' }) {
  return (
    <div className="card flex min-w-0 flex-col overflow-hidden">
      <div className="flex items-center gap-2 border-b border-line px-3 py-2">
        <span className="label flex-1">{label}</span>
        {busy && <Loader2 className="size-3.5 animate-spin text-accent" />}
        <Badge tone={tone ?? 'neutral'}>{size}</Badge>
      </div>
      <div className="checker relative flex aspect-[4/3] items-center justify-center">
        {url && <img src={url} alt={label} className={cx('max-h-full max-w-full object-contain transition-opacity', busy && 'opacity-60')} />}
        {error && <span className="absolute inset-x-4 rounded-lg bg-card px-3 py-2 text-center text-small text-err">{error}</span>}
      </div>
      <div className="truncate px-3 py-2 font-mono text-caption text-subtle">{meta || ' '}</div>
    </div>
  );
}
