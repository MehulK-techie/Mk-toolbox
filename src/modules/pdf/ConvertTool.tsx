import { useEffect, useRef, useState } from 'react';
import { PDFDict, PDFDocument, PDFName, PDFString, PDFHexString } from '@cantoo/pdf-lib';
import { Eraser, FileImage, FileText, GripVertical, Images, ScanText, Trash2, Type } from 'lucide-react';
import { Badge, Button, CopyButton, cx, Dropzone, Field, Progress, Segmented, Switch, useToast } from '../../components/ui';
import { useIntent } from '../../lib/nav';
import { errMsg, formatBytes } from '../../lib/format';
import { canvasToBytes, isImage, loadPdfLib, parseRanges, PDF_FILTER, readFile, renderPage, savePdf } from '../../lib/pdf';
import { recognize, type OcrLang } from '../../lib/ocr';
import { useSystem } from '../../lib/system';
import { pickFolder, revealPath, safeFileName, saveBytes, stripExt, writeFilesToFolder } from '../../lib/tauri';
import { FileCard, PdfLoader, ToolLayout, usePdfFile } from './common';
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
          value={mode}
          onChange={setMode}
          options={[
            { value: 'img2pdf', label: 'Images → PDF', icon: <Images className="size-3.5" /> },
            { value: 'pdf2img', label: 'PDF → Images', icon: <FileImage className="size-3.5" /> },
            { value: 'text', label: 'Extract text', icon: <Type className="size-3.5" /> },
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

interface Img {
  id: string;
  name: string;
  file: File;
  url: string;
  w: number;
  h: number;
}

const PAGE_SIZES = { fit: null, a4: [595.28, 841.89], letter: [612, 792] } as const;

function ImagesToPdf() {
  const toast = useToast();
  const [imgs, setImgs] = useState<Img[]>([]);
  const [size, setSize] = useState<keyof typeof PAGE_SIZES>('a4');
  const [margin, setMargin] = useState(true);
  const [busy, setBusy] = useState(false);
  const drag = useRef<number | null>(null);
  // The Home hub navigates here with mode=img2pdf, then hands over the images.
  useInbox('pdf:images', (f) => void add(f));

  const add = async (files: File[]) => {
    const next: Img[] = [];
    for (const f of files.filter(isImage)) {
      try {
        const bmp = await createImageBitmap(f);
        next.push({ id: crypto.randomUUID(), name: f.name, file: f, url: URL.createObjectURL(f), w: bmp.width, h: bmp.height });
        bmp.close();
      } catch {
        toast.error(`Can’t read ${f.name}`);
      }
    }
    setImgs((i) => [...i, ...next]);
  };

  const build = async () => {
    setBusy(true);
    try {
      const doc = await PDFDocument.create();
      for (const im of imgs) {
        // pdf-lib embeds JPEG/PNG; everything else (WebP, GIF, …) goes via canvas.
        const bytes = await readFile(im.file);
        let embedded;
        if (/jpe?g$/i.test(im.file.type) || /\.jpe?g$/i.test(im.name)) embedded = await doc.embedJpg(bytes);
        else if (im.file.type === 'image/png' || /\.png$/i.test(im.name)) embedded = await doc.embedPng(bytes);
        else {
          const bmp = await createImageBitmap(im.file);
          const c = document.createElement('canvas');
          c.width = bmp.width;
          c.height = bmp.height;
          c.getContext('2d')!.drawImage(bmp, 0, 0);
          bmp.close();
          embedded = await doc.embedPng(await canvasToBytes(c, 'image/png'));
        }
        const fixed = PAGE_SIZES[size];
        if (!fixed) {
          const p = doc.addPage([im.w * 0.75, im.h * 0.75]); // 96 dpi -> pt
          p.drawImage(embedded, { x: 0, y: 0, width: p.getWidth(), height: p.getHeight() });
        } else {
          const landscape = im.w > im.h;
          const [pw, ph] = landscape ? [fixed[1], fixed[0]] : [fixed[0], fixed[1]];
          const p = doc.addPage([pw, ph]);
          const m = margin ? 28 : 0;
          const s = Math.min((pw - m * 2) / im.w, (ph - m * 2) / im.h);
          const w = im.w * s,
            h = im.h * s;
          p.drawImage(embedded, { x: (pw - w) / 2, y: (ph - h) / 2, width: w, height: h });
        }
      }
      doc.setCreator('MK Toolbox');
      const bytes = await savePdf(doc);
      const path = await saveBytes(imgs.length === 1 ? `${safeFileName(stripExt(imgs[0].name))}.pdf` : 'images.pdf', bytes, PDF_FILTER);
      if (path) toast.ok(`Created ${imgs.length}-page PDF · ${formatBytes(bytes.length)}`, { label: 'Show', run: () => void revealPath(path) });
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <ToolLayout
      ready={imgs.length > 0}
      main={
        <div className="flex flex-col gap-4">
          <Dropzone compact={imgs.length > 0} accept="image/png,image/jpeg,image/webp,image/gif,image/bmp,.png,.jpg,.jpeg,.webp" onFiles={(f) => void add(f)} title={imgs.length ? 'Add more images' : 'Drop PNG, JPG or WebP images'} subtitle="Each image becomes one page; drag to reorder" />
          <div className="grid gap-3" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(130px, 1fr))' }}>
            {imgs.map((im, i) => (
              <div
                key={im.id}
                draggable
                onDragStart={() => (drag.current = i)}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  const from = drag.current;
                  if (from == null || from === i) return;
                  setImgs((arr) => {
                    const a = [...arr];
                    const [m] = a.splice(from, 1);
                    a.splice(i, 0, m);
                    return a;
                  });
                  drag.current = null;
                }}
                className="group relative flex flex-col gap-1.5"
              >
                <div className="checker relative aspect-[3/4] overflow-hidden rounded-lg border border-line p-1.5 group-hover:border-line-strong">
                  <img src={im.url} alt="" className="h-full w-full object-contain" draggable={false} />
                  <GripVertical className="absolute top-1.5 left-1 size-3.5 text-white/60 opacity-0 group-hover:opacity-100" />
                  <button
                    type="button"
                    onClick={() => {
                      URL.revokeObjectURL(im.url);
                      setImgs((a) => a.filter((x) => x.id !== im.id));
                    }}
                    className="absolute top-1.5 right-1.5 rounded bg-black/70 p-1 text-white/80 opacity-0 group-hover:opacity-100 hover:text-white"
                  >
                    <Trash2 className="size-3" />
                  </button>
                </div>
                <div className="flex items-center gap-1.5 text-[11px]">
                  <span className="font-mono text-fg">{i + 1}</span>
                  <span className="truncate text-subtle">{im.name}</span>
                </div>
              </div>
            ))}
          </div>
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
          {size !== 'fit' && <Switch checked={margin} onChange={setMargin} label="Margins" hint="Auto-rotates to landscape for wide images" />}
          <Button variant="primary" size="lg" icon={<FileText className="size-4" />} disabled={!imgs.length} loading={busy} onClick={() => void build()}>
            Create PDF ({imgs.length})
          </Button>
          {imgs.length > 0 && (
            <Button variant="ghost" onClick={() => setImgs([])}>
              Clear
            </Button>
          )}
        </>
      }
    />
  );
}

// ---------------------------------------------------------- PDF -> Images

function PdfToImages({ state }: { state: ReturnType<typeof usePdfFile> }) {
  const toast = useToast();
  const [dpi, setDpi] = useState<'72' | '150' | '300'>('150');
  const [fmt, setFmt] = useState<'png' | 'jpg'>('png');
  const [all, setAll] = useState(true);
  const [range, setRange] = useState('1');
  const [progress, setProgress] = useState<number | null>(null);
  const pdf = state.pdf;

  const run = async () => {
    if (!pdf) return;
    try {
      const pages = all ? Array.from({ length: pdf.pageCount }, (_, i) => i) : parseRanges(range, pdf.pageCount).flat();
      const folder = await pickFolder('Choose a folder for the page images');
      if (!folder) return;
      setProgress(0);
      const base = safeFileName(stripExt(pdf.name));
      const pad = String(pdf.pageCount).length;
      for (let k = 0; k < pages.length; k++) {
        const page = await pdf.doc.getPage(pages[k] + 1);
        const canvas = await renderPage(page, Number(dpi) / 72);
        const data = await canvasToBytes(canvas, fmt === 'png' ? 'image/png' : 'image/jpeg', 0.92);
        canvas.width = canvas.height = 0;
        page.cleanup();
        await writeFilesToFolder(folder, [{ name: `${base}-p${String(pages[k] + 1).padStart(pad, '0')}.${fmt}`, data }]);
        setProgress((k + 1) / pages.length);
      }
      toast.ok(`Exported ${pages.length} page image(s)`, { label: 'Open folder', run: () => void revealPath(folder) });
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
              <p className="text-[12px] text-muted">
                Pages are rendered locally with pdf.js. At {dpi} DPI an A4 page is about {Math.round((8.27 * Number(dpi)) | 0)}×{Math.round(11.69 * Number(dpi))} px.
              </p>
            </div>
          )}
        </PdfLoader>
      }
      side={
        <>
          <Field label="Resolution">
            <Segmented
              full
              size="sm"
              value={dpi}
              onChange={setDpi}
              options={[
                { value: '72', label: '72 DPI' },
                { value: '150', label: '150 DPI' },
                { value: '300', label: '300 DPI' },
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
                { value: 'png', label: 'PNG (lossless)' },
                { value: 'jpg', label: 'JPG (smaller)' },
              ]}
            />
          </Field>
          <Switch checked={all} onChange={setAll} label="All pages" />
          {!all && <input className="input font-mono" value={range} onChange={(e) => setRange(e.target.value)} placeholder="1-3, 5" />}
          <Button variant="primary" size="lg" icon={<FileImage className="size-4" />} disabled={!pdf} loading={progress != null} onClick={() => void run()}>
            Export images
          </Button>
        </>
      }
    />
  );
}

// ------------------------------------------------------------ Extract text

function ExtractText({ state }: { state: ReturnType<typeof usePdfFile> }) {
  const toast = useToast();
  const { has } = useSystem();
  const [ocr, setOcr] = useState(true);
  const [langs, setLangs] = useState<OcrLang[]>(['eng']);
  const [text, setText] = useState('');
  const [progress, setProgress] = useState<{ p: number; label: string } | null>(null);
  const [ocrPages, setOcrPages] = useState(0);
  const pdf = state.pdf;

  useEffect(() => {
    setText('');
    setOcrPages(0);
  }, [pdf]);

  const run = async () => {
    if (!pdf) return;
    setText('');
    let ocrCount = 0;
    const parts: string[] = [];
    try {
      for (let n = 1; n <= pdf.pageCount; n++) {
        setProgress({ p: (n - 1) / pdf.pageCount, label: `Reading page ${n} of ${pdf.pageCount}` });
        const page = await pdf.doc.getPage(n);
        const content = await page.getTextContent();
        let pageText = '';
        for (const item of content.items) {
          if ('str' in item) pageText += item.str + (item.hasEOL ? '\n' : '');
        }
        pageText = pageText.replace(/[ \t]+\n/g, '\n').trim();
        if (ocr && pageText.replace(/\s/g, '').length < 25) {
          setProgress({ p: (n - 1) / pdf.pageCount, label: `OCR on page ${n} (scanned)…` });
          const canvas = await renderPage(page, 2.5);
          const res = await recognize(canvas, { langs, engine: 'auto', nativeAvailable: has('tesseract') });
          pageText = res.text;
          ocrCount++;
        }
        page.cleanup();
        parts.push(pdf.pageCount > 1 ? `--- Page ${n} ---\n${pageText}` : pageText);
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
              <textarea className="textarea min-h-[420px] flex-1" value={text} onChange={(e) => setText(e.target.value)} placeholder="Extracted text appears here — editable." />
            </div>
          )}
        </PdfLoader>
      }
      side={
        <>
          <Switch checked={ocr} onChange={setOcr} label="OCR fallback" hint="Runs on pages with no text layer (scans)" />
          {ocr && (
            <Field label="OCR languages">
              <div className="flex gap-2">
                {(['eng', 'hin'] as OcrLang[]).map((l) => (
                  <button
                    key={l}
                    type="button"
                    onClick={() => setLangs((ls) => (ls.includes(l) ? (ls.length > 1 ? ls.filter((x) => x !== l) : ls) : [...ls, l]))}
                    className={cx('h-7 flex-1 rounded-lg border text-[12px] transition-colors', langs.includes(l) ? 'border-accent/50 bg-accent/10 text-fg' : 'border-line text-muted hover:text-fg')}
                  >
                    {l === 'eng' ? 'English' : 'हिन्दी Hindi'}
                  </button>
                ))}
              </div>
            </Field>
          )}
          <Button variant="primary" size="lg" icon={<ScanText className="size-4" />} disabled={!pdf} loading={!!progress} onClick={() => void run()}>
            Extract text
          </Button>
          <div className="flex gap-2">
            <CopyButton text={text} label="Copy text" size="md" />
            <Button
              disabled={!text}
              onClick={async () => {
                const path = await saveBytes(`${safeFileName(stripExt(pdf?.name ?? 'text'))}.txt`, text, [{ name: 'Text', extensions: ['txt'] }]);
                if (path) toast.ok('Saved', { label: 'Show', run: () => void revealPath(path) });
              }}
            >
              Save .txt
            </Button>
          </div>
        </>
      }
    />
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
