import { lazy } from 'react';
import { Download, Scissors } from 'lucide-react';
import { Segmented, ToolHeader } from '../../components/ui';
import { LazyPanes } from '../../components/LazyPanes';
import { useNav } from '../../lib/nav';
import { isAndroid } from '../../lib/platform';

const PANES = [
  { value: 'download' as const, Component: lazy(() => import('./MediaDownloader')) },
  { value: 'trim' as const, Component: lazy(() => import('./Trimmer')) },
];

export default function MediaStudio() {
  const nav = useNav();
  const tab = !isAndroid && nav.tools.media === 'trim' ? 'trim' : 'download';
  return (
    <>
      <ToolHeader
        title="Video Downloader"
        description={
          tab === 'download'
            ? 'Save a Reel or video from a link, or just the part you need.'
            : 'Trim, shrink, make a GIF or pull the audio out of a video on this computer.'
        }
        tabs={
          !isAndroid && <Segmented
            value={tab}
            onChange={(v) => nav.go('media', v)}
            options={[
              { value: 'download', label: 'Download', icon: <Download className="size-3.5" /> },
              { value: 'trim', label: 'Trim & Convert', icon: <Scissors className="size-3.5" /> },
            ]}
          />
        }
      />
      <LazyPanes active={tab} panes={PANES} />
    </>
  );
}
