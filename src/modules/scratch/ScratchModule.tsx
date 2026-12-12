import { NotebookPen, Pin } from 'lucide-react';
import { Segmented, ToolHeader } from '../../components/ui';
import { useNav } from '../../lib/nav';
import Scratchpad from './Scratchpad';
import PinsTool from './PinsTool';

type Tab = 'notes' | 'pins';

export default function ScratchModule() {
  const nav = useNav();
  const tab: Tab = nav.tools.scratch === 'pins' ? 'pins' : 'notes';
  return (
    <>
      <ToolHeader
        title="Scratchpad & Pins"
        description={tab === 'notes' ? 'Markdown notes, autosaved as you type.' : 'Snippets you reuse often: one click copies them back.'}
        tabs={
          <Segmented
            value={tab}
            onChange={(v) => nav.go('scratch', v)}
            options={[
              { value: 'notes', label: 'Scratchpad', icon: <NotebookPen className="size-3.5" /> },
              { value: 'pins', label: 'Clipboard Pins', icon: <Pin className="size-3.5" /> },
            ]}
          />
        }
      />
      <div className="flex min-h-0 flex-1 flex-col" hidden={tab !== 'notes'}>
        <Scratchpad />
      </div>
      <div className="flex min-h-0 flex-1 flex-col" hidden={tab !== 'pins'}>
        <PinsTool />
      </div>
    </>
  );
}
