import { lazy } from 'react';
import { Palette, ScanLine } from 'lucide-react';
import { Segmented, ToolHeader } from '../../components/ui';
import { LazyPanes } from '../../components/LazyPanes';
import { useNav } from '../../lib/nav';

const PANES = [
  { value: 'make' as const, Component: lazy(() => import('./QrDesigner')) },
  { value: 'scan' as const, Component: lazy(() => import('./QrScan')) },
];

export default function QrStudio() {
  const nav = useNav();
  const tab = nav.tools.qr === 'scan' ? 'scan' : 'make';
  return (
    <>
      <ToolHeader
        title="QR Studio"
        description={tab === 'make' ? 'Branded QR codes with custom dots, eyes, gradients, logos and frames. Verified to scan before you export.' : 'Read any QR code from a screenshot, photo or the clipboard, offline.'}
        tabs={
          <Segmented
            value={tab}
            onChange={(v) => nav.go('qr', v)}
            options={[
              { value: 'make', label: 'Design', icon: <Palette className="size-3.5" /> },
              { value: 'scan', label: 'Scan', icon: <ScanLine className="size-3.5" /> },
            ]}
          />
        }
      />
      <LazyPanes active={tab} panes={PANES} />
    </>
  );
}
