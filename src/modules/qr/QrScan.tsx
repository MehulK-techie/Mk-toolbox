import { useEffect, useState } from 'react';
import { Camera, ClipboardPaste, Link2, ScanLine } from 'lucide-react';
import { Badge, Button, CopyButton, Dropzone, useToast } from '../../components/ui';
import { useInbox } from '../../lib/inbox';
import { useNav } from '../../lib/nav';
import { readClipboardImage } from '../../lib/clipboardImage';
import { decodeQr } from '../../lib/qrRender';
import { openExternal } from '../../lib/tauri';
import { errMsg } from '../../lib/format';
import { isAndroid, shortcut } from '../../lib/platform';

function describe(text: string): { kind: string; fields?: [string, string][]; url?: string } {
  if (/^https?:\/\//i.test(text)) return { kind: 'Link', url: text };
  if (/^WIFI:/i.test(text)) {
    const get = (k: string) => text.match(new RegExp(`[:;]${k}:((?:\\\\.|[^;])*)`, 'i'))?.[1]?.replace(/\\(.)/g, '$1') ?? '';
    return { kind: 'Wi-Fi', fields: [['Network', get('S')], ['Password', get('P')], ['Security', get('T') || 'none']] };
  }
  if (/^upi:\/\/pay/i.test(text)) {
    const q = new URLSearchParams(text.split('?')[1] ?? '');
    return { kind: 'UPI payment', fields: [['UPI ID', q.get('pa') ?? ''], ['Name', q.get('pn') ?? ''], ['Amount', q.get('am') ? `₹${q.get('am')}` : 'any'], ['Note', q.get('tn') ?? '']] };
  }
  if (/^BEGIN:VCARD/i.test(text)) {
    const get = (k: string) => text.match(new RegExp(`^${k}[^:]*:(.*)$`, 'im'))?.[1]?.replace(/\\([,;])/g, '$1') ?? '';
    return { kind: 'Contact', fields: [['Name', get('FN')], ['Phone', get('TEL')], ['Email', get('EMAIL')], ['Org', get('ORG')]] };
  }
  if (/^(mailto|tel|sms):/i.test(text)) return { kind: text.split(':')[0].toLowerCase(), url: text };
  return { kind: 'Text' };
}

export default function QrScan() {
  const toast = useToast();
  const nav = useNav();
  const [scan, setScan] = useState<{ url: string; text: string | null } | null>(null);
  const [scanning, setScanning] = useState(false);

  const decode = async (blob: Blob) => {
    setScanning(true);
    setScan((old) => {
      if (old) URL.revokeObjectURL(old.url);
      return { url: URL.createObjectURL(blob), text: null };
    });
    try {
      const text = await decodeQr(blob);
      setScan((s) => (s ? { ...s, text } : s));
      if (!text) toast.info('No QR code found. Try a sharper or tighter crop.');
    } catch (e) {
      toast.error(`Could not read image: ${errMsg(e)}`);
    } finally {
      setScanning(false);
    }
  };

  useInbox('qr:scan', (files) => void decode(files[0]));

  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      if (nav.module !== 'qr' || nav.tools.qr !== 'scan') return;
      const file = Array.from(e.clipboardData?.files ?? []).find((x) => x.type.startsWith('image/'));
      if (file) {
        e.preventDefault();
        void decode(file);
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  });

  const info = scan?.text ? describe(scan.text) : null;

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-4 md:p-6">
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-4">
        <Dropzone
          accept="image/*"
          multiple={false}
          compact={!!scan}
          onFiles={(fs) => void decode(fs[0])}
          title={scan ? 'Scan another image' : 'Drop a screenshot or photo with a QR code'}
          subtitle={isAndroid ? 'Decoding happens on this device' : `or press ${shortcut('V')}. Decoding happens on this device`}
          icon={<ScanLine className="size-4" />}
        />
        <div className="flex flex-wrap gap-2">
          <Button
            icon={<ClipboardPaste className="size-3.5" />}
            onClick={async () => {
              try {
                await decode(await readClipboardImage());
              } catch {
                toast.error('No image on the clipboard');
              }
            }}
          >
            Scan clipboard image
          </Button>
          <label className="inline-flex h-8 cursor-default items-center gap-2 rounded-lg border border-line bg-panel-3 px-3 text-[12.5px] font-medium hover:border-line-strong md:hidden max-md:h-10">
            <Camera className="size-3.5" /> Take photo
            <input type="file" accept="image/*" capture="environment" hidden onChange={(e) => e.target.files?.[0] && void decode(e.target.files[0])} />
          </label>
        </div>
        {scan && (
          <div className="animate-rise card grid gap-4 p-4 sm:grid-cols-[180px_1fr]">
            <div className="checker flex aspect-square items-center justify-center overflow-hidden rounded-lg">
              <img src={scan.url} alt="" className="max-h-full max-w-full object-contain" />
            </div>
            <div className="flex min-w-0 flex-col gap-2">
              {scanning ? (
                <span className="text-[12.5px] text-subtle">Looking for a QR code…</span>
              ) : scan.text && info ? (
                <>
                  <div className="flex items-center gap-2">
                    <Badge tone="ok">Found</Badge>
                    <Badge>{info.kind}</Badge>
                  </div>
                  <pre className="selectable max-h-40 overflow-auto rounded-lg border border-line bg-bg p-2.5 font-mono text-[12px] break-all whitespace-pre-wrap">{scan.text}</pre>
                  {info.fields && (
                    <div className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-[12px]">
                      {info.fields.map(([k, v]) => (
                        <div key={k} className="contents">
                          <span className="text-subtle">{k}</span>
                          <span className="selectable min-w-0 font-mono break-all">{v || '—'}</span>
                        </div>
                      ))}
                    </div>
                  )}
                  <div className="flex flex-wrap gap-2">
                    <CopyButton text={scan.text} />
                    {info.url && (
                      <Button size="sm" icon={<Link2 className="size-3.5" />} onClick={() => void openExternal(info.url!)}>
                        Open
                      </Button>
                    )}
                  </div>
                </>
              ) : (
                <span className="text-[12.5px] text-subtle">No QR code found in this image.</span>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
