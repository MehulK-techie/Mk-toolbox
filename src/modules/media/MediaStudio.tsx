import { lazy } from 'react';
import { Download, Scissors } from 'lucide-react';
import { Segmented, ToolHeader } from '../../components/ui';
import { LazyPanes } from '../../components/LazyPanes';
import { useNav } from '../../lib/nav';

const PANES = [
  { value: 'download' as const, Component: lazy(() => import('./MediaDownloader')) },
  { value: 'trim' as const, Component: lazy(() => import('./Trimmer')) },
];

export default function MediaStudio() {
  const nav = useNav();
  const tab = nav.tools.media === 'trim' ? 'trim' : 'download';
  return (
    <>
      <ToolHeader
        title="Media Studio"
        description={
          tab === 'download'
            ? 'Paste a link: pick Best MP4, 1080p, 720p, MP3 320k or GIF, optionally clip it, and watch the queue.'
            : 'Trim, compress, turn into a GIF or extract MP3 from local video and audio with ffmpeg.'
        }
        tabs={
          <Segmented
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
