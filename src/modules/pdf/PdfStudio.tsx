import { Combine, FileCode2, FileOutput, Lock, Minimize2, PenLine, Scissors } from 'lucide-react';
import { Segmented, ToolHeader } from '../../components/ui';
import { useNav } from '../../lib/nav';
import MergeTool from './MergeTool';
import SplitTool from './SplitTool';
import CompressTool from './CompressTool';
import ProtectTool from './ProtectTool';
import SignTool from './SignTool';
import ConvertTool from './ConvertTool';
import MarkdownTool from './MarkdownTool';

const TABS = [
  { value: 'merge', label: 'Merge', icon: <Combine className="size-3.5" /> },
  { value: 'split', label: 'Split', icon: <Scissors className="size-3.5" /> },
  { value: 'compress', label: 'Compress', icon: <Minimize2 className="size-3.5" /> },
  { value: 'protect', label: 'Protect', icon: <Lock className="size-3.5" /> },
  { value: 'sign', label: 'Watermark & Sign', icon: <PenLine className="size-3.5" /> },
  { value: 'convert', label: 'Convert', icon: <FileOutput className="size-3.5" /> },
  { value: 'markdown', label: 'MD / HTML → PDF', icon: <FileCode2 className="size-3.5" /> },
] as const;

type Tab = (typeof TABS)[number]['value'];

const DESCRIPTIONS: Record<Tab, string> = {
  merge: 'Combine PDFs, then drag pages to reorder, rotate or delete them.',
  split: 'Extract page ranges or split every page into its own file.',
  compress: 'Re-encode embedded images to shrink files, optionally in grayscale.',
  protect: 'Add AES-256 passwords, or remove them from PDFs you can open.',
  sign: 'Stamp diagonal text watermarks or place a hand-drawn signature.',
  convert: 'Images ⇄ PDF, text extraction with OCR fallback, metadata cleanup.',
  markdown: 'Turn Markdown or HTML into a clean, paginated PDF with real text and working links.',
};

export default function PdfStudio() {
  const nav = useNav();
  const tab = (nav.tools.pdf as Tab) || 'merge';
  return (
    <>
      <ToolHeader
        title="PDF Studio"
        description={
          <>
            {DESCRIPTIONS[tab]} <span className="text-subtle">100% local, no uploads.</span>
          </>
        }
        tabs={<Segmented options={TABS.map((t) => ({ ...t }))} value={tab} onChange={(v) => nav.go('pdf', v)} />}
      />
      {/* Every tool stays mounted so its files survive tab switches. */}
      {TABS.map((t) => (
        <div key={t.value} className="flex min-h-0 flex-1 flex-col" hidden={tab !== t.value}>
          {t.value === 'merge' && <MergeTool />}
          {t.value === 'split' && <SplitTool />}
          {t.value === 'compress' && <CompressTool />}
          {t.value === 'protect' && <ProtectTool />}
          {t.value === 'sign' && <SignTool />}
          {t.value === 'convert' && <ConvertTool />}
          {t.value === 'markdown' && <MarkdownTool />}
        </div>
      ))}
    </>
  );
}
