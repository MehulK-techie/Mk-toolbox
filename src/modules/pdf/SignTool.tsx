import { useCallback, useEffect, useRef, useState } from 'react';
import { degrees, rgb, StandardFonts } from '@cantoo/pdf-lib';
import { Eraser, Hash, ImageUp, PenLine, Square, Stamp } from 'lucide-react';
import { HeaderAction, Button, cx, Field, Segmented, Slider, Spinner, Switch, useToast } from '../../components/ui';
import { isCancelled, runTask, saved } from '../../lib/activity';
import { useIntent } from '../../lib/nav';
import { errMsg, formatBytes } from '../../lib/format';
import { canvasToBytes, loadPdfLib, parseRanges, PDF_FILTER, savePdf } from '../../lib/pdf';
import { revealPath, safeFileName, saveBytes, stripExt } from '../../lib/tauri';
import { FileCard, PageNav, PdfLoader, ToolLayout, usePagePreview, usePdfFile } from './common';
import { useInbox } from '../../lib/inbox';
import { PageNumbers, Redact } from './StampTools';

type Mode = 'watermark' | 'numbers' | 'sign' | 'redact';
const MODES: Mode[] = ['watermark', 'numbers', 'sign', 'redact'];
const SWATCHES = ['#9ca3af', '#ef4444', '#2563eb', '#16a34a', '#111827', '#f59e0b'];

function hexToRgb(hex: string) {
  const n = parseInt(hex.slice(1), 16);
  return { r: ((n >> 16) & 255) / 255, g: ((n >> 8) & 255) / 255, b: (n & 255) / 255 };
}

// ------------------------------------------------------------------- tool

export default function SignTool() {
  const intent = useIntent('pdf');
  const [mode, setMode] = useState<Mode>('watermark');
  useEffect(() => {
    const m = intent?.data.mode as Mode | undefined;
    if (m && MODES.includes(m)) setMode(m);
  }, [intent?.seq, intent?.data.mode]);
  const state = usePdfFile();
  useInbox('pdf:sign', (f) => void state.load(f[0]));

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center gap-3 border-b border-line px-6 py-2.5">
        <Segmented
          size="sm"
          value={mode}
          onChange={setMode}
          scroll
          options={[
            { value: 'watermark', label: 'Watermark', icon: <Stamp className="size-3.5" /> },
            { value: 'numbers', label: 'Page numbers', icon: <Hash className="size-3.5" /> },
            { value: 'sign', label: 'E-Sign', icon: <PenLine className="size-3.5" /> },
            { value: 'redact', label: 'Redact', icon: <Square className="size-3.5 fill-current" /> },
          ]}
        />
      </div>
      {mode === 'watermark' && <Watermark state={state} />}
      {mode === 'numbers' && <PageNumbers state={state} />}
      {mode === 'sign' && <Sign state={state} />}
      {mode === 'redact' && <Redact state={state} />}
    </div>
  );
}

// -------------------------------------------------------------- watermark

/** Load a watermark image; anything that isn't PNG/JPEG is re-encoded as PNG. */
async function loadMark(f: File): Promise<{ bytes: Uint8Array; png: boolean; img: HTMLImageElement; aspect: number }> {
  const url = URL.createObjectURL(f);
  const img = new Image();
  img.src = url;
  await img.decode();
  let bytes: Uint8Array = new Uint8Array(await f.arrayBuffer());
  let png = f.type === 'image/png';
  if (!png && f.type !== 'image/jpeg') {
    const c = document.createElement('canvas');
    c.width = img.naturalWidth;
    c.height = img.naturalHeight;
    c.getContext('2d')!.drawImage(img, 0, 0);
    bytes = await canvasToBytes(c, 'image/png');
    png = true;
  }
  return { bytes, png, img, aspect: img.naturalWidth / Math.max(1, img.naturalHeight) };
}

function Watermark({ state }: { state: ReturnType<typeof usePdfFile> }) {
  const toast = useToast();
  const [kind, setKind] = useState<'text' | 'image'>('text');
  const [text, setText] = useState('CONFIDENTIAL');
  const [mark, setMark] = useState<{ bytes: Uint8Array; png: boolean; img: HTMLImageElement; aspect: number } | null>(null);
  const [imgWidth, setImgWidth] = useState(40);
  const [size, setSize] = useState(64);
  const [opacity, setOpacity] = useState(22);
  const [angle, setAngle] = useState<'45' | '0' | '-45'>('45');
  const [color, setColor] = useState(SWATCHES[0]);
  const [tiled, setTiled] = useState(false);
  const [pages, setPages] = useState<'all' | 'range'>('all');
  const [range, setRange] = useState('1');
  const [pageNo, setPageNo] = useState(1);
  const [busy, setBusy] = useState(false);
  const pdf = state.pdf;
  const view = usePagePreview(pdf, Math.min(pageNo, pdf?.pageCount ?? 1), 620);
  const overlay = useRef<HTMLCanvasElement>(null);

  // Live preview drawn with the same geometry used for the PDF.
  useEffect(() => {
    const c = overlay.current;
    if (!c || !view) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    c.width = view.w * dpr;
    c.height = view.h * dpr;
    const g = c.getContext('2d')!;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, view.w, view.h);
    const s = view.viewport.scale;
    if (kind === 'image') {
      if (!mark) return;
      const w = (view.w * imgWidth) / 100;
      const h = w / mark.aspect;
      g.globalAlpha = opacity / 100;
      const drawImg = (x: number, y: number) => {
        g.save();
        g.translate(x, y);
        g.rotate((-Number(angle) * Math.PI) / 180);
        g.drawImage(mark.img, -w / 2, -h / 2, w, h);
        g.restore();
      };
      if (tiled) {
        const step = Math.max(w, h) * 1.4;
        for (let y = step / 2; y < view.h + step; y += step) for (let x = step / 2; x < view.w + step; x += step) drawImg(x, y);
      } else drawImg(view.w / 2, view.h / 2);
      return;
    }
    g.font = `bold ${size * s}px Helvetica, Arial, sans-serif`;
    g.fillStyle = color;
    g.globalAlpha = opacity / 100;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    const draw = (x: number, y: number) => {
      g.save();
      g.translate(x, y);
      g.rotate((-Number(angle) * Math.PI) / 180);
      g.fillText(text, 0, 0);
      g.restore();
    };
    if (tiled) {
      const step = Math.max(size * 2.2, g.measureText(text).width / s + size) * s;
      for (let y = step / 2; y < view.h + step; y += step * 0.75) for (let x = (y / step) % 2 ? step / 2 : 0; x < view.w + step; x += step) draw(x, y);
    } else draw(view.w / 2, view.h / 2);
  }, [view, text, size, opacity, angle, color, tiled, kind, mark, imgWidth]);

  const apply = async () => {
    if (!pdf || (kind === 'text' ? !text.trim() : !mark)) return;
    setBusy(true);
    try {
      await runTask(
        { title: `Watermark ${pdf.name}`, module: 'pdf', tool: 'sign' },
        async ({ tick }) => {
          const doc = await loadPdfLib(pdf.bytes, { password: pdf.password });
          if (kind === 'image' && mark) {
            const image = mark.png ? await doc.embedPng(mark.bytes) : await doc.embedJpg(mark.bytes);
            const targets = pages === 'all' ? doc.getPageIndices() : parseRanges(range, doc.getPageCount()).flat();
            for (const i of targets) {
              const page = doc.getPage(i);
              const box = page.getCropBox();
              const theta = Number(angle) + page.getRotation().angle;
              const rad = (theta * Math.PI) / 180;
              const w = (box.width * imgWidth) / 100;
              const h = w / mark.aspect;
              const stamp = (cx: number, cy: number) => {
                const x = cx - ((w / 2) * Math.cos(rad) - (h / 2) * Math.sin(rad));
                const y = cy - ((w / 2) * Math.sin(rad) + (h / 2) * Math.cos(rad));
                page.drawImage(image, { x, y, width: w, height: h, opacity: opacity / 100, rotate: degrees(theta) });
              };
              if (tiled) {
                const step = Math.max(w, h) * 1.4;
                for (let y = box.y + step / 2; y < box.y + box.height + step; y += step) for (let x = box.x + step / 2; x < box.x + box.width + step; x += step) stamp(x, y);
              } else stamp(box.x + box.width / 2, box.y + box.height / 2);
            }
            const bytes = await savePdf(doc);
            tick(null, 'Choose where to save');
            const path = await saveBytes(`${safeFileName(stripExt(pdf.name))}-watermarked.pdf`, bytes, PDF_FILTER);
            if (path) toast.ok(`Watermarked ${targets.length} page(s) · ${formatBytes(bytes.length)}`, { label: 'Show', run: () => void revealPath(path) });
            return saved(path, bytes.length);
          }
          const font = await doc.embedFont(StandardFonts.HelveticaBold);
          const targets = pages === 'all' ? doc.getPageIndices() : parseRanges(range, doc.getPageCount()).flat();
          const { r, g, b } = hexToRgb(color);
          let width: number;
          try {
            width = font.widthOfTextAtSize(text, size);
          } catch {
            throw new Error('Watermark text must use Latin characters (standard PDF fonts).');
          }
          for (const i of targets) {
            const page = doc.getPage(i);
            const box = page.getCropBox();
            const theta = Number(angle) + page.getRotation().angle;
            const rad = (theta * Math.PI) / 180;
            const capH = font.heightAtSize(size, { descender: false }) * 0.7;
            const stamp = (cx: number, cy: number) => {
              const x = cx - ((width / 2) * Math.cos(rad) - (capH / 2) * Math.sin(rad));
              const y = cy - ((width / 2) * Math.sin(rad) + (capH / 2) * Math.cos(rad));
              page.drawText(text, { x, y, size, font, color: rgb(r, g, b), opacity: opacity / 100, rotate: degrees(theta) });
            };
            if (tiled) {
              const step = Math.max(size * 2.2, width + size);
              for (let y = box.y; y < box.y + box.height + step; y += step * 0.75)
                for (let x = box.x + (Math.round((y - box.y) / (step * 0.75)) % 2 ? step / 2 : 0); x < box.x + box.width + step; x += step) stamp(x, y);
            } else stamp(box.x + box.width / 2, box.y + box.height / 2);
          }
          const bytes = await savePdf(doc);
          tick(null, 'Choose where to save');
          const path = await saveBytes(`${safeFileName(stripExt(pdf.name))}-watermarked.pdf`, bytes, PDF_FILTER);
          if (path) toast.ok(`Watermarked ${targets.length} page(s) · ${formatBytes(bytes.length)}`, { label: 'Show', run: () => void revealPath(path) });
          return saved(path, bytes.length);
        },
        (r) => r,
      );
    } catch (e) {
      if (!isCancelled(e)) toast.error(errMsg(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <ToolLayout
      ready={!!pdf}
      main={
        <PdfLoader state={state} title="Drop a PDF to watermark">
          {(p) => (
            <div className="flex flex-col gap-4">
              <FileCard name={p.name} size={p.size} pages={p.pageCount} onClear={state.clear} extra={<PageNav page={pageNo} count={p.pageCount} onChange={setPageNo} />} />
              <div className="flex justify-center">
                {view ? (
                  <div className="relative shadow-[0_8px_40px_rgb(0_0_0/0.6)]" style={{ width: view.w, height: view.h }}>
                    <img src={view.url} alt="" className="absolute inset-0 h-full w-full" draggable={false} />
                    <canvas ref={overlay} className="absolute inset-0 h-full w-full" />
                  </div>
                ) : (
                  <Spinner />
                )}
              </div>
            </div>
          )}
        </PdfLoader>
      }
      side={
        <>
          <Segmented
            full
            size="sm"
            value={kind}
            onChange={setKind}
            options={[
              { value: 'text', label: 'Text' },
              { value: 'image', label: 'Image / logo' },
            ]}
          />
          {kind === 'text' ? (
            <Field label="Text">
              <input className="input" value={text} onChange={(e) => setText(e.target.value)} />
            </Field>
          ) : (
            <Field label="Image" hint="PNG keeps transparency">
              <label className="flex h-10 cursor-default items-center justify-center gap-2 rounded-lg border border-dashed border-line-strong bg-raised text-body text-muted hover:text-fg">
                {mark ? <img src={mark.img.src} alt="" className="h-7 max-w-24 object-contain" /> : <ImageUp className="size-4" />}
                {mark ? 'Change image' : 'Choose PNG / JPG'}
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  hidden
                  onChange={async (e) => {
                    const f = e.target.files?.[0];
                    e.target.value = '';
                    if (!f) return;
                    try {
                      setMark(await loadMark(f));
                    } catch (err) {
                      toast.error(errMsg(err));
                    }
                  }}
                />
              </label>
              {mark && <Slider label="Width" min={10} max={90} value={imgWidth} onChange={setImgWidth} format={(v) => `${v}% of page`} />}
            </Field>
          )}
          <Field label="Angle">
            <Segmented
              full
              size="sm"
              value={angle}
              onChange={setAngle}
              options={[
                { value: '45', label: '↗ 45°' },
                { value: '0', label: '→ 0°' },
                { value: '-45', label: '↘ −45°' },
              ]}
            />
          </Field>
          {kind === 'text' && <Slider label="Size" min={12} max={160} value={size} onChange={setSize} format={(v) => `${v} pt`} />}
          <Slider label="Opacity" min={5} max={100} value={opacity} onChange={setOpacity} format={(v) => `${v}%`} />
          <Field label="Colour" className={kind === 'image' ? 'hidden' : undefined}>
            <div className="flex gap-2">
              {SWATCHES.map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => setColor(s)}
                  className={cx('size-6 rounded-full border-2 transition-transform hover:scale-110', color === s ? 'border-fg' : 'border-transparent')}
                  style={{ background: s }}
                  title={s}
                />
              ))}
            </div>
          </Field>
          <Switch checked={tiled} onChange={setTiled} label="Tile across page" />
          <Field label="Pages">
            <Segmented
              full
              size="sm"
              value={pages}
              onChange={setPages}
              options={[
                { value: 'all', label: 'All pages' },
                { value: 'range', label: 'Range' },
              ]}
            />
            {pages === 'range' && <input className="input font-mono" value={range} onChange={(e) => setRange(e.target.value)} placeholder="1-3, 5" />}
          </Field>
          <HeaderAction inline>
            <Button variant="primary" icon={<Stamp className="size-4" />} disabled={!pdf || !text.trim()} loading={busy} onClick={() => void apply()}>
              Apply &amp; save
            </Button>
          </HeaderAction>
        </>
      }
    />
  );
}

// ------------------------------------------------------------------- sign

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Trim transparent borders; optionally key out a white background. */
async function prepareSignature(src: HTMLCanvasElement | ImageBitmap, removeWhite: boolean): Promise<{ url: string; png: Uint8Array; aspect: number } | null> {
  const c = document.createElement('canvas');
  c.width = src.width;
  c.height = src.height;
  const g = c.getContext('2d', { willReadFrequently: true })!;
  g.drawImage(src, 0, 0);
  const id = g.getImageData(0, 0, c.width, c.height);
  const d = id.data;
  let minX = c.width,
    minY = c.height,
    maxX = -1,
    maxY = -1;
  for (let y = 0; y < c.height; y++) {
    for (let x = 0; x < c.width; x++) {
      const i = (y * c.width + x) * 4;
      if (removeWhite) {
        const lum = (d[i] + d[i + 1] + d[i + 2]) / 3;
        if (lum > 200) d[i + 3] = Math.round(d[i + 3] * Math.max(0, (245 - lum) / 45));
      }
      if (d[i + 3] > 16) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < 0) return null;
  g.putImageData(id, 0, 0);
  const pad = 4;
  const w = Math.min(c.width, maxX - minX + 1 + pad * 2);
  const h = Math.min(c.height, maxY - minY + 1 + pad * 2);
  const out = document.createElement('canvas');
  out.width = w;
  out.height = h;
  out.getContext('2d')!.drawImage(c, Math.max(0, minX - pad), Math.max(0, minY - pad), w, h, 0, 0, w, h);
  return { url: out.toDataURL('image/png'), png: await canvasToBytes(out, 'image/png'), aspect: w / h };
}

function SignaturePad({ onChange }: { onChange: (canvas: HTMLCanvasElement | null) => void }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [color, setColor] = useState('#0f172a');
  const [width, setWidth] = useState(3);
  const drawing = useRef(false);
  const pts = useRef<{ x: number; y: number }[]>([]);
  const dirty = useRef(false);

  useEffect(() => {
    const c = ref.current!;
    c.width = 1200;
    c.height = 400;
  }, []);

  const pos = (e: React.PointerEvent) => {
    const r = ref.current!.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * 1200, y: ((e.clientY - r.top) / r.height) * 400 };
  };

  const clear = () => {
    ref.current!.getContext('2d')!.clearRect(0, 0, 1200, 400);
    dirty.current = false;
    onChange(null);
  };

  return (
    <div className="flex flex-col gap-2">
      <div className="relative overflow-hidden rounded-xl border border-line-strong bg-white">
        <canvas
          ref={ref}
          className="block aspect-[3/1] w-full touch-none"
          style={{ cursor: 'crosshair' }}
          onPointerDown={(e) => {
            (e.target as HTMLElement).setPointerCapture(e.pointerId);
            drawing.current = true;
            pts.current = [pos(e)];
          }}
          onPointerMove={(e) => {
            if (!drawing.current) return;
            const p = pos(e);
            const arr = pts.current;
            arr.push(p);
            const g = ref.current!.getContext('2d')!;
            g.strokeStyle = color;
            g.lineCap = 'round';
            g.lineJoin = 'round';
            const pressure = e.pressure && e.pointerType === 'pen' ? 0.5 + e.pressure : 1;
            g.lineWidth = width * 2 * pressure;
            if (arr.length >= 3) {
              const [a, b, c] = arr.slice(-3);
              g.beginPath();
              g.moveTo((a.x + b.x) / 2, (a.y + b.y) / 2);
              g.quadraticCurveTo(b.x, b.y, (b.x + c.x) / 2, (b.y + c.y) / 2);
              g.stroke();
            }
            dirty.current = true;
          }}
          onPointerUp={() => {
            drawing.current = false;
            if (dirty.current) onChange(ref.current);
          }}
        />
        <div className="pointer-events-none absolute right-6 bottom-[22%] left-6 border-b border-dashed border-slate-300" />
        <span className="pointer-events-none absolute bottom-2 left-3 text-caption text-slate-400">Sign above the line</span>
      </div>
      <div className="flex items-center gap-3">
        {['#0f172a', '#1d4ed8', '#7c2d12'].map((c) => (
          <button key={c} type="button" onClick={() => setColor(c)} className={cx('size-5 rounded-full border-2', color === c ? 'border-fg' : 'border-transparent')} style={{ background: c }} />
        ))}
        <div className="flex-1">
          <Slider min={1} max={8} value={width} onChange={setWidth} />
        </div>
        <Button size="sm" variant="ghost" icon={<Eraser className="size-3.5" />} onClick={clear}>
          Clear
        </Button>
      </div>
    </div>
  );
}

function Sign({ state }: { state: ReturnType<typeof usePdfFile> }) {
  const toast = useToast();
  const pdf = state.pdf;
  const [source, setSource] = useState<'draw' | 'upload'>('draw');
  const [sig, setSig] = useState<{ url: string; png: Uint8Array; aspect: number } | null>(null);
  const [uploaded, setUploaded] = useState<ImageBitmap | null>(null);
  const [removeWhite, setRemoveWhite] = useState(true);
  const [pageNo, setPageNo] = useState(1);
  const [allPages, setAllPages] = useState(false);
  const [box, setBox] = useState<Box | null>(null);
  const [busy, setBusy] = useState(false);
  const view = usePagePreview(pdf, Math.min(pageNo, pdf?.pageCount ?? 1), 620);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (source === 'upload' && uploaded) void prepareSignature(uploaded, removeWhite).then(setSig);
  }, [uploaded, removeWhite, source]);

  // Default placement: bottom-right quarter.
  useEffect(() => {
    if (!view || !sig) return;
    setBox((b) => {
      if (b) return { ...b, h: b.w / sig.aspect };
      const w = view.w * 0.3;
      return { x: view.w * 0.62, y: view.h * 0.8, w, h: w / sig.aspect };
    });
  }, [view, sig]);

  const onPad = useCallback((c: HTMLCanvasElement | null) => {
    if (!c) return setSig(null);
    void prepareSignature(c, false).then(setSig);
  }, []);

  const drag = (e: React.PointerEvent, kind: 'move' | 'resize') => {
    if (!box || !view || !sig) return;
    e.preventDefault();
    e.stopPropagation();
    const start = { x: e.clientX, y: e.clientY, box: { ...box } };
    const onMove = (ev: PointerEvent) => {
      const dx = ev.clientX - start.x;
      const dy = ev.clientY - start.y;
      if (kind === 'move') {
        setBox({ ...start.box, x: Math.min(view.w - start.box.w, Math.max(0, start.box.x + dx)), y: Math.min(view.h - start.box.h, Math.max(0, start.box.y + dy)) });
      } else {
        const w = Math.max(30, Math.min(view.w - start.box.x, start.box.w + dx));
        setBox({ ...start.box, w, h: w / sig.aspect });
      }
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const apply = async () => {
    if (!pdf || !sig || !box || !view) return;
    setBusy(true);
    try {
      await runTask(
        { title: `Sign ${pdf.name}`, module: 'pdf', tool: 'sign' },
        async ({ tick }) => {
          const doc = await loadPdfLib(pdf.bytes, { password: pdf.password });
          const img = await doc.embedPng(sig.png);
          // Box as fractions of the previewed page, so it maps onto any page.
          const fx = box.x / view.w,
            fy = box.y / view.h,
            fw = box.w / view.w,
            fh = box.h / view.h;
          const targets = allPages ? doc.getPageIndices() : [pageNo - 1];
          for (const i of targets) {
            const vp = (await pdf.doc.getPage(i + 1)).getViewport({ scale: 1 });
            const [blx, bly] = vp.convertToPdfPoint(fx * vp.width, (fy + fh) * vp.height);
            const [brx, bry] = vp.convertToPdfPoint((fx + fw) * vp.width, (fy + fh) * vp.height);
            const [tlx, tly] = vp.convertToPdfPoint(fx * vp.width, fy * vp.height);
            const width = Math.hypot(brx - blx, bry - bly);
            const height = Math.hypot(tlx - blx, tly - bly);
            const rot = (Math.atan2(bry - bly, brx - blx) * 180) / Math.PI;
            doc.getPage(i).drawImage(img, { x: blx, y: bly, width, height, rotate: degrees(rot) });
          }
          const bytes = await savePdf(doc);
          tick(null, 'Choose where to save');
          const path = await saveBytes(`${safeFileName(stripExt(pdf.name))}-signed.pdf`, bytes, PDF_FILTER);
          if (path) toast.ok(`Signed ${targets.length} page(s)`, { label: 'Show', run: () => void revealPath(path) });
          return saved(path, bytes.length);
        },
        (r) => r,
      );
    } catch (e) {
      if (!isCancelled(e)) toast.error(errMsg(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <ToolLayout
      ready={!!pdf}
      main={
        <PdfLoader state={state} title="Drop a PDF to sign">
          {(p) => (
            <div className="flex flex-col gap-4">
              <FileCard name={p.name} size={p.size} pages={p.pageCount} onClear={state.clear} extra={<PageNav page={pageNo} count={p.pageCount} onChange={setPageNo} />} />
              <div className="flex justify-center">
                {view ? (
                  <div className="relative shadow-[0_8px_40px_rgb(0_0_0/0.6)]" style={{ width: view.w, height: view.h }}>
                    <img src={view.url} alt="" className="absolute inset-0 h-full w-full" draggable={false} />
                    {sig && box && (
                      <div
                        className="group absolute cursor-move rounded-sm outline-1 outline-accent/70 outline-dashed hover:outline-accent"
                        style={{ left: box.x, top: box.y, width: box.w, height: box.h }}
                        onPointerDown={(e) => drag(e, 'move')}
                      >
                        <img src={sig.url} alt="Signature" className="pointer-events-none h-full w-full" draggable={false} />
                        <span
                          className="absolute -right-1.5 -bottom-1.5 size-3 cursor-nwse-resize rounded-sm border border-white bg-accent"
                          onPointerDown={(e) => drag(e, 'resize')}
                        />
                      </div>
                    )}
                  </div>
                ) : (
                  <Spinner />
                )}
              </div>
            </div>
          )}
        </PdfLoader>
      }
      side={
        <>
          <Field label="Signature">
            <Segmented
              full
              size="sm"
              value={source}
              onChange={(v) => {
                setSource(v);
                setSig(null);
              }}
              options={[
                { value: 'draw', label: 'Draw', icon: <PenLine className="size-3.5" /> },
                { value: 'upload', label: 'Upload', icon: <ImageUp className="size-3.5" /> },
              ]}
            />
          </Field>
          {source === 'draw' ? (
            <SignaturePad onChange={onPad} />
          ) : (
            <div className="flex flex-col gap-3">
              <Button
                icon={<ImageUp className="size-3.5" />}
                onClick={() => fileRef.current?.click()}
              >
                {uploaded ? 'Choose another image' : 'Choose PNG / JPG'}
              </Button>
              <input
                ref={fileRef}
                type="file"
                hidden
                accept="image/png,image/jpeg,image/webp"
                onChange={async (e) => {
                  const f = e.target.files?.[0];
                  e.target.value = '';
                  if (f) setUploaded(await createImageBitmap(f));
                }}
              />
              <Switch checked={removeWhite} onChange={setRemoveWhite} label="Remove white background" hint="For photos/scans of a signature" />
              {sig && (
                <div className="checker flex h-20 items-center justify-center rounded-lg border border-line p-2">
                  <img src={sig.url} alt="" className="max-h-full max-w-full" />
                </div>
              )}
            </div>
          )}
          <Switch checked={allPages} onChange={setAllPages} label="Place on every page" hint="Same position on each page" />
          <p className="text-small text-subtle">Drag the signature on the page to position it; drag the corner to resize.</p>
          <HeaderAction inline>
            <Button variant="primary" icon={<PenLine className="size-4" />} disabled={!pdf || !sig} loading={busy} onClick={() => void apply()}>
              Sign &amp; save
            </Button>
          </HeaderAction>
        </>
      }
    />
  );
}
