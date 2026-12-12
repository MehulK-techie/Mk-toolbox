import { useEffect, useRef, useState, type ReactNode } from 'react';
import { PDFDict, PDFDocument, PDFName, PDFString, PDFHexString, rgb, StandardFonts } from '@cantoo/pdf-lib';
import { CheckSquare, Eraser, FileDown, FileImage, FileText, ImagePlus, Images, NotebookPen, RotateCcw, RotateCw, ScanText, Square, Trash2, Type } from 'lucide-react';
import { Badge, Button, CopyButton, cx, Dropzone, Field, Progress, Segmented, Slider, Switch, useToast } from '../../components/ui';
import { useIntent, useNav } from '../../lib/nav';
import { errMsg, formatBytes, uid } from '../../lib/format';
import { canvasToBytes, isImage, loadPdfLib, parseRanges, PDF_FILTER, readFile, renderPage, savePdf } from '../../lib/pdf';
import { recognize, type OcrLang } from '../../lib/ocr';
import { pageMarkdown, pageText } from '../../lib/pdfText';
import { encodeCanvas } from '../../lib/imageCodec';
import { sendToScratchpad } from '../../lib/scratchInbox';
import { useSystem } from '../../lib/system';
import { MOD } from '../../lib/platform';
import { pickFolder, revealPath, safeFileName, saveBytes, stripExt, writeFilesToFolder } from '../../lib/tauri';
import { FileCard, PageThumb, PdfLoader, ToolLayout, usePdfFile } from './common';
import { useInbox } from '../../lib/inbox';

type Mode = 'img2pdf' | 'pdf2img' | 'text' | 'meta';

export default function ConvertTool() {
  const intent = useIntent('pdf');
  const [mode, setMode] = useState<Mode>('img2pdf');
  useEffect(() => {
    const m = intent?.data.mode;
    if (m === 'img2pdf' || m === 'pdf2img' || m === 'text' || m === 'meta') setMode(m);
  }, [intent?.seq, intent?.data.mode]);
  const state = usePdfFile(); // shared by the PDF-input modes
  useInbox('pdf:convert', (f) => void state.load(f[0]));

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center gap-3 border-b border-line px-6 py-2.5">
        <Segmented
          size="sm"
          scroll
          value={mode}
          onChange={setMode}
          options={[
            { value: 'img2pdf', label: 'Images → PDF', icon: <Images className="size-3.5" /> },
            { value: 'pdf2img', label: 'PDF → Images', icon: <FileImage className="size-3.5" /> },
            { value: 'text', label: 'PDF → Text / Markdown', icon: <Type className="size-3.5" /> },
            { value: 'meta', label: 'Metadata', icon: <Eraser className="size-3.5" /> },
          ]}
        />
      </div>
      <div className="flex min-h-0 flex-1 flex-col" hidden={mode !== 'img2pdf'}>
        <ImagesToPdf />
      </div>
      {mode === 'pdf2img' && <PdfToImages state={state} />}
      {mode === 'text' && <ExtractText state={state} />}
      {mode === 'meta' && <Metadata state={state} />}
    </div>
  );
}

// ---------------------------------------------------------- Images -> PDF

type Rot = 0 | 90 | 180 | 270;
interface Img {
  id: string;
  name: string;
  file: File;
  url: string;
  w: number;
  h: number;
  rot: Rot;
}

const PAGE_SIZES = { a4: [595.28, 841.89], letter: [612, 792], fit: null } as const;
const MARGINS = { none: 0, small: 18, normal: 36 } as const;
const turn = (r: Rot, by: number) => ((((r + by) % 360) + 360) % 360) as Rot;

/**
 * Scale that keeps an image fitted (object-contain) in a 3:4 card still inside
 * the card after a quarter turn. `r` is the image's width / height.
 */
function quarterFit(r: number, cardAspect = 0.75): number {
  const [rw, rh] = r > cardAspect ? [cardAspect, cardAspect / r] : [r, 1];
  return Math.min(1, cardAspect / rh, 1 / rw);
}

/** The image drawn upright on a canvas with its rotation applied. */
async function rotatedCanvas(im: Img): Promise<HTMLCanvasElement> {
  const bmp = await createImageBitmap(im.file, { imageOrientation: 'from-image' });
  const quarter = im.rot === 90 || im.rot === 270;
  const c = document.createElement('canvas');
  c.width = quarter ? bmp.height : bmp.width;
  c.height = quarter ? bmp.width : bmp.height;
  const g = c.getContext('2d')!;
  g.translate(c.width / 2, c.height / 2);
  g.rotate((im.rot * Math.PI) / 180);
  g.drawImage(bmp, -bmp.width / 2, -bmp.height / 2);
  bmp.close();
  return c;
}

function ImagesToPdf() {
  const toast = useToast();
  const [imgs, setImgs] = useState<Img[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [size, setSize] = useState<keyof typeof PAGE_SIZES>('a4');
  const [margin, setMargin] = useState<keyof typeof MARGINS>('small');
  const [numbers, setNumbers] = useState(false);
  const [busy, setBusy] = useState<number | null>(null);
  const [drag, setDrag] = useState<{ id: string; at: number | null } | null>(null);
  const last = useRef<number | null>(null);
  // The Home hub navigates here with mode=img2pdf, then hands over the images.
  useInbox('pdf:images', (f) => void add(f));

  const add = async (files: File[]) => {
    const next: Img[] = [];
    for (const f of files.filter(isImage)) {
      try {
        const bmp = await createImageBitmap(f, { imageOrientation: 'from-image' });
        next.push({ id: uid('img'), name: f.name, file: f, url: URL.createObjectURL(f), w: bmp.width, h: bmp.height, rot: 0 });
        bmp.close();
      } catch {
        toast.error(`Can’t read ${f.name}`);
      }
    }
    setImgs((i) => [...i, ...next]);
  };

  const rotate = (ids: string[] | 'all', by: number) => setImgs((a) => a.map((im) => (ids === 'all' || ids.includes(im.id) ? { ...im, rot: turn(im.rot, by) } : im)));
  const remove = (ids: string[]) => {
    setImgs((a) => {
      a.filter((im) => ids.includes(im.id)).forEach((im) => URL.revokeObjectURL(im.url));
      return a.filter((im) => !ids.includes(im.id));
    });
    setSelected((s) => new Set([...s].filter((id) => !ids.includes(id))));
  };
  const clear = () => {
    imgs.forEach((im) => URL.revokeObjectURL(im.url));
    setImgs([]);
    setSelected(new Set());
  };

  const toggle = (i: number, id: string, e: React.MouseEvent) => {
    setSelected((s) => {
      const next = new Set(s);
      if (e.shiftKey && last.current != null) {
        const [a, b] = [last.current, i].sort((x, y) => x - y);
        for (let j = a; j <= b; j++) next.add(imgs[j].id);
      } else if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
    last.current = i;
  };

  const moveTo = (id: string, at: number) =>
    setImgs((arr) => {
      const from = arr.findIndex((x) => x.id === id);
      if (from < 0) return arr;
      const a = [...arr];
      const [m] = a.splice(from, 1);
      a.splice(at > from ? at - 1 : at, 0, m);
      return a;
    });

  const build = async () => {
    setBusy(0);
    try {
      const doc = await PDFDocument.create();
      const font = numbers ? await doc.embedFont(StandardFonts.Helvetica) : null;
      for (let k = 0; k < imgs.length; k++) {
        const im = imgs[k];
        const isJpg = /jpe?g$/i.test(im.file.type) || /\.jpe?g$/i.test(im.name);
        const isPng = im.file.type === 'image/png' || /\.png$/i.test(im.name);
        // pdf-lib embeds JPEG/PNG as-is; rotated or other formats go through a canvas.
        let embedded;
        if (im.rot === 0 && isJpg) embedded = await doc.embedJpg(await readFile(im.file));
        else if (im.rot === 0 && isPng) embedded = await doc.embedPng(await readFile(im.file));
        else {
          const c = await rotatedCanvas(im);
          embedded = isJpg ? await doc.embedJpg(await canvasToBytes(c, 'image/jpeg', 0.92)) : await doc.embedPng(await canvasToBytes(c, 'image/png'));
          c.width = c.height = 0;
        }
        const quarter = im.rot === 90 || im.rot === 270;
        const [iw, ih] = quarter ? [im.h, im.w] : [im.w, im.h];
        const fixed = PAGE_SIZES[size];
        let page;
        if (!fixed) {
          page = doc.addPage([iw * 0.75, ih * 0.75]); // 96 dpi → pt
          page.drawImage(embedded, { x: 0, y: 0, width: page.getWidth(), height: page.getHeight() });
        } else {
          const [pw, ph] = iw > ih ? [fixed[1], fixed[0]] : [fixed[0], fixed[1]];
          page = doc.addPage([pw, ph]);
          const m = MARGINS[margin];
          const foot = numbers ? Math.max(0, 22 - m) : 0; // keep the number clear of the image
          const s = Math.min((pw - m * 2) / iw, (ph - m * 2 - foot) / ih);
          const w = iw * s;
          const h = ih * s;
          page.drawImage(embedded, { x: (pw - w) / 2, y: (ph - h + foot) / 2, width: w, height: h });
        }
        if (font) {
          const label = `${k + 1} / ${imgs.length}`;
          const fs = 9;
          const tw = font.widthOfTextAtSize(label, fs);
          page.drawText(label, { x: (page.getWidth() - tw) / 2, y: Math.max(8, Math.min(14, MARGINS[margin] / 2)), size: fs, font, color: rgb(0.35, 0.35, 0.4) });
        }
        setBusy((k + 1) / imgs.length);
      }
      doc.setCreator('MK Toolbox');
      const bytes = await savePdf(doc);
      const path = await saveBytes(imgs.length === 1 ? `${safeFileName(stripExt(imgs[0].name))}.pdf` : 'images.pdf', bytes, PDF_FILTER);
      if (path) toast.ok(`Created ${imgs.length}-page PDF · ${formatBytes(bytes.length)}`, { label: 'Show', run: () => void revealPath(path) });
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setBusy(null);
    }
  };

  const sel = [...selected];
  const allSelected = imgs.length > 0 && sel.length === imgs.length;

  return (
    <ToolLayout
      ready={imgs.length > 0}
      main={
        <div className="flex flex-col gap-4">
          {imgs.length === 0 ? (
            <Dropzone accept="image/png,image/jpeg,image/webp,image/gif,image/bmp,image/avif,.png,.jpg,.jpeg,.webp,.avif" onFiles={(f) => void add(f)} title="Drop PNG, JPG or WebP images" subtitle="Each image becomes one page: reorder, rotate and remove them before exporting" icon={<ImagePlus className="size-4" />} />
          ) : (
            <>
              {/* Selection + bulk actions */}
              <div className="sticky top-0 z-10 -mx-1 flex flex-wrap items-center gap-1.5 rounded-xl border border-line bg-panel-2/95 px-2 py-1.5 backdrop-blur">
                <Button size="sm" variant="ghost" icon={allSelected ? <CheckSquare className="size-3.5" /> : <Square className="size-3.5" />} onClick={() => setSelected(allSelected ? new Set() : new Set(imgs.map((i) => i.id)))}>
                  {allSelected ? 'Select none' : 'Select all'}
                </Button>
                {sel.length > 0 && (
                  <>
                    <Badge tone="accent">{sel.length} selected</Badge>
                    <Button size="sm" variant="ghost" icon={<RotateCcw className="size-3.5" />} onClick={() => rotate(sel, -90)} title="Rotate selected 90° left">
                      Rotate selected
                    </Button>
                    <Button size="sm" variant="ghost" icon={<RotateCw className="size-3.5" />} onClick={() => rotate(sel, 90)} title="Rotate selected 90° right" aria-label="Rotate selected right" />
                    <Button size="sm" variant="ghost" icon={<Trash2 className="size-3.5" />} onClick={() => remove(sel)}>
                      Remove
                    </Button>
                  </>
                )}
                <span className="ml-auto flex items-center gap-1">
                  <span className="hidden text-[11.5px] text-subtle sm:inline">Apply rotation to all</span>
                  <Button size="sm" variant="ghost" icon={<RotateCcw className="size-3.5" />} onClick={() => rotate('all', -90)} title="Rotate every image 90° left" aria-label="Rotate all left" />
                  <Button size="sm" variant="ghost" icon={<RotateCw className="size-3.5" />} onClick={() => rotate('all', 90)} title="Rotate every image 90° right" aria-label="Rotate all right" />
                </span>
              </div>

              <div
                className="grid gap-4"
                style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(140px, 1fr))' }}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  if (drag?.at != null) moveTo(drag.id, drag.at);
                  setDrag(null);
                }}
              >
                {imgs.map((im, i) => {
                  const isSel = selected.has(im.id);
                  const quarter = im.rot === 90 || im.rot === 270;
                  return (
                    <div
                      key={im.id}
                      draggable
                      onDragStart={(e) => {
                        setDrag({ id: im.id, at: null });
                        e.dataTransfer.effectAllowed = 'move';
                        e.dataTransfer.setData('text/plain', im.id);
                      }}
                      onDragEnd={() => setDrag(null)}
                      onDragOver={(e) => {
                        e.preventDefault();
                        const r = e.currentTarget.getBoundingClientRect();
                        const at = e.clientX < r.left + r.width / 2 ? i : i + 1;
                        if (drag && drag.at !== at) setDrag({ ...drag, at });
                      }}
                      onClick={(e) => toggle(i, im.id, e)}
                      className={cx('group animate-rise relative flex flex-col gap-1.5', drag?.id === im.id && 'opacity-40')}
                      style={{ animationDelay: `${Math.min(i, 12) * 25}ms` }}
                    >
                      {drag && drag.at === i && <span className="absolute top-0 -left-2.5 h-full w-[3px] rounded-full bg-accent" />}
                      {drag && drag.at === i + 1 && i === imgs.length - 1 && <span className="absolute top-0 -right-2.5 h-full w-[3px] rounded-full bg-accent" />}
                      <div
                        className={cx(
                          'checker relative flex aspect-[3/4] items-center justify-center overflow-hidden rounded-lg border p-2 transition-[border-color,box-shadow] duration-150',
                          isSel ? 'border-accent ring-2 ring-accent/30' : 'border-line group-hover:border-line-strong',
                        )}
                      >
                        <img
                          src={im.url}
                          alt=""
                          draggable={false}
                          className="max-h-full max-w-full object-contain transition-transform duration-300 ease-[var(--ease-out-expo)]"
                          style={{ transform: `rotate(${im.rot}deg) scale(${quarter ? quarterFit(im.w / im.h) : 1})` }}
                        />
                        <span className={cx('absolute top-1.5 left-1.5 flex size-4 items-center justify-center rounded border text-[10px] transition-opacity', isSel ? 'border-accent bg-accent text-accent-ink' : 'border-white/40 bg-black/50 opacity-0 group-hover:opacity-100')}>
                          {isSel && '✓'}
                        </span>
                        <span className="absolute bottom-1.5 left-1.5 rounded-md bg-black/75 px-1.5 py-0.5 font-mono text-[10.5px] text-white">{i + 1}</span>
                        <div className="absolute right-1.5 bottom-1.5 flex gap-0.5 rounded-md bg-black/75 p-0.5 opacity-0 backdrop-blur transition-opacity group-hover:opacity-100 focus-within:opacity-100">
                          <MiniBtn label="Rotate left (−90°)" onClick={() => rotate([im.id], -90)}>
                            <RotateCcw className="size-3" />
                          </MiniBtn>
                          <MiniBtn label="Rotate right (+90°)" onClick={() => rotate([im.id], 90)}>
                            <RotateCw className="size-3" />
                          </MiniBtn>
                          <MiniBtn label="Remove" onClick={() => remove([im.id])}>
                            <Trash2 className="size-3" />
                          </MiniBtn>
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 px-0.5 text-[11px]">
                        <span className="truncate text-subtle" title={im.name}>
                          {im.name}
                        </span>
                        {im.rot !== 0 && <span className="ml-auto shrink-0 font-mono text-accent">{im.rot}°</span>}
                      </div>
                    </div>
                  );
                })}
              </div>
              <Dropzone compact accept="image/png,image/jpeg,image/webp,image/gif,image/bmp,image/avif,.png,.jpg,.jpeg,.webp,.avif" onFiles={(f) => void add(f)} title="Add more images" subtitle={`Click to select, Shift-click for a range · drag to reorder · ${MOD}+click works too`} />
            </>
          )}
        </div>
      }
      side={
        <>
          <Field label="Page size">
            <Segmented
              full
              size="sm"
              value={size}
              onChange={setSize}
              options={[
                { value: 'a4', label: 'A4' },
                { value: 'letter', label: 'Letter' },
                { value: 'fit', label: 'Fit image' },
              ]}
            />
          </Field>
          {size !== 'fit' && (
            <Field label="Margins" hint="Wide images get landscape pages">
              <Segmented
                full
                size="sm"
                value={margin}
                onChange={setMargin}
                options={[
                  { value: 'none', label: 'None' },
                  { value: 'small', label: 'Small' },
                  { value: 'normal', label: 'Normal' },
                ]}
              />
            </Field>
          )}
          <Switch checked={numbers} onChange={setNumbers} label="Page numbers" hint="“1 / N” centred in the footer" />
          {busy != null && <Progress value={busy * 100} />}
          <Button variant="primary" size="lg" icon={<FileText className="size-4" />} disabled={!imgs.length} loading={busy != null} onClick={() => void build()}>
            Create PDF ({imgs.length} page{imgs.length === 1 ? '' : 's'})
          </Button>
          {imgs.length > 0 && (
            <Button variant="ghost" onClick={clear}>
              Clear all
            </Button>
          )}
        </>
      }
    />
  );
}

function MiniBtn({ label, onClick, children }: { label: string; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
      className="rounded p-1 text-white/80 transition-[background-color,color,transform] hover:bg-white/15 hover:text-white active:scale-90"
    >
      {children}
    </button>
  );
}

// ---------------------------------------------------------- PDF -> Images

type ImgFmt = 'png' | 'jpeg' | 'webp';

function PdfToImages({ state }: { state: ReturnType<typeof usePdfFile> }) {
  const toast = useToast();
  const [dpi, setDpi] = useState<'96' | '150' | '300' | '600'>('150');
  const [fmt, setFmt] = useState<ImgFmt>('png');
  const [quality, setQuality] = useState(90);
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const [range, setRange] = useState('');
  const [progress, setProgress] = useState<number | null>(null);
  const pdf = state.pdf;

  useEffect(() => {
    setPicked(new Set());
    setRange('');
  }, [pdf]);

  const pages = pdf ? (picked.size ? [...picked].sort((a, b) => a - b) : Array.from({ length: pdf.pageCount }, (_, i) => i + 1)) : [];

  const applyRange = () => {
    if (!pdf) return;
    try {
      setPicked(new Set(parseRanges(range, pdf.pageCount).flat().map((i) => i + 1)));
    } catch (e) {
      toast.error(errMsg(e));
    }
  };

  const run = async () => {
    if (!pdf) return;
    try {
      const folder = await pickFolder('Choose a folder for the page images');
      if (!folder) return;
      setProgress(0);
      const base = safeFileName(stripExt(pdf.name));
      const pad = String(pdf.pageCount).length;
      const ext = fmt === 'jpeg' ? 'jpg' : fmt;
      for (let k = 0; k < pages.length; k++) {
        const page = await pdf.doc.getPage(pages[k]);
        const canvas = await renderPage(page, Number(dpi) / 72);
        const data = await encodeCanvas(canvas, fmt, quality);
        canvas.width = canvas.height = 0;
        page.cleanup();
        await writeFilesToFolder(folder, [{ name: `${base}-p${String(pages[k]).padStart(pad, '0')}.${ext}`, data }]);
        setProgress((k + 1) / pages.length);
      }
      toast.ok(`Exported ${pages.length} page image${pages.length === 1 ? '' : 's'}`, { label: 'Open folder', run: () => void revealPath(folder) });
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setProgress(null);
    }
  };

  return (
    <ToolLayout
      ready={!!pdf}
      main={
        <PdfLoader state={state} title="Drop a PDF to export as images">
          {(p) => (
            <div className="flex flex-col gap-4">
              <FileCard name={p.name} size={p.size} pages={p.pageCount} onClear={state.clear} />
              {progress != null && <Progress value={progress * 100} />}
              <div className="flex flex-wrap items-center gap-2">
                <Button size="sm" variant="ghost" icon={picked.size === p.pageCount ? <CheckSquare className="size-3.5" /> : <Square className="size-3.5" />} onClick={() => setPicked(picked.size === p.pageCount ? new Set() : new Set(Array.from({ length: p.pageCount }, (_, i) => i + 1)))}>
                  {picked.size === p.pageCount ? 'Select none' : 'Select all'}
                </Button>
                <form
                  className="flex items-center gap-1.5"
                  onSubmit={(e) => {
                    e.preventDefault();
                    applyRange();
                  }}
                >
                  <input className="input h-7 w-36 font-mono text-[12px]" placeholder="e.g. 1-3, 7" value={range} onChange={(e) => setRange(e.target.value)} />
                  <Button size="sm" type="submit" disabled={!range.trim()}>
                    Select range
                  </Button>
                </form>
                <span className="ml-auto text-[11.5px] text-subtle">{picked.size ? `${picked.size} selected` : 'No selection = every page'}</span>
              </div>
              <div className="grid gap-3" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(112px, 1fr))' }}>
                {Array.from({ length: p.pageCount }, (_, i) => i + 1).map((n) => {
                  const on = picked.has(n);
                  return (
                    <button
                      key={n}
                      type="button"
                      onClick={() =>
                        setPicked((s) => {
                          const next = new Set(s);
                          if (next.has(n)) next.delete(n);
                          else next.add(n);
                          return next;
                        })
                      }
                      className="group flex flex-col gap-1 text-left"
                    >
                      <div className={cx('relative aspect-[3/4] overflow-hidden rounded-lg border bg-white/[0.03] p-1 transition-[border-color,box-shadow]', on ? 'border-accent ring-2 ring-accent/30' : 'border-line group-hover:border-line-strong')}>
                        <PageThumb doc={p.doc} page={n} className="h-full w-full" px={160} />
                        <span className={cx('absolute top-1.5 left-1.5 flex size-4 items-center justify-center rounded border text-[10px]', on ? 'border-accent bg-accent text-accent-ink' : 'border-white/40 bg-black/50 opacity-0 group-hover:opacity-100')}>{on && '✓'}</span>
                      </div>
                      <span className="text-center font-mono text-[11px] text-subtle">{n}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </PdfLoader>
      }
      side={
        <>
          <Field label="Resolution" hint={pdf ? `A4 ≈ ${Math.round(8.27 * Number(dpi))}×${Math.round(11.69 * Number(dpi))} px` : undefined}>
            <Segmented
              full
              size="sm"
              value={dpi}
              onChange={setDpi}
              options={[
                { value: '96', label: '96' },
                { value: '150', label: '150' },
                { value: '300', label: '300' },
                { value: '600', label: '600 DPI' },
              ]}
            />
          </Field>
          <Field label="Format">
            <Segmented
              full
              size="sm"
              value={fmt}
              onChange={setFmt}
              options={[
                { value: 'png', label: 'PNG' },
                { value: 'jpeg', label: 'JPG' },
                { value: 'webp', label: 'WebP' },
              ]}
            />
          </Field>
          {fmt !== 'png' && <Slider label="Quality" min={50} max={100} value={quality} onChange={setQuality} format={(v) => `${v}%`} />}
          <Button variant="primary" size="lg" icon={<FileImage className="size-4" />} disabled={!pdf} loading={progress != null} onClick={() => void run()}>
            Export {picked.size ? `${picked.size} selected` : 'all'} page{pages.length === 1 ? '' : 's'}
          </Button>
          <p className="text-[11.5px] leading-relaxed text-subtle">Pages are rendered locally with pdf.js. Use 300 DPI for print, 600 DPI for tiny text or diagrams.</p>
        </>
      }
    />
  );
}

// ------------------------------------------------------ PDF -> Text / MD

function ExtractText({ state }: { state: ReturnType<typeof usePdfFile> }) {
  const toast = useToast();
  const nav = useNav();
  const { has } = useSystem();
  const [format, setFormat] = useState<'md' | 'txt'>('md');
  const [ocr, setOcr] = useState(true);
  const [langs, setLangs] = useState<OcrLang[]>(['eng']);
  const [range, setRange] = useState('');
  const [text, setText] = useState('');
  const [progress, setProgress] = useState<{ p: number; label: string } | null>(null);
  const [ocrPages, setOcrPages] = useState(0);
  const pdf = state.pdf;

  useEffect(() => {
    setText('');
    setOcrPages(0);
    setRange('');
  }, [pdf]);

  const run = async () => {
    if (!pdf) return;
    let list: number[];
    try {
      list = range.trim() ? parseRanges(range, pdf.pageCount).flat().map((i) => i + 1) : Array.from({ length: pdf.pageCount }, (_, i) => i + 1);
    } catch (e) {
      return toast.error(errMsg(e));
    }
    setText('');
    let ocrCount = 0;
    const parts: string[] = [];
    try {
      for (let k = 0; k < list.length; k++) {
        const n = list[k];
        setProgress({ p: k / list.length, label: `Reading page ${n} (${k + 1} of ${list.length})` });
        const page = await pdf.doc.getPage(n);
        let body = format === 'md' ? await pageMarkdown(page) : await pageText(page);
        if (ocr && body.replace(/\s/g, '').length < 25) {
          setProgress({ p: k / list.length, label: `OCR on page ${n} (scanned)…` });
          const canvas = await renderPage(page, 2.5);
          const res = await recognize(canvas, { langs, engine: 'auto', nativeAvailable: has('tesseract') });
          canvas.width = canvas.height = 0;
          body = res.text;
          ocrCount++;
        }
        page.cleanup();
        parts.push(list.length > 1 ? (format === 'md' ? `## Page ${n}\n\n${body}` : `--- Page ${n} ---\n${body}`) : body);
        setText(parts.join('\n\n'));
      }
      setOcrPages(ocrCount);
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setProgress(null);
    }
  };

  return (
    <ToolLayout
      ready={!!pdf}
      main={
        <PdfLoader state={state} title="Drop a PDF to extract its text">
          {(p) => (
            <div className="flex h-full flex-col gap-3">
              <FileCard name={p.name} size={p.size} pages={p.pageCount} onClear={state.clear} extra={ocrPages > 0 ? <Badge tone="accent">{ocrPages} page(s) via OCR</Badge> : undefined} />
              {progress && (
                <div className="flex flex-col gap-1.5">
                  <Progress value={progress.p * 100} />
                  <span className="text-[11.5px] text-subtle">{progress.label}</span>
                </div>
              )}
              <textarea className="textarea min-h-[420px] flex-1" value={text} onChange={(e) => setText(e.target.value)} placeholder={format === 'md' ? 'Markdown appears here: headings, lists and paragraphs rebuilt from the layout. Editable.' : 'Extracted text appears here. Editable.'} />
            </div>
          )}
        </PdfLoader>
      }
      side={
        <>
          <Field label="Output">
            <Segmented
              full
              size="sm"
              value={format}
              onChange={setFormat}
              options={[
                { value: 'md', label: 'Markdown' },
                { value: 'txt', label: 'Plain text' },
              ]}
            />
          </Field>
          <Field label="Pages" hint="Blank = all">
            <input className="input font-mono" placeholder={pdf ? `1-${pdf.pageCount}` : '1-5'} value={range} onChange={(e) => setRange(e.target.value)} />
          </Field>
          <Switch checked={ocr} onChange={setOcr} label="OCR fallback" hint="Runs on pages with no text layer (scans)" />
          {ocr && <LangPicker langs={langs} onChange={setLangs} />}
          <Button variant="primary" size="lg" icon={<ScanText className="size-4" />} disabled={!pdf} loading={!!progress} onClick={() => void run()}>
            Extract {format === 'md' ? 'Markdown' : 'text'}
          </Button>
          <div className="grid grid-cols-2 gap-2">
            <CopyButton text={text} label="Copy" size="md" />
            <Button
              disabled={!text}
              icon={<FileDown className="size-3.5" />}
              onClick={async () => {
                const ext = format === 'md' ? 'md' : 'txt';
                const path = await saveBytes(`${safeFileName(stripExt(pdf?.name ?? 'text'))}.${ext}`, text, [{ name: ext === 'md' ? 'Markdown' : 'Text', extensions: [ext] }]);
                if (path) toast.ok('Saved', { label: 'Show', run: () => void revealPath(path) });
              }}
            >
              Save .{format === 'md' ? 'md' : 'txt'}
            </Button>
          </div>
          <Button
            disabled={!text}
            icon={<NotebookPen className="size-3.5" />}
            onClick={() => {
              sendToScratchpad(text, pdf ? stripExt(pdf.name) : undefined);
              nav.go('scratch', 'notes');
            }}
          >
            Send to Scratchpad
          </Button>
        </>
      }
    />
  );
}

function LangPicker({ langs, onChange }: { langs: OcrLang[]; onChange: (l: OcrLang[]) => void }) {
  return (
    <Field label="OCR languages">
      <div className="flex gap-2">
        {(['eng', 'hin'] as OcrLang[]).map((l) => (
          <button
            key={l}
            type="button"
            onClick={() => onChange(langs.includes(l) ? (langs.length > 1 ? langs.filter((x) => x !== l) : langs) : [...langs, l])}
            className={cx('h-8 flex-1 rounded-lg border text-[12px] transition-[background-color,border-color,color,transform] active:scale-[0.97]', langs.includes(l) ? 'border-accent/50 bg-accent/10 text-fg' : 'border-line text-muted hover:text-fg')}
          >
            {l === 'eng' ? 'English' : 'हिन्दी Hindi'}
          </button>
        ))}
      </div>
    </Field>
  );
}

// ---------------------------------------------------------------- Metadata

const FIELDS = ['Title', 'Author', 'Subject', 'Keywords', 'Creator', 'Producer'] as const;
type MetaField = (typeof FIELDS)[number];

function readInfo(doc: PDFDocument): Record<MetaField | 'CreationDate' | 'ModDate', string> {
  const info = doc.context.lookup(doc.context.trailerInfo.Info);
  const out = { Title: '', Author: '', Subject: '', Keywords: '', Creator: '', Producer: '', CreationDate: '', ModDate: '' };
  if (info instanceof PDFDict) {
    for (const k of Object.keys(out) as (keyof typeof out)[]) {
      const v = info.lookup(PDFName.of(k));
      if (v instanceof PDFString || v instanceof PDFHexString) out[k] = v.decodeText();
    }
  }
  return out;
}

function Metadata({ state }: { state: ReturnType<typeof usePdfFile> }) {
  const toast = useToast();
  const pdf = state.pdf;
  const [meta, setMeta] = useState<ReturnType<typeof readInfo> | null>(null);
  const [hasXmp, setHasXmp] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setMeta(null);
    if (!pdf) return;
    loadPdfLib(pdf.bytes, { password: pdf.password })
      .then((d) => {
        setMeta(readInfo(d));
        setHasXmp(d.catalog.has(PDFName.of('Metadata')));
      })
      .catch((e) => toast.error(errMsg(e)));
  }, [pdf, toast]);

  const save = async (strip: boolean) => {
    if (!pdf || !meta) return;
    setBusy(true);
    try {
      const doc = await loadPdfLib(pdf.bytes, { password: pdf.password });
      const ctx = doc.context;
      if (strip) {
        const info = ctx.lookup(ctx.trailerInfo.Info);
        if (info instanceof PDFDict) for (const k of info.keys()) info.delete(k);
        doc.catalog.delete(PDFName.of('Metadata'));
        doc.catalog.delete(PDFName.of('PieceInfo'));
        for (const page of doc.getPages()) {
          page.node.delete(PDFName.of('Metadata'));
          page.node.delete(PDFName.of('PieceInfo'));
        }
      } else {
        doc.setTitle(meta.Title);
        doc.setAuthor(meta.Author);
        doc.setSubject(meta.Subject);
        doc.setKeywords(meta.Keywords ? meta.Keywords.split(/[,;]\s*/) : []);
        doc.setCreator(meta.Creator);
        doc.setProducer(meta.Producer);
        doc.catalog.delete(PDFName.of('Metadata')); // stale XMP would contradict the new values
      }
      const bytes = await savePdf(doc);
      const path = await saveBytes(`${safeFileName(stripExt(pdf.name))}${strip ? '-clean' : ''}.pdf`, bytes, PDF_FILTER);
      if (path) toast.ok(strip ? 'All metadata removed' : 'Metadata updated', { label: 'Show', run: () => void revealPath(path) });
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <ToolLayout
      ready={!!pdf}
      main={
        <PdfLoader state={state} title="Drop a PDF to inspect its metadata">
          {(p) => (
            <div className="flex flex-col gap-4">
              <FileCard name={p.name} size={p.size} pages={p.pageCount} onClear={state.clear} extra={hasXmp ? <Badge tone="warn">XMP metadata</Badge> : undefined} />
              {meta && (
                <div className="grid grid-cols-2 gap-4 rounded-xl border border-line bg-panel p-5">
                  {FIELDS.map((f) => (
                    <Field key={f} label={f}>
                      <input className="input" value={meta[f]} onChange={(e) => setMeta({ ...meta, [f]: e.target.value })} placeholder="—" />
                    </Field>
                  ))}
                  <Field label="Created">
                    <div className="input flex items-center font-mono text-[12px] text-muted">{meta.CreationDate || '—'}</div>
                  </Field>
                  <Field label="Modified">
                    <div className="input flex items-center font-mono text-[12px] text-muted">{meta.ModDate || '—'}</div>
                  </Field>
                </div>
              )}
            </div>
          )}
        </PdfLoader>
      }
      side={
        <>
          <Button variant="primary" size="lg" icon={<Eraser className="size-4" />} disabled={!meta} loading={busy} onClick={() => void save(true)}>
            Strip all metadata
          </Button>
          <Button size="lg" disabled={!meta} loading={busy} onClick={() => void save(false)}>
            Save edited fields
          </Button>
          <p className="text-[11.5px] leading-relaxed text-subtle">Strip removes the Info dictionary (title, author, software, dates), XMP packets and per-page private data.</p>
        </>
      }
    />
  );
}
