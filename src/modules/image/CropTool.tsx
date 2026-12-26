import { useEffect, useRef, useState, type PointerEvent as RPointerEvent } from 'react';
import { ClipboardPaste, Crop, Download, Minimize2, RotateCw, Trash2 } from 'lucide-react';
import { HeaderAction, Button, cx, Dropzone, Field, Segmented, useToast } from '../../components/ui';
import { isCancelled, runTask, saved } from '../../lib/activity';
import { useInbox, sendFiles } from '../../lib/inbox';
import { useIntent, useNav } from '../../lib/nav';
import { readClipboardImage } from '../../lib/clipboardImage';
import { encodeCanvas } from '../../lib/imageCodec';
import { errMsg, formatBytes } from '../../lib/format';
import { revealPath, safeFileName, saveBytes, stripExt } from '../../lib/tauri';

interface Aspect {
  id: string;
  label: string;
  /** width / height, or 0 for free */
  ratio: number;
  /** Fixed output size in px (e.g. passport at 300 DPI). */
  out?: [number, number];
  hint?: string;
}

const ASPECTS: Aspect[] = [
  { id: 'free', label: 'Free', ratio: 0 },
  { id: '1:1', label: '1:1', ratio: 1 },
  { id: '4:5', label: '4:5', ratio: 4 / 5 },
  { id: '3:4', label: '3:4', ratio: 3 / 4 },
  { id: '4:3', label: '4:3', ratio: 4 / 3 },
  { id: '16:9', label: '16:9', ratio: 16 / 9 },
  { id: 'passport', label: 'Passport', ratio: 35 / 45, out: [413, 531], hint: '35×45 mm · 300 DPI (India / UK / EU)' },
  { id: 'us', label: '2×2 in', ratio: 1, out: [600, 600], hint: '2×2 inch · 300 DPI (US visa / passport)' },
  { id: 'sign', label: 'Signature', ratio: 3.5 / 1.5, out: [350, 150], hint: '3.5×1.5 cm style strip used by many forms' },
];

type Box = { x: number; y: number; w: number; h: number };
type Drag = { mode: 'move' | 'nw' | 'ne' | 'sw' | 'se'; sx: number; sy: number; box: Box };

interface Img {
  file: File;
  url: string;
  bmp: ImageBitmap;
  w: number;
  h: number;
}

function fitBox(w: number, h: number, ratio: number): Box {
  if (!ratio) return { x: w * 0.05, y: h * 0.05, w: w * 0.9, h: h * 0.9 };
  let bw = w * 0.9;
  let bh = bw / ratio;
  if (bh > h * 0.9) {
    bh = h * 0.9;
    bw = bh * ratio;
  }
  return { x: (w - bw) / 2, y: (h - bh) / 2, w: bw, h: bh };
}

export default function CropTool() {
  const toast = useToast();
  const nav = useNav();
  const intent = useIntent('image', 'crop');
  const [img, setImg] = useState<Img | null>(null);
  const [aspect, setAspect] = useState<Aspect>(ASPECTS[0]);
  const [box, setBox] = useState<Box | null>(null);
  const [format, setFormat] = useState<'jpeg' | 'png' | 'webp'>('jpeg');
  const [busy, setBusy] = useState(false);
  const stage = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);

  useEffect(() => {
    const p = intent?.data.preset;
    const a = ASPECTS.find((x) => x.id === p);
    if (a) setAspect(a);
  }, [intent?.seq, intent?.data.preset]);

  useEffect(() => {
    if (img) setBox(fitBox(img.w, img.h, aspect.ratio));
  }, [img, aspect]);

  const load = async (file: File) => {
    try {
      const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
      setImg((old) => {
        if (old) {
          URL.revokeObjectURL(old.url);
          old.bmp.close();
        }
        return { file, url: URL.createObjectURL(file), bmp, w: bmp.width, h: bmp.height };
      });
    } catch {
      toast.error(`Can't decode ${file.name}`);
    }
  };
  useInbox('image:crop', (f) => void load(f[0]));

  const rotate = async () => {
    if (!img) return;
    const c = document.createElement('canvas');
    c.width = img.h;
    c.height = img.w;
    const g = c.getContext('2d')!;
    g.translate(c.width / 2, c.height / 2);
    g.rotate(Math.PI / 2);
    g.drawImage(img.bmp, -img.w / 2, -img.h / 2);
    const blob = await new Promise<Blob>((res) => c.toBlob((b) => res(b!), 'image/png'));
    await load(new File([blob], img.file.name, { type: 'image/png' }));
  };

  /** Pixels of the source image per CSS pixel of the stage. */
  const scale = () => {
    const el = stage.current?.querySelector('img');
    return el && img ? img.w / el.getBoundingClientRect().width : 1;
  };

  const onDown = (mode: Drag['mode']) => (e: RPointerEvent) => {
    if (!box) return;
    e.stopPropagation();
    e.preventDefault();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    drag.current = { mode, sx: e.clientX, sy: e.clientY, box };
  };
  const onMove = (e: RPointerEvent) => {
    const d = drag.current;
    if (!d || !img) return;
    const k = scale();
    const dx = (e.clientX - d.sx) * k;
    const dy = (e.clientY - d.sy) * k;
    const b = { ...d.box };
    if (d.mode === 'move') {
      b.x = Math.max(0, Math.min(img.w - b.w, b.x + dx));
      b.y = Math.max(0, Math.min(img.h - b.h, b.y + dy));
    } else {
      const left = d.mode === 'nw' || d.mode === 'sw';
      const top = d.mode === 'nw' || d.mode === 'ne';
      let w = Math.max(24, d.box.w + (left ? -dx : dx));
      let h = Math.max(24, d.box.h + (top ? -dy : dy));
      if (aspect.ratio) {
        if (Math.abs(dx) > Math.abs(dy)) h = w / aspect.ratio;
        else w = h * aspect.ratio;
      }
      const right = d.box.x + d.box.w;
      const bottom = d.box.y + d.box.h;
      const maxW = left ? right : img.w - d.box.x;
      const maxH = top ? bottom : img.h - d.box.y;
      if (w > maxW) {
        w = maxW;
        if (aspect.ratio) h = w / aspect.ratio;
      }
      if (h > maxH) {
        h = maxH;
        if (aspect.ratio) w = h * aspect.ratio;
      }
      b.w = w;
      b.h = h;
      b.x = left ? right - w : d.box.x;
      b.y = top ? bottom - h : d.box.y;
    }
    setBox(b);
  };
  const onUp = () => (drag.current = null);

  const render = async (): Promise<{ bytes: Uint8Array; w: number; h: number } | null> => {
    if (!img || !box) return null;
    const [ow, oh] = aspect.out ?? [Math.round(box.w), Math.round(box.h)];
    const c = document.createElement('canvas');
    c.width = ow;
    c.height = oh;
    const g = c.getContext('2d', { willReadFrequently: format === 'webp' })!;
    g.imageSmoothingQuality = 'high';
    if (format === 'jpeg') {
      g.fillStyle = '#fff';
      g.fillRect(0, 0, ow, oh);
    }
    g.drawImage(img.bmp, box.x, box.y, box.w, box.h, 0, 0, ow, oh);
    return { bytes: await encodeCanvas(c, format, 92), w: ow, h: oh };
  };

  const ext = format === 'jpeg' ? 'jpg' : format;
  const save = async () => {
    setBusy(true);
    try {
      await runTask(
        { title: `Crop ${img?.file.name ?? 'image'}`, module: 'image', tool: 'crop' },
        async ({ tick }) => {
          const r = await render();
          if (!r || !img) return saved(null);
          tick(null, 'Choose where to save');
          const p = await saveBytes(`${safeFileName(stripExt(img.file.name))}-${aspect.id === 'free' ? 'crop' : aspect.id.replace(':', 'x')}.${ext}`, r.bytes, [{ name: ext.toUpperCase(), extensions: [ext] }]);
          if (p) toast.ok(`Saved ${r.w}×${r.h} · ${formatBytes(r.bytes.length)}`, { label: 'Show', run: () => void revealPath(p) });
          return saved(p, r.bytes.length);
        },
        (r) => r,
      );
    } catch (e) {
      if (!isCancelled(e)) toast.error(errMsg(e));
    } finally {
      setBusy(false);
    }
  };
  const toCompress = async () => {
    const r = await render();
    if (!r || !img) return;
    sendFiles('image:compress', [new File([r.bytes as Uint8Array<ArrayBuffer>], `${stripExt(img.file.name)}-crop.${ext}`, { type: `image/${format}` })]);
    nav.go('image', 'compress');
  };

  const pct = (v: number, of: number) => `${(v / of) * 100}%`;

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto md:flex-row md:overflow-hidden">
      <div className="flex min-w-0 flex-1 flex-col gap-3 p-4 md:overflow-hidden md:p-6">
        {!img ? (
          <div className="mx-auto flex w-full max-w-2xl flex-col gap-3 md:mt-6">
            <Dropzone accept="image/*" multiple={false} onFiles={(f) => void load(f[0])} title="Drop a photo to crop" subtitle="Passport, square, 16:9 or free-form" icon={<Crop className="size-4" />} />
            <Button
              className="self-center"
              icon={<ClipboardPaste className="size-3.5" />}
              onClick={async () => {
                try {
                  await load(new File([await readClipboardImage()], 'clipboard.png', { type: 'image/png' }));
                } catch {
                  toast.error('No image on the clipboard');
                }
              }}
            >
              Paste image
            </Button>
          </div>
        ) : (
          <>
            <div className="flex items-center gap-2">
              <span className="min-w-0 flex-1 truncate text-body text-muted">
                {img.file.name} · {img.w}×{img.h}
              </span>
              <Button size="sm" variant="ghost" icon={<RotateCw className="size-3.5" />} onClick={() => void rotate()}>
                Rotate
              </Button>
              <Button size="sm" variant="ghost" icon={<Trash2 className="size-3.5" />} onClick={() => setImg(null)}>
                Clear
              </Button>
            </div>
            <div ref={stage} className="checker relative flex min-h-[260px] flex-1 items-center justify-center overflow-hidden rounded-xl border border-line p-3">
              <div className="relative max-h-full max-w-full" onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}>
                <img src={img.url} alt="" draggable={false} className="block max-h-[62vh] max-w-full select-none md:max-h-[calc(100vh-260px)]" />
                {box && (
                  <>
                    <div className="pointer-events-none absolute inset-0 bg-black/50" style={{ clipPath: `polygon(0 0,100% 0,100% 100%,0 100%,0 0,${pct(box.x, img.w)} ${pct(box.y, img.h)},${pct(box.x, img.w)} ${pct(box.y + box.h, img.h)},${pct(box.x + box.w, img.w)} ${pct(box.y + box.h, img.h)},${pct(box.x + box.w, img.w)} ${pct(box.y, img.h)},${pct(box.x, img.w)} ${pct(box.y, img.h)})` }} />
                    <div
                      data-testid="crop-box"
                      className="absolute cursor-move touch-none border-2 border-white shadow-[0_0_0_1px_rgb(0_0_0/0.4)]"
                      style={{ left: pct(box.x, img.w), top: pct(box.y, img.h), width: pct(box.w, img.w), height: pct(box.h, img.h) }}
                      onPointerDown={onDown('move')}
                    >
                      <div className="pointer-events-none absolute inset-0 grid grid-cols-3 grid-rows-3">
                        {Array.from({ length: 9 }).map((_, i) => (
                          <span key={i} className="border-[0.5px] border-white/25" />
                        ))}
                      </div>
                      {(['nw', 'ne', 'sw', 'se'] as const).map((h) => (
                        <span
                          key={h}
                          onPointerDown={onDown(h)}
                          className={cx(
                            'absolute size-5 touch-none rounded-full border-2 border-white bg-accent shadow md:size-3.5',
                            h[0] === 'n' ? '-top-2.5 md:-top-2' : '-bottom-2.5 md:-bottom-2',
                            h[1] === 'w' ? '-left-2.5 md:-left-2' : '-right-2.5 md:-right-2',
                            h === 'nw' || h === 'se' ? 'cursor-nwse-resize' : 'cursor-nesw-resize',
                          )}
                        />
                      ))}
                    </div>
                  </>
                )}
              </div>
            </div>
          </>
        )}
      </div>

      <aside className="w-full shrink-0 border-t border-line bg-sidebar p-4 md:w-[300px] md:overflow-y-auto md:border-t-0 md:border-l md:p-5">
        <div className="flex flex-col gap-5">
          <Field label="Aspect ratio" hint={aspect.hint}>
            <div className="grid grid-cols-3 gap-1.5">
              {ASPECTS.map((a) => (
                <button
                  key={a.id}
                  type="button"
                  onClick={() => setAspect(a)}
                  className={cx('h-9 rounded-lg border text-small font-medium transition-colors max-md:h-11', aspect.id === a.id ? 'border-accent/60 bg-accent/15 text-fg' : 'border-line bg-raised text-muted hover:text-fg')}
                >
                  {a.label}
                </button>
              ))}
            </div>
          </Field>
          <Field label="Format">
            <Segmented full size="sm" value={format} onChange={setFormat} options={[{ value: 'jpeg', label: 'JPG' }, { value: 'png', label: 'PNG' }, { value: 'webp', label: 'WebP' }]} />
          </Field>
          {box && (
            <div className="rounded-lg border border-line bg-card px-3 py-2 font-mono text-small text-muted">
              Output {aspect.out ? `${aspect.out[0]}×${aspect.out[1]}` : `${Math.round(box.w)}×${Math.round(box.h)}`} px
            </div>
          )}
          <HeaderAction inline>
            <Button variant="primary" icon={<Download className="size-4" />} disabled={!img} loading={busy} onClick={() => void save()}>
              Save crop
            </Button>
          </HeaderAction>
          <Button size="lg" icon={<Minimize2 className="size-4" />} disabled={!img} onClick={() => void toCompress()}>
            Crop → compress to KB
          </Button>
        </div>
      </aside>
    </div>
  );
}
