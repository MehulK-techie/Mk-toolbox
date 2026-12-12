import { useCallback, useEffect, useState } from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { readClipboardImage } from '../../lib/clipboardImage';
import { ClipboardPaste, FileDown, FileText, ScanText, X } from 'lucide-react';
import { Badge, Button, CopyButton, cx, Dropzone, Field, Progress, Segmented, Switch, ToolHeader, useToast } from '../../components/ui';
import { useInbox } from '../../lib/inbox';
import { canvasToBlob, closePdf, isPasswordError, isPdf, openPdfJs, parseRanges, readFile, renderPage, thumbnail } from '../../lib/pdf';
import { useNav } from '../../lib/nav';
import { recognize, type OcrEngine, type OcrLang } from '../../lib/ocr';
import { useSystem } from '../../lib/system';
import { isTauri, revealPath, safeFileName, saveBytes, stripExt } from '../../lib/tauri';
import { errMsg } from '../../lib/format';

interface Source {
  name: string;
  blob: Blob;
  url: string;
  /** Set for PDFs: pages are read from the text layer or OCR'd one by one. */
  pdf?: { doc: PDFDocumentProxy; pages: number };
}

/** Text from a page's embedded text layer ('' for scanned pages). */
async function textLayer(doc: PDFDocumentProxy, n: number): Promise<string> {
  const page = await doc.getPage(n);
  const tc = await page.getTextContent();
  let out = '';
  for (const it of tc.items) if ('str' in it) out += it.str + (it.hasEOL ? '\n' : ' ');
  page.cleanup();
  return out.replace(/[ \t]+\n/g, '\n').trim();
}


export default function OcrTool() {
  const toast = useToast();
  const nav = useNav();
  const { has } = useSystem();
  const [src, setSrc] = useState<Source | null>(null);
  const [langs, setLangs] = useState<OcrLang[]>(['eng', 'hin']);
  const [engine, setEngine] = useState<OcrEngine>('auto');
  const [text, setText] = useState('');
  const [progress, setProgress] = useState<{ p: number; status: string } | null>(null);
  const [meta, setMeta] = useState<{ engine: string; confidence?: number; note?: string } | null>(null);
  const [range, setRange] = useState('');
  const [forceOcr, setForceOcr] = useState(false);
  const native = has('tesseract');

  const replaceSrc = useCallback((next: Source | null) => {
    setSrc((old) => {
      if (old) {
        if (old.url.startsWith('blob:')) URL.revokeObjectURL(old.url);
        closePdf(old.pdf?.doc);
      }
      return next;
    });
    setText('');
    setMeta(null);
  }, []);

  const setImage = useCallback((blob: Blob, name: string) => replaceSrc({ name, blob, url: URL.createObjectURL(blob) }), [replaceSrc]);

  const setPdf = async (file: File) => {
    try {
      const doc = await openPdfJs(await readFile(file));
      replaceSrc({ name: file.name, blob: file, url: await thumbnail(doc, 1, 900), pdf: { doc, pages: doc.numPages } });
      setRange('');
    } catch (e) {
      toast.error(isPasswordError(e) ? 'This PDF is password-protected. Unlock it first in PDF Studio → Protect.' : `Could not open PDF: ${errMsg(e)}`);
    }
  };

  const take = (f: File) => (isPdf(f) ? void setPdf(f) : setImage(f, f.name));
  useInbox('ocr', (files) => take(files[0]));

  // Ctrl+V anywhere while the OCR module is visible.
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

  const runPdf = async (s: Source & { pdf: NonNullable<Source['pdf']> }) => {
    const { doc, pages } = s.pdf;
    let list: number[];
    try {
      list = range.trim() ? parseRanges(range, pages).flat() : Array.from({ length: pages }, (_, i) => i + 1);
    } catch (e) {
      return toast.error(errMsg(e));
    }
    setProgress({ p: 0, status: 'starting' });
    const parts: string[] = [];
    let ocred = 0;
    let fromLayer = 0;
    let engineUsed = '';
    const confs: number[] = [];
    try {
      for (let i = 0; i < list.length; i++) {
        const n = list[i];
        setProgress({ p: i / list.length, status: `page ${n} of ${pages}` });
        const layer = forceOcr ? '' : await textLayer(doc, n);
        let body = layer;
        if (layer.length >= 25) fromLayer++;
        else {
          const page = await doc.getPage(n);
          const canvas = await renderPage(page, 2.2);
          page.cleanup();
          const res = await recognize(await canvasToBlob(canvas, 'image/png'), {
            langs,
            engine,
            nativeAvailable: native,
            onProgress: (p) => setProgress({ p: (i + p) / list.length, status: `reading page ${n} of ${pages}` }),
          });
          canvas.width = canvas.height = 0;
          body = res.text;
          engineUsed = res.engine;
          if (res.confidence != null) confs.push(res.confidence);
          ocred++;
        }
        parts.push(list.length > 1 ? `## Page ${n}\n\n${body.trim()}` : body.trim());
        setText(parts.join('\n\n'));
      }
      setMeta({
        engine: engineUsed || 'text-layer',
        confidence: confs.length ? confs.reduce((a, b) => a + b, 0) / confs.length : undefined,
        note: `${fromLayer} page${fromLayer === 1 ? '' : 's'} had real text · ${ocred} scanned page${ocred === 1 ? '' : 's'} OCR'd`,
      });
    } catch (e) {
      toast.error(`OCR failed: ${errMsg(e)}`);
    } finally {
      setProgress(null);
    }
  };

  const run = async () => {
    if (!src) return;
    if (src.pdf) return runPdf(src as Source & { pdf: NonNullable<Source['pdf']> });
    setProgress({ p: 0, status: 'starting' });
    try {
      const res = await recognize(src.blob, {
        langs,
        engine,
        nativeAvailable: native,
        onProgress: (p, status) => setProgress({ p, status }),
      });
      setText(res.text);
      setMeta({ engine: res.engine, confidence: res.confidence, note: res.note });
      if (!res.text) toast.info('No text was recognized in this image');
    } catch (e) {
      toast.error(`OCR failed: ${errMsg(e)}`);
    } finally {
      setProgress(null);
    }
  };

  const save = async (ext: 'txt' | 'md') => {
    const path = await saveBytes(`${safeFileName(stripExt(src?.name ?? 'ocr'))}.${ext}`, text, [{ name: ext === 'md' ? 'Markdown' : 'Text', extensions: [ext] }]);
    if (path) toast.ok('Saved', { label: 'Show', run: () => void revealPath(path) });
  };

  return (
    <>
      <ToolHeader
        title="OCR & Smart Reader"
        description="Drop a screenshot or a scanned PDF, or paste with Ctrl+V. English + Hindi (Devanagari), fully offline."
        actions={
          <Badge tone={native ? 'ok' : 'neutral'}>
            {native ? 'Native tesseract available' : 'Bundled engine (tesseract.js)'}
          </Badge>
        }
      />
      <div className="flex min-h-0 flex-1">
        <div className="flex min-w-0 flex-1 flex-col gap-4 overflow-y-auto p-6">
          {!src ? (
            <>
              <Dropzone accept="image/*,.pdf,application/pdf" multiple={false} onFiles={(f) => take(f[0])} title="Drop an image or a scanned PDF, or press Ctrl+V" subtitle="PNG, JPG, WebP, BMP, PDF…" icon={<ScanText className="size-4" />} />
              <Button className="self-center" icon={<ClipboardPaste className="size-3.5" />} onClick={() => void pasteNative()}>
                Paste from clipboard
              </Button>
            </>
          ) : (
            <div className="grid min-h-0 flex-1 grid-cols-2 gap-4">
              <div className="relative flex min-h-[360px] flex-col overflow-hidden rounded-xl border border-line">
                <div className="flex h-9 items-center gap-2 border-b border-line bg-panel px-3 text-[12px]">
                  {src.pdf && <FileText className="size-3.5 shrink-0 text-accent" />}
                  <span className="min-w-0 flex-1 truncate text-muted">{src.name}</span>
                  {src.pdf && <Badge>{src.pdf.pages} pages</Badge>}
                  <button type="button" className="rounded p-0.5 text-subtle hover:bg-white/10 hover:text-fg" onClick={() => replaceSrc(null)}>
                    <X className="size-3.5" />
                  </button>
                </div>
                <div className="checker flex flex-1 items-center justify-center overflow-auto p-3">
                  <img src={src.url} alt="" className="max-h-full max-w-full object-contain" />
                </div>
              </div>
              <div className="flex min-h-[360px] flex-col gap-2">
                {progress && (
                  <div className="flex flex-col gap-1.5">
                    <Progress value={progress.p * 100} indeterminate={progress.p <= 0} />
                    <span className="text-[11.5px] text-subtle capitalize">{progress.status}…</span>
                  </div>
                )}
                <textarea className="textarea flex-1" value={text} onChange={(e) => setText(e.target.value)} placeholder="Recognized text appears here — editable." lang={langs.includes('hin') ? 'hi' : 'en'} />
                {meta && (
                  <div className="flex flex-wrap items-center gap-2 text-[11.5px] text-subtle">
                    <Badge>{meta.engine === 'native' ? 'native tesseract' : meta.engine === 'text-layer' ? 'PDF text layer' : 'tesseract.js'}</Badge>
                    {meta.confidence != null && <span>confidence {Math.round(meta.confidence)}%</span>}
                    <span>{text.length} chars</span>
                    {meta.note && <span className="text-warn">{meta.note}</span>}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
        <aside className="w-[280px] shrink-0 overflow-y-auto border-l border-line bg-[#0c0c0e] p-5">
          <div className="flex flex-col gap-5">
            <Field label="Languages">
              <div className="flex gap-2">
                {(['eng', 'hin'] as OcrLang[]).map((l) => (
                  <button
                    key={l}
                    type="button"
                    onClick={() => setLangs((ls) => (ls.includes(l) ? (ls.length > 1 ? ls.filter((x) => x !== l) : ls) : [...ls, l]))}
                    className={cx(
                      'h-8 flex-1 rounded-lg border text-[12.5px] transition-colors',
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
              <span className="text-[11px] text-subtle">Auto uses native tesseract when installed, else the bundled WASM engine.</span>
            </Field>
            {src?.pdf && (
              <div className="animate-reveal flex flex-col gap-3 rounded-xl border border-line bg-panel p-3">
                <Field label="Pages" hint="Blank = all pages">
                  <input className="input font-mono" placeholder={`1-${src.pdf.pages}`} value={range} onChange={(e) => setRange(e.target.value)} />
                </Field>
                <Switch checked={forceOcr} onChange={setForceOcr} label="Always OCR" hint="Ignore the PDF's own text layer" />
              </div>
            )}
            <Button variant="primary" size="lg" icon={<ScanText className="size-4" />} disabled={!src} loading={!!progress} onClick={() => void run()}>
              Extract text
            </Button>
            <CopyButton text={text} label="Copy Text" size="md" />
            <div className="flex gap-2">
              <Button className="flex-1" icon={<FileDown className="size-3.5" />} disabled={!text} onClick={() => void save('txt')}>
                .txt
              </Button>
              <Button className="flex-1" icon={<FileDown className="size-3.5" />} disabled={!text} onClick={() => void save('md')}>
                .md
              </Button>
            </div>
          </div>
        </aside>
      </div>
    </>
  );
}
