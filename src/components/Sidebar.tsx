import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ArrowUpCircle, Check, ChevronsLeft, ChevronsRight, Copy, RefreshCw, Search, Send, Terminal } from 'lucide-react';
import { MODULES, useNav, type ModuleGroup } from '../lib/nav';
import { INSTALL, installOs, useSystem } from '../lib/system';
import { api, copyText, isTauri } from '../lib/tauri';
import { errMsg } from '../lib/format';
import { Badge, cx, IconButton, Spinner, useSlidingIndicator, useToast } from './ui';
import { kbdLabel, shortcut } from '../lib/platform';
import { checkForUpdate, installAndRestart, openReleasePage, type AvailableUpdate } from '../lib/updater';

export function Sidebar({ collapsed, onToggle, onOpenPalette }: { collapsed: boolean; onToggle: () => void; onOpenPalette: () => void }) {
  const nav = useNav();
  return (
    <aside
      className={cx(
        'relative flex h-full shrink-0 flex-col border-r border-line bg-[#0c0c0e] transition-[width] duration-200 ease-out',
        collapsed ? 'w-[56px]' : 'w-[216px]',
      )}
    >
      {/* Brand */}
      <button
        type="button"
        onClick={() => nav.go('home')}
        title={`Home (${shortcut('0')})`}
        className={cx('group flex h-12 items-center gap-2.5 px-3.5 text-left', collapsed && 'justify-center px-0')}
      >
        <img
          src="/logo.svg"
          alt=""
          className="size-7 transition-transform duration-500 ease-[var(--ease-spring)] group-hover:scale-110 group-hover:-rotate-6"
          draggable={false}
        />
        {!collapsed && (
          <div className="flex min-w-0 flex-1 items-baseline gap-1.5">
            <span className="text-[13px] font-semibold tracking-tight">
              MK <span className="brand-text">Toolbox</span>
            </span>
            <span className="font-mono text-[10px] text-subtle">v{__APP_VERSION__}</span>
          </div>
        )}
      </button>

      {/* Search */}
      <div className="px-2 pb-2">
        <button
          type="button"
          onClick={onOpenPalette}
          title={`Command palette (${shortcut('K')})`}
          className={cx(
            'flex h-8 w-full items-center gap-2 rounded-lg border border-line bg-panel text-muted transition-colors hover:border-line-strong hover:text-fg',
            collapsed ? 'justify-center' : 'px-2.5',
          )}
        >
          <Search className="size-3.5 shrink-0" />
          {!collapsed && (
            <>
              <span className="flex-1 text-left text-[12.5px]">Jump to…</span>
              <span className="kbd">{kbdLabel('K')}</span>
            </>
          )}
        </button>
      </div>

      {/* Modules */}
      <ModuleNav collapsed={collapsed} />

      {/* Utility bar */}
      <div className="flex flex-col gap-1 border-t border-line p-2">
        <DesktopOnly>
          <LocalSendButton collapsed={collapsed} />
          <BinaryStatusPill collapsed={collapsed} />
          {isTauri && <UpdateButton collapsed={collapsed} />}
        </DesktopOnly>
        <button
          type="button"
          onClick={onToggle}
          title={`${collapsed ? 'Expand' : 'Collapse'} sidebar (${shortcut('B')})`}
          className={cx('flex h-7 items-center gap-2 rounded-lg text-[12px] text-subtle hover:bg-white/[0.04] hover:text-muted', collapsed ? 'justify-center' : 'px-2.5')}
        >
          {collapsed ? <ChevronsRight className="size-3.5" /> : <ChevronsLeft className="size-3.5" />}
          {!collapsed && <span className="flex-1 text-left">Collapse</span>}
          {!collapsed && <span className="kbd">{kbdLabel('B')}</span>}
        </button>
      </div>
    </aside>
  );
}

/** LocalSend and sidecar status make no sense on Android. */
function DesktopOnly({ children }: { children: ReactNode }) {
  const { report } = useSystem();
  return report?.os === 'android' ? null : <>{children}</>;
}

const GROUPS: { id: ModuleGroup; label: string }[] = [
  { id: 'home', label: '' },
  { id: 'core', label: 'Tools' },
  { id: 'devdesign', label: 'Developer & Studio' },
];

function ModuleNav({ collapsed }: { collapsed: boolean }) {
  const nav = useNav();
  // One pill glides between items instead of each item drawing its own.
  const { ref, box } = useSlidingIndicator('[data-active="true"]', `${nav.module}|${collapsed}`);
  return (
    <nav ref={ref} className="relative flex flex-1 flex-col gap-0.5 overflow-y-auto px-2 py-1">
      {box && (
        <span aria-hidden className="pointer-events-none absolute top-0 left-0 rounded-lg bg-white/[0.07] transition-[transform,height,width] duration-300 ease-[var(--ease-out-expo)]" style={box}>
          <span className="brand-gradient absolute top-1.5 bottom-1.5 left-0 w-[2px] rounded-full" />
        </span>
      )}
      {GROUPS.map((g) => (
        <div key={g.id} className="flex flex-col gap-0.5">
          {g.label &&
            (collapsed ? <div className="mx-3 my-1.5 h-px bg-line" /> : <div className="label px-2 pt-3 pb-1.5">{g.label}</div>)}
          {MODULES.filter((m) => m.group === g.id).map((m) => {
            const active = nav.module === m.id;
            const Icon = m.icon;
            return (
              <button
                key={m.id}
                type="button"
                data-active={active}
                title={`${m.label} (${shortcut(m.key)})`}
                onClick={() => nav.go(m.id)}
                className={cx(
                  'group relative flex h-8 shrink-0 items-center gap-2.5 rounded-lg text-[13px] transition-colors',
                  collapsed ? 'justify-center' : 'px-2.5',
                  active ? 'text-fg' : 'text-muted hover:bg-white/[0.035] hover:text-fg',
                )}
              >
                <Icon
                  className={cx('size-4 shrink-0 transition-[color,transform] duration-300 ease-[var(--ease-spring)] group-active:scale-90', active ? 'text-accent' : 'text-subtle group-hover:text-muted')}
                  strokeWidth={1.8}
                />
                {!collapsed && (
                  <>
                    <span className="flex-1 truncate text-left">{m.label}</span>
                    {/* Overlays the label end on hover instead of reserving width, so names never truncate. */}
                    <span className="kbd pointer-events-none absolute right-2 opacity-0 shadow-[-10px_0_10px_#0c0c0e] transition-opacity duration-150 group-hover:opacity-100">{kbdLabel(m.key)}</span>
                  </>
                )}
              </button>
            );
          })}
        </div>
      ))}
    </nav>
  );
}

function LocalSendButton({ collapsed }: { collapsed: boolean }) {
  const toast = useToast();
  const { report } = useSystem();
  const [busy, setBusy] = useState(false);
  return (
    <button
      type="button"
      title="Launch LocalSend"
      disabled={busy}
      onClick={async () => {
        if (!isTauri) return toast.error('LocalSend can only be launched from the desktop app');
        setBusy(true);
        try {
          await api.launchLocalSend();
          toast.ok('LocalSend launched');
        } catch (e) {
          const os = installOs(report?.os);
          toast.error(
            <span>
              {errMsg(e).split('.')[0]}. Install with: <code className="font-mono text-[11.5px] text-accent">{INSTALL.localsend[os]}</code>
            </span>,
          );
        } finally {
          setBusy(false);
        }
      }}
      className={cx(
        'flex h-8 items-center gap-2.5 rounded-lg border border-line bg-panel text-[12.5px] text-fg transition-colors hover:border-line-strong hover:bg-panel-2',
        collapsed ? 'justify-center' : 'px-2.5',
      )}
    >
      {busy ? <Spinner className="size-3.5" /> : <Send className="size-3.5 text-accent" />}
      {!collapsed && <span className="flex-1 text-left">Launch LocalSend</span>}
      {!collapsed && report && <span className={cx('size-1.5 rounded-full', report.localsend ? 'bg-ok' : 'bg-white/20')} title={report.localsend ? 'Detected' : 'Not detected'} />}
    </button>
  );
}

function BinaryStatusPill({ collapsed }: { collapsed: boolean }) {
  const { report, loading, refresh } = useSystem();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const missing = report?.binaries.filter((b) => !b.found).length ?? 0;
  const tone = !report ? 'bg-white/30' : missing === 0 ? 'bg-ok' : missing === 3 ? 'bg-err' : 'bg-warn';

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const os = installOs(report?.os);

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        title="System binaries"
        className={cx('flex h-8 w-full items-center gap-2.5 rounded-lg text-[12.5px] text-muted hover:bg-white/[0.04] hover:text-fg', collapsed ? 'justify-center' : 'px-2.5')}
      >
        <span className="relative flex size-3.5 items-center justify-center">
          <Terminal className="size-3.5" />
          <span className={cx('absolute -top-0.5 -right-0.5 size-1.5 rounded-full ring-2 ring-[#0c0c0e]', tone)} />
        </span>
        {!collapsed && (
          <>
            <span className="flex-1 text-left">Binaries</span>
            <span className="flex items-center gap-1">
              {report?.binaries.map((b) => (
                <span key={b.name} title={`${b.name}: ${b.found ? 'found' : 'missing'}`} className={cx('size-1.5 rounded-full', b.found ? 'bg-ok' : 'bg-err/80')} />
              ))}
            </span>
          </>
        )}
      </button>

      {open && (
        <div className="animate-pop-in absolute bottom-0 left-full z-50 ml-2 w-[440px] rounded-xl bg-panel-2 shadow-pop">
          <div className="flex items-center justify-between border-b border-line px-4 py-3">
            <div>
              <div className="text-[13px] font-medium">System binaries</div>
              <div className="text-[11.5px] text-subtle">Bundled sidecars first, then PATH · {os === 'windows' ? 'Windows' : os === 'macos' ? 'macOS' : 'Linux / Fedora'}</div>
            </div>
            <IconButton label="Re-detect" onClick={() => void refresh()}>
              <RefreshCw className={cx('size-3.5', loading && 'animate-spin')} />
            </IconButton>
          </div>
          <div className="flex flex-col divide-y divide-line">
            {report?.binaries.map((b) => (
              <div key={b.name} className="flex flex-col gap-2 px-4 py-3">
                <div className="flex items-center gap-2">
                  <span className={cx('size-2 rounded-full', b.found ? 'bg-ok' : 'bg-err')} />
                  <span className="font-mono text-[12.5px] text-fg">{b.name}</span>
                  {b.source === 'bundled' && <Badge tone="accent">bundled</Badge>}
                  {b.found ? (
                    <Badge tone="ok" className="ml-auto max-w-[260px] truncate">
                      {b.version?.replace(/^(ffmpeg version|tesseract)\s*/i, '').split(' ')[0] || 'found'}
                    </Badge>
                  ) : (
                    <Badge tone="err" className="ml-auto">
                      missing
                    </Badge>
                  )}
                </div>
                {b.found && b.source && (
                  <div className="text-[11px] text-subtle">
                    {b.source === 'bundled' ? 'Bundled with MK Toolbox — nothing to install.' : 'Using the copy installed on this system.'}
                  </div>
                )}
                {b.found && b.path && <div className="selectable truncate font-mono text-[11px] text-subtle" title={b.path}>{b.path}</div>}
                {!b.found && (
                  <>
                    <InstallCmd cmd={INSTALL[b.name][os]} primary />
                    {os !== 'macos' && <InstallCmd cmd={INSTALL[b.name][os === 'windows' ? 'fedora' : 'windows']} />}
                    {INSTALL[b.name].note && <div className="text-[11px] text-subtle">{INSTALL[b.name].note}</div>}
                  </>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

type UpdateState =
  | { kind: 'idle' }
  | { kind: 'checking'; manual: boolean }
  | { kind: 'latest' }
  | { kind: 'available'; update: AvailableUpdate }
  | { kind: 'installing'; update: AvailableUpdate; progress: number | null };

const FIRST_CHECK_MS = 8000;
const RECHECK_MS = 6 * 60 * 60 * 1000;

/** "Check for Updates" row that turns into an "Update Available" banner. */
function UpdateButton({ collapsed }: { collapsed: boolean }) {
  const toast = useToast();
  const [state, setState] = useState<UpdateState>({ kind: 'idle' });
  const stateRef = useRef(state);
  stateRef.current = state;

  const runCheck = async (manual: boolean) => {
    const cur = stateRef.current.kind;
    if (cur === 'checking' || cur === 'installing' || (!manual && cur === 'available')) return;
    setState({ kind: 'checking', manual });
    try {
      const update = await checkForUpdate();
      if (update) {
        setState({ kind: 'available', update });
      } else {
        setState({ kind: manual ? 'latest' : 'idle' });
        if (manual) setTimeout(() => setState((s) => (s.kind === 'latest' ? { kind: 'idle' } : s)), 4000);
      }
    } catch (e) {
      setState({ kind: 'idle' });
      // Background checks stay silent (offline, no release yet, …).
      if (manual) toast.info(`Couldn't check for updates: ${errMsg(e)}`, { label: 'Open releases', run: () => void openReleasePage() });
    }
  };

  useEffect(() => {
    // Deferred so the check never competes with startup.
    const first = window.setTimeout(() => void runCheck(false), FIRST_CHECK_MS);
    const every = window.setInterval(() => void runCheck(false), RECHECK_MS);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(every);
    };
  }, []);

  const apply = async (update: AvailableUpdate) => {
    if (!update.signed) {
      // Unsigned releases can't be verified in-app: hand off to GitHub.
      await openReleasePage(update.version);
      return;
    }
    setState({ kind: 'installing', update, progress: null });
    try {
      await installAndRestart(update, (progress) => setState({ kind: 'installing', update, progress }));
    } catch (e) {
      setState({ kind: 'available', update });
      toast.error(`Update failed: ${errMsg(e)}. Opening the release page instead.`);
      void openReleasePage(update.version);
    }
  };

  if (state.kind === 'available' || state.kind === 'installing') {
    const { update } = state;
    const installing = state.kind === 'installing';
    const pct = installing && state.progress !== null ? Math.round(state.progress * 100) : null;
    const action = update.signed ? 'Restart to Apply' : 'Download from GitHub';
    return (
      <button
        type="button"
        disabled={installing}
        onClick={() => void apply(update)}
        title={`Update Available (v${update.version}) — ${action}`}
        className={cx(
          'relative flex min-h-8 items-center gap-2.5 overflow-hidden rounded-lg border border-accent/25 bg-accent/[0.08] text-[12.5px] text-fg transition-colors hover:border-accent/45 hover:bg-accent/[0.12] disabled:cursor-default',
          collapsed ? 'h-8 justify-center' : 'px-2.5 py-1.5',
        )}
      >
        {installing ? <Spinner className="size-3.5 shrink-0" /> : <ArrowUpCircle className="size-3.5 shrink-0 text-accent" />}
        {!collapsed && (
          <span className="flex min-w-0 flex-1 flex-col text-left leading-tight">
            <span className="truncate">Update Available (v{update.version})</span>
            <span className="truncate text-[11px] text-accent">{installing ? (pct === null ? 'Downloading…' : `Downloading ${pct}%`) : action}</span>
          </span>
        )}
        {collapsed && !installing && <span className="absolute top-1.5 right-2.5 size-1.5 rounded-full bg-accent" />}
        {installing && pct !== null && (
          <span aria-hidden className="absolute bottom-0 left-0 h-[2px] bg-accent transition-[width] duration-200" style={{ width: `${pct}%` }} />
        )}
      </button>
    );
  }

  const checking = state.kind === 'checking';
  return (
    <button
      type="button"
      disabled={checking}
      onClick={() => void runCheck(true)}
      title={`Check for Updates (current v${__APP_VERSION__})`}
      className={cx('flex h-8 items-center gap-2.5 rounded-lg text-[12.5px] text-muted hover:bg-white/[0.04] hover:text-fg disabled:cursor-default', collapsed ? 'justify-center' : 'px-2.5')}
    >
      {state.kind === 'latest' ? <Check className="size-3.5 shrink-0 text-ok" /> : <RefreshCw className={cx('size-3.5 shrink-0', checking && 'animate-spin')} />}
      {!collapsed && (
        <span className="flex-1 text-left">{checking && state.manual ? 'Checking…' : state.kind === 'latest' ? 'Up to date' : 'Check for Updates'}</span>
      )}
    </button>
  );
}

function InstallCmd({ cmd, primary }: { cmd: string; primary?: boolean }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      onClick={async () => {
        await copyText(cmd);
        setDone(true);
        setTimeout(() => setDone(false), 1300);
      }}
      title="Click to copy"
      className={cx(
        'group flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-left font-mono text-[11px] transition-colors',
        primary ? 'border-line-strong bg-bg text-fg hover:border-accent/50' : 'border-line bg-transparent text-subtle hover:text-muted',
      )}
    >
      <span className="text-subtle">$</span>
      <span className="min-w-0 flex-1 truncate">{cmd}</span>
      {done ? <Check className="size-3.5 shrink-0 text-ok" /> : <Copy className="size-3.5 shrink-0 opacity-50 group-hover:opacity-100" />}
    </button>
  );
}
