import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  ArrowRight,
  ClipboardPaste,
  Clapperboard,
  FileAudio,
  FileImage,
  FileQuestion,
  FileText,
  FileVideo,
  Link2,
  Minimize2,
  Paperclip,
  QrCode,
  ScanText,
  Send,
  X,
} from 'lucide-react';
import { Button, cx, useToast } from '../../components/ui';
import { ingestPaste, SmartClipboardBanner } from '../../components/Clipboard';
import { readSystemClipboard, recordImage, recordText } from '../../lib/clipboard';
import { sendFiles } from '../../lib/inbox';
import { moduleById, useNav, type Intent, type ModuleId } from '../../lib/nav';
import { actionsFor, isUrl, KIND_LABEL, kindOf, type Kind, type RouteAction } from '../../lib/route';
import { formatBytes } from '../../lib/format';
import { isAndroid, shortcut } from '../../lib/platform';
import { api, isTauri, openExternal, revealPath } from '../../lib/tauri';
import { errMsg } from '../../lib/format';
import { removeRecent, useRecent, type RecentItem, type RecentKind } from '../../lib/recent';
import { INSTALL, installOs, useSystem } from '../../lib/system';
import { useIsMobile } from '../../lib/useMobile';

interface QuickTask {
  id: string;
  title: string;
  hint: string;
  icon: ReactNode;
  module?: ModuleId;
  tool?: string;
  intent?: Intent;
}

const TASKS: QuickTask[] = [
  { id: 'shrink-pdf', title: 'Shrink a PDF under 2 MB', hint: 'For college and government portals', icon: <Minimize2 className="size-5" />, module: 'pdf', tool: 'compress', intent: { preset: 'portal' } },
  { id: 'save-reel', title: 'Save an Instagram Reel or video clip', hint: 'Paste the link, keep just the part you need', icon: <Clapperboard className="size-5" />, module: 'media', tool: 'download', intent: { clip: '1' } },
  { id: 'scan-text', title: 'Scan a photo or notes to text', hint: 'Get words you can edit and copy', icon: <ScanText className="size-5" />, module: 'ocr', tool: 'ocr' },
  { id: 'make-qr', title: 'Make a UPI or Wi-Fi QR code', hint: 'Get paid or share your Wi-Fi password', icon: <QrCode className="size-5" />, module: 'qr', tool: 'make', intent: { mode: 'upi' } },
  { id: 'localsend', title: 'Send a file to your phone or laptop', hint: 'Over Wi-Fi with LocalSend, no cable', icon: <Send className="size-5" /> },
];

const KIND_ICON: Record<RecentKind, ReactNode> = {
  pdf: <FileText className="size-4" />,
  video: <FileVideo className="size-4" />,
  audio: <FileAudio className="size-4" />,
  image: <FileImage className="size-4" />,
  text: <FileText className="size-4" />,
  file: <Paperclip className="size-4" />,
};

export default function Home() {
  const nav = useNav();
  const toast = useToast();
  const { report } = useSystem();
  const [files, setFiles] = useState<File[] | null>(null);
  const [over, setOver] = useState(false);
  const depth = useRef(0);
  const picker = useRef<HTMLInputElement>(null);

  const route = (act: RouteAction, group: File[]) => {
    sendFiles(act.target, act.single ? group.slice(0, 1) : group);
    nav.go(act.module, act.tool, act.intent ?? {});
    setFiles(null);
  };

  // Ctrl/⌘+V anywhere on Home: files go to the router, images, links and
  // text to the smart clipboard card.
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      if (nav.module !== 'home') return;
      const target = e.target;
      if (target instanceof Element && target.closest('input, textarea, [contenteditable=true]')) return;
      const pasted = Array.from(e.clipboardData?.files ?? []);
      if (pasted.length && !pasted.every((f) => f.type.startsWith('image/'))) {
        e.preventDefault();
        setFiles(pasted);
        return;
      }
      e.preventDefault();
      void ingestPaste(e.clipboardData);
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [nav.module]);

  const runTask = async (t: QuickTask) => {
    if (t.module) return nav.go(t.module, t.tool, t.intent ?? {});
    // LocalSend: launch the desktop app, or point phones to the LocalSend app.
    if (!isTauri || isAndroid) {
      toast.info('Open the LocalSend app on both devices; they find each other on the same Wi-Fi.', { label: 'Get LocalSend', run: () => void openExternal('https://localsend.org/download') });
      return;
    }
    try {
      await api.launchLocalSend();
      toast.ok('LocalSend is open. Pick the device to send to.');
    } catch (e) {
      toast.error(`${errMsg(e).split('.')[0]}. Install it with: ${INSTALL.localsend[installOs(report?.os)]}`);
    }
  };

  return (
    <div
      className="relative flex-1 overflow-x-hidden overflow-y-auto"
      onDragEnter={(e) => {
        if (!e.dataTransfer.types.includes('Files') && !e.dataTransfer.types.includes('text/uri-list')) return;
        e.preventDefault();
        depth.current++;
        setOver(true);
      }}
      onDragLeave={() => {
        depth.current = Math.max(0, depth.current - 1);
        if (!depth.current) setOver(false);
      }}
      onDragOver={(e) => {
        e.preventDefault();
        e.dataTransfer.dropEffect = 'copy';
      }}
      onDrop={(e) => {
        e.preventDefault();
        depth.current = 0;
        setOver(false);
        const dropped = Array.from(e.dataTransfer.files);
        if (dropped.length) return setFiles(dropped);
        const text = (e.dataTransfer.getData('text/uri-list') || e.dataTransfer.getData('text/plain')).split('\n')[0];
        if (text && isUrl(text)) recordText(text.trim(), { detect: true });
      }}
    >
      <div className="mx-auto flex max-w-[960px] flex-col gap-6 px-4 pt-4 pb-10 md:gap-8 md:px-8 md:pt-8">
        <QuickBar onPick={() => picker.current?.click()} />
        <input
          ref={picker}
          type="file"
          multiple
          hidden
          onChange={(e) => {
            const f = Array.from(e.target.files ?? []);
            if (f.length) setFiles(f);
            e.target.value = '';
          }}
        />

        <SmartClipboardBanner />
        {files && <RoutePanel files={files} onRoute={route} onClear={() => setFiles(null)} />}

        <section className="flex flex-col gap-3" aria-labelledby="home-tasks">
          <h2 id="home-tasks" className="text-[15px] font-semibold tracking-tight">
            Quick tasks
          </h2>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {TASKS.map((t) => (
              <button
                key={t.id}
                type="button"
                data-testid={`task-${t.id}`}
                onClick={() => void runTask(t)}
                className="group flex min-h-[64px] items-center gap-3 rounded-xl border border-line bg-panel p-3 text-left shadow-[var(--shadow-card)] transition-[border-color,transform] duration-150 hover:border-line-strong active:scale-[0.99]"
              >
                <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-panel-2 text-fg">{t.icon}</span>
                <span className="min-w-0 flex-1">
                  <span className="block text-[13.5px] leading-snug font-medium">{t.title}</span>
                  <span className="line-clamp-2 block text-[12px] text-subtle">{t.hint}</span>
                </span>
                <ArrowRight className="size-4 shrink-0 text-subtle transition-transform group-hover:translate-x-0.5" />
              </button>
            ))}
          </div>
        </section>

        <RecentStrip />
      </div>

      {over && (
        <div className="animate-fade-in pointer-events-none fixed inset-0 z-40 flex items-center justify-center bg-bg/80">
          <div className="rounded-2xl border-2 border-dashed border-accent bg-panel px-8 py-6 text-center">
            <div className="text-[15px] font-semibold">Drop to open</div>
            <div className="text-[12.5px] text-subtle">We'll suggest what you can do with it</div>
          </div>
        </div>
      )}
    </div>
  );
}

/** Compact drop / paste bar: pick a file, paste a link, or press Ctrl+V. */
function QuickBar({ onPick }: { onPick: () => void }) {
  const toast = useToast();
  const mobile = useIsMobile();
  const [link, setLink] = useState('');
  const [reading, setReading] = useState(false);

  const submit = () => {
    const u = link.trim();
    if (!u) return;
    if (!isUrl(u)) return toast.error('Links start with http:// or https://');
    recordText(u, { detect: true });
    setLink('');
  };

  const paste = async () => {
    setReading(true);
    try {
      const r = await readSystemClipboard();
      if (r.text) recordText(r.text, { detect: true });
      else if (r.image) await recordImage(r.image, { detect: true });
      else toast.info(`Nothing to paste yet. Copy a link or a picture first${isAndroid ? '' : `, or press ${shortcut('V')}`}.`);
    } finally {
      setReading(false);
    }
  };

  return (
    <div data-testid="quick-bar" className="flex flex-col gap-2 rounded-2xl border border-line bg-panel p-2 shadow-[var(--shadow-card)] sm:flex-row sm:items-center">
      <form
        className="flex min-w-0 flex-1 items-center gap-2 px-2"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <Link2 className="size-4 shrink-0 text-subtle" />
        <input
          className="h-11 min-w-0 flex-1 bg-transparent text-[14px] outline-none placeholder:text-subtle max-md:text-[16px]"
          placeholder={mobile ? 'Paste a link, or choose a file' : 'Drop a file, paste a link, or press ' + shortcut('V')}
          aria-label="Paste a link"
          value={link}
          onChange={(e) => setLink(e.target.value)}
        />
        {link.trim() && (
          <button type="submit" className="animate-pop-in touch-exempt flex h-8 shrink-0 items-center gap-1 rounded-lg bg-accent px-3 text-[12.5px] font-medium text-accent-ink">
            Go <ArrowRight className="size-3.5" />
          </button>
        )}
      </form>
      <div className="grid grid-cols-2 gap-2 sm:flex">
        <Button size="lg" icon={<Paperclip className="size-4" />} onClick={onPick}>
          Choose file
        </Button>
        <Button size="lg" variant="primary" icon={<ClipboardPaste className="size-4" />} loading={reading} onClick={() => void paste()}>
          Paste
        </Button>
      </div>
    </div>
  );
}

/** After a drop: what can be done with these files, best guess first. */
function RoutePanel({ files, onRoute, onClear }: { files: File[]; onRoute: (a: RouteAction, group: File[]) => void; onClear: () => void }) {
  const groups = useMemo(() => {
    const m = new Map<Kind, File[]>();
    for (const f of files) m.set(kindOf(f), [...(m.get(kindOf(f)) ?? []), f]);
    return [...m.entries()].sort((x, y) => (x[0] === 'other' ? 1 : y[0] === 'other' ? -1 : y[1].length - x[1].length));
  }, [files]);
  return (
    <div data-testid="route-panel" className="animate-reveal flex flex-col gap-4 rounded-2xl border border-line bg-panel p-4">
      <div className="flex items-center gap-3">
        <div className="min-w-0 flex-1">
          <div className="text-[14px] font-semibold">What would you like to do?</div>
          <div className="truncate text-[12px] text-subtle">
            {files.length === 1 ? files[0].name : `${files.length} files`} · {formatBytes(files.reduce((n, f) => n + f.size, 0))}
          </div>
        </div>
        <button type="button" onClick={onClear} aria-label="Cancel" className="flex size-8 items-center justify-center rounded-lg text-subtle hover:bg-ink/[0.06] hover:text-fg">
          <X className="size-4" />
        </button>
      </div>
      {groups.map(([kind, group]) => {
        const acts = actionsFor(kind, group.length);
        return (
          <div key={kind} className="flex flex-col gap-2">
            {groups.length > 1 && (
              <div className="label">
                {group.length} × {KIND_LABEL[kind]}
              </div>
            )}
            {acts.length === 0 ? (
              <div className="flex items-center gap-2 rounded-xl border border-dashed border-line px-3 py-3 text-[12px] text-subtle">
                <FileQuestion className="size-4" /> None of the tools open {group.length === 1 ? group[0].name : 'these files'}.
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {acts.map((act, i) => {
                  const off = act.desktopOnly && isAndroid;
                  const Icon = moduleById(act.module).icon;
                  return (
                    <button
                      key={act.id}
                      type="button"
                      disabled={off}
                      autoFocus={i === 0 && kind === groups[0][0]}
                      onClick={() => onRoute(act, group)}
                      className={cx(
                        'group flex items-center gap-3 rounded-xl border px-3 py-2.5 text-left transition-colors disabled:opacity-40',
                        i === 0 ? 'border-accent/50 bg-accent/[0.06] hover:bg-accent/[0.1]' : 'border-line bg-panel-2 hover:border-line-strong',
                      )}
                    >
                      <Icon className={cx('size-4 shrink-0', i === 0 ? 'text-accent' : 'text-muted')} />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[13px] font-medium">{act.label}</span>
                        <span className="block truncate text-[11.5px] text-subtle">{off ? 'Desktop app only' : act.hint}</span>
                      </span>
                      <ArrowRight className="size-3.5 shrink-0 text-subtle" />
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

const ago = (t: number) => {
  const s = (Date.now() - t) / 1000;
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  const d = Math.floor(s / 86400);
  return d === 1 ? 'yesterday' : `${d} days ago`;
};

/** Files saved or downloaded recently: one tap reopens them. */
function RecentStrip() {
  const recent = useRecent();
  const nav = useNav();
  const toast = useToast();
  const open = async (r: RecentItem) => {
    const absolute = !!r.path && /^(\/|[a-zA-Z]:[\\/])/.test(r.path);
    if (isTauri && !isAndroid && absolute) {
      try {
        await api.openPath(r.path!);
        return;
      } catch (e) {
        toast.error(`Couldn't open it: ${errMsg(e)}. It may have been moved or deleted.`);
        removeRecent(r.id);
        return;
      }
    }
    nav.go(r.module, r.tool, r.intent ?? {});
  };
  return (
    <section className="flex flex-col gap-3" aria-labelledby="home-recent">
      <h2 id="home-recent" className="text-[15px] font-semibold tracking-tight">
        Recent
      </h2>
      {recent.length === 0 ? (
        <p className="text-[12.5px] text-subtle">PDFs, clips and images you save will show up here so you can open them again.</p>
      ) : (
        <div data-testid="recent-strip" className="no-scrollbar -mx-4 flex snap-x gap-2 overflow-x-auto px-4 pb-1 md:mx-0 md:px-0">
          {recent.slice(0, 12).map((r) => {
            const Icon = moduleById(r.module).icon;
            return (
              <div key={r.id} className="group relative flex w-60 shrink-0 snap-start items-center gap-3 rounded-xl border border-line bg-panel p-2.5 pr-2">
                <button type="button" onClick={() => void open(r)} className="flex min-w-0 flex-1 items-center gap-3 text-left" title={r.path ?? r.title}>
                  <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-panel-2 text-muted">{KIND_ICON[r.kind]}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13px] font-medium">{r.title}</span>
                    <span className="flex items-center gap-1 text-[11.5px] text-subtle">
                      <Icon className="size-3" /> {ago(r.at)}
                    </span>
                  </span>
                </button>
                {isTauri && !isAndroid && r.path && (
                  <button type="button" onClick={() => void revealPath(r.path!)} className="touch-exempt shrink-0 rounded-md px-1.5 py-1 text-[11.5px] text-subtle hover:bg-ink/[0.06] hover:text-fg">
                    Show
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
