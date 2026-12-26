// Page numbers / header-footer stamping and true (flattening) redaction.
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { degrees, PDFDict, PDFName, rgb, StandardFonts } from '@cantoo/pdf-lib';
import { Eraser, Hash, ShieldCheck, Square, Trash2, X } from 'lucide-react';
import { HeaderAction, Badge, Button, cx, Field, Progress, Segmented, Slider, Spinner, Switch, useToast } from '../../components/ui';
import { isCancelled, runTask, saved } from '../../lib/activity';
import { errMsg } from '../../lib/format';
import { canvasToBytes, loadPdfLib, PDF_FILTER, renderPage, savePdf } from '../../lib/pdf';
import { revealPath, safeFileName, saveBytes, stripExt } from '../../lib/tauri';
import { FileCard, PageNav, PdfLoader, ToolLayout, usePagePreview, usePdfFile } from './common';

type PdfState = ReturnType<typeof usePdfFile>;

// ------------------------------------------------------------ page numbers

type NumFormat = 'n' | 'page-n' | 'page-n-of' | 'n-of';
type VPos = 'top' | 'bottom';
type HPos = 'left' | 'center' | 'right';

const formatNumber = (f: NumFormat, n: number, total: number) =>
  f === 'n' ? `${n}` : f === 'page-n' ? `Page ${n}` : f === 'page-n-of' ? `Page ${n} of ${total}` : `${n} / ${total}`;

interface Stamp {
  text: string;
  v: VPos;
  h: HPos;
}

/** What goes where on page `i` (0-based) of `count`. */
function stampsFor(i: number, count: number, o: NumOpts): Stamp[] {
  const out: Stamp[] = [];
  const skip = o.skipFirst && i === 0;
  const numbered = o.skipFirst ? count - 1 : count;
  if (!skip) out.push({ text: formatNumber(o.format, o.start + i - (o.skipFirst ? 1 : 0), o.start + numbered - 1), v: o.v, h: o.h });
  // Header/footer text avoid the corner the number uses.
  const other = (v: VPos): HPos => (o.v === v && o.h === 'center' ? 'left' : 'center');
  if (o.header.trim()) out.push({ text: o.header.trim(), v: 'top', h: other('top') });
  if (o.footer.trim() && !skip) out.push({ text: o.footer.trim(), v: 'bottom', h: other('bottom') });
  return out;
}

interface NumOpts {
  format: NumFormat;
  v: VPos;
  h: HPos;
  size: number;
  margin: number;
  start: number;
  skipFirst: boolean;
  header: string;
  footer: string;
}

export function PageNumbers({ state }: { state: PdfState }) {
  const toast = useToast();
  const pdf = state.pdf;
  const [o, setO] = useState<NumOpts>({ format: 'page-n-of', v: 'bottom', h: 'center', size: 10, margin: 28, start: 1, skipFirst: false, header: '', footer: '' });
  const [pageNo, setPageNo] = useState(1);
  const [busy, setBusy] = useState(false);
  const view = usePagePreview(pdf, Math.min(pageNo, pdf?.pageCount ?? 1), 620);
  const set = <K extends keyof NumOpts>(k: K, v: NumOpts[K]) => setO((x) => ({ ...x, [k]: v }));

  const apply = async () => {
    if (!pdf) return;
    setBusy(true);
    try {
      await runTask(
        { title: `Number pages of ${pdf.name}`, module: 'pdf', tool: 'sign' },
        async ({ tick }) => {
          const doc = await loadPdfLib(pdf.bytes, { password: pdf.password });
          const font = await doc.embedFont(StandardFonts.Helvetica);
          for (const s of [o.header, o.footer]) {
            try {
              font.encodeText(s);
            } catch {
              throw new Error('Header/footer text can only use Latin characters (the stamp font is Helvetica).');
            }
          }
          const count = doc.getPageCount();
          for (let i = 0; i < count; i++) {
            // Measure in the page's visual frame (pdf.js viewport handles /Rotate and crop boxes).
            const vp = (await pdf.doc.getPage(i + 1)).getViewport({ scale: 1 });
            for (const st of stampsFor(i, count, o)) {
              const tw = font.widthOfTextAtSize(st.text, o.size);
              const vx = st.h === 'left' ? o.margin : st.h === 'right' ? vp.width - o.margin - tw : (vp.width - tw) / 2;
              const vy = st.v === 'top' ? o.margin + o.size * 0.75 : vp.height - o.margin;
              const [x, y] = vp.convertToPdfPoint(vx, vy);
              const [x2, y2] = vp.convertToPdfPoint(vx + 10, vy);
              const angle = (Math.atan2(y2 - y, x2 - x) * 180) / Math.PI;
              doc.getPage(i).drawText(st.text, { x, y, size: o.size, font, color: rgb(0.25, 0.25, 0.28), rotate: degrees(angle) });
            }
          }
          const bytes = await savePdf(doc);
          tick(null, 'Choose where to save');
          const path = await saveBytes(`${safeFileName(stripExt(pdf.name))}-numbered.pdf`, bytes, PDF_FILTER);
          if (path) toast.ok(`Numbered ${count - (o.skipFirst ? 1 : 0)} page(s)`, { label: 'Show', run: () => void revealPath(path) });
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

  const previewStamps = pdf && view ? stampsFor(pageNo - 1, pdf.pageCount, o) : [];
  const s = view?.viewport.scale ?? 1;

  return (
    <ToolLayout
      ready={!!pdf}
      main={
        <PdfLoader state={state} title="Drop a PDF to number its pages">
          {(p) => (
            <div className="flex flex-col gap-4">
              <FileCard name={p.name} size={p.size} pages={p.pageCount} onClear={state.clear} extra={<PageNav page={pageNo} count={p.pageCount} onChange={setPageNo} />} />
              <div className="flex justify-center">
                {view ? (
                  <div className="relative shadow-[0_8px_40px_rgb(0_0_0/0.6)]" style={{ width: view.w, height: view.h }}>
                    <img src={view.url} alt="" className="absolute inset-0 h-full w-full" draggable={false} />
                    {previewStamps.map((st, i) => (
                      <span
                        key={i}
                        className="animate-fade-in absolute whitespace-nowrap text-[#404047]"
                        style={{
                          fontFamily: 'Helvetica, Arial, sans-serif',
                          fontSize: o.size * s,
                          lineHeight: 1,
                          [st.v]: (st.v === 'top' ? o.margin : o.margin - o.size * 0.2) * s,
                          ...(st.h === 'center' ? { left: '50%', transform: 'translateX(-50%)' } : { [st.h]: o.margin * s }),
                        }}
                      >
                        {st.text}
                      </span>
                    ))}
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
          <Field label="Format">
            <Segmented
              full
              size="sm"
              value={o.format}
              onChange={(v) => set('format', v)}
              options={[
                { value: 'n', label: '1' },
                { value: 'page-n', label: 'Page 1' },
                { value: 'n-of', label: '1 / N' },
                { value: 'page-n-of', label: 'of N' },
              ]}
            />
          </Field>
          <Field label="Position">
            <div className="grid grid-cols-3 gap-1 rounded-lg border border-line bg-raised p-1">
              {(['top', 'bottom'] as VPos[]).flatMap((v) =>
                (['left', 'center', 'right'] as HPos[]).map((h) => (
                  <button
                    key={`${v}-${h}`}
                    type="button"
                    title={`${v} ${h}`}
                    onClick={() => setO((x) => ({ ...x, v, h }))}
                    className={cx(
                      'flex h-7 items-center rounded-md px-2 transition-colors',
                      h === 'left' ? 'justify-start' : h === 'right' ? 'justify-end' : 'justify-center',
                      v === 'top' ? 'items-start pt-1' : 'items-end pb-1',
                      o.v === v && o.h === h ? 'bg-accent/20 text-accent' : 'text-subtle hover:bg-ink/[0.05]',
                    )}
                  >
                    <span className="h-1 w-3 rounded-full bg-current" />
                  </button>
                )),
              )}
            </div>
          </Field>
          <Slider label="Font size" min={7} max={24} value={o.size} onChange={(v) => set('size', v)} format={(v) => `${v} pt`} />
          <Slider label="Distance from edge" min={10} max={72} value={o.margin} onChange={(v) => set('margin', v)} format={(v) => `${v} pt`} />
          <div className="grid grid-cols-2 gap-3">
            <Field label="Start at">
              <input className="input font-mono" type="number" min={0} value={o.start} onChange={(e) => set('start', Math.max(0, Number(e.target.value) || 0))} />
            </Field>
            <div className="flex items-end pb-1">
              <Switch checked={o.skipFirst} onChange={(v) => set('skipFirst', v)} label="Skip cover" />
            </div>
          </div>
          <Field label="Header text" hint="Optional">
            <input className="input" placeholder="e.g. Physics Lab · Roll 42" value={o.header} onChange={(e) => set('header', e.target.value)} />
          </Field>
          <Field label="Footer text" hint="Optional">
            <input className="input" placeholder="e.g. Department of CSE" value={o.footer} onChange={(e) => set('footer', e.target.value)} />
          </Field>
          <HeaderAction inline>
            <Button variant="primary" icon={<Hash className="size-4" />} disabled={!pdf} loading={busy} onClick={() => void apply()}>
              Add page numbers
            </Button>
          </HeaderAction>
        </>
      }
    />
  );
}

// ---------------------------------------------------------------- redact

interface RBox {
  id: number;
  x: number; // fractions of the page's visual frame
  y: number;
  w: number;
  h: number;
}

export function Redact({ state }: { state: PdfState }) {
  const toast = useToast();
  const pdf = state.pdf;
  const [pageNo, setPageNo] = useState(1);
  const [boxes, setBoxes] = useState<Record<number, RBox[]>>({});
  const [draft, setDraft] = useState<RBox | null>(null);
  const [dpi, setDpi] = useState<'150' | '200' | '300'>('200');
  const [stripMeta, setStripMeta] = useState(true);
  const [progress, setProgress] = useState<number | null>(null);
  const view = usePagePreview(pdf, Math.min(pageNo, pdf?.pageCount ?? 1), 620);
  const surface = useRef<HTMLDivElement>(null);
  const nextId = useRef(1);

  useEffect(() => {
    setBoxes({});
    setPageNo(1);
  }, [pdf]);

  const pageBoxes = boxes[pageNo] ?? [];
  const total = Object.values(boxes).reduce((n, b) => n + b.length, 0);
  const pagesWith = Object.entries(boxes).filter(([, b]) => b.length).length;

  const start = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || !surface.current) return;
    e.preventDefault();
    const r = surface.current.getBoundingClientRect();
    const fx = (v: number) => Math.min(1, Math.max(0, (v - r.left) / r.width));
    const fy = (v: number) => Math.min(1, Math.max(0, (v - r.top) / r.height));
    const x0 = fx(e.clientX);
    const y0 = fy(e.clientY);
    const id = nextId.current++;
    let cur: RBox = { id, x: x0, y: y0, w: 0, h: 0 };
    setDraft(cur);
    const move = (ev: PointerEvent) => {
      const x1 = fx(ev.clientX);
      const y1 = fy(ev.clientY);
      cur = { id, x: Math.min(x0, x1), y: Math.min(y0, y1), w: Math.abs(x1 - x0), h: Math.abs(y1 - y0) };
      setDraft(cur);
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      setDraft(null);
      // Ignore stray clicks: at least ~4 px on screen.
      if (cur.w * r.width > 4 && cur.h * r.height > 4) setBoxes((b) => ({ ...b, [pageNo]: [...(b[pageNo] ?? []), cur] }));
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  const apply = async () => {
    if (!pdf || !total) return;
    setProgress(0);
    try {
      await runTask(
        { title: `Redact ${pdf.name}`, module: 'pdf', tool: 'sign' },
        async ({ tick }) => {
          const doc = await loadPdfLib(pdf.bytes, { password: pdf.password });
          // Form fields keep their values outside the page content: bake them in first.
          try {
            doc.getForm().flatten();
          } catch {
            doc.catalog.delete(PDFName.of('AcroForm'));
          }
          const scale = Number(dpi) / 72;
          const targets = Object.entries(boxes)
            .filter(([, b]) => b.length)
            .map(([n, b]) => [Number(n), b] as const)
            .sort((a, b) => a[0] - b[0]);
          for (let k = 0; k < targets.length; k++) {
            const [n, list] = targets[k];
            const page = await pdf.doc.getPage(n);
            const vp = page.getViewport({ scale: 1 });
            // Rasterize the whole page, paint the boxes into the pixels, then
            // replace the page: no text, vector or image survives under a box.
            const canvas = await renderPage(page, scale);
            page.cleanup();
            const g = canvas.getContext('2d')!;
            g.fillStyle = '#000';
            for (const b of list) g.fillRect(Math.floor(b.x * canvas.width), Math.floor(b.y * canvas.height), Math.ceil(b.w * canvas.width) + 1, Math.ceil(b.h * canvas.height) + 1);
            const img = await doc.embedJpg(await canvasToBytes(canvas, 'image/jpeg', 0.9));
            canvas.width = canvas.height = 0;
            const fresh = doc.insertPage(n - 1, [vp.width, vp.height]);
            fresh.drawImage(img, { x: 0, y: 0, width: vp.width, height: vp.height });
            doc.removePage(n);
            setProgress((k + 1) / targets.length);
            tick((k + 1) / targets.length);
          }
          if (stripMeta) {
            const info = doc.context.lookup(doc.context.trailerInfo.Info);
            if (info instanceof PDFDict) for (const key of info.keys()) info.delete(key);
            doc.catalog.delete(PDFName.of('Metadata'));
          }
          const bytes = await savePdf(doc);
          tick(null, 'Choose where to save');
          const path = await saveBytes(`${safeFileName(stripExt(pdf.name))}-redacted.pdf`, bytes, PDF_FILTER);
          if (path) toast.ok(`Redacted ${total} area(s) on ${targets.length} page(s)`, { label: 'Show', run: () => void revealPath(path) });
          return saved(path, bytes.length);
        },
        (r) => r,
      );
    } catch (e) {
      if (!isCancelled(e)) toast.error(errMsg(e));
    } finally {
      setProgress(null);
    }
  };

  return (
    <ToolLayout
      ready={!!pdf}
      main={
        <PdfLoader state={state} title="Drop a PDF to redact">
          {(p) => (
            <div className="flex flex-col gap-4">
              <FileCard
                name={p.name}
                size={p.size}
                pages={p.pageCount}
                onClear={state.clear}
                extra={
                  <>
                    {pageBoxes.length > 0 && <Badge tone="err">{pageBoxes.length} on this page</Badge>}
                    <PageNav page={pageNo} count={p.pageCount} onChange={setPageNo} />
                  </>
                }
              />
              <div className="flex justify-center">
                {view ? (
                  <div
                    ref={surface}
                    onPointerDown={start}
                    className="relative cursor-crosshair touch-none shadow-[0_8px_40px_rgb(0_0_0/0.6)] select-none"
                    style={{ width: view.w, height: view.h }}
                  >
                    <img src={view.url} alt="" className="pointer-events-none absolute inset-0 h-full w-full" draggable={false} />
                    {[...pageBoxes, ...(draft ? [draft] : [])].map((b) => (
                      <div
                        key={b.id}
                        className={cx('group absolute bg-black', draft?.id === b.id ? 'opacity-70 outline-1 outline-coral outline-dashed' : 'opacity-90')}
                        style={{ left: `${b.x * 100}%`, top: `${b.y * 100}%`, width: `${b.w * 100}%`, height: `${b.h * 100}%` }}
                      >
                        {draft?.id !== b.id && (
                          <button
                            type="button"
                            title="Remove box"
                            onPointerDown={(e) => e.stopPropagation()}
                            onClick={() => setBoxes((all) => ({ ...all, [pageNo]: (all[pageNo] ?? []).filter((x) => x.id !== b.id) }))}
                            className="absolute -top-2 -right-2 flex size-4 items-center justify-center rounded-full bg-warn text-white opacity-0 shadow transition-opacity group-hover:opacity-100"
                          >
                            <X className="size-3" />
                          </button>
                        )}
                      </div>
                    ))}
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
          <div className="flex items-start gap-2.5 rounded-xl border border-line bg-card p-3 text-small leading-relaxed text-muted">
            <Square className="mt-0.5 size-3.5 shrink-0 fill-current text-fg" />
            <span>Drag on the page to draw blackout boxes. Hover a box to remove it. Move between pages with the arrows.</span>
          </div>
          <div className="flex items-center justify-between text-small">
            <span className="text-muted">
              {total} box{total === 1 ? '' : 'es'} on {pagesWith} page{pagesWith === 1 ? '' : 's'}
            </span>
            <span className="flex gap-1">
              <Button size="sm" variant="ghost" icon={<Eraser className="size-3.5" />} disabled={!pageBoxes.length} onClick={() => setBoxes((b) => ({ ...b, [pageNo]: [] }))}>
                Page
              </Button>
              <Button size="sm" variant="ghost" icon={<Trash2 className="size-3.5" />} disabled={!total} onClick={() => setBoxes({})}>
                All
              </Button>
            </span>
          </div>
          <Field label="Quality of redacted pages">
            <Segmented
              full
              size="sm"
              value={dpi}
              onChange={setDpi}
              options={[
                { value: '150', label: '150 DPI' },
                { value: '200', label: '200 DPI' },
                { value: '300', label: '300 DPI' },
              ]}
            />
          </Field>
          <Switch checked={stripMeta} onChange={setStripMeta} label="Remove document metadata" hint="Title, author, software, XMP" />
          {progress != null && <Progress value={progress * 100} />}
          <HeaderAction inline>
            <Button variant="primary" icon={<ShieldCheck className="size-4" />} disabled={!pdf || !total} loading={progress != null} onClick={() => void apply()}>
              Redact &amp; save
            </Button>
          </HeaderAction>
          <p className="text-small leading-relaxed text-subtle">
            Pages with boxes are flattened into images with the black areas burned in, so the hidden text cannot be copied, searched or recovered. Other pages are left untouched. Form fields are flattened first.
          </p>
        </>
      }
    />
  );
}
