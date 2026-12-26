import { useMemo, useState } from 'react';
import { PDFDocument } from '@cantoo/pdf-lib';
import { FolderOpen, Scissors } from 'lucide-react';
import { HeaderAction, Button, cx, Field, Segmented, Switch, useToast } from '../../components/ui';
import { isCancelled, runTask, saved } from '../../lib/activity';
import { errMsg, formatBytes } from '../../lib/format';
import { loadPdfLib, parseRanges, PDF_FILTER, savePdf } from '../../lib/pdf';
import { pickFolder, revealPath, safeFileName, saveBytes, stripExt, writeFilesToFolder } from '../../lib/tauri';
import { FileCard, PageThumb, PdfLoader, ToolLayout, usePdfFile } from './common';
import { useInbox } from '../../lib/inbox';

type Mode = 'ranges' | 'every' | 'chunks';

export default function SplitTool() {
  const toast = useToast();
  const state = usePdfFile();
  useInbox('pdf:split', (f) => void state.load(f[0]));
  const [mode, setMode] = useState<Mode>('ranges');
  const [spec, setSpec] = useState('1-3, 5');
  const [separate, setSeparate] = useState(false);
  const [chunk, setChunk] = useState(2);
  const [busy, setBusy] = useState(false);
  const pdf = state.pdf;

  const parsed = useMemo(() => {
    if (!pdf) return { groups: [] as number[][], error: null as string | null };
    try {
      if (mode === 'every') return { groups: Array.from({ length: pdf.pageCount }, (_, i) => [i]), error: null };
      if (mode === 'chunks') {
        const n = Math.max(1, chunk);
        const groups: number[][] = [];
        for (let i = 0; i < pdf.pageCount; i += n) groups.push(Array.from({ length: Math.min(n, pdf.pageCount - i) }, (_, j) => i + j));
        return { groups, error: null };
      }
      return { groups: parseRanges(spec, pdf.pageCount), error: null };
    } catch (e) {
      return { groups: [], error: errMsg(e) };
    }
  }, [pdf, mode, spec, chunk]);

  const highlighted = useMemo(() => new Set(parsed.groups.flat()), [parsed]);

  const run = async () => {
    if (!pdf || !parsed.groups.length) return;
    setBusy(true);
    try {
      await runTask(
        { title: `Split ${pdf.name}`, module: 'pdf', tool: 'split' },
        async ({ tick }) => {
          const src = await loadPdfLib(pdf.bytes);
          const base = safeFileName(stripExt(pdf.name));
          const label = (g: number[]) => (g.length === 1 ? `p${g[0] + 1}` : `p${g[0] + 1}-${g[g.length - 1] + 1}`);
          const build = async (indices: number[]) => {
            const out = await PDFDocument.create();
            const copied = await out.copyPages(src, indices);
            copied.forEach((p) => out.addPage(p));
            return savePdf(out);
          };

          const singleFile = mode === 'ranges' && !separate;
          if (singleFile) {
            const bytes = await build(parsed.groups.flat());
            tick(null, 'Choose where to save');
            const path = await saveBytes(`${base}-extract.pdf`, bytes, PDF_FILTER);
            if (path) toast.ok(`Extracted ${parsed.groups.flat().length} pages · ${formatBytes(bytes.length)}`, { label: 'Show', run: () => void revealPath(path) });
            return saved(path, bytes.length);
          } else {
            const folder = await pickFolder('Choose a folder for the split files');
            if (!folder) return saved(null);
            const files = [];
            for (const g of parsed.groups) files.push({ name: `${base}_${label(g)}.pdf`, data: await build(g) });
            const paths = await writeFilesToFolder(folder, files);
            toast.ok(`Wrote ${paths.length} PDFs`, { label: 'Open folder', run: () => void revealPath(folder) });
            return saved(folder);
          }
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
        <PdfLoader state={state} title="Drop a PDF to split">
          {(p) => (
            <div className="flex flex-col gap-4">
              <FileCard name={p.name} size={p.size} pages={p.pageCount} onClear={state.clear} />
              <div className="grid gap-3" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(104px, 1fr))' }}>
                {Array.from({ length: p.pageCount }, (_, i) => (
                  <div key={i} className="flex flex-col items-center gap-1">
                    <div
                      className={cx(
                        'aspect-[3/4] w-full overflow-hidden rounded-lg border p-1 transition-all',
                        highlighted.has(i) ? 'border-accent bg-accent/[0.06] ring-2 ring-accent/25' : 'border-line opacity-45',
                      )}
                    >
                      <PageThumb doc={p.doc} page={i + 1} px={150} className="h-full w-full" />
                    </div>
                    <span className={cx('font-mono text-caption', highlighted.has(i) ? 'text-fg' : 'text-subtle')}>{i + 1}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </PdfLoader>
      }
      side={
        <>
          <Field label="Mode">
            <Segmented
              full
              size="sm"
              value={mode}
              onChange={setMode}
              options={[
                { value: 'ranges', label: 'Ranges' },
                { value: 'every', label: 'Every page' },
                { value: 'chunks', label: 'Every N' },
              ]}
            />
          </Field>
          {mode === 'ranges' && (
            <>
              <Field label="Pages" hint={pdf ? `1–${pdf.pageCount}` : undefined}>
                <input className="input font-mono" value={spec} onChange={(e) => setSpec(e.target.value)} placeholder="1-3, 5, 8-12" />
                {parsed.error ? <span className="text-small text-err">{parsed.error}</span> : <span className="text-small text-subtle">Use “7-” for page 7 to the end, “5-1” for reversed.</span>}
              </Field>
              <Switch checked={separate} onChange={setSeparate} label="One file per range" hint="Off: all ranges into a single PDF" />
            </>
          )}
          {mode === 'chunks' && (
            <Field label="Pages per file">
              <input type="number" min={1} className="input font-mono" value={chunk} onChange={(e) => setChunk(Math.max(1, Number(e.target.value) || 1))} />
            </Field>
          )}
          <div className="rounded-lg border border-line bg-card px-3 py-2.5 text-small text-muted">
            {pdf && !parsed.error ? (
              mode === 'ranges' && !separate ? (
                <>1 file with {parsed.groups.flat().length} pages</>
              ) : (
                <>
                  {parsed.groups.length} files → folder of your choice
                </>
              )
            ) : (
              <span className="text-subtle">Load a PDF to preview the result</span>
            )}
          </div>
          <HeaderAction inline>
            <Button
              variant="primary"
              icon={mode === 'ranges' && !separate ? <Scissors className="size-4" /> : <FolderOpen className="size-4" />}
              disabled={!pdf || !!parsed.error}
              loading={busy}
              onClick={() => void run()}
            >
              {mode === 'ranges' && !separate ? 'Extract pages' : 'Split into folder'}
            </Button>
          </HeaderAction>
        </>
      }
    />
  );
}
