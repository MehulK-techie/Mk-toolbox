import { useEffect, useState } from 'react';
import { Download, Minimize2 } from 'lucide-react';
import { Button, Field, Progress, Segmented, StatRow, Switch, useToast } from '../../components/ui';
import { useIntent } from '../../lib/nav';
import { errMsg, formatBytes, savings } from '../../lib/format';
import { compressPdf, flattenPdf, PRESETS } from '../../lib/pdfCompress';
import { PDF_FILTER } from '../../lib/pdf';
import { revealPath, safeFileName, saveBytes, stripExt } from '../../lib/tauri';
import { ShareButton } from '../../components/Share';
import { FileCard, PageThumb, PdfLoader, ToolLayout, usePdfFile } from './common';
import { useInbox } from '../../lib/inbox';

type Preset = keyof typeof PRESETS;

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
  const pdf = state.pdf;
  const settingsKey = `${pdf?.name}|${pdf?.size}|${preset}|${grayscale}|${flatten}`;

  useEffect(() => {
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
      const opts = { ...PRESETS[preset], grayscale };
      if (flatten) {
        const bytes = await flattenPdf(pdf.bytes, opts, setProgress);
        setResult({ bytes, note: `${pdf.pageCount} pages flattened at ${opts.dpi} DPI${grayscale ? ' in grayscale' : ''}`, key: settingsKey });
      } else {
        const r = await compressPdf(pdf.bytes, opts, setProgress);
        setResult({
          bytes: r.bytes,
          note: r.images ? `${r.reencoded} of ${r.images} images re-encoded${grayscale ? ' to grayscale' : ''}` : 'No raster images found; only stream structure was optimized',
          key: settingsKey,
        });
      }
    } catch (e) {
      const m = errMsg(e);
      toast.error(/encrypted/i.test(m) ? 'This PDF is password-protected. Unlock it first in the Protect tab.' : m);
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
                  <span className="text-[11.5px] text-subtle">Processing… {Math.round(progress * 100)}%</span>
                </div>
              )}
              {result && (
                <div className="text-[12px] text-muted">
                  {result.note}.{' '}
                  {stale && <span className="text-warn">Settings changed since this run — compress again to apply them.</span>}
                  {bigger && !stale && <span className="text-warn">The result isn’t smaller — this PDF is already well optimized. Try a stronger preset or flatten mode.</span>}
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
          <Field label="Compression" hint="Low keeps the most quality">
            <Segmented
              full
              size="sm"
              value={preset}
              onChange={setPreset}
              options={[
                { value: 'high', label: 'Low' },
                { value: 'balanced', label: 'Medium' },
                { value: 'max', label: 'High' },
              ]}
            />
            <span className="text-[11.5px] text-subtle">
              JPEG q{Math.round(PRESETS[preset].quality * 100)} · images ≤ {PRESETS[preset].maxDim}px
              {flatten && ` · ${PRESETS[preset].dpi} DPI`}
            </span>
          </Field>
          <Switch
            checked={grayscale}
            onChange={(v) => {
              setGrayscale(v);
              if (v) setFlatten(true);
            }}
            label="Grayscale"
            hint="Removes colour; pairs best with flatten"
          />
          <Switch
            checked={flatten}
            onChange={setFlatten}
            label="Flatten pages to images"
            hint="Strongest & full grayscale, but text becomes non-selectable"
          />
          <Button variant="primary" size="lg" icon={<Minimize2 className="size-4" />} disabled={!pdf} loading={progress != null} onClick={() => void run()}>
            Compress
          </Button>
          <Button size="lg" icon={<Download className="size-4" />} disabled={!result} onClick={() => void save()}>
            Save result
          </Button>
          <ShareButton size="lg" disabled={!result} file={async () => (pdf && result ? { name: `${safeFileName(stripExt(pdf.name))}-compressed.pdf`, data: result.bytes, type: 'application/pdf' } : null)} />
        </>
      }
    />
  );
}
