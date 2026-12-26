import { useEffect, useState } from 'react';
import { Download, Minimize2 } from 'lucide-react';
import { Button, cx, Disclosure, Field, Progress, StatRow, Switch, useToast } from '../../components/ui';
import { isCancelled, runTask } from '../../lib/activity';
import { useIntent } from '../../lib/nav';
import { errMsg, formatBytes, savings } from '../../lib/format';
import { compressPdf, flattenPdf, PRESETS } from '../../lib/pdfCompress';
import { PDF_FILTER } from '../../lib/pdf';
import { revealPath, safeFileName, saveBytes, stripExt } from '../../lib/tauri';
import { ShareButton } from '../../components/Share';
import { FileCard, PageThumb, PdfLoader, ToolLayout, usePdfFile } from './common';
import { useInbox } from '../../lib/inbox';

type Preset = 'portal' | 'balanced' | 'max';

const PORTAL_LIMIT = 2 * 1024 * 1024;

/** Human presets instead of raw DPI / quality numbers. */
const CHOICES: { id: Preset; title: string; sub: string }[] = [
  { id: 'portal', title: 'Portal Ready (< 2 MB)', sub: 'For college, exam and government upload forms' },
  { id: 'balanced', title: 'Balanced Quality', sub: 'Noticeably smaller, still crisp to read' },
  { id: 'max', title: 'Smallest Size', sub: 'As small as possible; photos get softer' },
];

export default function CompressTool() {
  const toast = useToast();
  const state = usePdfFile();
  useInbox('pdf:compress', (f) => void state.load(f[0]));
  const intent = useIntent('pdf');
  const [preset, setPreset] = useState<Preset>('balanced');
  const [grayscale, setGrayscale] = useState(false);
  const [flatten, setFlatten] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);
  const [result, setResult] = useState<{ bytes: Uint8Array; note: string; key: string } | null>(null);
  const [more, setMore] = useState(false);
  const pdf = state.pdf;
  const settingsKey = `${pdf?.name}|${pdf?.size}|${preset}|${grayscale}|${flatten}`;

  useEffect(() => {
    if (intent?.data.preset === 'portal') setPreset('portal');
    if (intent?.data.grayscale) {
      setGrayscale(true);
      setFlatten(true);
    }
  }, [intent?.seq, intent?.data.grayscale]);

  useEffect(() => setResult(null), [pdf]);

  const run = async () => {
    if (!pdf) return;
    setProgress(0);
    setResult(null);
    try {
      await runTask(
        { title: `Compress ${pdf.name}`, module: 'pdf', tool: 'compress' },
        async (t) => {
          const report = (p: number) => {
            setProgress(p);
            t.tick(p);
          };
          if (preset === 'portal') {
            // Step down until the file fits: balanced, strongest, then flattened pages.
            const steps: { opts: (typeof PRESETS)['max']; flat: boolean }[] = [
              { opts: { ...PRESETS.balanced, grayscale }, flat: flatten },
              { opts: { ...PRESETS.max, grayscale }, flat: flatten },
              { opts: { ...PRESETS.max, grayscale, dpi: 110 }, flat: true },
              { opts: { ...PRESETS.max, grayscale, dpi: 85, quality: 0.4 }, flat: true },
            ];
            let best: Uint8Array = pdf.bytes;
            for (let i = 0; i < steps.length; i++) {
              const { opts, flat } = steps[i];
              const tick = (p: number) => report((i + p) / steps.length);
              const bytes = flat ? await flattenPdf(pdf.bytes, opts, tick) : (await compressPdf(pdf.bytes, opts, tick)).bytes;
              if (bytes.length < best.length) best = bytes;
              if (best.length <= PORTAL_LIMIT) break;
            }
            const fits = best.length <= PORTAL_LIMIT;
            setResult({
              bytes: best,
              note: fits ? `Fits under 2 MB (${formatBytes(best.length, 2)})` : `Got it down to ${formatBytes(best.length, 2)}, still above 2 MB. Try Split to upload it in parts`,
              key: settingsKey,
            });
            return { size: best.length, message: `${savings(pdf.size, best.length)}, ready to save` };
          }
          const opts = { ...PRESETS[preset], grayscale };
          if (flatten) {
            const bytes = await flattenPdf(pdf.bytes, opts, report);
            setResult({ bytes, note: `${pdf.pageCount} pages flattened at ${opts.dpi} DPI${grayscale ? ' in grayscale' : ''}`, key: settingsKey });
            return { size: bytes.length, message: `${savings(pdf.size, bytes.length)}, ready to save` };
          } else {
            const r = await compressPdf(pdf.bytes, opts, report);
            setResult({
              bytes: r.bytes,
              note: r.images ? `${r.reencoded} of ${r.images} images re-encoded${grayscale ? ' to grayscale' : ''}` : 'No raster images found; only stream structure was optimized',
              key: settingsKey,
            });
            return { size: r.bytes.length, message: `${savings(pdf.size, r.bytes.length)}, ready to save` };
          }
        },
        (r) => r,
      );
    } catch (e) {
      if (isCancelled(e)) return;
      const m = errMsg(e);
      toast.error(/encrypted/i.test(m) ? 'This PDF is password-protected. Unlock it first in Protect & unlock.' : m);
    } finally {
      setProgress(null);
    }
  };

  const save = async () => {
    if (!pdf || !result) return;
    const suffix = grayscale ? '-gray' : '-compressed';
    const path = await saveBytes(`${safeFileName(stripExt(pdf.name))}${suffix}.pdf`, result.bytes, PDF_FILTER).catch((e) => {
      toast.error(errMsg(e));
      return null;
    });
    if (path) toast.ok(`Saved ${formatBytes(result.bytes.length)}`, { label: 'Show', run: () => void revealPath(path) });
  };

  const stale = result && result.key !== settingsKey;
  const bigger = result && pdf && result.bytes.length >= pdf.size;

  return (
    <ToolLayout
      ready={!!pdf}
      main={
        <PdfLoader state={state} title="Drop a PDF to compress">
          {(p) => (
            <div className="flex flex-col gap-5">
              <FileCard name={p.name} size={p.size} pages={p.pageCount} onClear={state.clear} />
              <StatRow
                items={[
                  { label: 'Before', value: formatBytes(p.size, 2) },
                  { label: 'After', value: result ? formatBytes(result.bytes.length, 2) : '—', tone: result ? 'accent' : undefined },
                  { label: 'Saved', value: result ? savings(p.size, result.bytes.length) : '—', tone: result ? (bigger ? 'err' : 'ok') : undefined },
                ]}
              />
              {progress != null && (
                <div className="flex flex-col gap-1.5">
                  <Progress value={progress * 100} />
                  <span className="text-small text-subtle">Processing… {Math.round(progress * 100)}%</span>
                </div>
              )}
              {result && (
                <div className="text-small text-muted">
                  {result.note}. {stale && <span className="text-warn">Settings changed since this run, so compress again to apply them.</span>}
                  {bigger && !stale && <span className="text-warn">The result isn't smaller: this PDF is already compact. Try a stronger goal, or flatten the pages.</span>}
                </div>
              )}
              <div className="grid gap-3" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(110px, 1fr))' }}>
                {Array.from({ length: Math.min(p.pageCount, 12) }, (_, i) => (
                  <div key={i} className="aspect-[3/4] overflow-hidden rounded-lg border border-line p-1" style={{ filter: grayscale ? 'grayscale(1)' : undefined }}>
                    <PageThumb doc={p.doc} page={i + 1} px={150} className="h-full w-full" />
                  </div>
                ))}
              </div>
            </div>
          )}
        </PdfLoader>
      }
      side={
        <>
          <Field label="Goal">
            <div className="flex flex-col gap-1.5" role="radiogroup">
              {CHOICES.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  role="radio"
                  aria-checked={preset === c.id}
                  data-testid={`pdf-preset-${c.id}`}
                  onClick={() => setPreset(c.id)}
                  className={cx(
                    'flex flex-col items-start rounded-lg border px-3 py-2 text-left transition-colors',
                    preset === c.id ? 'border-accent/60 bg-accent/[0.07]' : 'border-line bg-card hover:border-line-strong',
                  )}
                >
                  <span className="text-body font-medium">{c.title}</span>
                  <span className="text-caption text-subtle">{c.sub}</span>
                </button>
              ))}
            </div>
          </Field>
          <Disclosure label="Advanced options" open={more} onOpenChange={setMore} note={grayscale || flatten ? 'Changed' : undefined}>
            <Switch
              checked={grayscale}
              onChange={(v) => {
                setGrayscale(v);
                if (v) setFlatten(true);
              }}
              label="Grayscale"
              hint="Removes colour; pairs best with flatten"
            />
            <Switch checked={flatten} onChange={setFlatten} label="Flatten pages to images" hint="Shrinks the most, but text can no longer be selected" />
          </Disclosure>
          <ShareButton
            size="lg"
            disabled={!result}
            file={async () => (pdf && result ? { name: `${safeFileName(stripExt(pdf.name))}-compressed.pdf`, data: result.bytes, type: 'application/pdf' } : null)}
          />
        </>
      }
      action={
        result && !stale ? (
          <Button variant="primary" size="lg" data-testid="pdf-compress-save" icon={<Download className="size-4" />} onClick={() => void save()}>
            Save {formatBytes(result.bytes.length, 1)} PDF
          </Button>
        ) : (
          <Button variant="primary" size="lg" data-testid="pdf-compress-run" icon={<Minimize2 className="size-4" />} disabled={!pdf} loading={progress != null} onClick={() => void run()}>
            Compress
          </Button>
        )
      }
    />
  );
}
