import { useState } from 'react';
import { ClipboardPaste, NotebookPen, ShieldCheck } from 'lucide-react';
import { Button, Switch, ToolHeader, useToast } from '../../components/ui';
import { ClipboardHistory, SmartClipboardBanner } from '../../components/Clipboard';
import { addNote, clipboardStore, readSystemClipboard, recordImage, recordText, useClipboardState } from '../../lib/clipboard';
import { MOD } from '../../lib/platform';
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
        title="Quick Notes"
        description={`Write a quick note, or find something you copied earlier. Open it from anywhere with ${shortcut('V', 'shift')}.`}
        actions={
          <Button icon={<ClipboardPaste className="size-3.5" />} loading={busy} onClick={() => void grab()}>
            Read clipboard now
          </Button>
        }
      />
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-hidden px-4 py-4 md:px-6">
        <NoteComposer />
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

function NoteComposer() {
  const [text, setText] = useState('');
  const toast = useToast();
  const save = () => {
    if (addNote(text)) {
      setText('');
      toast.ok('Note saved and pinned');
    }
  };
  return (
    <form
      data-testid="note-composer"
      className="mx-auto flex w-full max-w-3xl flex-col gap-2 rounded-xl border border-line bg-panel p-2 shadow-[var(--shadow-card)]"
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
    >
      <textarea
        className="min-h-[64px] w-full resize-none bg-transparent px-2 py-1.5 text-[14px] leading-relaxed outline-none placeholder:text-subtle max-md:text-[16px]"
        placeholder="Write a quick note…"
        aria-label="New note"
        value={text}
        rows={2}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
            e.preventDefault();
            save();
          }
        }}
      />
      <div className="flex items-center justify-between gap-2 px-1">
        <span className="kbd">{MOD} Enter</span>
        <Button type="submit" size="sm" variant="primary" icon={<NotebookPen className="size-3.5" />} disabled={!text.trim()}>
          Save note
        </Button>
      </div>
    </form>
  );
}
