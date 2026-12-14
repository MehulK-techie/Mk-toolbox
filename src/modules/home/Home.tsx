import { useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from 'react';
import { ArrowRight, ArrowUpRight, ClipboardPaste, CloudOff, FileQuestion, Link2, Upload, X } from 'lucide-react';
import { Button, cx, useToast } from '../../components/ui';
import { ingestPaste, SmartClipboardBanner } from '../../components/Clipboard';
import { readSystemClipboard, recordImage, recordText, useClipboardState } from '../../lib/clipboard';
import { sendFiles } from '../../lib/inbox';
import { hasModule, moduleById, useNav, type ModuleId } from '../../lib/nav';
import { actionsFor, isUrl, KIND_LABEL, kindOf, type Kind, type RouteAction } from '../../lib/route';
import { formatBytes } from '../../lib/format';
import { isAndroid, kbdLabel, shortcut } from '../../lib/platform';

type Chip = { label: string; tool: string; intent?: Record<string, string> };
const CARDS: { id: ModuleId; chips: Chip[] }[] = [
  {
    id: 'pdf',
    chips: [
      { label: 'Merge & reorder', tool: 'merge' },
      { label: 'Compress', tool: 'compress' },
      { label: 'Images → PDF', tool: 'convert', intent: { mode: 'img2pdf' } },
      { label: 'Sign', tool: 'sign', intent: { mode: 'sign' } },
    ],
  },
  {
    id: 'qr',
    chips: [
      { label: 'Link', tool: 'make', intent: { mode: 'url' } },
      { label: 'Wi-Fi', tool: 'make', intent: { mode: 'wifi' } },
      { label: 'UPI', tool: 'make', intent: { mode: 'upi' } },
      { label: 'With logo', tool: 'make', intent: { logo: '1' } },
    ],
  },
  {
    id: 'image',
    chips: [
      { label: 'Under 100 KB', tool: 'compress', intent: { kb: '100' } },
      { label: 'Under 50 KB', tool: 'compress', intent: { kb: '50' } },
      { label: 'Passport photo', tool: 'crop', intent: { preset: 'passport' } },
      { label: 'To WebP', tool: 'optimize', intent: { format: 'webp' } },
    ],
  },
  {
    id: 'ocr',
    chips: [
      { label: 'Screenshot → text', tool: 'ocr' },
      { label: 'Scanned PDF', tool: 'ocr' },
    ],
  },
  {
    id: 'media',
    chips: [
      { label: 'Best MP4', tool: 'download', intent: { preset: 'best' } },
      { label: 'MP3 320k', tool: 'download', intent: { preset: 'mp3' } },
      { label: 'Trim', tool: 'trim', intent: { mode: 'trim' } },
    ],
  },
  {
    id: 'reel',
    chips: [
      { label: 'Play local video', tool: 'visualize' },
      { label: 'Transcript', tool: 'visualize' },
      { label: 'AI digest', tool: 'visualize' },
    ],
  },
  {
    id: 'dev',
    chips: [
      { label: 'JSON', tool: 'json' },
      { label: 'JWT', tool: 'jwt' },
      { label: 'Diff', tool: 'diff' },
      { label: 'Regex', tool: 'regex' },
    ],
  },
];

/** Pointer-tracked spotlight for cards. */
function useSpotlight() {
  return {
    onPointerMove: (e: ReactPointerEvent<HTMLElement>) => {
      const el = e.currentTarget;
      const r = el.getBoundingClientRect();
      el.style.setProperty('--mx', `${e.clientX - r.left}px`);
      el.style.setProperty('--my', `${e.clientY - r.top}px`);
    },
  };
}

export default function Home() {
  const nav = useNav();
  const toast = useToast();
  const { items } = useClipboardState();
  const android = isAndroid || !hasModule('media');
  const [files, setFiles] = useState<File[] | null>(null);
  const [link, setLink] = useState('');
  const [reading, setReading] = useState(false);

  const route = (act: RouteAction, group: File[]) => {
    sendFiles(act.target, act.single ? group.slice(0, 1) : group);
    nav.go(act.module, act.tool, act.intent ?? {});
    setFiles(null);
  };

  const openLink = (u: string) => {
    if (!isUrl(u)) return toast.error('That does not look like a link. Links start with http:// or https://');
    recordText(u.trim(), { detect: true });
    setLink('');
  };

  // Ctrl/⌘+V on Home: images and text go to the smart clipboard banner,
  // other files to the router.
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

  const readNow = async () => {
    setReading(true);
    try {
      const r = await readSystemClipboard();
      if (r.text) recordText(r.text, { detect: true });
      else if (r.image) await recordImage(r.image, { detect: true });
      else toast.info(`Nothing readable on the clipboard. Copy something, or press ${shortcut('V')} here.`);
    } finally {
      setReading(false);
    }
  };

  const hour = new Date().getHours();
  const greeting = hour < 5 ? 'Up late' : hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
  const cards = CARDS.filter((c) => hasModule(c.id));

  return (
    <div className="flex-1 overflow-x-hidden overflow-y-auto">
      <div className="mx-auto flex max-w-[1120px] flex-col gap-4 px-4 pt-5 pb-10 md:gap-5 md:px-8 md:pt-8">
        <div className="animate-rise flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
          <div className="min-w-0">
            <div className="mb-1 text-[12.5px] text-subtle">{greeting}</div>
            <h1 className="text-[22px] leading-tight font-semibold tracking-tight md:text-[28px]">
              Drop, paste or search. <span className="brand-text">We pick the tool.</span>
            </h1>
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-2 text-[11.5px] text-subtle">
            <span className="flex items-center gap-1.5 rounded-full border border-line bg-panel px-2.5 py-1">
              <CloudOff className="size-3 text-ok" /> 100% offline
            </span>
            <span className="hidden items-center gap-1.5 rounded-full border border-line bg-panel px-2.5 py-1 md:flex">
              <span className="kbd">{kbdLabel('K')}</span> search · <span className="kbd">{kbdLabel('V')}</span> paste
            </span>
          </div>
        </div>

        <SmartClipboardBanner />

        <div className="grid grid-cols-1 gap-3 md:grid-cols-6">
          <SmartDrop files={files} onFiles={setFiles} onRoute={route} onClear={() => setFiles(null)} android={android} link={link} setLink={setLink} onLink={openLink} onReadClipboard={() => void readNow()} reading={reading} />
          {cards.map((c, i) => (
            <ToolCard key={c.id} id={c.id} chips={c.chips} delay={60 + i * 45} />
          ))}
        </div>

        {items.length > 0 && <RecentClips />}
      </div>
    </div>
  );
}

function RecentClips() {
  const { items } = useClipboardState();
  const nav = useNav();
  const recent = items.slice(0, 6);
  return (
    <div className="animate-rise card flex flex-col gap-2 p-3" style={{ animationDelay: '320ms' }}>
      <div className="flex items-center justify-between px-1">
        <span className="label">Recently copied</span>
        <button type="button" onClick={() => nav.go('clipboard')} className="touch-exempt text-[11.5px] text-accent hover:underline">
          View all
        </button>
      </div>
      <div className="no-scrollbar -mx-1 flex gap-2 overflow-x-auto px-1">
        {recent.map((i) => (
          <button
            key={i.id}
            type="button"
            onClick={() => nav.go('clipboard')}
            className="flex h-14 w-48 shrink-0 items-center gap-2 rounded-lg border border-line bg-panel-2 px-2.5 text-left hover:border-line-strong"
          >
            {i.preview ? <img src={i.preview} alt="" className="size-9 shrink-0 rounded object-cover" /> : i.kind === 'color' ? <span className="size-9 shrink-0 rounded border border-line" style={{ background: i.text }} /> : null}
            <span className="min-w-0">
              <span className="block truncate font-mono text-[11.5px]">{i.kind === 'image' ? `${i.width}×${i.height}` : i.text}</span>
              <span className="block text-[10.5px] text-subtle">{i.kind === 'image' ? 'Image' : i.kind.toUpperCase()}</span>
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- dropzone

function SmartDrop({
  files,
  onFiles,
  onRoute,
  onClear,
  android,
  link,
  setLink,
  onLink,
  onReadClipboard,
  reading,
}: {
  files: File[] | null;
  onFiles: (f: File[]) => void;
  onRoute: (a: RouteAction, group: File[]) => void;
  onClear: () => void;
  android: boolean;
  link: string;
  setLink: (v: string) => void;
  onLink: (u: string) => void;
  onReadClipboard: () => void;
  reading: boolean;
}) {
  const [over, setOver] = useState(false);
  const depth = useRef(0);
  const input = useRef<HTMLInputElement>(null);
  const spot = useSpotlight();

  const groups = useMemo(() => {
    if (!files) return [];
    const m = new Map<Kind, File[]>();
    for (const f of files) m.set(kindOf(f), [...(m.get(kindOf(f)) ?? []), f]);
    return [...m.entries()].sort((x, y) => (x[0] === 'other' ? 1 : y[0] === 'other' ? -1 : y[1].length - x[1].length));
  }, [files]);

  return (
    <div
      {...spot}
      onDragEnter={(e) => {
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
        if (dropped.length) return onFiles(dropped);
        const text = e.dataTransfer.getData('text/uri-list') || e.dataTransfer.getData('text/plain');
        if (text && isUrl(text.split('\n')[0])) onLink(text.split('\n')[0]);
      }}
      className={cx(
        'spotlight animate-rise flex min-h-[260px] flex-col overflow-hidden rounded-2xl border bg-panel transition-[border-color,transform,background-color] duration-300 ease-[var(--ease-spring)] md:col-span-4 md:row-span-2 md:min-h-[320px]',
        over ? 'dropzone-active scale-[1.012] border-transparent bg-accent/[0.04]' : 'border-line',
      )}
    >
      {!files ? (
        <>
          <button
            type="button"
            onClick={() => input.current?.click()}
            className="group flex flex-1 flex-col items-center justify-center gap-3 px-8 pt-8 pb-4 text-center outline-none"
          >
            <div className="relative">
              <div className={cx('absolute -inset-4 rounded-full bg-accent/20 blur-2xl transition-opacity duration-500', over ? 'opacity-100' : 'opacity-0 group-hover:opacity-60')} />
              <div
                className={cx(
                  'relative flex size-16 items-center justify-center rounded-[20px] border border-line-strong bg-panel-2 shadow-[inset_0_1px_0_rgb(255_255_255/0.06)] transition-transform duration-500 ease-[var(--ease-spring)]',
                  over ? '-translate-y-2 scale-110 rotate-3' : 'group-hover:-translate-y-1',
                )}
              >
                <Upload className={cx('size-6 transition-colors', over ? 'text-accent' : 'text-muted')} />
              </div>
            </div>
            <div>
              <div className="text-[16px] font-semibold tracking-tight">{over ? 'Let go, we will take it from here' : isAndroid ? 'Tap to pick a file' : 'Drop any file here'}</div>
              <div className="mt-1 text-[12.5px] text-subtle">PDF · image · video · JSON · CSV · Markdown{isAndroid ? '' : `, or press ${shortcut('V')}`}</div>
            </div>
            <div className="flex flex-wrap justify-center gap-1.5 pt-1">
              {(['pdf', 'image', 'video', 'json', 'doc'] as Kind[]).map((k) => (
                <span key={k} className="rounded-md border border-line bg-panel-2 px-2 py-0.5 text-[10.5px] text-muted">
                  {KIND_LABEL[k]}
                </span>
              ))}
            </div>
          </button>
          <div className="flex flex-col gap-2 border-t border-line px-3 py-3 sm:flex-row sm:items-center">
            <form
              className="flex min-w-0 flex-1 items-center gap-2 rounded-lg border border-line bg-panel-2 px-2.5"
              onSubmit={(e) => {
                e.preventDefault();
                onLink(link);
              }}
            >
              <Link2 className="size-4 shrink-0 text-subtle" />
              <input
                className="h-10 min-w-0 flex-1 bg-transparent text-[13px] outline-none placeholder:text-subtle max-md:text-[16px]"
                placeholder={android ? 'Paste a link to make a QR…' : 'Paste a link for QR or download…'}
                value={link}
                onChange={(e) => setLink(e.target.value)}
              />
              {link.trim() && (
                <button type="submit" className="animate-pop-in touch-exempt flex h-7 shrink-0 items-center gap-1 rounded-md bg-accent px-2.5 text-[12px] font-medium text-accent-ink">
                  Go <ArrowRight className="size-3.5" />
                </button>
              )}
            </form>
            <Button size="lg" className="sm:h-[42px]" icon={<ClipboardPaste className="size-4" />} loading={reading} onClick={onReadClipboard}>
              Paste from clipboard
            </Button>
          </div>
          <input
            ref={input}
            type="file"
            multiple
            hidden
            onChange={(e) => {
              const f = Array.from(e.target.files ?? []);
              if (f.length) onFiles(f);
              e.target.value = '';
            }}
          />
        </>
      ) : (
        <div className="animate-view-in flex flex-1 flex-col gap-4 p-5">
          <div className="flex items-center gap-3">
            <div className="min-w-0 flex-1">
              <div className="text-[15px] font-semibold tracking-tight">What should we do with {files.length === 1 ? 'it' : `these ${files.length} files`}?</div>
              <div className="truncate text-[12px] text-subtle">
                {files.length === 1 ? files[0].name : `${files.length} files`} · {formatBytes(files.reduce((n, f) => n + f.size, 0))}
              </div>
            </div>
            <button type="button" onClick={onClear} title="Start over" className="flex size-7 items-center justify-center rounded-lg text-subtle hover:bg-ink/[0.06] hover:text-fg">
              <X className="size-4" />
            </button>
          </div>
          <div className="flex flex-col gap-4 overflow-y-auto">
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
                      <FileQuestion className="size-4" /> No tool understands {group.length === 1 ? group[0].name : 'these files'} yet.
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                      {acts.map((act, i) => {
                        const off = act.desktopOnly && android;
                        const Icon = moduleById(act.module).icon;
                        return (
                          <button
                            key={act.id}
                            type="button"
                            disabled={off}
                            autoFocus={i === 0 && kind === groups[0][0]}
                            onClick={() => onRoute(act, group)}
                            style={{ animationDelay: `${i * 40}ms` }}
                            className={cx(
                              'group animate-rise flex items-center gap-3 rounded-xl border px-3 py-2.5 text-left transition-all duration-200 disabled:opacity-40',
                              i === 0 ? 'border-accent/50 bg-accent/[0.07] hover:bg-accent/[0.12]' : 'border-line bg-panel-2 hover:-translate-y-0.5 hover:border-line-strong',
                            )}
                          >
                            <Icon className={cx('size-4 shrink-0', i === 0 ? 'text-accent' : 'text-muted')} />
                            <span className="min-w-0 flex-1">
                              <span className="block truncate text-[12.5px] font-medium">{act.label}</span>
                              <span className="block truncate text-[11px] text-subtle">{off ? 'Desktop app only' : act.hint}</span>
                            </span>
                            <ArrowRight className="size-3.5 shrink-0 text-subtle transition-transform group-hover:translate-x-0.5" />
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

// ------------------------------------------------------------------- cards

function ToolCard({ id, chips, delay }: { id: ModuleId; chips: Chip[]; delay: number }) {
  const nav = useNav();
  const m = moduleById(id);
  const Icon = m.icon;
  const spot = useSpotlight();
  return (
    <div
      {...spot}
      role="button"
      tabIndex={0}
      data-testid={`card-${id}`}
      onClick={() => nav.go(id)}
      onKeyDown={(e) => e.key === 'Enter' && nav.go(id)}
      style={{ animationDelay: `${delay}ms` } as CSSProperties}
      className="spotlight group animate-rise flex min-w-0 flex-col gap-3 rounded-2xl border border-line bg-panel p-4 transition-[border-color,transform] duration-300 ease-[var(--ease-out-expo)] hover:-translate-y-0.5 hover:border-line-strong md:col-span-2"
    >
      <div className="flex items-start gap-3">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-xl border border-accent/20 bg-accent/10 text-accent transition-transform duration-500 ease-[var(--ease-spring)] group-hover:-rotate-6">
          <Icon className="size-[18px]" strokeWidth={1.8} />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 text-[14px] font-semibold tracking-tight">
            <span className="truncate">{m.label}</span>
            {m.key && <span className="kbd hidden font-normal md:inline-flex">{kbdLabel(m.key)}</span>}
          </div>
          <div className="line-clamp-2 text-[12px] text-subtle">{m.blurb}</div>
        </div>
        <ArrowUpRight className="size-4 shrink-0 text-subtle opacity-0 transition-all duration-300 group-hover:opacity-100" />
      </div>
      <div className="mt-auto flex flex-wrap gap-1.5">
        {chips.map((c) => (
          <button
            key={c.label}
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              nav.go(id, c.tool, c.intent ?? {});
            }}
            className="touch-exempt h-7 rounded-lg border border-line bg-panel-2 px-2 text-[11.5px] text-muted transition-colors hover:border-line-strong hover:text-fg max-md:h-9 max-md:px-3 max-md:text-[12.5px]"
          >
            {c.label}
          </button>
        ))}
      </div>
    </div>
  );
}
