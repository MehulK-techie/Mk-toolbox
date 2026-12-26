import { useEffect, useMemo, useRef, useState } from 'react';
import { CheckCircle2, FolderDown, ImageDown, Loader2, Play, ShieldCheck, Trash2, X } from 'lucide-react';
import { HeaderAction, Badge, Button, cx, Dropzone, Field, Segmented, Slider, StatRow, Switch, useToast } from '../../components/ui';
import { cancelTask, isCancelled, runTask } from '../../lib/activity';
import { useIntent } from '../../lib/nav';
import { errMsg, formatBytes, savings } from '../../lib/format';
import { encodeImage, EXT, targetSize, type EncodedImage, type EncodeSettings, type OutFormat, type ResizeMode } from '../../lib/imageCodec';
import { isImage } from '../../lib/pdf';
import { pickFolder, revealPath, safeFileName, stripExt, writeFilesToFolder } from '../../lib/tauri';
import { useInbox } from '../../lib/inbox';

interface Item {
  id: string;
  file: File;
  url: string;
  w: number;
  h: number;
  status: 'queued' | 'working' | 'done' | 'error';
  out?: EncodedImage & { url: string; key: string };
  error?: string;
}

const DEFAULT_Q: Record<OutFormat, number> = { webp: 80, avif: 55, jpeg: 82, png: 100, ico: 100 };

/** Plain-language starting points; the detailed controls stay below them. */
const PRESETS: { id: string; title: string; sub: string; s: Pick<EncodeSettings, 'format' | 'quality' | 'resize' | 'maxWidth'> }[] = [
  { id: 'social', title: 'WhatsApp / Social Ready', sub: 'JPG, 1600 px wide, small', s: { format: 'jpeg', quality: 80, resize: 'width', maxWidth: 1600 } },
  { id: 'hq', title: 'High Quality', sub: 'JPG at full size, barely compressed', s: { format: 'jpeg', quality: 94, resize: 'none', maxWidth: 1920 } },
  { id: 'privacy', title: 'Strip Location Data', sub: 'Same photo, GPS and camera info removed', s: { format: 'jpeg', quality: 97, resize: 'none', maxWidth: 1920 } },
];

export default function ImageOptimizer() {
  const toast = useToast();
  const intent = useIntent('image');
  const [items, setItems] = useState<Item[]>([]);
  const [format, setFormat] = useState<OutFormat>('webp');
  const [quality, setQuality] = useState(DEFAULT_Q.webp);
  const [lossless, setLossless] = useState(false);
  const [resize, setResize] = useState<ResizeMode>('none');
  const [maxWidth, setMaxWidth] = useState(1920);
  const [percent, setPercent] = useState(50);
  const [running, setRunning] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const taskId = useRef('');

  useEffect(() => {
    const f = intent?.data.format;
    if (f === 'webp' || f === 'avif' || f === 'jpeg' || f === 'png' || f === 'ico') {
      setFormat(f);
      setQuality(DEFAULT_Q[f]);
    }
  }, [intent?.seq, intent?.data.format]);

  const settings: EncodeSettings = { format, quality, lossless, resize, maxWidth, percent };
  const key = JSON.stringify(settings);

  useInbox('image:optimize', (f) => void add(f));
  const add = async (files: File[]) => {
    const next: Item[] = [];
    for (const f of files.filter(isImage)) {
      try {
        const bmp = await createImageBitmap(f);
        next.push({ id: crypto.randomUUID(), file: f, url: URL.createObjectURL(f), w: bmp.width, h: bmp.height, status: 'queued' });
        bmp.close();
      } catch {
        toast.error(`Can’t decode ${f.name}`);
      }
    }
    setItems((it) => [...it, ...next]);
    if (!selected && next[0]) setSelected(next[0].id);
  };

  const run = async () => {
    setRunning(true);
    const todo = items.filter((i) => i.out?.key !== key);
    let idx = 0;
    let finished = 0;
    let failed = 0;
    try {
      await runTask(
        { title: `Convert ${todo.length} image${todo.length === 1 ? '' : 's'}`, module: 'image', tool: 'optimize' },
        async ({ id, signal, tick }) => {
          taskId.current = id;
          const workerLoop = async () => {
            while (idx < todo.length && !signal.aborted) {
              const it = todo[idx++];
              setItems((arr) => arr.map((x) => (x.id === it.id ? { ...x, status: 'working', error: undefined } : x)));
              try {
                const out = await encodeImage(it.file, settings);
                const url = URL.createObjectURL(new Blob([out.bytes as Uint8Array<ArrayBuffer>], { type: out.mime }));
                setItems((arr) =>
                  arr.map((x) => {
                    if (x.id !== it.id) return x;
                    if (x.out) URL.revokeObjectURL(x.out.url);
                    return { ...x, status: 'done', out: { ...out, url, key } };
                  }),
                );
              } catch (e) {
                setItems((arr) => arr.map((x) => (x.id === it.id ? { ...x, status: 'error', error: errMsg(e) } : x)));
                failed++;
              }
              finished++;
              tick(finished / todo.length, `${finished} of ${todo.length}`);
            }
          };
          // AVIF/WebP encoders are single-threaded WASM in one worker; 2 lanes keep decode/encode overlapped.
          await Promise.all([workerLoop(), workerLoop()]);
          return { message: failed ? `${todo.length - failed} converted, ${failed} failed. Ready to save` : `${todo.length} ready to save` };
        },
        (r) => r,
      );
    } catch (e) {
      if (!isCancelled(e)) toast.error(errMsg(e));
    } finally {
      setItems((arr) => arr.map((x) => (x.status === 'working' ? { ...x, status: 'queued' } : x)));
      setRunning(false);
    }
  };

  const saveAll = async () => {
    const done = items.filter((i) => i.out);
    if (!done.length) return;
    const folder = await pickFolder('Save optimized images to…');
    if (!folder) return;
    const used = new Set<string>();
    const files = done.map((i) => {
      let name = `${safeFileName(stripExt(i.file.name))}.${EXT[format]}`;
      for (let n = 2; used.has(name.toLowerCase()); n++) name = `${safeFileName(stripExt(i.file.name))}-${n}.${EXT[format]}`;
      used.add(name.toLowerCase());
      return { name, data: i.out!.bytes };
    });
    try {
      await writeFilesToFolder(folder, files);
      toast.ok(`Saved ${files.length} image(s)`, { label: 'Open folder', run: () => void revealPath(folder) });
    } catch (e) {
      toast.error(errMsg(e));
    }
  };

  const totals = useMemo(() => {
    const done = items.filter((i) => i.out);
    const before = done.reduce((s, i) => s + i.file.size, 0);
    const after = done.reduce((s, i) => s + i.out!.bytes.length, 0);
    return { before, after, count: done.length };
  }, [items]);

  const sel = items.find((i) => i.id === selected) ?? null;
  const stale = items.some((i) => i.out && i.out.key !== key);

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto md:flex-row md:overflow-hidden">
      <div className={items.length ? 'flex min-w-0 flex-1 flex-col p-4 md:overflow-y-auto md:p-6' : 'flex min-w-0 flex-1 flex-col md:overflow-y-auto'}>
        <div className={items.length ? 'flex flex-col gap-4' : 'm-auto flex w-full max-w-2xl flex-col gap-4 p-4 md:p-6'}>
          <Dropzone
            compact={items.length > 0}
            accept="image/png,image/jpeg,image/webp,image/avif,image/gif,image/bmp,.png,.jpg,.jpeg,.webp,.avif"
            onFiles={(f) => void add(f)}
            title={items.length ? 'Add more images' : 'Drop PNG, JPG or WebP images'}
            subtitle="Add one photo or a whole batch"
            icon={<ImageDown className="size-4" />}
          />

          {items.length > 0 && (
            <>
              <StatRow
                items={[
                  { label: 'Images', value: `${totals.count}/${items.length}` },
                  { label: 'Before', value: formatBytes(totals.before) },
                  { label: 'After', value: totals.count ? formatBytes(totals.after) : '—', tone: 'accent' },
                  { label: 'Saved', value: totals.count ? savings(totals.before, totals.after) : '—', tone: totals.after <= totals.before ? 'ok' : 'err' },
                ]}
              />
              {sel && <Compare item={sel} />}
              <div className="overflow-hidden rounded-xl border border-line">
                {items.map((i) => {
                  const [tw, th] = i.out ? [i.out.width, i.out.height] : targetSize(i.w, i.h, settings);
                  return (
                    <div
                      key={i.id}
                      onClick={() => setSelected(i.id)}
                      className={cx('flex items-center gap-3 border-b border-line px-3 py-2 last:border-b-0', selected === i.id ? 'bg-ink/[0.05]' : 'bg-card hover:bg-raised')}
                    >
                      <div className="checker size-10 shrink-0 overflow-hidden rounded-md">
                        <img src={i.url} alt="" className="h-full w-full object-cover" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-body">{i.file.name}</div>
                        <div className="font-mono text-caption text-subtle">
                          {i.w}×{i.h}
                          {(tw !== i.w || th !== i.h) && ` → ${tw}×${th}`}
                        </div>
                      </div>
                      <div className="hidden w-20 text-right font-mono text-small text-muted sm:block">{formatBytes(i.file.size)}</div>
                      <div className="w-16 text-right font-mono text-small text-fg sm:w-20">{i.out ? formatBytes(i.out.bytes.length) : '—'}</div>
                      <div className="w-14 text-right sm:w-20">
                        {i.status === 'working' && <Loader2 className="ml-auto size-3.5 animate-spin text-accent" />}
                        {i.status === 'error' && (
                          <Badge tone="err" className="max-w-20 truncate">
                            <span title={i.error}>error</span>
                          </Badge>
                        )}
                        {i.out && i.status === 'done' && (
                          <span className={cx('font-mono text-small', i.out.bytes.length <= i.file.size ? 'text-ok' : 'text-err')}>{savings(i.file.size, i.out.bytes.length)}</span>
                        )}
                      </div>
                      <button
                        type="button"
                        className="rounded p-1 text-subtle hover:bg-ink/10 hover:text-fg"
                        onClick={(e) => {
                          e.stopPropagation();
                          URL.revokeObjectURL(i.url);
                          if (i.out) URL.revokeObjectURL(i.out.url);
                          setItems((arr) => arr.filter((x) => x.id !== i.id));
                        }}
                      >
                        <X className="size-3.5" />
                      </button>
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </div>
      </div>

      {/* Settings appear once there are images to work on. */}
      <aside hidden={!items.length} className="animate-slide-in w-full shrink-0 border-t border-line bg-sidebar p-4 md:w-[300px] md:overflow-y-auto md:border-t-0 md:border-l md:p-5">
        <div className="flex flex-col gap-5">
          <Field label="Preset">
            <div className="flex flex-col gap-1.5" role="radiogroup">
              {PRESETS.map((p) => {
                const on = format === p.s.format && quality === p.s.quality && resize === p.s.resize && (p.s.resize !== 'width' || maxWidth === p.s.maxWidth) && !lossless;
                return (
                  <button
                    key={p.id}
                    type="button"
                    role="radio"
                    aria-checked={on}
                    data-testid={`img-preset-${p.id}`}
                    onClick={() => {
                      setFormat(p.s.format);
                      setQuality(p.s.quality);
                      setResize(p.s.resize);
                      setMaxWidth(p.s.maxWidth);
                      setLossless(false);
                    }}
                    className={cx(
                      'flex flex-col items-start rounded-lg border px-3 py-2 text-left transition-colors',
                      on ? 'border-accent/60 bg-accent/[0.07]' : 'border-line bg-card hover:border-line-strong',
                    )}
                  >
                    <span className="text-body font-medium">{p.title}</span>
                    <span className="text-caption text-subtle">{p.sub}</span>
                  </button>
                );
              })}
            </div>
          </Field>
          <Field label="Output format">
            <Segmented
              full
              size="sm"
              value={format}
              onChange={(f) => {
                setFormat(f);
                setQuality(DEFAULT_Q[f]);
              }}
              options={[
                { value: 'webp', label: 'WebP' },
                { value: 'avif', label: 'AVIF' },
                { value: 'jpeg', label: 'JPG' },
                { value: 'png', label: 'PNG' },
                { value: 'ico', label: 'ICO' },
              ]}
            />
          </Field>
          {format !== 'png' && format !== 'ico' && !lossless && <Slider label="Quality" min={1} max={100} value={quality} onChange={setQuality} />}
          {(format === 'webp' || format === 'avif') && <Switch checked={lossless} onChange={setLossless} label="Lossless" hint="Larger, pixel-perfect" />}
          {format === 'ico' && <p className="-mt-2 text-small text-subtle">Multi-size icon (16–256 px) for apps and favicons.</p>}
          <Field label="Resize">
            <Segmented
              full
              size="sm"
              value={resize}
              onChange={setResize}
              options={[
                { value: 'none', label: 'Original' },
                { value: 'width', label: 'Max width' },
                { value: 'percent', label: 'Percent' },
              ]}
            />
            {resize === 'width' && (
              <div className="flex items-center gap-2">
                <input type="number" min={16} className="input font-mono" value={maxWidth} onChange={(e) => setMaxWidth(Math.max(16, Number(e.target.value) || 16))} />
                <span className="text-small text-subtle">px</span>
              </div>
            )}
            {resize === 'percent' && <Slider min={5} max={100} value={percent} onChange={setPercent} format={(v) => `${v}%`} label="Scale" />}
          </Field>
          <div className="flex items-start gap-2 rounded-lg border border-ok/20 bg-ok/[0.05] px-3 py-2.5 text-small text-muted">
            <ShieldCheck className="mt-0.5 size-3.5 shrink-0 text-ok" />
            <span>EXIF, GPS and camera metadata are always stripped; orientation is baked into the pixels.</span>
          </div>
          <HeaderAction inline>
            {running ? (
              <Button variant="danger" onClick={() => cancelTask(taskId.current)}>
                Cancel
              </Button>
            ) : (
              <Button variant="primary" icon={<Play className="size-4" />} disabled={!items.length || (!stale && items.every((i) => i.out?.key === key))} onClick={() => void run()}>
                {stale ? 'Convert again' : `Convert ${items.length || ''}`}
              </Button>
            )}
          </HeaderAction>
          <Button size="lg" icon={<FolderDown className="size-4" />} disabled={!totals.count || running} onClick={() => void saveAll()}>
            Save all to folder
          </Button>
          {items.length > 0 && (
            <Button
              variant="ghost"
              icon={<Trash2 className="size-3.5" />}
              onClick={() => {
                items.forEach((i) => {
                  URL.revokeObjectURL(i.url);
                  if (i.out) URL.revokeObjectURL(i.out.url);
                });
                setItems([]);
                setSelected(null);
              }}
            >
              Clear list
            </Button>
          )}
        </div>
      </aside>
    </div>
  );
}

/** Before/after slider. */
function Compare({ item }: { item: Item }) {
  const [pos, setPos] = useState(50);
  const ref = useRef<HTMLDivElement>(null);
  const move = (clientX: number) => {
    const r = ref.current!.getBoundingClientRect();
    setPos(Math.max(0, Math.min(100, ((clientX - r.left) / r.width) * 100)));
  };
  return (
    <div className="flex flex-col gap-2">
      <div
        ref={ref}
        className="checker relative h-[240px] cursor-ew-resize touch-none md:h-[340px] overflow-hidden rounded-xl border border-line select-none"
        onPointerDown={(e) => {
          (e.target as HTMLElement).setPointerCapture(e.pointerId);
          move(e.clientX);
        }}
        onPointerMove={(e) => e.buttons === 1 && move(e.clientX)}
      >
        <img src={item.url} alt="Original" className="absolute inset-0 h-full w-full object-contain" draggable={false} />
        {item.out && <img src={item.out.url} alt="Optimized" className="absolute inset-0 h-full w-full object-contain" style={{ clipPath: `inset(0 0 0 ${pos}%)` }} draggable={false} />}
        {item.out && (
          <>
            <div className="pointer-events-none absolute inset-y-0 w-px bg-white/80 shadow-[0_0_8px_rgb(0_0_0/0.8)]" style={{ left: `${pos}%` }} />
            <span className="absolute top-2 left-2 rounded-md bg-black/70 px-2 py-0.5 font-mono text-caption text-white">Original · {formatBytes(item.file.size)}</span>
            <span className="absolute top-2 right-2 flex items-center gap-1 rounded-md bg-black/70 px-2 py-0.5 font-mono text-caption text-white">
              <CheckCircle2 className="size-3 text-ok" /> {item.out.mime.split('/')[1].toUpperCase()} · {formatBytes(item.out.bytes.length)}
            </span>
          </>
        )}
      </div>
    </div>
  );
}
