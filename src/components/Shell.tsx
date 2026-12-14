import { useEffect, type ReactNode } from 'react';
import { AlertTriangle, ArrowUpCircle, CheckCircle2, ChevronsLeft, ChevronsRight, ClipboardList, ClipboardPaste, LayoutGrid, Search, X } from 'lucide-react';
import { MODULES, moduleById, useNav, type ModuleGroup, type ModuleId } from '../lib/nav';
import { useClipboardState } from '../lib/clipboard';
import { useUpdates } from '../lib/updates';
import { kbdLabel, shortcut } from '../lib/platform';
import { cx, Spinner, useSlidingIndicator } from './ui';

export const SIDEBAR_EXPANDED = 224;
export const SIDEBAR_COLLAPSED = 64;

const GROUPS: { id: ModuleGroup; label: string }[] = [
  { id: 'home', label: '' },
  { id: 'core', label: 'Studios' },
  { id: 'dev', label: 'Developer' },
];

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
          <span className="text-[13.5px] font-semibold tracking-tight">
            MK <span className="brand-text">Toolbox</span>
          </span>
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
          <span className={cx(label, 'text-[12.5px]')}>Search tools…</span>
          <span className={cx('kbd mr-2 transition-opacity duration-150', collapsed ? 'opacity-0' : 'opacity-100')}>{kbdLabel('K')}</span>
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
  const { ref, box } = useSlidingIndicator('[data-active="true"]', nav.module);
  return (
    <nav ref={ref} className="no-scrollbar relative flex min-h-0 flex-1 flex-col gap-0.5 overflow-x-hidden overflow-y-auto px-3 py-1" aria-label="Tools">
      {box && (
        <span aria-hidden className="pointer-events-none absolute top-0 left-0 rounded-lg bg-ink/[0.07] transition-[transform,height,width] duration-300 ease-[var(--ease-out-expo)]" style={box}>
          <span className="brand-gradient absolute top-2 bottom-2 left-0 w-[2px] rounded-full" />
        </span>
      )}
      {GROUPS.map((g) => (
        <div key={g.id} className="flex flex-col gap-0.5">
          {g.label && (
            <div className="relative h-7 shrink-0">
              <span className={cx('label absolute bottom-1.5 left-2.5 whitespace-nowrap transition-opacity duration-150', collapsed ? 'opacity-0' : 'opacity-100')}>{g.label}</span>
              <span className={cx('absolute right-2.5 bottom-3 left-2.5 h-px bg-line transition-opacity duration-150', collapsed ? 'opacity-100' : 'opacity-0')} />
            </div>
          )}
          {MODULES.filter((m) => m.group === g.id).map((m) => {
            const active = nav.module === m.id;
            const Icon = m.icon;
            return (
              <button
                key={m.id}
                type="button"
                data-active={active}
                data-testid={`nav-${m.id}`}
                title={m.key ? `${m.label} (${shortcut(m.key)})` : m.label}
                onClick={() => nav.go(m.id)}
                className={cx('group relative flex h-9 w-full shrink-0 items-center rounded-lg text-[13px] transition-colors', active ? 'text-fg' : 'text-muted hover:bg-ink/[0.035] hover:text-fg')}
              >
                <span className="flex w-10 shrink-0 justify-center">
                  <Icon className={cx('size-4 transition-colors', active ? 'text-accent' : 'text-subtle group-hover:text-muted')} strokeWidth={1.8} />
                </span>
                <span className={labelClass}>{m.label}</span>
                {m.key && <span className={cx('kbd pointer-events-none mr-2 opacity-0 transition-opacity duration-150', !collapsed && 'group-hover:opacity-100')}>{kbdLabel(m.key)}</span>}
              </button>
            );
          })}
        </div>
      ))}
      <div className="flex flex-col gap-0.5 pt-2">
        {MODULES.filter((m) => m.group === 'system').map((m) => {
          const active = nav.module === m.id;
          const Icon = m.icon;
          return (
            <button
              key={m.id}
              type="button"
              data-active={active}
              data-testid={`nav-${m.id}`}
              title={m.key ? `${m.label} (${shortcut(m.key)})` : m.label}
              onClick={() => nav.go(m.id)}
              className={cx('group relative flex h-9 w-full shrink-0 items-center rounded-lg text-[13px] transition-colors', active ? 'text-fg' : 'text-muted hover:bg-ink/[0.035] hover:text-fg')}
            >
              <span className="flex w-10 shrink-0 justify-center">
                <Icon className={cx('size-4', active ? 'text-accent' : 'text-subtle group-hover:text-muted')} strokeWidth={1.8} />
              </span>
              <span className={labelClass}>{m.label}</span>
            </button>
          );
        })}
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

const BOTTOM: ModuleId[] = ['home', 'pdf', 'qr', 'image'];
const MORE: ModuleId[] = ['ocr', 'reel', 'dev', 'clipboard', 'media', 'whiteboard', 'api', 'settings'];

export function TopBar({ onOpenPalette, onOpenClipboard }: { onOpenPalette: () => void; onOpenClipboard: () => void }) {
  const nav = useNav();
  const m = moduleById(nav.module);
  return (
    <header data-testid="topbar" className="pt-safe shrink-0 border-b border-line bg-sunken">
      <div className="pl-safe pr-safe flex h-14 items-center gap-2 px-3">
        <button type="button" onClick={() => nav.go('home')} className="flex size-11 shrink-0 items-center justify-center rounded-xl" aria-label="Home">
          <img src="/logo.svg" alt="" className="size-7" draggable={false} />
        </button>
        <h1 className="min-w-0 flex-1 truncate text-[16px] font-semibold tracking-tight">{nav.module === 'home' ? <>MK <span className="brand-text">Toolbox</span></> : m.label}</h1>
        <UpdatePill compact />
        <button type="button" onClick={onOpenPalette} aria-label="Search tools" className="flex size-11 items-center justify-center rounded-xl text-muted active:bg-ink/[0.08]">
          <Search className="size-5" />
        </button>
        <button type="button" onClick={onOpenClipboard} aria-label="Clipboard history" className="flex size-11 items-center justify-center rounded-xl text-muted active:bg-ink/[0.08]">
          <ClipboardList className="size-5" />
        </button>
      </div>
    </header>
  );
}

export function BottomNav({ moreOpen, onMore }: { moreOpen: boolean; onMore: () => void }) {
  const nav = useNav();
  const inMore = MORE.includes(nav.module);
  const { ref, box } = useSlidingIndicator('[data-active="true"]', `${nav.module}|${moreOpen}`);
  return (
    <nav data-testid="bottomnav" className="pb-safe shrink-0 border-t border-line bg-sunken" aria-label="Main">
      <div ref={ref} className="pl-safe pr-safe relative grid h-16 grid-cols-5 px-1">
        {box && (
          <span aria-hidden className="pointer-events-none absolute top-0 left-0 flex justify-center transition-transform duration-300 ease-[var(--ease-shell)]" style={{ ...box, height: 3 }}>
            <span className="brand-gradient h-[3px] w-8 rounded-b-full" />
          </span>
        )}
        {BOTTOM.filter((id) => MODULES.some((m) => m.id === id)).map((id) => {
          const m = moduleById(id);
          const Icon = m.icon;
          const active = nav.module === id && !moreOpen;
          return (
            <button key={id} type="button" data-active={active} data-testid={`tab-${id}`} onClick={() => nav.go(id)} className="flex min-h-12 flex-col items-center justify-center gap-1 rounded-xl active:bg-ink/[0.06]">
              <Icon className={cx('size-5 transition-colors', active ? 'text-accent' : 'text-subtle')} strokeWidth={active ? 2.1 : 1.8} />
              <span className={cx('text-[11px] font-medium', active ? 'text-fg' : 'text-subtle')}>{m.short}</span>
            </button>
          );
        })}
        <button type="button" data-active={moreOpen || inMore} data-testid="tab-more" onClick={onMore} className="flex min-h-12 flex-col items-center justify-center gap-1 rounded-xl active:bg-ink/[0.06]">
          <LayoutGrid className={cx('size-5', moreOpen || inMore ? 'text-accent' : 'text-subtle')} strokeWidth={1.8} />
          <span className={cx('text-[11px] font-medium', moreOpen || inMore ? 'text-fg' : 'text-subtle')}>More</span>
        </button>
      </div>
    </nav>
  );
}

export function MoreSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const nav = useNav();
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);
  if (!open) return null;
  const items = MORE.filter((id) => MODULES.some((m) => m.id === id)).map(moduleById);
  return (
    <div className="animate-fade-in fixed inset-0 z-[70] bg-black/45" onPointerDown={onClose}>
      <div
        role="dialog"
        aria-label="More tools"
        data-testid="more-sheet"
        onPointerDown={(e) => e.stopPropagation()}
        className="animate-sheet-up pb-safe absolute inset-x-0 bottom-0 rounded-t-2xl border-t border-line bg-panel px-4 pt-2"
      >
        <span className="mx-auto mb-3 block h-1 w-10 rounded-full bg-ink/20" />
        <div className="mb-2 flex items-center">
          <h2 className="flex-1 text-[15px] font-semibold">More tools</h2>
          <button type="button" onClick={onClose} aria-label="Close" className="flex size-11 items-center justify-center rounded-xl text-muted">
            <X className="size-5" />
          </button>
        </div>
        <div className="grid grid-cols-2 gap-2 pb-4">
          {items.map((m) => {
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
                className={cx('flex min-h-[64px] items-center gap-3 rounded-xl border p-3 text-left active:scale-[0.98]', nav.module === m.id ? 'border-accent/40 bg-accent/10' : 'border-line bg-panel-2')}
              >
                <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-ink/[0.06]">
                  <Icon className="size-[18px] text-accent" strokeWidth={1.8} />
                </span>
                <span className="min-w-0">
                  <span className="block truncate text-[14px] font-medium">{m.label}</span>
                  <span className="line-clamp-1 block text-[11.5px] text-subtle">{m.blurb}</span>
                </span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
