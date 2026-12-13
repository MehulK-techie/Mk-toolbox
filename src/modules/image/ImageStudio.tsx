import { lazy } from 'react';
import { Crop, ImageDown, Minimize2 } from 'lucide-react';
import { Segmented, ToolHeader } from '../../components/ui';
import { LazyPanes } from '../../components/LazyPanes';
import { useNav } from '../../lib/nav';

const TABS = [
  { value: 'compress', label: 'Compress to Size', icon: <Minimize2 className="size-3.5" />, desc: 'Hit an exact KB limit for college, exam and job portals, with a live before / after.' },
  { value: 'optimize', label: 'Convert & Resize', icon: <ImageDown className="size-3.5" />, desc: 'Batch convert to WebP, AVIF, JPG, PNG or ICO, resize, and strip EXIF / GPS metadata.' },
  { value: 'crop', label: 'Crop & Passport', icon: <Crop className="size-3.5" />, desc: 'Crop to any aspect ratio, or passport, visa and signature sizes at 300 DPI.' },
] as const;
type Tab = (typeof TABS)[number]['value'];

const PANES = [
  { value: 'compress' as const, Component: lazy(() => import('./CompressToSize')) },
  { value: 'optimize' as const, Component: lazy(() => import('./ImageOptimizer')) },
  { value: 'crop' as const, Component: lazy(() => import('./CropTool')) },
];

export default function ImageStudio() {
  const nav = useNav();
  const tab = (TABS.some((t) => t.value === nav.tools.image) ? nav.tools.image : 'compress') as Tab;
  return (
    <>
      <ToolHeader
        title="Image Studio"
        description={
          <>
            {TABS.find((t) => t.value === tab)!.desc} <span className="text-subtle">Everything stays on this device.</span>
          </>
        }
        tabs={<Segmented scroll value={tab} onChange={(v) => nav.go('image', v)} options={TABS.map(({ value, label, icon }) => ({ value, label, icon }))} />}
      />
      <LazyPanes active={tab} panes={PANES} />
    </>
  );
}
