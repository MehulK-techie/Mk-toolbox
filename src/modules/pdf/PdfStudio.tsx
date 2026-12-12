import { lazy } from 'react';
import { Combine, FileCode2, FileOutput, Lock, Minimize2, PenLine, Scissors } from 'lucide-react';
import { Segmented, ToolHeader } from '../../components/ui';
import { LazyPanes } from '../../components/LazyPanes';
import { useNav } from '../../lib/nav';

const TABS = [
  { value: 'convert', label: 'Convert', icon: <FileOutput className="size-3.5" /> },
  { value: 'merge', label: 'Organize & Merge', icon: <Combine className="size-3.5" /> },
  { value: 'split', label: 'Split', icon: <Scissors className="size-3.5" /> },
  { value: 'compress', label: 'Compress', icon: <Minimize2 className="size-3.5" /> },
  { value: 'protect', label: 'Protect & Unlock', icon: <Lock className="size-3.5" /> },
  { value: 'sign', label: 'Watermark, Sign & Redact', icon: <PenLine className="size-3.5" /> },
  { value: 'markdown', label: 'MD/HTML → PDF', icon: <FileCode2 className="size-3.5" /> },
] as const;

type Tab = (typeof TABS)[number]['value'];

// Each tool is its own chunk: opening PDF Studio loads Convert only.
const PANES = [
  { value: 'convert' as const, Component: lazy(() => import('./ConvertTool')) },
  { value: 'merge' as const, Component: lazy(() => import('./MergeTool')) },
  { value: 'split' as const, Component: lazy(() => import('./SplitTool')) },
  { value: 'compress' as const, Component: lazy(() => import('./CompressTool')) },
  { value: 'protect' as const, Component: lazy(() => import('./ProtectTool')) },
  { value: 'sign' as const, Component: lazy(() => import('./SignTool')) },
  { value: 'markdown' as const, Component: lazy(() => import('./MarkdownTool')) },
];

const DESCRIPTIONS: Record<Tab, string> = {
  convert: 'Images ⇄ PDF with page controls, PDF → PNG/JPG/WebP, PDF → Text/Markdown with OCR fallback, metadata cleanup.',
  merge: 'See every page as a thumbnail: drag across files, rotate, duplicate, delete blank pages, then export.',
  split: 'Extract page ranges or split every page into its own file.',
  compress: 'Re-encode embedded images to shrink files, optionally in grayscale.',
  protect: 'Add AES-256 passwords, or remove them from PDFs you can open.',
  sign: 'Watermarks, page numbers with header/footer, hand-drawn signatures and true blackout redaction.',
  markdown: 'Turn Markdown or HTML into a clean, paginated PDF with real text and working links.',
};

export default function PdfStudio() {
  const nav = useNav();
  const tab: Tab = TABS.some((t) => t.value === nav.tools.pdf) ? (nav.tools.pdf as Tab) : 'convert';
  return (
    <>
      <ToolHeader
        title="PDF Studio"
        description={
          <>
            {DESCRIPTIONS[tab]} <span className="text-subtle">100% local, no uploads.</span>
          </>
        }
        tabs={<Segmented scroll options={TABS.map((t) => ({ ...t }))} value={tab} onChange={(v) => nav.go('pdf', v)} />}
      />
      <LazyPanes active={tab} panes={PANES} />
    </>
  );
}
