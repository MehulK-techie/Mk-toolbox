import { useState } from 'react';
import { Share2 } from 'lucide-react';
import { canShareFiles, shareFile } from '../lib/tauri';
import { errMsg } from '../lib/format';
import { Button, useToast } from './ui';

const supported = canShareFiles();

/**
 * "Share" next to Save: hands the output to the system share sheet so it goes
 * to WhatsApp, Gmail or Classroom in one tap. Renders nothing where the Web
 * Share API can't send files.
 */
export function ShareButton({
  file,
  disabled,
  size = 'md',
  className,
  label = 'Share',
}: {
  file: () => Promise<{ name: string; data: Uint8Array | Blob | string; type: string } | null>;
  disabled?: boolean;
  size?: 'sm' | 'md' | 'lg';
  className?: string;
  label?: string;
}) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  if (!supported) return null;
  return (
    <Button
      size={size}
      className={className}
      disabled={disabled}
      loading={busy}
      icon={<Share2 className="size-4" />}
      onClick={async () => {
        setBusy(true);
        try {
          const f = await file();
          if (f) await shareFile(f.name, f.data, f.type);
        } catch (e) {
          toast.error(`Share failed: ${errMsg(e)}`);
        } finally {
          setBusy(false);
        }
      }}
    >
      {label}
    </Button>
  );
}
