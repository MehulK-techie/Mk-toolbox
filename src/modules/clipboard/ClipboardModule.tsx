import { useState } from 'react';
import { ClipboardPaste, ShieldCheck } from 'lucide-react';
import { Button, Switch, ToolHeader, useToast } from '../../components/ui';
import { ClipboardHistory, SmartClipboardBanner } from '../../components/Clipboard';
import { clipboardStore, readSystemClipboard, recordImage, recordText, useClipboardState } from '../../lib/clipboard';
import { shortcut } from '../../lib/platform';

export default function ClipboardModule() {
  const { persist } = useClipboardState();
  const toast = useToast();
  const [busy, setBusy] = useState(false);

  const grab = async () => {
    setBusy(true);
    try {
      const r = await readSystemClipboard();
      if (r.text) recordText(r.text, { detect: true });
      else if (r.image) await recordImage(r.image, { detect: true });
      else toast.info('The clipboard is empty, or this app is not allowed to read it.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <ToolHeader
        title="Clipboard"
        description={`Everything you copy, searchable and one click away. Open it from anywhere with ${shortcut('V', 'shift')}.`}
        actions={
          <Button icon={<ClipboardPaste className="size-3.5" />} loading={busy} onClick={() => void grab()}>
            Read clipboard now
          </Button>
        }
      />
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-hidden px-4 py-4 md:px-6">
        <SmartClipboardBanner />
        <div className="mx-auto flex min-h-0 w-full max-w-3xl flex-1 flex-col">
          <ClipboardHistory />
        </div>
        <div className="mx-auto flex w-full max-w-3xl flex-wrap items-center justify-between gap-3 border-t border-line pt-3 text-[12px] text-subtle">
          <Switch checked={persist} onChange={(v) => clipboardStore.setPersist(v)} label="Keep history after restart" hint="Off: history lives only until you close the app" />
          <span className="flex items-center gap-1.5">
            <ShieldCheck className="size-3.5 text-ok" /> Stored only on this device
          </span>
        </div>
      </div>
    </>
  );
}
