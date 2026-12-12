import { ImageDown, QrCode, Scissors } from 'lucide-react';
import { Segmented, ToolHeader } from '../../components/ui';
import { useNav } from '../../lib/nav';
import ImageOptimizer from './ImageOptimizer';
import Trimmer from './Trimmer';
import QrStudio from './QrStudio';

const DESC = {
  optimize: 'Batch convert to WebP / AVIF, resize and strip EXIF, entirely on-device.',
  trim: 'Trim or compress video & audio locally with ffmpeg.',
  qr: 'Make QR codes for links, Wi-Fi and UPI, or read one from an image. All offline.',
} as const;

export default function ImageMedia() {
  const nav = useNav();
  const tab = (['optimize', 'trim', 'qr'].includes(nav.tools.image) ? nav.tools.image : 'optimize') as keyof typeof DESC;
  return (
    <>
      <ToolHeader
        title="Image, Video & QR Studio"
        description={DESC[tab]}
        tabs={
          <Segmented
            value={tab}
            onChange={(v) => nav.go('image', v)}
            options={[
              { value: 'optimize', label: 'Batch Images', icon: <ImageDown className="size-3.5" /> },
              { value: 'trim', label: 'Video / Audio', icon: <Scissors className="size-3.5" /> },
              { value: 'qr', label: 'QR Codes', icon: <QrCode className="size-3.5" /> },
            ]}
          />
        }
      />
      <div className="flex min-h-0 flex-1 flex-col" hidden={tab !== 'optimize'}>
        <ImageOptimizer />
      </div>
      <div className="flex min-h-0 flex-1 flex-col" hidden={tab !== 'trim'}>
        <Trimmer />
      </div>
      <div className="flex min-h-0 flex-1 flex-col" hidden={tab !== 'qr'}>
        <QrStudio />
      </div>
    </>
  );
}
