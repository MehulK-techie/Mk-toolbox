import { lazy, Suspense, useState } from 'react';
import { NotebookPen, Pin, Sigma } from 'lucide-react';
import { Segmented, Spinner, ToolHeader } from '../../components/ui';
import { useNav } from '../../lib/nav';
import Scratchpad from './Scratchpad';
import PinsTool from './PinsTool';

// KaTeX palette + MathJax export only load when Math Studio is opened.
const MathStudio = lazy(() => import('./MathStudio'));

type Tab = 'notes' | 'math' | 'pins';

const DESCRIPTIONS: Record<Tab, string> = {
  notes: 'Markdown notes with live KaTeX math, templates and one-click PDF export. Autosaved as you type.',
  math: 'Write LaTeX with a symbol palette, preview it live, export transparent PNG / SVG for reports.',
  pins: 'Snippets you reuse often: one click copies them back.',
};

export default function ScratchModule() {
  const nav = useNav();
  const tab: Tab = nav.tools.scratch === 'pins' || nav.tools.scratch === 'math' ? nav.tools.scratch : 'notes';
  const [seen, setSeen] = useState<Set<Tab>>(() => new Set([tab]));
  if (!seen.has(tab)) setSeen(new Set(seen).add(tab));
  return (
    <>
      <ToolHeader
        title="Scratchpad & Pins"
        description={DESCRIPTIONS[tab]}
        tabs={
          <Segmented
            value={tab}
            onChange={(v) => nav.go('scratch', v)}
            options={[
              { value: 'notes', label: 'Scratchpad', icon: <NotebookPen className="size-3.5" /> },
              { value: 'math', label: 'Math Studio', icon: <Sigma className="size-3.5" /> },
              { value: 'pins', label: 'Clipboard Pins', icon: <Pin className="size-3.5" /> },
            ]}
          />
        }
      />
      {/* The scratchpad is always mounted so text sent from other tools lands even while hidden. */}
      <div className="flex min-h-0 flex-1 flex-col" hidden={tab !== 'notes'}>
        <Scratchpad />
      </div>
      {seen.has('math') && (
        <div className="flex min-h-0 flex-1 flex-col" hidden={tab !== 'math'}>
          <Suspense fallback={<Loading />}>
            <MathStudio />
          </Suspense>
        </div>
      )}
      {seen.has('pins') && (
        <div className="flex min-h-0 flex-1 flex-col" hidden={tab !== 'pins'}>
          <PinsTool />
        </div>
      )}
    </>
  );
}

function Loading() {
  return (
    <div className="flex flex-1 items-center justify-center">
      <Spinner />
    </div>
  );
}
