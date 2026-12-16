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
        title="QR Codes"
        description={tab === 'make' ? 'Make a QR for a link, UPI payment or Wi-Fi password. Add a logo or colours if you like; it is checked to scan before you save it.' : 'Read a QR code from a screenshot, a photo or the clipboard.'}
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
