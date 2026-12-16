import { useEffect, type ReactNode } from 'react';
import { AlertTriangle, ArrowUpCircle, CheckCircle2, ChevronsLeft, ChevronsRight, ClipboardList, ClipboardPaste, LayoutGrid, Moon, Search, Sun, X } from 'lucide-react';
import { setThemePref, useResolvedTheme } from '../lib/theme';
import { MODULES, moduleById, SECTIONS, sectionOf, useNav, type ModuleId, type Section } from '../lib/nav';
import { useDevTools } from '../lib/devmode';
import { useClipboardState } from '../lib/clipboard';
import { useUpdates } from '../lib/updates';
import { kbdLabel, shortcut } from '../lib/platform';
import { cx, Spinner, useSlidingIndicator } from './ui';

export const SIDEBAR_EXPANDED = 224;
export const SIDEBAR_COLLAPSED = 64;

/** Remember which module of a section was used last, so the section opens there. */
const lastInSection = new Map<string, ModuleId>();
export function openSection(go: (m: ModuleId) => void, s: Section) {
  go(lastInSection.get(s.id) ?? s.modules[0]);
}
export function rememberModule(m: ModuleId) {
  const s = sectionOf(m);
  if (s) lastInSection.set(s.id, m);
}

/**
 * Desktop sidebar. One property (width) animates with a 200ms expo-out curve;
 * every row has a fixed icon column and a no-wrap label that fades, so text
 * never reflows mid-transition and icons never move.
 */
export function Sidebar({
  collapsed,
  onToggle,
  onOpenPalette,
  onOpenClipboard,
}: {
  collapsed: boolean;
  onToggle: () => void;
  onOpenPalette: () => void;
  onOpenClipboard: () => void;
}) {
  const nav = useNav();
  const { items } = useClipboardState();
  const theme = useResolvedTheme();
  const label = cx('min-w-0 flex-1 truncate text-left whitespace-nowrap transition-opacity duration-150', collapsed ? 'opacity-0' : 'opacity-100 delay-75');
  return (
    <aside
      data-testid="sidebar"
      data-collapsed={collapsed}
      style={{ width: collapsed ? SIDEBAR_COLLAPSED : SIDEBAR_EXPANDED, transition: 'width 200ms cubic-bezier(0.22, 1, 0.36, 1)', contain: 'layout paint' }}
      className="relative flex h-full shrink-0 flex-col overflow-clip border-r border-line bg-sunken"
    >
      {/* Brand */}
      <button type="button" onClick={() => nav.go('home')} title={`Home (${shortcut('0')})`} className="group flex h-14 shrink-0 items-center gap-3 px-[18px] text-left">
        <img src="/logo.svg" alt="" className="size-7 shrink-0 transition-transform duration-500 ease-[var(--ease-spring)] group-hover:-rotate-6" draggable={false} />
        <span className={cx(label, 'flex items-baseline gap-1.5')}>
          <span className="text-[13.5px] font-semibold tracking-tight">MK Toolbox</span>
          <span className="font-mono text-[10px] text-subtle">v{__APP_VERSION__}</span>
        </span>
      </button>

      {/* Search */}
      <div className="shrink-0 px-3 pb-2">
        <button
          type="button"
          onClick={onOpenPalette}
          title={`Command palette (${shortcut('K')})`}
          className="flex h-9 w-full items-center rounded-lg border border-line bg-panel text-muted transition-colors hover:border-line-strong hover:text-fg"
        >
          <span className="flex w-10 shrink-0 justify-center">
            <Search className="size-3.5" />
          </span>
          <span className={cx(label, 'text-[12.5px]')}>Search</span>
          <span className={cx('mr-2.5 font-mono text-[10.5px] text-subtle/80 transition-opacity duration-150', collapsed ? 'opacity-0' : 'opacity-100')}>{kbdLabel('K')}</span>
        </button>
      </div>

      <ModuleNav collapsed={collapsed} labelClass={label} />

      {/* Footer */}
      <div className="flex shrink-0 flex-col gap-0.5 border-t border-line px-3 py-2">
        <UpdateStatus collapsed={collapsed} labelClass={label} />
        <RailButton
          icon={<ClipboardPaste className="size-4" />}
          label="Quick paste"
          hint={shortcut('V', 'shift')}
          labelClass={label}
          onClick={onOpenClipboard}
          badge={items.length ? String(Math.min(items.length, 99)) : undefined}
        />
        <RailButton
          icon={theme === 'dark' ? <Sun className="size-4" /> : <Moon className="size-4" />}
          label={theme === 'dark' ? 'Daylight theme' : 'Dark theme'}
          labelClass={label}
          onClick={() => setThemePref(theme === 'dark' ? 'light' : 'dark')}
        />
        <RailButton
          icon={collapsed ? <ChevronsRight className="size-4" /> : <ChevronsLeft className="size-4" />}
          label={collapsed ? 'Expand' : 'Collapse'}
          hint={shortcut('B')}
          labelClass={label}
          onClick={onToggle}
        />
      </div>
    </aside>
  );
}

function RailButton({ icon, label, hint, labelClass, onClick, badge, active }: { icon: ReactNode; label: string; hint?: string; labelClass: string; onClick: () => void; badge?: string; active?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={hint ? `${label} (${hint})` : label}
      className={cx('group relative flex h-9 w-full shrink-0 items-center rounded-lg text-[13px] transition-colors', active ? 'bg-ink/[0.07] text-fg' : 'text-muted hover:bg-ink/[0.045] hover:text-fg')}
    >
      <span className="flex w-10 shrink-0 justify-center">{icon}</span>
      <span className={labelClass}>{label}</span>
      {badge && <span className="mr-2 rounded-full bg-ink/[0.07] px-1.5 font-mono text-[10px] text-subtle group-data-[c=true]:hidden">{badge}</span>}
    </button>
  );
}

function ModuleNav({ collapsed, labelClass }: { collapsed: boolean; labelClass: string }) {
  const nav = useNav();
  const dev = useDevTools();
  const { ref, box } = useSlidingIndicator('[data-active="true"]', `${nav.module}|${dev}`);
  const devModules = MODULES.filter((m) => m.group === 'dev');
  const row = (key: string, label: string, Icon: Section['icon'], active: boolean, onClick: () => void, title: string) => (
    <button
      key={key}
      type="button"
      data-active={active}
      data-testid={`nav-${key}`}
      title={title}
      onClick={onClick}
      className={cx('group relative flex h-9 w-full shrink-0 items-center rounded-lg text-[13px] transition-colors', active ? 'font-medium text-fg' : 'text-muted hover:bg-ink/[0.035] hover:text-fg')}
    >
      <span className="flex w-10 shrink-0 justify-center">
        <Icon className={cx('size-4 transition-colors', active ? 'text-fg' : 'text-subtle group-hover:text-muted')} strokeWidth={1.8} />
      </span>
      <span className={labelClass}>{label}</span>
    </button>
  );
  const heading = (label: string) => (
    <div className="relative h-7 shrink-0">
      <span className={cx('absolute bottom-1.5 left-2.5 text-[11px] font-medium whitespace-nowrap text-subtle transition-opacity duration-150', collapsed ? 'opacity-0' : 'opacity-100')}>{label}</span>
      <span className={cx('absolute right-2.5 bottom-3 left-2.5 h-px bg-line transition-opacity duration-150', collapsed ? 'opacity-100' : 'opacity-0')} />
    </div>
  );
  return (
    <nav ref={ref} className="no-scrollbar relative flex min-h-0 flex-1 flex-col gap-0.5 overflow-x-hidden overflow-y-auto px-3 py-1" aria-label="Tools">
      {box && <span aria-hidden className="pointer-events-none absolute top-0 left-0 rounded-lg bg-ink/[0.07] transition-[transform,height,width] duration-300 ease-[var(--ease-out-expo)]" style={box} />}
      {SECTIONS.map((s) => {
        const first = moduleById(s.modules[0]);
        return row(s.id, s.label, s.icon, s.modules.includes(nav.module), () => openSection(nav.go, s), first.key ? `${s.label} (${shortcut(first.key)})` : s.label);
      })}
      {dev && devModules.length > 0 && (
        <div className="flex flex-col gap-0.5 pt-2">
          {heading('Developer Tools')}
          {devModules.map((m) => row(m.id, m.label, m.icon, nav.module === m.id, () => nav.go(m.id), m.key ? `${m.label} (${shortcut(m.key)})` : m.label))}
        </div>
      )}
      <div className="mt-auto flex flex-col gap-0.5 pt-2">
        {row('settings', 'Settings', moduleById('settings').icon, nav.module === 'settings', () => nav.go('settings'), `Settings (${shortcut(',')})`)}
      </div>
    </nav>
  );
}

/**
 * Sidebar update row: the update pill when a newer release exists, otherwise
 * a "Check for updates" row whose icon and label always reflect the result.
 */
function UpdateStatus({ collapsed, labelClass }: { collapsed: boolean; labelClass: string }) {
  const { state, check } = useUpdates();
  if (state.kind === 'available' || state.kind === 'installing') return <UpdatePill collapsed={collapsed} labelClass={labelClass} />;
  const [icon, text] =
    state.kind === 'checking'
      ? [<Spinner key="s" className="size-4" />, 'Checking for updates...']
      : state.kind === 'latest'
        ? [<CheckCircle2 key="c" className="size-4 text-ok" />, `Up to date · v${__APP_VERSION__}`]
        : state.kind === 'error'
          ? [<AlertTriangle key="e" className="size-4 text-warn" />, 'Update check failed · retry']
          : [<ArrowUpCircle key="u" className="size-4" />, 'Check for updates'];
  return (
    <button
      type="button"
      data-testid="sidebar-check-updates"
      onClick={() => void check(true)}
      disabled={state.kind === 'checking'}
      title={state.kind === 'error' ? `Update check failed: ${state.message}` : text}
      aria-live="polite"
      className="group relative flex h-9 w-full shrink-0 items-center rounded-lg text-[13px] text-muted transition-colors hover:bg-ink/[0.045] hover:text-fg disabled:cursor-progress"
    >
      <span className="flex w-10 shrink-0 justify-center">{icon}</span>
      <span className={labelClass}>{text}</span>
    </button>
  );
}

/** Appears only when a newer release exists; opens Settings → Updates. */
export function UpdatePill({ collapsed, labelClass, compact }: { collapsed?: boolean; labelClass?: string; compact?: boolean }) {
  const { state } = useUpdates();
  const nav = useNav();
  if (state.kind !== 'available' && state.kind !== 'installing') return null;
  const v = state.update.version;
  const open = () => nav.go('settings', 'general', { section: 'updates' });
  if (compact)
    return (
      <button type="button" onClick={open} className="flex h-8 items-center gap-1.5 rounded-full border border-accent/30 bg-accent/10 px-2.5 text-[11.5px] font-medium text-accent" title={`Update to v${v}`}>
        <span className="size-1.5 animate-pulse rounded-full bg-accent" />v{v}
      </button>
    );
  return (
    <button
      type="button"
      data-testid="update-pill"
      onClick={open}
      title={`Update available: v${v}`}
      className="relative mb-1 flex h-9 w-full shrink-0 items-center rounded-lg border border-accent/25 bg-accent/[0.08] text-[12.5px] text-fg transition-colors hover:border-accent/45"
    >
      <span className="flex w-[38px] shrink-0 justify-center">
        <ArrowUpCircle className="size-4 text-accent" />
      </span>
      <span className={labelClass}>{state.kind === 'installing' ? 'Installing update…' : `Update to v${v}`}</span>
      {collapsed && <span className="absolute top-1.5 right-1.5 size-1.5 rounded-full bg-accent" />}
    </button>
  );
}

// ------------------------------------------------------------------ Mobile

const BOTTOM: ModuleId[] = ['home', 'pdf', 'media'];

export function TopBar({ onOpenPalette, onOpenClipboard }: { onOpenPalette: () => void; onOpenClipboard: () => void }) {
  const nav = useNav();
  const m = moduleById(nav.module);
  const title = sectionOf(nav.module)?.label ?? m.label;
  return (
    <header data-testid="topbar" className="pt-safe shrink-0 border-b border-line bg-bg">
      <div className="pl-safe pr-safe flex h-14 items-center gap-1 px-2">
        <button type="button" onClick={() => nav.go('home')} className="flex size-11 shrink-0 items-center justify-center rounded-xl" aria-label="Home">
          <img src="/logo.svg" alt="" className="size-7" draggable={false} />
        </button>
        <h1 className="min-w-0 flex-1 truncate pl-1 text-[17px] font-semibold tracking-tight">{nav.module === 'home' ? 'MK Toolbox' : title}</h1>
        <UpdatePill compact />
        <button type="button" onClick={onOpenPalette} aria-label="Search tools" className="flex size-11 items-center justify-center rounded-xl text-muted active:bg-ink/[0.08]">
          <Search className="size-5" />
        </button>
        <button type="button" onClick={onOpenClipboard} aria-label="Quick paste" className="flex size-11 items-center justify-center rounded-xl text-muted active:bg-ink/[0.08]">
          <ClipboardList className="size-5" />
        </button>
      </div>
    </header>
  );
}

/** Phone navigation: Home, PDFs, Downloader and More, 48px+ targets above the gesture bar. */
export function BottomNav({ moreOpen, onMore }: { moreOpen: boolean; onMore: () => void }) {
  const nav = useNav();
  const inMore = !BOTTOM.includes(nav.module);
  const { ref, box } = useSlidingIndicator('[data-active="true"]', `${nav.module}|${moreOpen}`);
  const tab = (key: string, label: string, Icon: Section['icon'], active: boolean, onClick: () => void) => (
    <button key={key} type="button" data-active={active} data-testid={`tab-${key}`} onClick={onClick} className="flex min-h-12 flex-col items-center justify-center gap-1 rounded-xl active:bg-ink/[0.06]">
      <Icon className={cx('size-[22px] transition-colors', active ? 'text-fg' : 'text-subtle')} strokeWidth={active ? 2.1 : 1.8} />
      <span className={cx('text-[11px] font-medium', active ? 'text-fg' : 'text-subtle')}>{label}</span>
    </button>
  );
  return (
    <nav data-testid="bottomnav" className="pb-safe shrink-0 border-t border-line bg-bg" aria-label="Main">
      <div ref={ref} className="pl-safe pr-safe relative grid h-16 grid-cols-4 px-1">
        {box && (
          <span aria-hidden className="pointer-events-none absolute top-0 left-0 flex justify-center transition-transform duration-300 ease-[var(--ease-shell)]" style={{ ...box, height: 2 }}>
            <span className="h-[2px] w-8 rounded-b-full bg-fg" />
          </span>
        )}
        {BOTTOM.filter((id) => MODULES.some((m) => m.id === id)).map((id) => {
          const m = moduleById(id);
          return tab(id, m.short, m.icon, nav.module === id && !moreOpen, () => nav.go(id));
        })}
        {tab('more', 'More', LayoutGrid, moreOpen || inMore, onMore)}
      </div>
    </nav>
  );
}

export function MoreSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const nav = useNav();
  const dev = useDevTools();
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);
  if (!open) return null;
  const everyday = (['image', 'qr', 'ocr', 'clipboard', 'reel', 'transcript'] as ModuleId[]).filter((id) => MODULES.some((m) => m.id === id)).map(moduleById);
  const devItems = dev ? MODULES.filter((m) => m.group === 'dev') : [];
  const item = (m: (typeof MODULES)[number]) => {
    const Icon = m.icon;
    return (
      <button
        key={m.id}
        type="button"
        data-testid={`more-${m.id}`}
        onClick={() => {
          nav.go(m.id);
          onClose();
        }}
        className={cx('flex min-h-[64px] items-center gap-3 rounded-xl border p-3 text-left active:scale-[0.98]', nav.module === m.id ? 'border-line-strong bg-panel-3' : 'border-line bg-panel-2')}
      >
        <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-ink/[0.06]">
          <Icon className="size-[18px] text-fg" strokeWidth={1.8} />
        </span>
        <span className="min-w-0">
          <span className="block truncate text-[14px] font-medium">{m.label}</span>
          <span className="line-clamp-1 block text-[11.5px] text-subtle">{m.blurb}</span>
        </span>
      </button>
    );
  };
  return (
    <div className="animate-fade-in fixed inset-0 z-[70] bg-black/45" onPointerDown={onClose}>
      <div
        role="dialog"
        aria-label="More tools"
        data-testid="more-sheet"
        onPointerDown={(e) => e.stopPropagation()}
        className="animate-sheet-up pb-safe absolute inset-x-0 bottom-0 max-h-[85vh] overflow-y-auto rounded-t-2xl border-t border-line bg-panel px-4 pt-2"
      >
        <span className="mx-auto mb-3 block h-1 w-10 rounded-full bg-ink/20" />
        <div className="mb-2 flex items-center">
          <h2 className="flex-1 text-[15px] font-semibold">More tools</h2>
          <button type="button" onClick={onClose} aria-label="Close" className="flex size-11 items-center justify-center rounded-xl text-muted">
            <X className="size-5" />
          </button>
        </div>
        <div className="grid grid-cols-1 gap-2 pb-3 min-[380px]:grid-cols-2">{everyday.map(item)}</div>
        {devItems.length > 0 && (
          <>
            <div className="mb-2 text-[12px] font-medium text-subtle">Developer Tools</div>
            <div className="grid grid-cols-1 gap-2 pb-3 min-[380px]:grid-cols-2">{devItems.map(item)}</div>
          </>
        )}
        <div className="pb-4">{item(moduleById('settings'))}</div>
      </div>
    </div>
  );
}
