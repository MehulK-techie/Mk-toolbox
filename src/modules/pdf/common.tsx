import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import type { PageViewport, PDFDocumentProxy } from 'pdfjs-dist';
import { ChevronLeft, ChevronRight, FileText, Lock, SlidersHorizontal, X } from 'lucide-react';
import { BottomSheet, Button, Dropzone, Spinner } from '../../components/ui';
import { useIsMobile } from '../../lib/useMobile';
import { formatBytes, errMsg } from '../../lib/format';
import { closePdf, isPasswordError, openPdfJs, readFile, renderDpr, renderPage, thumbnail } from '../../lib/pdf';

export interface LoadedPdf {
  name: string;
  bytes: Uint8Array;
  size: number;
  pageCount: number;
  doc: PDFDocumentProxy;
  /** Set when the file needed a password to open in pdf.js. */
  password?: string;
}

/** Load one PDF for pdf.js preview, prompting for a password if needed. */
export function usePdfFile() {
  const [pdf, setPdf] = useState<LoadedPdf | null>(null);
  const [pending, setPending] = useState<{ name: string; bytes: Uint8Array } | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const open = useCallback(async (name: string, bytes: Uint8Array, password?: string) => {
    setLoading(true);
    setError(null);
    try {
      const doc = await openPdfJs(bytes, password);
      setPdf((old) => {
        closePdf(old?.doc);
        return { name, bytes, size: bytes.length, pageCount: doc.numPages, doc, password };
      });
      setPending(null);
    } catch (e) {
      if (isPasswordError(e)) {
        setPending({ name, bytes });
        if (password) setError('Incorrect password');
      } else setError(errMsg(e));
    } finally {
      setLoading(false);
    }
  }, []);

  const load = useCallback(async (file: File) => open(file.name, await readFile(file)), [open]);
  const unlock = useCallback((pw: string) => pending && open(pending.name, pending.bytes, pw), [pending, open]);
  const clear = useCallback(() => {
    setPdf((old) => {
      closePdf(old?.doc);
      return null;
    });
    setPending(null);
    setError(null);
  }, []);

  return { pdf, pending, loading, error, load, unlock, clear };
}

export function PdfDrop({ onFile, title = 'Drop a PDF here', subtitle = 'or tap to choose a file' }: { onFile: (f: File) => void; title?: string; subtitle?: string }) {
  return <Dropzone accept=".pdf,application/pdf" multiple={false} onFiles={(f) => onFile(f[0])} title={title} subtitle={subtitle} icon={<FileText className="size-4" />} />;
}

export function PdfLoader({
  state,
  children,
  title,
}: {
  state: ReturnType<typeof usePdfFile>;
  children: (pdf: LoadedPdf) => ReactNode;
  title?: string;
}) {
  const [pw, setPw] = useState('');
  if (state.pdf) return <>{children(state.pdf)}</>;
  if (state.loading)
    return (
      <div className="flex items-center justify-center gap-2 py-16 text-muted">
        <Spinner /> Opening PDF…
      </div>
    );
  if (state.pending)
    return (
      <div className="mx-auto flex max-w-sm flex-col items-center gap-3 py-12 text-center">
        <div className="flex size-11 items-center justify-center rounded-xl border border-line bg-panel-2 text-warn">
          <Lock className="size-4" />
        </div>
        <div className="text-[13px] font-medium">{state.pending.name} is password-protected</div>
        <form
          className="flex w-full gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void state.unlock(pw);
          }}
        >
          <input type="password" autoFocus className="input" placeholder="Password" value={pw} onChange={(e) => setPw(e.target.value)} />
          <Button type="submit" variant="primary">
            Open
          </Button>
        </form>
        {state.error && <div className="text-[12px] text-err">{state.error}</div>}
        <Button variant="ghost" size="sm" onClick={state.clear}>
          Choose another file
        </Button>
      </div>
    );
  return (
    <div className="flex flex-col gap-2">
      <PdfDrop onFile={(f) => void state.load(f)} title={title} />
      {state.error && <div className="text-[12px] text-err">{state.error}</div>}
    </div>
  );
}

export function FileCard({ name, size, pages, onClear, extra }: { name: string; size: number; pages?: number; onClear: () => void; extra?: ReactNode }) {
  return (
    <div className="flex items-center gap-3 rounded-xl border border-line bg-panel px-3.5 py-2.5">
      <div className="flex size-8 items-center justify-center rounded-lg bg-err/10 text-err">
        <FileText className="size-4" />
      </div>
      <div className="min-w-0 flex-1">
        <div className="truncate text-[13px] font-medium text-fg" title={name}>
          {name}
        </div>
        <div className="font-mono text-[11px] text-subtle">
          {formatBytes(size)}
          {pages != null && ` · ${pages} page${pages === 1 ? '' : 's'}`}
        </div>
      </div>
      {extra}
      <button type="button" onClick={onClear} title="Remove" className="rounded-md p-1 text-subtle hover:bg-ink/[0.06] hover:text-fg">
        <X className="size-4" />
      </button>
    </div>
  );
}

/** Lazily rendered page thumbnail (renders when scrolled into view). */
export function PageThumb({ doc, page, rotation = 0, className, px = 200 }: { doc: PDFDocumentProxy; page: number; rotation?: number; className?: string; px?: number }) {
  const [src, setSrc] = useState<string | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let cancelled = false;
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          io.disconnect();
          thumbnail(doc, page, px)
            .then((u) => !cancelled && setSrc(u))
            .catch(() => {});
        }
      },
      { rootMargin: '200px' },
    );
    io.observe(el);
    return () => {
      cancelled = true;
      io.disconnect();
    };
  }, [doc, page, px]);
  return (
    <div ref={ref} className={className}>
      {src ? (
        <img
          src={src}
          alt={`Page ${page}`}
          draggable={false}
          className="h-full w-full object-contain transition-transform duration-200"
          style={{ transform: rotation ? `rotate(${rotation}deg)` : undefined }}
        />
      ) : (
        <div className="flex h-full w-full items-center justify-center">
          <Spinner className="size-3.5" />
        </div>
      )}
    </div>
  );
}

/**
 * Main area + settings sidebar. Until there is something to work on
 * (`ready` false) the settings stay hidden and the dropzone gets the stage;
 * they slide in once a file is loaded.
 */
export function ToolLayout({ main, side, ready = true, action, status }: { main: ReactNode; side: ReactNode; ready?: boolean; action?: ReactNode; status?: ReactNode }) {
  const mobile = useIsMobile();
  const [sheet, setSheet] = useState(false);
  if (!ready)
    return (
      <div className="flex min-h-0 flex-1 overflow-y-auto">
        <div className="m-auto w-full max-w-2xl p-4 md:p-6">{main}</div>
      </div>
    );
  // Phones: the primary button lives in a sticky bar above the navigation, and
  // the settings open in an Options sheet, so the CTA is always one thumb away.
  if (mobile && action)
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        <div className="animate-fade-in min-h-0 flex-1 overflow-y-auto p-4">{main}</div>
        {status && <div className="shrink-0 border-t border-line bg-bg px-3 pt-2">{status}</div>}
        <div data-testid="mobile-actionbar" className="pl-safe pr-safe flex shrink-0 items-center gap-2 border-t border-line bg-bg px-3 py-2">
          <Button size="lg" className="h-12" icon={<SlidersHorizontal className="size-4" />} onClick={() => setSheet(true)} data-testid="options-button">
            Options
          </Button>
          <div className="flex min-w-0 flex-1 flex-col gap-1 [&>button]:h-12 [&>button]:w-full">{action}</div>
        </div>
        <BottomSheet open={sheet} onClose={() => setSheet(false)} title="Options" testId="options-sheet">
          {side}
        </BottomSheet>
      </div>
    );
  // Container query: on narrow windows (small laptops, split screen) the
  // settings drop below the work area instead of squeezing it.
  return (
    <div className="@container flex min-h-0 flex-1">
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto @2xl:flex-row @2xl:overflow-hidden">
        <div className="animate-fade-in min-w-0 flex-1 p-4 md:p-6 @2xl:overflow-y-auto">{main}</div>
        <aside className="animate-slide-in shrink-0 border-line bg-sunken p-4 md:p-5 @max-2xl:border-t @2xl:w-[300px] @2xl:overflow-y-auto @2xl:border-l">
          <div className="flex flex-col gap-5">
            {side}
            {action && <div className="flex flex-col gap-2 [&>button]:w-full">{action}</div>}
            {status}
          </div>
        </aside>
      </div>
    </div>
  );
}

// ------------------------------------------------------------ page preview

export function usePagePreview(pdf: LoadedPdf | null, pageNo: number, maxW: number) {
  const [view, setView] = useState<{ url: string; w: number; h: number; viewport: PageViewport } | null>(null);
  useEffect(() => {
    if (!pdf) return setView(null);
    let cancelled = false;
    (async () => {
      const page = await pdf.doc.getPage(pageNo);
      const base = page.getViewport({ scale: 1 });
      // Never wider than the viewport (phones): the page preview must not scroll sideways.
      const fit = Math.min(maxW, Math.max(240, window.innerWidth - 40));
      const scale = Math.min(fit / base.width, 760 / base.height);
      const canvas = await renderPage(page, scale * renderDpr());
      const viewport = page.getViewport({ scale });
      if (!cancelled) setView({ url: canvas.toDataURL('image/jpeg', 0.88), w: viewport.width, h: viewport.height, viewport });
      page.cleanup();
    })().catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [pdf, pageNo, maxW]);
  return view;
}

export function PageNav({ page, count, onChange }: { page: number; count: number; onChange: (n: number) => void }) {
  return (
    <div className="flex items-center gap-1">
      <button type="button" className="rounded-md p-1 text-muted hover:bg-ink/5 hover:text-fg disabled:opacity-30" disabled={page <= 1} onClick={() => onChange(page - 1)}>
        <ChevronLeft className="size-4" />
      </button>
      <span className="min-w-16 text-center font-mono text-[12px] text-muted">
        {page} / {count}
      </span>
      <button type="button" className="rounded-md p-1 text-muted hover:bg-ink/5 hover:text-fg disabled:opacity-30" disabled={page >= count} onClick={() => onChange(page + 1)}>
        <ChevronRight className="size-4" />
      </button>
    </div>
  );
}

