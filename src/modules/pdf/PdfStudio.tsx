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
  { value: 'sign', label: 'Sign & Stamp', icon: <PenLine className="size-3.5" /> },
  { value: 'markdown', label: 'Document → PDF', icon: <FileCode2 className="size-3.5" /> },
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
  convert: 'Turn photos into a PDF, or a PDF into images or text.',
  merge: 'Combine PDFs and put pages in the right order. Rotate or remove the ones you don’t need.',
  split: 'Pull out some pages, or break a PDF into smaller files.',
  compress: 'Make a PDF small enough to upload or send.',
  protect: 'Add a password, or remove one from a PDF you can open.',
  sign: 'Add your signature, page numbers or a watermark, or black out private details.',
  markdown: 'Turn a Markdown or HTML document into a clean PDF.',
};

export default function PdfStudio() {
  const nav = useNav();
  const tab: Tab = TABS.some((t) => t.value === nav.tools.pdf) ? (nav.tools.pdf as Tab) : 'convert';
  return (
    <>
      <ToolHeader
        title="PDFs"
        description={
DESCRIPTIONS[tab]
        }
        tabs={<Segmented scroll options={TABS.map((t) => ({ ...t }))} value={tab} onChange={(v) => nav.go('pdf', v)} />}
      />
      <LazyPanes active={tab} panes={PANES} />
    </>
  );
}
