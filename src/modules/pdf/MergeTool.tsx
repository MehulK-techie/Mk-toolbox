import { useRef, useState } from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { degrees, PDFDocument } from '@cantoo/pdf-lib';
import { CheckSquare, ChevronLeft, ChevronRight, Combine, Copy, FileOutput, FilePlus2, RotateCcw, RotateCw, ScanSearch, Square, Trash2, X } from 'lucide-react';
import { Badge, Button, cx, Dropzone, Empty, StatRow, useToast } from '../../components/ui';
import { errMsg, formatBytes, uid } from '../../lib/format';
import { closePdf, isPasswordError, isPdf, loadPdfLib, openPdfJs, PDF_FILTER, readFile, renderPage, savePdf } from '../../lib/pdf';
import { revealPath, saveBytes } from '../../lib/tauri';
import { PageThumb, ToolLayout } from './common';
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

const COLORS = ['#818cf8', '#f5b544', '#4ade80', '#fbbf24', '#f472b6', '#fb923c', '#a78bfa', '#2dd4bf'];

export default function MergeTool() {
  const toast = useToast();
  const [docs, setDocs] = useState<SrcDoc[]>([]);
  const [pages, setPages] = useState<PageItem[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [dragKey, setDragKey] = useState<string | null>(null);
  const [dropAt, setDropAt] = useState<number | null>(null);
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

  const shift = (key: string, by: -1 | 1) =>
    setPages((ps) => {
      const i = ps.findIndex((p) => p.key === key);
      const j = i + by;
      if (i < 0 || j < 0 || j >= ps.length) return ps;
      const next = ps.slice();
      [next[i], next[j]] = [next[j], next[i]];
      return next;
    });

  const exportPdf = async (only?: Set<string>) => {
    const pages_ = only ? pages.filter((p) => only.has(p.key)) : pages;
    if (!pages_.length) return;
    setBusy(true);
    try {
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
      const path = await saveBytes(only ? `${base}-extract.pdf` : `${base}.pdf`, bytes, PDF_FILTER);
      if (path) toast.ok(`Saved ${pages_.length} page${pages_.length === 1 ? '' : 's'} · ${formatBytes(bytes.length)}`, { label: 'Show', run: () => void revealPath(path) });
    } catch (e) {
      toast.error(`Export failed: ${errMsg(e)}`);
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
                <span key={d.id} className="inline-flex h-7 items-center gap-2 rounded-lg border border-line bg-panel pr-1 pl-2.5 text-[12px]">
                  <span className="size-2 rounded-full" style={{ background: d.color }} />
                  <span className="max-w-[220px] truncate">{d.name}</span>
                  <span className="font-mono text-[11px] text-subtle">{d.doc.numPages}p</span>
                  <button type="button" className="rounded p-0.5 text-subtle hover:bg-ink/10 hover:text-fg" onClick={() => removeDoc(d.id)} title="Remove file">
                    <X className="size-3" />
                  </button>
                </span>
              ))}
              <AddMore onFiles={(f) => void addFiles(f)} loading={loading} />
            </div>

            {pages.length > 0 && (
              <div className="sticky top-0 z-10 -mx-1 flex flex-wrap items-center gap-1.5 rounded-xl border border-line bg-panel-2/95 px-2 py-1.5 backdrop-blur">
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
                  <span className="hidden text-[11.5px] text-subtle sm:inline">Rotate all</span>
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
              <div
                className="grid gap-3 md:gap-4"
                data-testid="pdf-grid"
                style={{ gridTemplateColumns: `repeat(auto-fill, minmax(${mobile ? 100 : 132}px, 1fr))` }}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  if (dragKey != null && dropAt != null) moveTo(dragKey, dropAt);
                  setDragKey(null);
                  setDropAt(null);
                }}
              >
                {pages.map((p, i) => {
                  const d = docById(p.docId);
                  const isSel = selected.has(p.key);
                  return (
                    <div
                      key={p.key}
                      draggable
                      onDragStart={(e) => {
                        setDragKey(p.key);
                        e.dataTransfer.effectAllowed = 'move';
                        e.dataTransfer.setData('text/plain', p.key);
                      }}
                      onDragEnd={() => {
                        setDragKey(null);
                        setDropAt(null);
                      }}
                      onDragOver={(e) => {
                        e.preventDefault();
                        const r = e.currentTarget.getBoundingClientRect();
                        setDropAt(e.clientX < r.left + r.width / 2 ? i : i + 1);
                      }}
                      onClick={(e) => onCardClick(i, p.key, e)}
                      data-testid="pdf-page"
                      data-selected={isSel || undefined}
                      className={cx('group relative flex flex-col gap-1.5', dragKey === p.key && 'opacity-40')}
                    >
                      {dropAt === i && dragKey && <span className="absolute top-0 -left-2.5 h-full w-[3px] rounded-full bg-accent" />}
                      {dropAt === i + 1 && dragKey && i === pages.length - 1 && <span className="absolute top-0 -right-2.5 h-full w-[3px] rounded-full bg-accent" />}
                      <div
                        className={cx(
                          'relative aspect-[3/4] overflow-hidden rounded-lg border bg-ink/[0.03] p-1.5 transition-all',
                          isSel ? 'border-accent ring-2 ring-accent/30' : 'border-line group-hover:border-line-strong',
                        )}
                      >
                        <PageThumb doc={d.doc} page={p.index + 1} rotation={p.rotation} className="h-full w-full" />
                        <div className="absolute top-1.5 right-1.5 flex max-w-[calc(100%-12px)] gap-0.5 rounded-md bg-black/70 p-0.5 backdrop-blur transition-opacity md:opacity-0 md:group-hover:opacity-100 md:focus-within:opacity-100">
                          <MiniBtn label="Move earlier" onClick={() => shift(p.key, -1)}>
                            <ChevronLeft className="size-3" />
                          </MiniBtn>
                          <MiniBtn label="Move later" onClick={() => shift(p.key, 1)}>
                            <ChevronRight className="size-3" />
                          </MiniBtn>
                          <MiniBtn label="Rotate left" className="hidden md:block" onClick={() => rotate([p.key], -90)}>
                            <RotateCcw className="size-3" />
                          </MiniBtn>
                          <MiniBtn label="Rotate right" onClick={() => rotate([p.key], 90)}>
                            <RotateCw className="size-3" />
                          </MiniBtn>
                          <MiniBtn label="Duplicate page" className="hidden md:block" onClick={() => duplicate([p.key])}>
                            <Copy className="size-3" />
                          </MiniBtn>
                          <MiniBtn label="Delete page" onClick={() => remove([p.key])}>
                            <Trash2 className="size-3" />
                          </MiniBtn>
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 px-0.5 text-[11px]">
                        <span className="size-1.5 shrink-0 rounded-full" style={{ background: d.color }} />
                        <span className="font-mono text-fg">{i + 1}</span>
                        <span className="truncate text-subtle">· p{p.index + 1}</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {pages.length > 0 && (
              <div className="pointer-events-none sticky bottom-3 z-20 mt-2 flex justify-center">
                <div
                  data-testid="pdf-actionbar"
                  className="pointer-events-auto flex max-w-full animate-spring-in items-center gap-2 rounded-2xl border border-line bg-panel-2/95 py-1.5 pr-1.5 pl-3.5 shadow-[0_12px_40px_-12px_rgba(0,0,0,0.6)] backdrop-blur"
                >
                  <span className="truncate text-[12px] text-muted">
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
          <Button variant="primary" size="lg" icon={<Combine className="size-4" />} disabled={!pages.length} loading={busy} onClick={() => void exportPdf()}>
            {docs.length > 1 ? 'Export merged PDF' : 'Export PDF'}
          </Button>
          {docs.length > 0 && (
            <Button variant="ghost" onClick={clearAll}>
              Clear all
            </Button>
          )}
          <div className="flex flex-col gap-1.5 text-[11.5px] leading-relaxed text-subtle">
            <span className="label mb-0.5">Tips</span>
            <span>Drag pages to reorder (or use the arrows on touch), even between files. Click to select, {MOD}/Shift-click for multiple, then rotate, duplicate or delete them together. Dragging a selected page moves the whole selection.</span>
            <span>“Find blank pages” selects scanner blanks and separator sheets so you can delete them in one click.</span>
          </div>
        </>
      }
    />
  );
}

function MiniBtn({ label, onClick, children, className }: { label: string; onClick: () => void; children: React.ReactNode; className?: string }) {
  return (
    <button
      type="button"
      title={label}
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
      aria-label={label}
      className={cx('touch-exempt rounded p-1.5 text-white/80 md:p-1 hover:bg-white/15 hover:text-white', className)}
    >
      {children}
    </button>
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
