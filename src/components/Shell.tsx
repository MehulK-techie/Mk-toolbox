import { useState, type ReactNode } from 'react';
import { Activity, ArrowUpCircle, ChevronRight, ClipboardList, Copy, House, LayoutGrid, Moon, PanelLeft, Search, Settings, Star, Sun, type LucideIcon } from 'lucide-react';
import { setThemePref, useResolvedTheme } from '../lib/theme';
import { CATEGORIES, MODULES, moduleById, sectionOf, TOOLS, useNav, type Category, type ModuleId, type ToolEntry } from '../lib/nav';
import { useDevTools } from '../lib/devmode';
import { useClipboardState } from '../lib/clipboard';
import { useActivity } from '../lib/activity';
import { usePins } from '../lib/pins';
import { useUpdates } from '../lib/updates';
import { kbdLabel, shortcut } from '../lib/platform';
import { readLocal, z } from '../lib/schema';
import { BottomSheet, cx, IconButton, Tooltip } from './ui';

const OPEN_KEY = 'mk.sidebar.closed';

/** Slim sidebar: search, pinned tools, every tool by category, then the app pages. */
export function Sidebar({ collapsed, onToggle, onOpenPalette, onOpenClipboard }: { collapsed: boolean; onToggle: () => void; onOpenPalette: () => void; onOpenClipboard: () => void }) {
  const nav = useNav();
  const dev = useDevTools();
  const pins = usePins();
  const { items } = useClipboardState();
  const { running } = useActivity();
  const theme = useResolvedTheme();
  const [closed, setClosed] = useState<string[]>(() => readLocal(OPEN_KEY, z.array(z.string()), []));
  const toggle = (id: Category) => {
    const next = closed.includes(id) ? closed.filter((c) => c !== id) : [...closed, id];
    setClosed(next);
    localStorage.setItem(OPEN_KEY, JSON.stringify(next));
  };
  const isActive = (t: ToolEntry) => nav.module === t.module && nav.tools[t.module] === t.id;
  const pinned = pins.map((k) => TOOLS.find((t) => t.key === k)).filter((t): t is ToolEntry => !!t && (dev || t.cat !== 'dev'));
  const tool = (t: ToolEntry, where: string) => <Row key={`${where}${t.key}`} testId={where ? undefined : `nav-${t.key.replace('/', '-')}`} icon={t.icon} label={t.label} active={isActive(t)} collapsed={collapsed} onClick={() => nav.go(t.module, t.id)} />;

  return (
    <aside data-testid="sidebar" data-collapsed={collapsed} className={cx('flex h-full shrink-0 flex-col border-r border-line bg-sidebar', collapsed ? 'w-13' : 'w-56')}>
      <div className={cx('flex h-12 shrink-0 items-center', collapsed ? 'justify-center' : 'gap-2 pr-2 pl-3.5')}>
        {!collapsed && (
          <button type="button" onClick={() => nav.go('home')} className="flex min-w-0 flex-1 items-center gap-2 rounded-md text-left">
            <img src="/logo.svg" alt="" className="size-5 shrink-0" draggable={false} />
            <span className="truncate text-body font-semibold tracking-tight">MK Toolbox</span>
          </button>
        )}
        <IconButton label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'} keys={shortcut('B')} side="right" onClick={onToggle}>
          <PanelLeft className="size-4" />
        </IconButton>
      </div>

      <div className="shrink-0 px-2 pb-2">
        {collapsed ? (
          <Row icon={Search} label={`Search (${shortcut('K')})`} collapsed onClick={onOpenPalette} />
        ) : (
          <button type="button" data-testid="open-palette" onClick={onOpenPalette} className="flex h-8 w-full items-center gap-2 rounded-md border border-line-strong bg-canvas px-2 text-body text-subtle transition-colors hover:text-fg">
            <Search className="size-3.5" />
            <span className="flex-1 text-left">Search</span>
            <span className="kbd">{kbdLabel('K')}</span>
          </button>
        )}
      </div>

      <nav aria-label="Tools" className="flex min-h-0 flex-1 flex-col gap-px overflow-x-hidden overflow-y-auto px-2 pb-2">
        <Row icon={House} label="Home" testId="nav-home" active={nav.module === 'home'} collapsed={collapsed} onClick={() => nav.go('home')} />
        {pinned.length > 0 && (
          <>
            <Heading label="Pinned" collapsed={collapsed} />
            {pinned.map((t) => tool(t, 'pin-'))}
          </>
        )}
        {CATEGORIES.filter((c) => dev || c.id !== 'dev').map((c) => {
          const list = TOOLS.filter((t) => t.cat === c.id);
          const open = collapsed || !closed.includes(c.id);
          if (!list.length) return null;
          return (
            <div key={c.id} className="flex flex-col gap-px">
              <Heading label={c.label} collapsed={collapsed} open={open} onToggle={() => toggle(c.id)} />
              {open && list.map((t) => tool(t, ''))}
            </div>
          );
        })}
      </nav>

      <div className="flex shrink-0 flex-col gap-px border-t border-line p-2">
        <UpdateRow collapsed={collapsed} />
        <Row icon={Activity} label="Activity" testId="nav-activity" active={nav.module === 'activity'} collapsed={collapsed} count={running.length} onClick={() => nav.go('activity')} />
        <Row icon={Settings} label="Settings & security" testId="nav-settings" active={nav.module === 'settings'} collapsed={collapsed} onClick={() => nav.go('settings')} />
        <div className={cx('flex pt-1', collapsed ? 'flex-col items-center gap-1' : 'items-center gap-1 px-0.5')}>
          <IconButton label={`Clipboard${items.length ? ` (${items.length})` : ''}`} keys={shortcut('V', 'shift')} side={collapsed ? 'right' : 'top'} onClick={onOpenClipboard}>
            <Copy className="size-4" />
          </IconButton>
          <IconButton label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'} side={collapsed ? 'right' : 'top'} onClick={() => setThemePref(theme === 'dark' ? 'light' : 'dark')}>
            {theme === 'dark' ? <Sun className="size-4" /> : <Moon className="size-4" />}
          </IconButton>
          {!collapsed && <span className="ml-auto pr-1.5 font-mono text-caption text-subtle tabular-nums">v{__APP_VERSION__}</span>}
        </div>
      </div>
    </aside>
  );
}

function Heading({ label, collapsed, open, onToggle }: { label: string; collapsed: boolean; open?: boolean; onToggle?: () => void }) {
  if (collapsed) return <span aria-hidden className="mx-2 my-1.5 h-px shrink-0 bg-line" />;
  const cls = 'mt-2 flex h-6 shrink-0 items-center gap-1 rounded px-2 text-caption font-medium text-subtle';
  if (!onToggle)
    return (
      <div className={cls}>
        <Star className="size-3" aria-hidden /> {label}
      </div>
    );
  return (
    <button type="button" aria-expanded={open} onClick={onToggle} className={cx(cls, 'hover:text-fg')}>
      <ChevronRight className={cx('size-3 transition-transform duration-100', open && 'rotate-90')} /> {label}
    </button>
  );
}

function Row({ icon: Icon, label, active, collapsed, onClick, testId, count, accent }: { icon: LucideIcon; label: string; active?: boolean; collapsed: boolean; onClick: () => void; testId?: string; count?: number; accent?: boolean }) {
  const btn: ReactNode = (
    <button
      type="button"
      data-testid={testId}
      aria-current={active ? 'page' : undefined}
      aria-label={collapsed ? label : undefined}
      onClick={onClick}
      className={cx(
        'relative flex h-7.5 w-full shrink-0 items-center rounded-md text-body transition-colors duration-100',
        collapsed ? 'justify-center' : 'gap-2.5 px-2',
        active ? 'bg-ink/[0.08] font-medium text-fg' : accent ? 'text-accent hover:bg-accent/10' : 'text-muted hover:bg-ink/[0.04] hover:text-fg',
      )}
    >
      <Icon className={cx('size-4 shrink-0', active && 'text-accent')} strokeWidth={1.75} aria-hidden />
      {!collapsed && <span className="min-w-0 flex-1 truncate text-left">{label}</span>}
      {!!count && <span className={cx('rounded bg-accent/15 px-1 font-mono text-caption text-accent tabular-nums', collapsed && 'absolute top-0 right-0')}>{count}</span>}
    </button>
  );
  return collapsed ? (
    <Tooltip label={label} side="right">
      {btn}
    </Tooltip>
  ) : (
    btn
  );
}

/** Appears only when a newer release exists; opens Settings, Updates. */
function UpdateRow({ collapsed }: { collapsed: boolean }) {
  const { state } = useUpdates();
  const nav = useNav();
  if (state.kind !== 'available' && state.kind !== 'installing') return null;
  return <Row icon={ArrowUpCircle} testId="update-pill" accent label={state.kind === 'installing' ? 'Installing update' : `Update to v${state.update.version}`} collapsed={collapsed} onClick={() => nav.go('settings', 'general', { section: 'updates' })} />;
}

function UpdateChip() {
  const { state } = useUpdates();
  const nav = useNav();
  if (state.kind !== 'available' && state.kind !== 'installing') return null;
  return (
    <button type="button" onClick={() => nav.go('settings', 'general', { section: 'updates' })} className="touch-exempt flex h-8 items-center rounded-md bg-accent/10 px-2.5 text-small font-medium text-accent">
      Update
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
    <header data-testid="topbar" className="pt-safe shrink-0 border-b border-line bg-canvas">
      <div className="pl-safe pr-safe flex h-14 items-center gap-1 px-2">
        <button type="button" onClick={() => nav.go('home')} className="flex size-11 shrink-0 items-center justify-center rounded-lg" aria-label="Home">
          <img src="/logo.svg" alt="" className="size-7" draggable={false} />
        </button>
        <h1 className="min-w-0 flex-1 truncate pl-1 text-title font-semibold tracking-tight">{nav.module === 'home' ? 'MK Toolbox' : title}</h1>
        <UpdateChip />
        <button type="button" onClick={onOpenPalette} aria-label="Search tools" className="flex size-11 items-center justify-center rounded-lg text-muted active:bg-ink/[0.08]">
          <Search className="size-5" />
        </button>
        <button type="button" onClick={onOpenClipboard} aria-label="Quick paste" className="flex size-11 items-center justify-center rounded-lg text-muted active:bg-ink/[0.08]">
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
  const tab = (key: string, label: string, Icon: LucideIcon, active: boolean, onClick: () => void) => (
    <button key={key} type="button" data-active={active} data-testid={`tab-${key}`} onClick={onClick} className="flex min-h-12 flex-col items-center justify-center gap-1 rounded-lg active:bg-ink/[0.06]">
      <Icon className={cx('size-[22px] transition-colors', active ? 'text-fg' : 'text-subtle')} strokeWidth={active ? 2.1 : 1.8} />
      <span className={cx('text-caption font-medium', active ? 'text-fg' : 'text-subtle')}>{label}</span>
    </button>
  );
  return (
    <nav data-testid="bottomnav" className="pb-safe shrink-0 border-t border-line bg-canvas" aria-label="Main">
      <div className="pl-safe pr-safe relative grid h-16 grid-cols-4 px-1">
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
        className={cx('flex min-h-[64px] items-center gap-3 rounded-lg border p-3 text-left active:scale-[0.98]', nav.module === m.id ? 'border-line-strong bg-control' : 'border-line bg-canvas')}
      >
        <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-ink/[0.06]">
          <Icon className="size-[18px] text-fg" strokeWidth={1.8} />
        </span>
        <span className="min-w-0">
          <span className="block truncate text-lead font-medium">{m.label}</span>
          <span className="line-clamp-1 block text-small text-subtle">{m.blurb}</span>
        </span>
      </button>
    );
  };
  return (
    <BottomSheet open={open} onClose={onClose} title="More tools" testId="more-sheet">
      <div className="grid grid-cols-1 gap-2 min-[380px]:grid-cols-2">{everyday.map(item)}</div>
      {devItems.length > 0 && (
        <div className="flex flex-col gap-2">
          <div className="label">Developer tools</div>
          <div className="grid grid-cols-1 gap-2 min-[380px]:grid-cols-2">{devItems.map(item)}</div>
        </div>
      )}
      <div className="grid grid-cols-1 gap-2 min-[380px]:grid-cols-2">
        {item(moduleById('activity'))}
        {item(moduleById('settings'))}
      </div>
    </BottomSheet>
  );
}
