import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as RPointerEvent } from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { readClipboardImage } from '../../lib/clipboardImage';
import { Camera, ClipboardPaste, Crop, FileCheck2, FileDown, FileText, ScanText, Wand2, X } from 'lucide-react';
import { HeaderAction, Badge, Button, CopyButton, cx, Dropzone, Field, Progress, Segmented, Switch, ToolHeader, useToast, Workbench } from '../../components/ui';
import { isCancelled, runTask, saved } from '../../lib/activity';
import { useInbox } from '../../lib/inbox';
import { closePdf, isPasswordError, isPdf, openPdfJs, parseRanges, PDF_FILTER, readFile, renderPage, thumbnail } from '../../lib/pdf';
import { useNav } from '../../lib/nav';
import { layoutText, recognize, type OcrEngine, type OcrLang, type OcrLine } from '../../lib/ocr';
import { cleanupText, type CleanupOptions } from '../../lib/textCleanup';
import { prepareForOcr, toMarkdown, type Enhance, type NormBox } from '../../lib/ocrPrep';
import type { SearchablePage } from '../../lib/searchablePdf';
import { useSystem } from '../../lib/system';
import { shortcut } from '../../lib/platform';
import { isTauri, revealPath, safeFileName, saveBytes, stripExt } from '../../lib/tauri';
import { errMsg } from '../../lib/format';

interface Source {
  name: string;
  blob: Blob;
  url: string;
  /** Set for PDFs: pages are read from the text layer or OCR'd one by one. */
  pdf?: { doc: PDFDocumentProxy; pages: number; bytes: Uint8Array };
}

/** What happened to each page (drives the per-page progress chips and the searchable PDF). */
interface PageResult {
  n: number;
  status: 'queued' | 'running' | 'text' | 'ocr' | 'error';
  /** OCR word boxes in pixels of an image rendered at SCAN_SCALE (or the image itself). */
  lines?: OcrLine[];
  imgW?: number;
  imgH?: number;
}

const SCAN_SCALE = 2.2; // ≈158 DPI: good accuracy without huge canvases

/** Text from a page's embedded text layer ('' for scanned pages). */
async function textLayer(doc: PDFDocumentProxy, n: number): Promise<string> {
  const page = await doc.getPage(n);
  const tc = await page.getTextContent();
  let out = '';
  for (const it of tc.items) if ('str' in it) out += it.str + (it.hasEOL ? '\n' : ' ');
  page.cleanup();
  return out.replace(/[ \t]+\n/g, '\n').trim();
}

const CLEAN_KEY = 'mk.ocr.cleanup';

export default function OcrTool() {
  const toast = useToast();
  const nav = useNav();
  const { has } = useSystem();
  const [src, setSrc] = useState<Source | null>(null);
  const [langs, setLangs] = useState<OcrLang[]>(['eng', 'hin']);
  const [engine, setEngine] = useState<OcrEngine>('auto');
  const [raw, setRaw] = useState('');
  const [text, setText] = useState('');
  const [progress, setProgress] = useState<{ p: number; status: string } | null>(null);
  const [meta, setMeta] = useState<{ engine: string; confidence?: number; note?: string } | null>(null);
  const [scope, setScope] = useState<'all' | 'range'>('all');
  const [range, setRange] = useState('');
  const [forceOcr, setForceOcr] = useState(false);
  const [results, setResults] = useState<PageResult[]>([]);
  const [building, setBuilding] = useState<'searchable' | 'clean' | null>(null);
  const [clean, setClean] = useState<CleanupOptions>(() => {
    try {
      return { mergeWraps: false, preserveIndent: false, trim: true, ...JSON.parse(localStorage.getItem(CLEAN_KEY) || '{}') };
    } catch {
      return { mergeWraps: false, preserveIndent: false, trim: true };
    }
  });
  const [crop, setCrop] = useState<NormBox | null>(null);
  const [enhance, setEnhance] = useState<Enhance>('off');
  const [paneTab, setPaneTab] = useState<0 | 1>(0);
  /** The cropped / enhanced canvas the last image OCR ran on (searchable PDF uses it too). */
  const prepared = useRef<HTMLCanvasElement | null>(null);
  const native = has('tesseract');
  // Word boxes come from the bundled engine; the native CLI returns plain text.
  const bundled = engine === 'bundled' || (engine === 'auto' && !(isTauri && native));

  useEffect(() => localStorage.setItem(CLEAN_KEY, JSON.stringify(clean)), [clean]);
  // Re-apply Smart Cleanup whenever the raw result or a toggle changes.
  useEffect(() => setText(raw ? cleanupText(raw, clean) : ''), [raw, clean]);

  const replaceSrc = useCallback((next: Source | null) => {
    setSrc((old) => {
      if (old) {
        if (old.url.startsWith('blob:')) URL.revokeObjectURL(old.url);
        closePdf(old.pdf?.doc);
      }
      return next;
    });
    setRaw('');
    setMeta(null);
    setResults([]);
    setCrop(null);
    setPaneTab(0);
    prepared.current = null;
  }, []);

  const setImage = useCallback((blob: Blob, name: string) => replaceSrc({ name, blob, url: URL.createObjectURL(blob) }), [replaceSrc]);

  const setPdf = async (file: File) => {
    try {
      const bytes = await readFile(file);
      const doc = await openPdfJs(bytes);
      replaceSrc({ name: file.name, blob: file, url: await thumbnail(doc, 1, 900), pdf: { doc, pages: doc.numPages, bytes } });
      setRange('');
      setScope('all');
    } catch (e) {
      toast.error(isPasswordError(e) ? 'This PDF is password-protected. Unlock it first in PDF Studio → Protect & Unlock.' : `Could not open PDF: ${errMsg(e)}`);
    }
  };

  const take = (f: File) => (isPdf(f) ? void setPdf(f) : setImage(f, f.name));
  useInbox('ocr', (files) => take(files[0]));

  // Ctrl/⌘+V anywhere while the OCR module is visible.
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      if (nav.module !== 'ocr') return;
      const t = e.target as HTMLElement;
      if (t.closest('textarea, input')) return;
      const file = Array.from(e.clipboardData?.files ?? []).find((f) => f.type.startsWith('image/'));
      if (file) {
        e.preventDefault();
        setImage(file, `pasted-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.png`);
      } else if (isTauri) {
        void pasteNative();
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [nav.module, setImage]);

  const pasteNative = async () => {
    try {
      setImage(await readClipboardImage(), 'clipboard.png');
    } catch {
      toast.error('No image on the clipboard');
    }
  };

  const pageList = (pages: number): number[] | null => {
    try {
      return scope === 'range' && range.trim()
        ? parseRanges(range, pages)
            .flat()
            .map((i) => i + 1)
        : Array.from({ length: pages }, (_, i) => i + 1);
    } catch (e) {
      toast.error(errMsg(e));
      return null;
    }
  };

  const ocrOpts = (layout: boolean) => ({ langs, engine: layout ? ('bundled' as const) : engine, nativeAvailable: native, preserveSpaces: clean.preserveIndent, layout });

  const runPdf = async (s: Source & { pdf: NonNullable<Source['pdf']> }) => {
    const { doc, pages } = s.pdf;
    const list = pageList(pages);
    if (!list) return;
    setRaw('');
    setResults(list.map((n) => ({ n, status: 'queued' })));
    const update = (n: number, r: Partial<PageResult>) => setResults((rs) => rs.map((x) => (x.n === n ? { ...x, ...r } : x)));
    setProgress({ p: 0, status: 'starting' });
    const parts: string[] = [];
    let ocred = 0;
    let fromLayer = 0;
    let engineUsed = '';
    const confs: number[] = [];
    try {
      await runTask(
        { title: `Read ${s.name}`, module: 'ocr', tool: 'ocr' },
        async ({ tick, signal }) => {
          for (let i = 0; i < list.length; i++) {
            const n = list[i];
            tick(i / list.length, `Page ${i + 1} of ${list.length}`);
            update(n, { status: 'running' });
            setProgress({ p: i / list.length, status: `page ${n} · ${i + 1} of ${list.length}` });
            const layer = forceOcr ? '' : await textLayer(doc, n);
            let body = layer;
            if (layer.length >= 25) {
              fromLayer++;
              update(n, { status: 'text' });
            } else {
              const page = await doc.getPage(n);
              const canvas = await renderPage(page, SCAN_SCALE);
              page.cleanup();
              const res = await recognize(canvas, {
                ...ocrOpts(bundled),
                signal,
                onProgress: (p) => setProgress({ p: (i + p) / list.length, status: `reading page ${n} · ${i + 1} of ${list.length}` }),
              });
              body = res.lines && clean.preserveIndent ? layoutText(res.lines) : res.text;
              engineUsed = res.engine;
              if (res.confidence != null) confs.push(res.confidence);
              update(n, { status: 'ocr', lines: res.lines, imgW: canvas.width, imgH: canvas.height });
              canvas.width = canvas.height = 0;
              ocred++;
            }
            parts.push(list.length > 1 || pages > 1 ? `## Page ${n}\n\n${body.trim()}` : body.trim());
            setRaw(parts.join('\n\n'));
          }
          setMeta({
            engine: engineUsed || 'text-layer',
            confidence: confs.length ? confs.reduce((a, b) => a + b, 0) / confs.length : undefined,
            note: `${fromLayer} page${fromLayer === 1 ? '' : 's'} had real text · ${ocred} scanned page${ocred === 1 ? '' : 's'} OCR'd`,
          });
          return parts.join('\n\n');
        },
        (copy) => ({ copy, message: `${list.length} pages read` }),
      );
    } catch (e) {
      setResults((rs) => rs.map((x) => (x.status === 'running' ? { ...x, status: isCancelled(e) ? 'queued' : 'error' } : x)));
      if (!isCancelled(e)) toast.error(`OCR failed: ${errMsg(e)}`);
    } finally {
      setProgress(null);
    }
  };

  const run = async () => {
    if (!src) return;
    if (src.pdf) return runPdf(src as Source & { pdf: NonNullable<Source['pdf']> });
    setProgress({ p: 0, status: 'starting' });
    setResults([{ n: 1, status: 'running' }]);
    try {
      await runTask(
        { title: `Read ${src.name}`, module: 'ocr', tool: 'ocr' },
        async ({ tick, signal }) => {
          const input = await prepareForOcr(src.blob, crop, enhance);
          prepared.current = input instanceof HTMLCanvasElement ? input : null;
          const res = await recognize(input, {
            ...ocrOpts(bundled),
            signal,
            onProgress: (p, status) => {
              setProgress({ p, status });
              if (!signal.aborted) tick(p);
            },
          });
          setPaneTab(1);
          setRaw(res.lines && clean.preserveIndent ? layoutText(res.lines) : res.text);
          setMeta({ engine: res.engine, confidence: res.confidence, note: res.note });
          setResults([{ n: 1, status: 'ocr', lines: res.lines, imgW: res.size?.w, imgH: res.size?.h }]);
          if (!res.text) toast.info('No text was recognized in this image');
          return res.text;
        },
        (copy) => ({ copy, message: copy ? `${copy.split(/\s+/).length} words read` : 'No text found' }),
      );
    } catch (e) {
      setResults([]);
      if (!isCancelled(e)) toast.error(`OCR failed: ${errMsg(e)}`);
    } finally {
      setProgress(null);
    }
  };

  const save = async (ext: 'txt' | 'md') => {
    const path = await saveBytes(`${safeFileName(stripExt(src?.name ?? 'ocr'))}.${ext}`, text, [{ name: ext === 'md' ? 'Markdown' : 'Text', extensions: [ext] }]);
    if (path) toast.ok('Saved', { label: 'Show', run: () => void revealPath(path) });
  };

  /** Image + invisible text layer per page; pages that already had text are copied as-is. */
  const saveSearchable = async () => {
    if (!src || !results.length) return;
    setBuilding('searchable');
    try {
      await runTask(
        { title: `Searchable PDF of ${src.name}`, module: 'ocr', tool: 'ocr' },
        async ({ tick, signal }) => {
          const { buildSearchablePdf } = await import('../../lib/searchablePdf');
          const pages: SearchablePage[] = [];
          for (let i = 0; i < results.length; i++) {
            const r = results[i];
            setProgress({ p: i / results.length, status: `building page ${i + 1} of ${results.length}` });
            tick(i / results.length, `Page ${i + 1} of ${results.length}`);
            if (src.pdf && r.status === 'text') {
              pages.push({ type: 'copy', index: r.n - 1 });
              continue;
            }
            let image: HTMLCanvasElement | Blob;
            let width: number;
            let height: number;
            if (src.pdf) {
              const page = await src.pdf.doc.getPage(r.n);
              const vp = page.getViewport({ scale: 1 });
              image = await renderPage(page, SCAN_SCALE);
              page.cleanup();
              [width, height] = [vp.width, vp.height];
            } else if (prepared.current) {
              image = prepared.current;
              [width, height] = [prepared.current.width * 0.75, prepared.current.height * 0.75];
            } else {
              image = src.blob;
              const bmp = await createImageBitmap(src.blob);
              [width, height] = [bmp.width * 0.75, bmp.height * 0.75]; // 96 dpi → pt
              bmp.close();
            }
            let { lines, imgW, imgH } = r;
            if (!lines) {
              // Recognized by the native engine (text only): get word boxes from the bundled one.
              const res = await recognize(image, { ...ocrOpts(true), signal });
              lines = res.lines;
              imgW = res.size?.w;
              imgH = res.size?.h;
            }
            pages.push({ type: 'ocr', width, height, image, imgW: imgW ?? 1, imgH: imgH ?? 1, lines: lines ?? [] });
          }
          const { bytes, skippedChars } = await buildSearchablePdf(pages, src.pdf ? { bytes: src.pdf.bytes } : undefined);
          const path = await saveBytes(`${safeFileName(stripExt(src.name))}-searchable.pdf`, bytes, PDF_FILTER);
          if (path) toast.ok(skippedChars ? 'Searchable PDF saved. Hindi text stays in the image but is not searchable.' : 'Searchable PDF saved', { label: 'Show', run: () => void revealPath(path) });
          return saved(path, bytes.length);
        },
        (r) => r,
      );
    } catch (e) {
      if (!isCancelled(e)) toast.error(`Could not build the PDF: ${errMsg(e)}`);
    } finally {
      setBuilding(null);
      setProgress(null);
    }
  };

  /** The cleaned-up text as a tidy, text-only PDF. */
  const saveClean = async () => {
    setBuilding('clean');
    try {
      const { parseDocument, renderPdf } = await import('../../lib/mdpdf');
      const bytes = await renderPdf(parseDocument(text, 'markdown'), { pageSize: 'a4', fontSize: 11, margin: 56, pageNumbers: true, title: stripExt(src?.name ?? 'OCR') });
      const path = await saveBytes(`${safeFileName(stripExt(src?.name ?? 'ocr'))}-clean.pdf`, bytes, PDF_FILTER);
      if (path) toast.ok('Clean PDF saved', { label: 'Show', run: () => void revealPath(path) });
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setBuilding(null);
    }
  };

  const chips = useMemo(() => (results.length > 1 ? results : []), [results]);
  const busy = !!progress || !!building;

  return (
    <>
      <ToolHeader
        title="Photo & PDF Text Scanner"
        description={`Turn a screenshot, photo or scanned PDF into text you can edit. English and Hindi.`}
        actions={<Badge tone={native ? 'ok' : 'neutral'}>{native ? 'Native tesseract available' : 'Bundled engine (tesseract.js)'}</Badge>}
      />
      <div className="@container flex min-h-0 flex-1 flex-col">
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto @3xl:flex-row @3xl:overflow-hidden">
          <div className="flex min-w-0 flex-1 flex-col gap-4 p-4 @3xl:min-h-0 @3xl:overflow-y-auto md:p-6">
            {!src ? (
              <>
                <Dropzone
                  accept="image/*,.pdf,application/pdf"
                  multiple={false}
                  onFiles={(f) => take(f[0])}
                  title={`Drop an image or a scanned PDF, or press ${shortcut('V')}`}
                  subtitle="PNG, JPG, WebP, BMP, PDF…"
                  icon={<ScanText className="size-4" />}
                />
                <div className="flex flex-wrap justify-center gap-2">
                  <Button icon={<ClipboardPaste className="size-3.5" />} onClick={() => void pasteNative()}>
                    Paste from clipboard
                  </Button>
                  <label className="inline-flex h-10 items-center gap-2 rounded-lg border border-line bg-control px-3 text-body font-medium md:hidden">
                    <Camera className="size-4" /> Take photo
                    <input type="file" accept="image/*" capture="environment" hidden onChange={(e) => e.target.files?.[0] && take(e.target.files[0])} />
                  </label>
                </div>
              </>
            ) : (
              <Workbench
                labels={['Image', 'Text']}
                mobileTab={paneTab}
                onMobileTab={setPaneTab}
                left={
                  <div className="relative flex min-h-[300px] flex-1 flex-col overflow-hidden rounded-xl border border-line">
                    <div className="flex h-10 items-center gap-2 border-b border-line bg-card px-3 text-small">
                      {src.pdf && <FileText className="size-3.5 shrink-0 text-accent" />}
                      <span className="min-w-0 flex-1 truncate text-muted">{src.name}</span>
                      {src.pdf && <Badge>{src.pdf.pages} pages</Badge>}
                      {!src.pdf && crop && (
                        <button type="button" className="touch-exempt text-small text-accent" onClick={() => setCrop(null)}>
                          Clear crop
                        </button>
                      )}
                      <button type="button" title="Remove" className="touch-exempt rounded p-1 text-subtle hover:bg-ink/10 hover:text-fg" onClick={() => replaceSrc(null)}>
                        <X className="size-3.5" />
                      </button>
                    </div>
                    <div className="checker flex flex-1 items-center justify-center overflow-auto p-3">
                      {src.pdf ? <img src={src.url} alt="" className="max-h-full max-w-full object-contain" /> : <CropArea url={src.url} crop={crop} onCrop={setCrop} enhance={enhance} />}
                    </div>
                    {!src.pdf && (
                      <div className="flex items-center gap-1.5 border-t border-line bg-card px-3 py-1.5 text-caption text-subtle">
                        <Crop className="size-3" /> Drag on the image to OCR only that region
                      </div>
                    )}
                  </div>
                }
                right={
                  <div className="flex min-h-[300px] flex-1 flex-col gap-2">
                    {progress && (
                      <div className="flex flex-col gap-1.5">
                        <Progress value={progress.p * 100} indeterminate={progress.p <= 0} />
                        <span className="text-small text-subtle first-letter:uppercase">{progress.status}…</span>
                      </div>
                    )}
                    {chips.length > 0 && (
                      <div className="flex max-h-20 flex-wrap gap-1 overflow-y-auto">
                        {chips.map((r) => (
                          <span
                            key={r.n}
                            title={{ queued: 'Waiting', running: 'Working…', text: 'Used the PDF’s own text', ocr: 'Recognized with OCR', error: 'Failed' }[r.status]}
                            className={cx(
                              'inline-flex h-5 min-w-7 items-center justify-center rounded-md border px-1 font-mono text-caption transition-colors duration-300',
                              r.status === 'queued' && 'border-line text-subtle',
                              r.status === 'running' && 'animate-pulse border-accent/60 text-accent',
                              r.status === 'text' && 'border-ok/30 bg-ok/10 text-ok',
                              r.status === 'ocr' && 'border-accent/30 bg-accent/10 text-accent',
                              r.status === 'error' && 'border-err/40 bg-err/10 text-err',
                            )}
                          >
                            {r.n}
                          </span>
                        ))}
                      </div>
                    )}
                    <textarea
                      className="textarea min-h-[240px] flex-1"
                      value={text}
                      onChange={(e) => setText(e.target.value)}
                      placeholder="Recognized text appears here. Editable; Smart Cleanup toggles re-apply to the original result."
                      lang={langs.includes('hin') ? 'hi' : 'en'}
                    />
                    {meta && (
                      <div className="flex flex-wrap items-center gap-2 text-small text-subtle">
                        <Badge>{meta.engine === 'native' ? 'native tesseract' : meta.engine === 'text-layer' ? 'PDF text layer' : 'tesseract.js'}</Badge>
                        {meta.confidence != null && <span>confidence {Math.round(meta.confidence)}%</span>}
                        <span>{text.length} chars</span>
                        {meta.note && <span className="text-warn">{meta.note}</span>}
                      </div>
                    )}
                  </div>
                }
              />
            )}
          </div>
          <aside className="shrink-0 border-line bg-sidebar p-4 @max-3xl:border-t @3xl:w-[290px] @3xl:overflow-y-auto @3xl:border-l md:p-5">
            <div className="flex flex-col gap-5">
              <Field label="Languages">
                <div className="flex gap-2">
                  {(['eng', 'hin'] as OcrLang[]).map((l) => (
                    <button
                      key={l}
                      type="button"
                      onClick={() => setLangs((ls) => (ls.includes(l) ? (ls.length > 1 ? ls.filter((x) => x !== l) : ls) : [...ls, l]))}
                      className={cx(
                        'h-8 flex-1 rounded-lg border text-body transition-[background-color,border-color,color,transform] active:scale-[0.97]',
                        langs.includes(l) ? 'border-accent/50 bg-accent/10 text-fg' : 'border-line text-muted hover:text-fg',
                      )}
                    >
                      {l === 'eng' ? 'English' : 'हिन्दी'}
                    </button>
                  ))}
                </div>
              </Field>
              <Field label="Engine">
                <Segmented
                  full
                  size="sm"
                  value={engine}
                  onChange={setEngine}
                  options={[
                    { value: 'auto', label: 'Auto' },
                    { value: 'bundled', label: 'Bundled' },
                    { value: 'native', label: 'Native', disabled: !native },
                  ]}
                />
                <span className="text-caption text-subtle">Auto uses native tesseract when installed, else the bundled WASM engine.</span>
              </Field>
              {src?.pdf && (
                <div className="animate-reveal flex flex-col gap-3 rounded-xl border border-line bg-card p-3">
                  <Field label="Pages">
                    <Segmented
                      full
                      size="sm"
                      value={scope}
                      onChange={setScope}
                      options={[
                        { value: 'all', label: `All ${src.pdf.pages}` },
                        { value: 'range', label: 'Range' },
                      ]}
                    />
                  </Field>
                  {scope === 'range' && <input className="input font-mono" autoFocus placeholder={`e.g. 1-5, 8 (of ${src.pdf.pages})`} value={range} onChange={(e) => setRange(e.target.value)} />}
                  <Switch checked={forceOcr} onChange={setForceOcr} label="Always OCR" hint="Ignore the PDF's own text layer" />
                </div>
              )}
              {src && !src.pdf && (
                <Field label="Scan enhancement">
                  <Segmented
                    full
                    size="sm"
                    value={enhance}
                    onChange={setEnhance}
                    options={[
                      { value: 'off', label: 'Original' },
                      { value: 'contrast', label: 'Contrast' },
                      { value: 'bw', label: 'B&W scan' },
                    ]}
                  />
                  <span className="text-caption text-subtle">Clean black-and-white often helps photos of paper and low-contrast screenshots.</span>
                </Field>
              )}
              <div className="flex flex-col gap-3 rounded-xl border border-line bg-card p-3">
                <span className="label flex items-center gap-1.5">
                  <Wand2 className="size-3" /> Smart Cleanup
                </span>
                <Switch
                  checked={clean.mergeWraps}
                  onChange={(v) => setClean((c) => ({ ...c, mergeWraps: v }))}
                  label="Merge broken line wraps"
                  hint="Rejoin sentences split by columns; fixes hyphen-ated words"
                />
                <Switch
                  checked={clean.preserveIndent}
                  onChange={(v) => setClean((c) => ({ ...c, preserveIndent: v }))}
                  label="Preserve indentation"
                  hint="For code: keeps leading spaces (re-run to apply)"
                />
                <Switch checked={clean.trim} onChange={(v) => setClean((c) => ({ ...c, trim: v }))} label="Auto-trim whitespace" hint="Trailing spaces, extra blank lines" />
              </div>
              <HeaderAction inline>
                <Button variant="primary" icon={<ScanText className="size-4" />} disabled={!src || busy} loading={!!progress && !building} onClick={() => void run()}>
                  Extract text
                </Button>
              </HeaderAction>
              <div className="grid grid-cols-2 gap-2">
                <CopyButton text={text} label="Copy Text" size="md" />
                <CopyButton text={text ? toMarkdown(text) : ''} label="Copy Markdown" size="md" />
                <Button
                  icon={<FileCheck2 className="size-3.5" />}
                  disabled={!results.some((r) => r.status === 'ocr' || r.status === 'text') || busy}
                  loading={building === 'searchable'}
                  onClick={() => void saveSearchable()}
                  title="Original look, with an invisible text layer you can search and select"
                >
                  Searchable PDF
                </Button>
                <Button
                  icon={<FileText className="size-3.5" />}
                  disabled={!text || busy}
                  loading={building === 'clean'}
                  onClick={() => void saveClean()}
                  title="The cleaned-up text as a tidy text-only PDF"
                >
                  Clean PDF
                </Button>
                <Button icon={<FileDown className="size-3.5" />} disabled={!text} onClick={() => void save('txt')}>
                  .txt
                </Button>
                <Button icon={<FileDown className="size-3.5" />} disabled={!text} onClick={() => void save('md')}>
                  .md
                </Button>
              </div>
            </div>
          </aside>
        </div>
      </div>
    </>
  );
}

/** The source image with a drag-to-select crop region (normalized 0–1 coordinates). */
function CropArea({ url, crop, onCrop, enhance }: { url: string; crop: NormBox | null; onCrop: (b: NormBox | null) => void; enhance: Enhance }) {
  const ref = useRef<HTMLDivElement>(null);
  const start = useRef<{ x: number; y: number } | null>(null);
  const pos = (e: RPointerEvent) => {
    const r = ref.current!.getBoundingClientRect();
    return { x: Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)), y: Math.max(0, Math.min(1, (e.clientY - r.top) / r.height)) };
  };
  return (
    <div
      ref={ref}
      data-testid="ocr-crop"
      className="relative max-h-full max-w-full cursor-crosshair touch-none select-none"
      onPointerDown={(e) => {
        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
        start.current = pos(e);
      }}
      onPointerMove={(e) => {
        if (!start.current) return;
        const p = pos(e);
        const a = start.current;
        onCrop({ x: Math.min(a.x, p.x), y: Math.min(a.y, p.y), w: Math.abs(p.x - a.x), h: Math.abs(p.y - a.y) });
      }}
      onPointerUp={() => {
        start.current = null;
        if (crop && (crop.w < 0.02 || crop.h < 0.02)) onCrop(null);
      }}
    >
      <img
        src={url}
        alt=""
        draggable={false}
        className="block max-h-[60vh] max-w-full object-contain"
        style={{ filter: enhance === 'bw' ? 'grayscale(1) contrast(3) brightness(1.1)' : enhance === 'contrast' ? 'grayscale(1) contrast(1.6)' : undefined }}
      />
      {crop && (
        <>
          <div
            className="pointer-events-none absolute inset-0 bg-black/45"
            style={{
              clipPath: `polygon(0 0,100% 0,100% 100%,0 100%,0 0,${crop.x * 100}% ${crop.y * 100}%,${crop.x * 100}% ${(crop.y + crop.h) * 100}%,${(crop.x + crop.w) * 100}% ${(crop.y + crop.h) * 100}%,${(crop.x + crop.w) * 100}% ${crop.y * 100}%,${crop.x * 100}% ${crop.y * 100}%)`,
            }}
          />
          <div className="pointer-events-none absolute border-2 border-accent" style={{ left: `${crop.x * 100}%`, top: `${crop.y * 100}%`, width: `${crop.w * 100}%`, height: `${crop.h * 100}%` }} />
        </>
      )}
    </div>
  );
}
