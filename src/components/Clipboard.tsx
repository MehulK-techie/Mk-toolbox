import { Dialog } from 'radix-ui';
import { confirmAction } from '../lib/confirm';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  Braces,
  ClipboardList,
  Copy,
  Crop,
  Download,
  ExternalLink,
  FileJson,
  Film,
  Image as ImageIcon,
  KeyRound,
  Link2,
  Minimize2,
  Palette,
  Pause,
  Pin,
  PinOff,
  Play,
  QrCode,
  ScanLine,
  ScanText,
  Search,
  Trash2,
  Type,
  X,
} from 'lucide-react';
import {
  clipboardStore,
  clipImageFile,
  KIND_LABEL,
  recordImage,
  recordText,
  syncFromSystem,
  useClipboardState,
  writeImageBlob,
  type ClipItem,
  type ClipKind,
} from '../lib/clipboard';
import { sendFiles } from '../lib/inbox';
import { hasModule, useNav, type NavApi } from '../lib/nav';
import { copyText, openExternal } from '../lib/tauri';
import { shortcut } from '../lib/platform';
import { Button, cx, IconButton, Switch, useToast } from './ui';

export interface ClipAction {
  id: string;
  label: string;
  icon: ReactNode;
  run: () => void | Promise<void>;
}

const ic = 'size-3.5';
const KIND_ICON: Record<ClipKind, ReactNode> = {
  url: <Link2 className={ic} />,
  json: <FileJson className={ic} />,
  jwt: <KeyRound className={ic} />,
  base64: <Braces className={ic} />,
  color: <Palette className={ic} />,
  text: <Type className={ic} />,
  image: <ImageIcon className={ic} />,
};

/** One-click handoffs for a clipboard item, best first. */
export function clipActions(item: ClipItem, nav: NavApi, onError: (m: string) => void): ClipAction[] {
  const text = item.text?.trim() ?? '';
  const withFile = (fn: (f: File) => void) => async () => {
    const f = await clipImageFile(item);
    if (f) fn(f);
    else onError('That image is no longer available. Copy it again.');
  };
  switch (item.kind) {
    case 'url':
      return [
        { id: 'qr', label: 'Generate QR', icon: <QrCode className={ic} />, run: () => nav.go('qr', 'make', { mode: 'url', url: text }) },
        ...(hasModule('media')
          ? [
              { id: 'media', label: 'Download Media', icon: <Download className={ic} />, run: () => nav.go('media', 'download', { url: text }) },
              { id: 'reel', label: 'Visualize Reel', icon: <Film className={ic} />, run: () => nav.go('reel', 'visualize', { url: text }) },
            ]
          : []),
        { id: 'open', label: 'Open link', icon: <ExternalLink className={ic} />, run: () => void openExternal(text) },
      ];
    case 'image':
      return [
        {
          id: 'ocr',
          label: 'Extract Text (OCR)',
          icon: <ScanText className={ic} />,
          run: withFile((f) => {
            sendFiles('ocr', [f]);
            nav.go('ocr', 'ocr');
          }),
        },
        {
          id: 'compress',
          label: 'Compress to KB',
          icon: <Minimize2 className={ic} />,
          run: withFile((f) => {
            sendFiles('image:compress', [f]);
            nav.go('image', 'compress');
          }),
        },
        {
          id: 'logo',
          label: 'Use as QR Logo',
          icon: <QrCode className={ic} />,
          run: withFile((f) => {
            sendFiles('qr:logo', [f]);
            nav.go('qr', 'make');
          }),
        },
        {
          id: 'crop',
          label: 'Crop',
          icon: <Crop className={ic} />,
          run: withFile((f) => {
            sendFiles('image:crop', [f]);
            nav.go('image', 'crop');
          }),
        },
        {
          id: 'scan',
          label: 'Scan QR',
          icon: <ScanLine className={ic} />,
          run: withFile((f) => {
            sendFiles('qr:scan', [f]);
            nav.go('qr', 'scan');
          }),
        },
      ];
    case 'json':
      return [{ id: 'dev', label: 'Open in Developer Utilities', icon: <Braces className={ic} />, run: () => nav.go('dev', 'json', { text }) }];
    case 'jwt':
      return [{ id: 'dev', label: 'Open in Developer Utilities', icon: <KeyRound className={ic} />, run: () => nav.go('dev', 'jwt', { token: text }) }];
    case 'base64':
      return [{ id: 'dev', label: 'Open in Developer Utilities', icon: <Braces className={ic} />, run: () => nav.go('dev', 'auto', { text }) }];
    case 'color':
      return [{ id: 'dev', label: 'Open in Developer Utilities', icon: <Palette className={ic} />, run: () => nav.go('dev', 'color', { color: text }) }];
    default:
      return [
        { id: 'qr', label: 'Make QR', icon: <QrCode className={ic} />, run: () => nav.go('qr', 'make', { mode: 'text', text }) },
        { id: 'dev', label: 'Inspect in Developer Utilities', icon: <Braces className={ic} />, run: () => nav.go('dev', 'auto', { text }) },
      ];
  }
}

export async function recopy(item: ClipItem) {
  if (item.kind === 'image') {
    const f = await clipImageFile(item);
    if (!f) throw new Error('Image no longer available');
    await writeImageBlob(f.type === 'image/png' ? f : await toPng(f));
  } else if (item.text) await copyText(item.text);
}

async function toPng(blob: Blob): Promise<Blob> {
  const bmp = await createImageBitmap(blob);
  const c = document.createElement('canvas');
  c.width = bmp.width;
  c.height = bmp.height;
  c.getContext('2d')!.drawImage(bmp, 0, 0);
  bmp.close();
  return new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('PNG encode failed'))), 'image/png'));
}

function summary(item: ClipItem): string {
  if (item.kind === 'image') return `${item.width}×${item.height} image`;
  const t = (item.text ?? '').replace(/\s+/g, ' ').trim();
  return t.length > 140 ? `${t.slice(0, 140)}…` : t;
}

/** Clear everything except pinned items, after asking. */
export async function clearClipboard() {
  const n = clipboardStore.get().items.filter((i) => !i.pinned).length;
  if (n && (await confirmAction({ title: 'Clear clipboard history?', body: `${n} item${n === 1 ? '' : 's'} will be removed for good. Pinned items stay.`, confirm: 'Clear', danger: true }))) clipboardStore.clear();
}

export function timeAgo(at: number): string {
  const s = Math.round((Date.now() - at) / 1000);
  if (s < 45) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)}m ago`;
  if (s < 86400) return `${Math.round(s / 3600)}h ago`;
  return new Date(at).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

/**
 * Mount once: inspects the system clipboard whenever the window regains focus
 * (desktop) or the app returns to the foreground (Android).
 */
export function useClipboardWatcher() {
  useEffect(() => {
    let last = 0;
    const check = () => {
      if (Date.now() - last < 700 || document.visibilityState === 'hidden') return;
      last = Date.now();
      void syncFromSystem();
    };
    window.addEventListener('focus', check);
    document.addEventListener('visibilitychange', check);
    return () => {
      window.removeEventListener('focus', check);
      document.removeEventListener('visibilitychange', check);
    };
  }, []);
}

/** Handle a paste event's payload (Ctrl+V on Home): record it and show the banner. */
export async function ingestPaste(data: DataTransfer | null): Promise<boolean> {
  if (!data) return false;
  const file = Array.from(data.files).find((f) => f.type.startsWith('image/'));
  if (file) {
    await recordImage(file, { detect: true });
    return true;
  }
  const text = data.getData('text/plain');
  if (text.trim()) {
    recordText(text, { detect: true });
    return true;
  }
  return false;
}

// ------------------------------------------------------------ Smart banner

/** "We noticed X on your clipboard" with 1-click handoffs. */
export function SmartClipboardBanner({ className }: { className?: string }) {
  const { detected } = useClipboardState();
  const nav = useNav();
  const toast = useToast();
  if (!detected) return null;
  const actions = clipActions(detected, nav, toast.error);
  return (
    <div
      key={detected.id}
      data-testid="smart-clipboard"
      className={cx('animate-reveal card flex flex-col gap-3 overflow-hidden p-3 sm:flex-row sm:items-center', className)}
    >
      <div className="flex min-w-0 flex-1 items-center gap-3">
        {detected.kind === 'image' && detected.preview ? (
          <img src={detected.preview} alt="" className="size-11 shrink-0 rounded-lg border border-line object-cover" />
        ) : detected.kind === 'color' ? (
          <span className="size-11 shrink-0 rounded-lg border border-line-strong" style={{ background: detected.text }} />
        ) : (
          <span className="flex size-11 shrink-0 items-center justify-center rounded-lg border border-accent/25 bg-accent/10 text-accent">{KIND_ICON[detected.kind]}</span>
        )}
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 text-small font-medium text-accent">
            <ClipboardList className="size-3" /> {KIND_LABEL[detected.kind]} on your clipboard
          </div>
          <div className="selectable truncate font-mono text-small text-muted">{summary(detected)}</div>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        {actions.map((a, i) => (
          <Button
            key={a.id}
            size="sm"
            variant={i === 0 ? 'primary' : 'secondary'}
            icon={a.icon}
            onClick={() => {
              void a.run();
              clipboardStore.dismiss();
            }}
          >
            {a.label}
          </Button>
        ))}
        <IconButton label="Dismiss" onClick={() => clipboardStore.dismiss()}>
          <X className="size-3.5" />
        </IconButton>
      </div>
    </div>
  );
}

// ----------------------------------------------------------- History list

export function ClipboardHistory({ compact, onAction }: { compact?: boolean; onAction?: () => void }) {
  const { items, paused } = useClipboardState();
  const nav = useNav();
  const toast = useToast();
  const [q, setQ] = useState('');
  const [kind, setKind] = useState<ClipKind | 'all' | 'pinned'>('all');
  const [copied, setCopied] = useState<string | null>(null);

  const list = useMemo(() => {
    const needle = q.toLowerCase().trim();
    return items
      .filter((i) => (kind === 'all' ? true : kind === 'pinned' ? i.pinned : i.kind === kind))
      .filter((i) => !needle || (i.text ?? '').toLowerCase().includes(needle) || KIND_LABEL[i.kind].toLowerCase().includes(needle))
      .sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned) || b.at - a.at);
  }, [items, q, kind]);

  const kinds = useMemo(() => [...new Set(items.map((i) => i.kind))], [items]);

  const doCopy = async (item: ClipItem) => {
    try {
      await recopy(item);
      setCopied(item.id);
      setTimeout(() => setCopied((c) => (c === item.id ? null : c)), 1400);
    } catch (e) {
      toast.error(`Copy failed: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-0 flex-1 basis-48">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-subtle" />
          <input className="input pl-8" placeholder="Search clipboard…" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <Button
          size="sm"
          variant={paused ? 'primary' : 'secondary'}
          icon={paused ? <Play className="size-3.5" /> : <Pause className="size-3.5" />}
          onClick={() => clipboardStore.setPaused(!paused)}
          title="Pause Tracking: stop recording what you copy"
        >
          {paused ? 'Resume' : 'Pause'}
        </Button>
        <Button size="sm" variant="ghost" icon={<Trash2 className="size-3.5" />} disabled={!items.some((i) => !i.pinned)} onClick={() => void clearClipboard()}>
          Clear
        </Button>
      </div>
      {kinds.length > 1 && (
        <div className="no-scrollbar -mx-1 flex gap-1 overflow-x-auto px-1">
          {(['all', 'pinned', ...kinds] as const).map((k) => (
            <button
              key={k}
              type="button"
              onClick={() => setKind(k)}
              className={cx(
                'touch-exempt h-7 shrink-0 rounded-md border px-2.5 text-small font-medium transition-colors',
                kind === k ? 'border-accent/50 bg-accent/12 text-fg' : 'border-line text-muted hover:text-fg',
              )}
            >
              {k === 'all' ? 'All' : k === 'pinned' ? 'Pinned' : KIND_LABEL[k]}
            </button>
          ))}
        </div>
      )}
      {paused && (
        <div className="rounded-lg border border-warn/25 bg-warn/10 px-3 py-2 text-small text-warn">Tracking is paused. Nothing you copy is recorded until you resume.</div>
      )}
      <div className={cx('flex min-h-0 flex-1 flex-col gap-1.5 overflow-y-auto', compact ? '-mx-1 px-1' : '')}>
        {list.length === 0 && (
          <div className="flex flex-col items-center gap-2 py-12 text-center">
            <ClipboardList className="size-5 text-subtle" />
            <div className="text-body font-medium">{items.length ? 'No matches' : 'Nothing copied yet'}</div>
            <div className="max-w-xs text-small text-subtle">
              Copy something anywhere, then come back. Links, colors and screenshots get one-tap actions.
            </div>
          </div>
        )}
        {list.map((item) => (
          <div key={item.id} className="group flex items-start gap-2.5 rounded-xl border border-line bg-card p-2.5 transition-colors hover:border-line-strong">
            <button type="button" className="touch-exempt flex min-w-0 flex-1 items-start gap-2.5 text-left" onClick={() => void doCopy(item)} title="Copy again">
              {item.kind === 'image' && item.preview ? (
                <img src={item.preview} alt="" className="size-12 shrink-0 rounded-lg border border-line object-cover" />
              ) : item.kind === 'color' ? (
                <span className="size-8 shrink-0 rounded-lg border border-line-strong" style={{ background: item.text }} />
              ) : (
                <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-ink/[0.05] text-muted">{KIND_ICON[item.kind]}</span>
              )}
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="line-clamp-2 font-mono text-small break-all text-fg">{summary(item)}</span>
                <span className="flex items-center gap-1.5 text-caption text-subtle">
                  <span className="font-medium text-muted">{KIND_LABEL[item.kind]}</span>· {timeAgo(item.at)}
                  {copied === item.id && <span className="font-medium text-ok">Copied</span>}
                </span>
              </span>
            </button>
            <div className="flex shrink-0 items-center gap-0.5">
              <ClipMenu item={item} nav={nav} onError={toast.error} onAction={onAction} />
              <IconButton label="Copy" onClick={() => void doCopy(item)}>
                <Copy className="size-3.5" />
              </IconButton>
              <IconButton label={item.pinned ? 'Unpin' : 'Pin'} active={item.pinned} onClick={() => clipboardStore.togglePin(item.id)}>
                {item.pinned ? <PinOff className="size-3.5" /> : <Pin className="size-3.5" />}
              </IconButton>
              <IconButton label="Delete" onClick={() => clipboardStore.remove(item.id)}>
                <X className="size-3.5" />
              </IconButton>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function ClipMenu({ item, nav, onError, onAction }: { item: ClipItem; nav: NavApi; onError: (m: string) => void; onAction?: () => void }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: Event) => !ref.current?.contains(e.target as Node) && setOpen(false);
    window.addEventListener('pointerdown', close);
    return () => window.removeEventListener('pointerdown', close);
  }, [open]);
  const actions = clipActions(item, nav, onError);
  return (
    <div ref={ref} className="relative">
      <IconButton label="Send to a tool" active={open} onClick={() => setOpen((o) => !o)}>
        {KIND_ICON[item.kind === 'image' ? 'image' : 'json']}
      </IconButton>
      {open && (
        <div className="animate-pop-in absolute top-full right-0 z-50 mt-1 w-56 rounded-xl bg-raised p-1 shadow-pop">
          {actions.map((a) => (
            <button
              key={a.id}
              type="button"
              className="flex h-9 w-full items-center gap-2.5 rounded-lg px-2.5 text-left text-body text-fg hover:bg-ink/[0.07]"
              onClick={() => {
                setOpen(false);
                void a.run();
                onAction?.();
              }}
            >
              <span className="text-accent">{a.icon}</span>
              {a.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ Drawer

/** Slide-over history: right drawer on desktop, bottom sheet on phones. */
export function ClipboardDrawer({ open, onClose, mobile }: { open: boolean; onClose: () => void; mobile: boolean }) {
  const { persist } = useClipboardState();
  return (
    <Dialog.Root open={open} onOpenChange={(o) => !o && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="animate-fade-in fixed inset-0 z-[80] bg-black/50" />
        <Dialog.Content
          aria-describedby={undefined}
          data-testid="clipboard-drawer"
          className={cx(
            'fixed z-[81] flex flex-col gap-3 bg-card shadow-pop',
            mobile ? 'mobile-touch animate-sheet-up pb-safe inset-x-0 bottom-0 max-h-[85dvh] rounded-t-xl border-t border-line px-4 pt-2' : 'animate-drawer-in top-0 right-0 bottom-0 w-[400px] max-w-[92vw] border-l border-line p-4',
          )}
        >
        {mobile && <span className="mx-auto mb-1 h-1 w-10 rounded-full bg-ink/20" />}
        <div className="flex items-center gap-2">
          <Dialog.Title className="flex-1 text-lead font-semibold">Clipboard</Dialog.Title>
          {!mobile && <span className="kbd">{shortcut('V', 'shift')}</span>}
          <IconButton label="Close" onClick={onClose}>
            <X className="size-4" />
          </IconButton>
        </div>
        <ClipboardHistory compact onAction={onClose} />
        <div className="flex items-center justify-between border-t border-line pt-3 pb-3 text-small text-subtle">
          <Switch checked={persist} onChange={(v) => clipboardStore.setPersist(v)} label="Keep history after restart" />
          <span>Local only</span>
        </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
