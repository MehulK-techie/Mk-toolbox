import { useRef, useState } from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { degrees, PDFDocument } from '@cantoo/pdf-lib';
import { CheckSquare, Combine, Copy, FileOutput, FilePlus2, RotateCcw, RotateCw, ScanSearch, Square, Trash2, X } from 'lucide-react';
import { Badge, Button, Dropzone, Empty, StatRow, useToast } from '../../components/ui';
import { isCancelled, runTask, saved } from '../../lib/activity';
import { errMsg, formatBytes, uid } from '../../lib/format';
import { closePdf, isPasswordError, isPdf, loadPdfLib, openPdfJs, PDF_FILTER, readFile, renderPage, savePdf } from '../../lib/pdf';
import { revealPath, saveBytes } from '../../lib/tauri';
import { PageThumb, ToolLayout } from './common';
import { PageGrid } from '../../components/PageGrid';
import { useInbox } from '../../lib/inbox';
import { MOD } from '../../lib/platform';
import { useIsMobile } from '../../lib/useMobile';

interface SrcDoc {
  id: string;
  name: string;
  bytes: Uint8Array;
  doc: PDFDocumentProxy;
  color: string;
}
interface PageItem {
  key: string;
  docId: string;
  index: number; // 0-based in source
  rotation: number;
}

const COLORS = ['#6ea8fe', '#e0a84b', '#5fbf8a', '#d98a94', '#5fb8c4', '#d08a5a', '#9aa7bd', '#b9c46a'];

export default function MergeTool() {
  const toast = useToast();
  const [docs, setDocs] = useState<SrcDoc[]>([]);
  const [pages, setPages] = useState<PageItem[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(false);
  const [outName, setOutName] = useState('merged.pdf');
  const lastClicked = useRef<number | null>(null);
  const mobile = useIsMobile();

  useInbox('pdf:merge', (f) => void addFiles(f));
  const addFiles = async (files: File[]) => {
    setLoading(true);
    const newDocs: SrcDoc[] = [];
    const newPages: PageItem[] = [];
    for (const f of files.filter(isPdf)) {
      try {
        const bytes = await readFile(f);
        const doc = await openPdfJs(bytes);
        const id = uid('doc');
        newDocs.push({ id, name: f.name, bytes, doc, color: COLORS[(docs.length + newDocs.length) % COLORS.length] });
        for (let i = 0; i < doc.numPages; i++) newPages.push({ key: uid('pg'), docId: id, index: i, rotation: 0 });
      } catch (e) {
        toast.error(isPasswordError(e) ? `${f.name} is password-protected — unlock it first (Protect tab).` : `${f.name}: ${errMsg(e)}`);
      }
    }
    if (!docs.length && newDocs.length === 1) setOutName(newDocs[0].name.replace(/\.pdf$/i, '') + '-edited.pdf');
    else if (newDocs.length) setOutName('merged.pdf');
    setDocs((d) => [...d, ...newDocs]);
    setPages((p) => [...p, ...newPages]);
    setLoading(false);
  };

  const removeDoc = (id: string) => {
    const d = docs.find((x) => x.id === id);
    closePdf(d?.doc);
    setDocs((ds) => ds.filter((x) => x.id !== id));
    setPages((ps) => ps.filter((p) => p.docId !== id));
  };

  const clearAll = () => {
    docs.forEach((d) => closePdf(d.doc));
    setDocs([]);
    setPages([]);
    setSelected(new Set());
  };

  const [scanning, setScanning] = useState(false);
  const rotate = (keys: string[] | 'all', by: number) =>
    setPages((ps) => ps.map((p) => (keys === 'all' || keys.includes(p.key) ? { ...p, rotation: (p.rotation + by + 360) % 360 } : p)));
  /** Insert a copy of each page right after it. */
  const duplicate = (keys: string[]) =>
    setPages((ps) => ps.flatMap((p) => (keys.includes(p.key) ? [p, { ...p, key: uid('pg') }] : [p])));

  /** Select pages that are (almost) blank so they can be deleted in one go. */
  const findBlank = async () => {
    setScanning(true);
    try {
      const blank: string[] = [];
      for (const p of pages) {
        const page = await docById(p.docId).doc.getPage(p.index + 1);
        const vp = page.getViewport({ scale: 1 });
        const c = await renderPage(page, 96 / Math.max(vp.width, vp.height));
        page.cleanup();
        const px = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
        let ink = 0;
        for (let i = 0; i < px.length; i += 4) if (px[i] + px[i + 1] + px[i + 2] < 690) ink++;
        c.width = c.height = 0;
        if (ink / (px.length / 4) < 0.002) blank.push(p.key);
      }
      setSelected(new Set(blank));
      if (blank.length) toast.info(`${blank.length} blank-looking page${blank.length === 1 ? '' : 's'} selected. Review, then press Delete.`);
      else toast.info('No blank pages found');
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setScanning(false);
    }
  };
  const remove = (keys: string[]) => {
    setPages((ps) => ps.filter((p) => !keys.includes(p.key)));
    setSelected((s) => new Set([...s].filter((k) => !keys.includes(k))));
  };

  const moveTo = (key: string, target: number) => {
    setPages((ps) => {
      const keys = selected.has(key) ? ps.filter((p) => selected.has(p.key)).map((p) => p.key) : [key];
      const moving = ps.filter((p) => keys.includes(p.key));
      const before = ps.slice(0, target).filter((p) => !keys.includes(p.key)).length;
      const rest = ps.filter((p) => !keys.includes(p.key));
      return [...rest.slice(0, before), ...moving, ...rest.slice(before)];
    });
  };

  const onCardClick = (i: number, key: string, e: React.MouseEvent) => {
    setSelected((s) => {
      // Touch has no modifier keys: taps toggle so multi-select still works.
      const additive = e.ctrlKey || e.metaKey || e.shiftKey || mobile;
      const next = new Set(additive ? s : []);
      if (e.shiftKey && lastClicked.current != null) {
        const [a, b] = [lastClicked.current, i].sort((x, y) => x - y);
        for (let j = a; j <= b; j++) next.add(pages[j].key);
      } else if (next.has(key) && (e.ctrlKey || e.metaKey || mobile)) next.delete(key);
      else next.add(key);
      return next;
    });
    lastClicked.current = i;
  };

  const exportPdf = async (only?: Set<string>) => {
    const pages_ = only ? pages.filter((p) => only.has(p.key)) : pages;
    if (!pages_.length) return;
    setBusy(true);
    try {
      await runTask(
        { title: `Export ${pages_.length} pages`, module: 'pdf', tool: 'merge' },
        async ({ tick }) => {
          const out = await PDFDocument.create();
          const srcCache = new Map<string, PDFDocument>();
          for (const d of docs) if (pages_.some((p) => p.docId === d.id)) srcCache.set(d.id, await loadPdfLib(d.bytes));
          // Copy all needed pages per source in one go, then add in final order.
          const copied = new Map<string, Awaited<ReturnType<PDFDocument['copyPages']>>[number]>();
          for (const [id, src] of srcCache) {
            const mine = pages_.filter((p) => p.docId === id);
            const res = await out.copyPages(src, mine.map((p) => p.index));
            mine.forEach((p, i) => copied.set(p.key, res[i]));
          }
          for (const p of pages_) {
            const page = copied.get(p.key)!;
            if (p.rotation) page.setRotation(degrees((page.getRotation().angle + p.rotation) % 360));
            out.addPage(page);
          }
          out.setProducer('MK Toolbox');
          out.setCreator('MK Toolbox');
          const bytes = await savePdf(out);
          const base = outName.replace(/\.pdf$/i, '') || 'document';
          tick(null, 'Choose where to save');
          const path = await saveBytes(only ? `${base}-extract.pdf` : `${base}.pdf`, bytes, PDF_FILTER);
          if (path) toast.ok(`Saved ${pages_.length} page${pages_.length === 1 ? '' : 's'} · ${formatBytes(bytes.length)}`, { label: 'Show', run: () => void revealPath(path) });
          return saved(path, bytes.length);
        },
        (r) => r,
      );
    } catch (e) {
      if (!isCancelled(e)) toast.error(`Export failed: ${errMsg(e)}`);
    } finally {
      setBusy(false);
    }
  };

  const docById = (id: string) => docs.find((d) => d.id === id)!;
  const sel = [...selected];

  return (
    <ToolLayout
      ready={docs.length > 0}
      main={
        docs.length === 0 ? (
          <Dropzone accept=".pdf,application/pdf" onFiles={(f) => void addFiles(f)} title="Drop PDFs to merge" subtitle="Add as many as you like — pages can be reordered afterwards" />
        ) : (
          <div className="flex flex-col gap-4">
            <div className="flex flex-wrap items-center gap-2">
              {docs.map((d) => (
                <span key={d.id} className="inline-flex h-7 items-center gap-2 rounded-lg border border-line bg-card pr-1 pl-2.5 text-small">
                  <span className="size-2 rounded-full" style={{ background: d.color }} />
                  <span className="max-w-[220px] truncate">{d.name}</span>
                  <span className="font-mono text-caption text-subtle">{d.doc.numPages}p</span>
                  <button type="button" className="rounded p-0.5 text-subtle hover:bg-ink/10 hover:text-fg" onClick={() => removeDoc(d.id)} title="Remove file">
                    <X className="size-3" />
                  </button>
                </span>
              ))}
              <AddMore onFiles={(f) => void addFiles(f)} loading={loading} />
            </div>

            {pages.length > 0 && (
              <div className="sticky top-0 z-10 -mx-1 flex flex-wrap items-center gap-1.5 rounded-xl border border-line bg-raised/95 px-2 py-1.5 backdrop-blur">
                <Button
                  size="sm"
                  variant="ghost"
                  icon={sel.length === pages.length ? <CheckSquare className="size-3.5" /> : <Square className="size-3.5" />}
                  onClick={() => setSelected(sel.length === pages.length ? new Set() : new Set(pages.map((p) => p.key)))}
                >
                  {sel.length === pages.length ? 'Select none' : 'Select all'}
                </Button>
                {sel.length > 0 ? (
                  <>
                    <Badge tone="accent">{sel.length} selected</Badge>
                    <Button size="sm" variant="ghost" icon={<RotateCcw className="size-3.5" />} onClick={() => rotate(sel, -90)} aria-label="Rotate selected left" title="Rotate selected 90° left" />
                    <Button size="sm" variant="ghost" icon={<RotateCw className="size-3.5" />} onClick={() => rotate(sel, 90)} aria-label="Rotate selected right" title="Rotate selected 90° right" />
                    <Button size="sm" variant="ghost" icon={<Copy className="size-3.5" />} onClick={() => duplicate(sel)}>
                      Duplicate
                    </Button>
                    <Button size="sm" variant="ghost" icon={<Trash2 className="size-3.5" />} onClick={() => remove(sel)}>
                      Delete
                    </Button>
                    <Button size="sm" variant="ghost" icon={<FileOutput className="size-3.5" />} loading={busy} onClick={() => void exportPdf(selected)} data-testid="pdf-extract">
                      Extract
                    </Button>
                  </>
                ) : (
                  <Button size="sm" variant="ghost" icon={<ScanSearch className="size-3.5" />} loading={scanning} onClick={() => void findBlank()} title="Select pages with (almost) no ink">
                    Find blank pages
                  </Button>
                )}
                <span className="ml-auto flex items-center gap-1">
                  <span className="hidden text-small text-subtle sm:inline">Rotate all</span>
                  <Button size="sm" variant="ghost" icon={<RotateCcw className="size-3.5" />} onClick={() => rotate('all', -90)} aria-label="Rotate all left" title="Rotate every page 90° left" />
                  <Button size="sm" variant="ghost" icon={<RotateCw className="size-3.5" />} onClick={() => rotate('all', 90)} aria-label="Rotate all right" title="Rotate every page 90° right" />
                </span>
              </div>
            )}

            {pages.length === 0 ? (
              <Empty icon={<Combine className="size-4" />} title="All pages removed">
                Add files again or remove the empty documents above.
              </Empty>
            ) : (
              <PageGrid
                items={pages}
                getKey={(p) => p.key}
                noun="page"
                minCol={140}
                selected={selected}
                onTap={(i, key, e) => onCardClick(i, key, e)}
                onMove={moveTo}
                onRotate={(key) => rotate([key], 90)}
                onDelete={(key) => remove([key])}
                onOrder={(keys) => setPages((ps) => keys.map((k) => ps.find((p) => p.key === k)!).filter(Boolean))}
                renderThumb={(p) => <PageThumb doc={docById(p.docId).doc} page={p.index + 1} rotation={p.rotation} className="pointer-events-none h-full w-full" />}
                caption={(p) => {
                  const d = docById(p.docId);
                  return (
                    <>
                      <span className="size-1.5 shrink-0 rounded-full" style={{ background: d.color }} />
                      <span className="truncate text-subtle">
                        {docs.length > 1 ? `${d.name.replace(/\.pdf$/i, '')} · ` : ''}p{p.index + 1}
                      </span>
                    </>
                  );
                }}
              />
            )}

            {pages.length > 0 && !mobile && (
              <div className="pointer-events-none sticky bottom-3 z-20 mt-2 flex justify-center">
                <div
                  data-testid="pdf-actionbar"
                  className="pointer-events-auto flex max-w-full animate-spring-in items-center gap-2 rounded-xl border border-line bg-raised/95 py-1.5 pr-1.5 pl-3.5 shadow-[0_12px_40px_-12px_rgba(0,0,0,0.6)] backdrop-blur"
                >
                  <span className="truncate text-small text-muted">
                    <span className="font-mono text-fg">{pages.length}</span> pages
                    {sel.length > 0 && (
                      <>
                        {' · '}
                        <span className="font-mono text-accent">{sel.length}</span> selected
                      </>
                    )}
                  </span>
                  {sel.length > 0 && (
                    <Button size="sm" variant="subtle" icon={<FileOutput className="size-3.5" />} loading={busy} onClick={() => void exportPdf(selected)}>
                      <span className="hidden sm:inline">Extract selected</span>
                      <span className="sm:hidden">Extract</span>
                    </Button>
                  )}
                  <Button size="sm" variant="primary" icon={<Combine className="size-3.5" />} loading={busy} onClick={() => void exportPdf()} data-testid="pdf-export">
                    Export
                  </Button>
                </div>
              </div>
            )}
          </div>
        )
      }
      side={
        <>
          <StatRow
            items={[
              { label: 'Files', value: docs.length },
              { label: 'Pages', value: pages.length },
            ]}
          />
          <div className="flex flex-col gap-1.5">
            <span className="label">Output name</span>
            <input className="input" value={outName} onChange={(e) => setOutName(e.target.value)} />
          </div>
          {docs.length > 0 && (
            <Button variant="ghost" onClick={clearAll}>
              Clear all
            </Button>
          )}
          <div className="flex flex-col gap-1.5 text-small leading-relaxed text-subtle">
            <span className="label mb-0.5">Tips</span>
            <span>Drag pages to reorder, even between files, or tap the #number to jump a page to any position. Click to select, {MOD}/Shift-click for more, then rotate, duplicate or delete them together. Dragging a selected page moves the whole selection.</span>
            <span>“Find blank pages” selects scanner blanks and separator sheets so you can delete them in one click.</span>
          </div>
        </>
      }
      action={
        <Button variant="primary" size="lg" data-testid="pdf-export-main" icon={<Combine className="size-4" />} disabled={!pages.length} loading={busy} onClick={() => void exportPdf()}>
          {docs.length > 1 ? `Export merged PDF (${pages.length})` : `Export PDF (${pages.length} pages)`}
        </Button>
      }
    />
  );
}

function AddMore({ onFiles, loading }: { onFiles: (f: File[]) => void; loading: boolean }) {
  const ref = useRef<HTMLInputElement>(null);
  return (
    <>
      <Button size="sm" variant="subtle" loading={loading} icon={<FilePlus2 className="size-3.5" />} onClick={() => ref.current?.click()}>
        Add PDFs
      </Button>
      <input
        ref={ref}
        type="file"
        accept=".pdf,application/pdf"
        multiple
        hidden
        onChange={(e) => {
          onFiles(Array.from(e.target.files ?? []));
          e.target.value = '';
        }}
      />
    </>
  );
}
