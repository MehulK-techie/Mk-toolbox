import { useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from 'react';
import {
  ArrowRight,
  ArrowUpRight,
  ChevronDown,
  CloudOff,
  FileQuestion,
  Link2,
  Sparkles,
  Upload,
  X,
} from 'lucide-react';
import { cx, useToast } from '../../components/ui';
import { sendFiles } from '../../lib/inbox';
import { moduleById, useNav, type ModuleId } from '../../lib/nav';
import { actionsFor, isUrl, KIND_LABEL, kindOf, type Kind, type RouteAction } from '../../lib/route';
import { useSystem } from '../../lib/system';
import { formatBytes } from '../../lib/format';
import { kbdLabel, shortcut } from '../../lib/platform';

const CORE: { id: ModuleId; tone: 'cyan' | 'coral'; span: string; chips: { label: string; tool: string; intent?: Record<string, string> }[] }[] = [
  {
    id: 'pdf',
    tone: 'cyan',
    span: 'col-span-2',
    chips: [
      { label: 'Images → PDF', tool: 'convert', intent: { mode: 'img2pdf' } },
      { label: 'Organize', tool: 'merge' },
      { label: 'Compress', tool: 'compress' },
      { label: 'Sign', tool: 'sign', intent: { mode: 'sign' } },
      { label: 'MD → PDF', tool: 'markdown' },
    ],
  },
  {
    id: 'media',
    tone: 'coral',
    span: 'col-span-2',
    chips: [
      { label: '4K MP4', tool: 'download', intent: { preset: 'best' } },
      { label: 'MP3 320', tool: 'download', intent: { preset: 'mp3' } },
      { label: 'Subtitles', tool: 'download', intent: { preset: 'subs' } },
    ],
  },
  {
    id: 'image',
    tone: 'coral',
    span: 'col-span-2 md:col-span-3',
    chips: [
      { label: 'WebP / AVIF', tool: 'optimize' },
      { label: 'Trim video', tool: 'trim', intent: { mode: 'trim' } },
      { label: 'QR code', tool: 'qr' },
      { label: 'Wi-Fi QR', tool: 'qr', intent: { mode: 'wifi' } },
    ],
  },
  {
    id: 'ocr',
    tone: 'cyan',
    span: 'col-span-2 md:col-span-3',
    chips: [
      { label: 'Screenshot → text', tool: 'ocr' },
      { label: 'Scanned PDF', tool: 'ocr' },
    ],
  },
];

const STUDIO: ModuleId[] = ['whiteboard', 'api', 'dev', 'scratch'];

/** Pointer-tracked spotlight + slight magnetic tilt for bento cards. */
function useSpotlight() {
  return {
    onPointerMove: (e: ReactPointerEvent<HTMLElement>) => {
      const el = e.currentTarget;
      const r = el.getBoundingClientRect();
      const x = e.clientX - r.left;
      const y = e.clientY - r.top;
      el.style.setProperty('--mx', `${x}px`);
      el.style.setProperty('--my', `${y}px`);
      el.style.setProperty('--tx', `${((x / r.width) - 0.5) * 4}px`);
      el.style.setProperty('--ty', `${((y / r.height) - 0.5) * 4}px`);
    },
    onPointerLeave: (e: ReactPointerEvent<HTMLElement>) => {
      e.currentTarget.style.setProperty('--tx', '0px');
      e.currentTarget.style.setProperty('--ty', '0px');
    },
  };
}

export default function Home() {
  const nav = useNav();
  const toast = useToast();
  const { report } = useSystem();
  const android = report?.os === 'android';
  const [files, setFiles] = useState<File[] | null>(null);
  const [link, setLink] = useState('');
  const [drawer, setDrawer] = useState(() => localStorage.getItem('mk.home.drawer') === '1');
  useEffect(() => localStorage.setItem('mk.home.drawer', drawer ? '1' : '0'), [drawer]);

  const route = (act: RouteAction, group: File[]) => {
    sendFiles(act.target, act.single ? group.slice(0, 1) : group);
    nav.go(act.module, act.tool, act.intent ?? {});
    setFiles(null);
  };

  const openLink = (u: string) => {
    if (!isUrl(u)) return toast.error('That does not look like a link. Links start with http:// or https://');
    nav.go('media', 'download', { url: u.trim() });
    setLink('');
  };

  // Paste anywhere on Home: a link goes to the downloader, an image to the router.
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      if (nav.module !== 'home') return;
      const target = e.target as HTMLElement | null;
      if (target?.closest('input, textarea')) return;
      const pasted = Array.from(e.clipboardData?.files ?? []);
      if (pasted.length) {
        e.preventDefault();
        setFiles(pasted.map((f) => (f.name && f.name !== 'image.png' ? f : new File([f], `pasted-${Date.now()}.png`, { type: f.type }))));
        return;
      }
      const text = e.clipboardData?.getData('text')?.trim() ?? '';
      if (isUrl(text)) {
        e.preventDefault();
        openLink(text);
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  });

  const hour = new Date().getHours();
  const greeting = hour < 5 ? 'Up late' : hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';

  return (
    <div className="flex-1 overflow-y-auto">
      <div className="mx-auto flex max-w-[1080px] flex-col gap-5 px-4 pt-6 pb-10 md:px-8 md:pt-8">
        {/* Hero */}
        <div className="animate-rise flex items-end justify-between gap-6">
          <div>
            <div className="mb-1 text-[12.5px] text-subtle">{greeting} 👋</div>
            <h1 className="text-[26px] leading-tight font-semibold tracking-tight">
              Drop anything. <span className="brand-text">MK Toolbox</span> picks the tool.
            </h1>
          </div>
          <div className="hidden shrink-0 items-center gap-2 text-[11.5px] text-subtle md:flex">
            <span className="flex items-center gap-1.5 rounded-full border border-line bg-panel px-2.5 py-1">
              <CloudOff className="size-3 text-ok" /> Works offline
            </span>
            <span className="flex items-center gap-1.5 rounded-full border border-line bg-panel px-2.5 py-1">
              <span className="kbd">{kbdLabel('K')}</span> to search
            </span>
          </div>
        </div>

        {/* Bento */}
        <div className="grid grid-cols-2 gap-3 md:grid-cols-6">
          <SmartDrop files={files} onFiles={setFiles} onRoute={route} onClear={() => setFiles(null)} android={android} link={link} setLink={setLink} onLink={openLink} />
          {CORE.map((c, i) => (
            <CoreCard key={c.id} def={c} delay={80 + i * 60} />
          ))}
        </div>

        {/* Developer & Studio drawer */}
        <div className="animate-rise rounded-2xl border border-line bg-panel" style={{ animationDelay: '360ms' }}>
          <button type="button" onClick={() => setDrawer((d) => !d)} aria-expanded={drawer} className="flex w-full items-center gap-3 px-5 py-3.5 text-left">
            <span className="flex size-8 items-center justify-center rounded-lg border border-line bg-panel-2">
              <Sparkles className="size-4 text-coral" />
            </span>
            <span className="flex-1">
              <span className="block text-[13.5px] font-medium">Developer &amp; Studio</span>
              <span className="block text-[11.5px] text-subtle">Whiteboard, API Lab, Dev Knife, Scratchpad, Math Studio & Clipboard Pins</span>
            </span>
            <ChevronDown className={cx('size-4 text-subtle transition-transform duration-300 ease-[var(--ease-spring)]', drawer && 'rotate-180')} />
          </button>
          {/* grid-rows 0fr → 1fr animates to the content's natural height */}
          <div className={cx('grid transition-[grid-template-rows] duration-400 ease-[var(--ease-out-expo)]', drawer ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]')}>
            <div className="min-h-0 overflow-hidden">
              <div className="grid grid-cols-2 gap-2.5 border-t border-line p-4 md:grid-cols-4">
                {STUDIO.map((id, i) => (
                  <StudioTile key={id} id={id} show={drawer} delay={i * 45} />
                ))}
              </div>
            </div>
          </div>
        </div>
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
}: {
  files: File[] | null;
  onFiles: (f: File[]) => void;
  onRoute: (a: RouteAction, group: File[]) => void;
  onClear: () => void;
  android: boolean;
  link: string;
  setLink: (v: string) => void;
  onLink: (u: string) => void;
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
        'spotlight animate-rise col-span-2 flex md:col-span-4 md:row-span-2 min-h-[300px] flex-col overflow-hidden rounded-2xl border bg-panel transition-[border-color,transform,background-color] duration-300 ease-[var(--ease-spring)]',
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
              <div className="text-[16px] font-semibold tracking-tight">{over ? 'Let go, we will take it from here' : 'Drop any file here'}</div>
              <div className="mt-1 text-[12.5px] text-subtle">PDF · image · video · audio · JSON · CSV · Markdown, or press {shortcut('V')}</div>
            </div>
            <div className="flex flex-wrap justify-center gap-1.5 pt-1">
              {(['pdf', 'image', 'video', 'json', 'doc'] as Kind[]).map((k) => (
                <span key={k} className="rounded-md border border-line bg-panel-2 px-2 py-0.5 text-[10.5px] text-muted">
                  {KIND_LABEL[k]}
                </span>
              ))}
            </div>
          </button>
          <form
            className="flex items-center gap-2 border-t border-line px-4 py-3"
            onSubmit={(e) => {
              e.preventDefault();
              onLink(link);
            }}
          >
            <Link2 className="size-4 shrink-0 text-subtle" />
            <input
              className="h-8 min-w-0 flex-1 bg-transparent text-[12.5px] outline-none placeholder:text-subtle"
              placeholder={android ? 'Video downloads need the desktop app' : 'Or paste a YouTube / video link to download…'}
              value={link}
              disabled={android}
              onChange={(e) => setLink(e.target.value)}
            />
            {link.trim() && (
              <button type="submit" className="animate-pop-in flex h-7 items-center gap-1 rounded-lg bg-accent px-2.5 text-[12px] font-medium text-accent-ink">
                Download <ArrowRight className="size-3.5" />
              </button>
            )}
          </form>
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
            <button type="button" onClick={onClear} title="Start over" className="flex size-7 items-center justify-center rounded-lg text-subtle hover:bg-white/[0.06] hover:text-fg">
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
                    <div className="grid grid-cols-2 gap-2">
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

function CoreCard({ def, delay }: { def: (typeof CORE)[number]; delay: number }) {
  const nav = useNav();
  const m = moduleById(def.id);
  const Icon = m.icon;
  const spot = useSpotlight();
  const tint = def.tone === 'cyan' ? 'text-accent bg-accent/10 border-accent/20' : 'text-coral bg-coral/10 border-coral/20';
  return (
    <div
      {...spot}
      role="button"
      tabIndex={0}
      onClick={() => nav.go(def.id)}
      onKeyDown={(e) => e.key === 'Enter' && nav.go(def.id)}
      style={{ animationDelay: `${delay}ms`, '--tx': '0px', '--ty': '0px' } as CSSProperties}
      className={cx(
        'spotlight group animate-rise flex flex-col gap-3 rounded-2xl border border-line bg-panel p-4 transition-[border-color,translate] duration-300 ease-[var(--ease-out-expo)] hover:border-line-strong',
        'hover:translate-x-[var(--tx)] hover:translate-y-[var(--ty)]',
        def.span,
      )}
    >
      <div className="flex items-start gap-3">
        <span className={cx('flex size-9 items-center justify-center rounded-xl border transition-transform duration-500 ease-[var(--ease-spring)] group-hover:scale-110 group-hover:-rotate-6', tint)}>
          <Icon className="size-[18px]" strokeWidth={1.8} />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 text-[14px] font-semibold tracking-tight">
            {m.label}
            <span className="kbd font-normal">{kbdLabel(m.key)}</span>
          </div>
          <div className="text-[12px] text-subtle">{m.blurb}</div>
        </div>
        <ArrowUpRight className="size-4 text-subtle opacity-0 transition-all duration-300 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:opacity-100" />
      </div>
      <div className="mt-auto flex flex-wrap gap-1.5">
        {def.chips.map((c) => (
          <button
            key={c.label}
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              nav.go(def.id, c.tool, c.intent ?? {});
            }}
            className="rounded-lg border border-line bg-panel-2 px-2 py-1 text-[11.5px] text-muted transition-colors hover:border-line-strong hover:text-fg"
          >
            {c.label}
          </button>
        ))}
      </div>
    </div>
  );
}

function StudioTile({ id, show, delay }: { id: ModuleId; show: boolean; delay: number }) {
  const nav = useNav();
  const m = moduleById(id);
  const Icon = m.icon;
  return (
    <button
      type="button"
      onClick={() => nav.go(id)}
      tabIndex={show ? 0 : -1}
      style={{ transitionDelay: show ? `${delay}ms` : '0ms' }}
      className={cx(
        'group flex flex-col items-start gap-2 rounded-xl border border-line bg-panel-2 p-3 text-left transition-all duration-300 ease-[var(--ease-out-expo)] hover:-translate-y-0.5 hover:border-line-strong',
        show ? 'translate-y-0 opacity-100' : 'translate-y-2 opacity-0',
      )}
    >
      <Icon className="size-4 text-muted transition-colors group-hover:text-accent" strokeWidth={1.8} />
      <span className="text-[12.5px] font-medium">{m.label}</span>
      <span className="line-clamp-2 text-[11px] text-subtle">{m.blurb}</span>
    </button>
  );
}
