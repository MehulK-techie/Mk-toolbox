import { useEffect, useMemo, useRef, useState } from 'react';
import { Dialog } from 'radix-ui';
import { ClipboardList, Copy, FileText, FolderOpen, Moon, PanelLeft, RefreshCw, ScrollText, Search, type LucideIcon } from 'lucide-react';
import { COMMANDS, fuzzyScore, isDevModule, moduleById, screenInfo, useNav } from '../lib/nav';
import { useDevTools } from '../lib/devmode';
import { useRecent } from '../lib/recent';
import { useActivity } from '../lib/activity';
import { KIND_LABEL, useClipboardState } from '../lib/clipboard';
import { resolvedTheme, setThemePref } from '../lib/theme';
import { useUpdates } from '../lib/updates';
import { api, isTauri, revealPath } from '../lib/tauri';
import { errMsg } from '../lib/format';
import { recopy, timeAgo } from './Clipboard';
import { cx, useToast } from './ui';

interface Row {
  id: string;
  group: 'Tools' | 'Recent' | 'Actions' | 'Clipboard';
  label: string;
  meta?: string;
  mono?: boolean;
  icon: LucideIcon;
  score: number;
  run: () => unknown;
}

/** Ctrl/Cmd+K: jump to any tool, recent file or task, quick action or copied text. */
export function CommandPalette({ open, onClose, onOpenClipboard, onToggleSidebar }: { open: boolean; onClose: () => void; onOpenClipboard: () => void; onToggleSidebar: () => void }) {
  return (
    <Dialog.Root open={open} onOpenChange={(o) => !o && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="animate-fade-in fixed inset-0 z-[90] bg-black/55" />
        <Dialog.Content data-testid="palette" aria-describedby={undefined} className="animate-pop-in fixed inset-x-0 top-[max(12px,12vh)] z-[91] mx-auto flex max-h-[min(70vh,520px)] w-[600px] max-w-[calc(100vw-1.5rem)] flex-col overflow-hidden rounded-xl bg-raised shadow-pop">
          <Dialog.Title className="sr-only">Search tools, files and actions</Dialog.Title>
          <PaletteBody onClose={onClose} onOpenClipboard={onOpenClipboard} onToggleSidebar={onToggleSidebar} />
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function PaletteBody({ onClose, onOpenClipboard, onToggleSidebar }: { onClose: () => void; onOpenClipboard: () => void; onToggleSidebar: () => void }) {
  const nav = useNav();
  const toast = useToast();
  const dev = useDevTools();
  const { items } = useClipboardState();
  const recent = useRecent();
  const { history } = useActivity();
  const { check } = useUpdates();
  const [q, setQ] = useState('');
  const [hi, setHi] = useState(0);
  const list = useRef<HTMLDivElement>(null);

  const rows = useMemo<Row[]>(() => {
    const needle = q.trim();
    const tools: Row[] = COMMANDS.filter((c) => dev || !isDevModule(c.module))
      .map((c) => {
        const mod = moduleById(c.module);
        const score = Math.max(fuzzyScore(needle, c.label), fuzzyScore(needle, `${c.keywords ?? ''} ${mod.label}`) - 25);
        return { id: c.id, group: 'Tools' as const, label: c.label, meta: mod.label, icon: screenInfo(c.module, c.tool).icon, score, run: () => nav.go(c.module, c.tool, c.intent ?? {}) };
      })
      .filter((r) => r.score >= 0);
    // Saved files first, then tasks that left no file (failed or cancelled ones).
    const files: Row[] = [
      ...recent.map((r) => ({
        id: `f:${r.id}`,
        group: 'Recent' as const,
        label: r.title,
        meta: timeAgo(r.at),
        icon: r.path && isTauri ? FolderOpen : FileText,
        score: fuzzyScore(needle, r.title),
        run: () => (r.path && isTauri ? revealPath(r.path) : nav.go(r.module, r.tool)),
      })),
      ...history
        .filter((h) => h.status !== 'done')
        .map((h) => ({ id: `t:${h.id}`, group: 'Recent' as const, label: h.title, meta: h.status === 'error' ? 'Failed' : 'Cancelled', icon: screenInfo(h.module, h.tool).icon, score: fuzzyScore(needle, h.title), run: () => nav.go('activity') })),
    ].filter((r) => r.score >= 0);
    const action = (id: string, label: string, icon: LucideIcon, run: () => unknown, keywords = ''): Row => ({ id, group: 'Actions', label, icon, run, score: Math.max(fuzzyScore(needle, label), fuzzyScore(needle, keywords) - 25) });
    const actions = [
      action('a:theme', 'Switch theme', Moon, () => setThemePref(resolvedTheme() === 'dark' ? 'light' : 'dark'), 'dark light appearance'),
      action('a:clip', 'Open clipboard history', ClipboardList, onOpenClipboard, 'paste copied'),
      action('a:side', 'Toggle sidebar', PanelLeft, onToggleSidebar, 'collapse expand'),
      action('a:upd', 'Check for updates now', RefreshCw, () => check(true), 'version'),
      ...(isTauri ? [action('a:logs', 'Open logs folder', ScrollText, () => api.openLogs(), 'diagnostics errors')] : []),
    ].filter((r) => r.score >= 0);
    const clips: Row[] = items
      .filter((i) => (needle ? i.text?.toLowerCase().includes(needle.toLowerCase()) : true))
      .slice(0, needle ? 5 : 3)
      .map((i) => ({
        id: `c:${i.id}`,
        group: 'Clipboard',
        label: i.kind === 'image' ? `Image ${i.width}×${i.height}` : (i.text ?? '').replace(/\s+/g, ' ').slice(0, 90),
        meta: KIND_LABEL[i.kind],
        mono: true,
        icon: Copy,
        score: 20,
        run: () => recopy(i).then(() => toast.ok('Copied')),
      }));
    const best = (xs: Row[]) => Math.max(-1, ...xs.map((x) => x.score));
    const sorted = (xs: Row[], n: number) => (needle ? [...xs].sort((a, b) => b.score - a.score) : xs).slice(0, n);
    const groups = [sorted(tools, needle ? 24 : 7), sorted(files, needle ? 8 : 4), sorted(actions, 5), clips];
    // While searching, the group with the best match leads.
    return (needle ? groups.sort((a, b) => best(b) - best(a)) : groups).flat();
  }, [q, items, dev, recent, history, nav, onOpenClipboard, onToggleSidebar, check, toast]);

  useEffect(() => setHi(0), [q]);
  useEffect(() => {
    list.current?.querySelector<HTMLElement>(`[data-i="${hi}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [hi]);

  const run = (r: Row | undefined) => {
    if (!r) return;
    onClose();
    void Promise.resolve(r.run()).catch((e: unknown) => toast.error(errMsg(e)));
  };
  const move = (d: number) => setHi((h) => (rows.length ? (h + d + rows.length) % rows.length : 0));

  return (
    <>
      <div className="flex shrink-0 items-center gap-3 border-b border-line px-4">
        <Search className="size-4 shrink-0 text-subtle" aria-hidden />
        <input
          autoFocus
          role="combobox"
          aria-expanded
          aria-controls="palette-list"
          aria-activedescendant={rows[hi] ? `palette-${hi}` : undefined}
          aria-label="Search tools, files and actions"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search tools, recent files, actions"
          className="h-12 min-w-0 flex-1 bg-transparent text-lead text-fg outline-none placeholder:text-subtle max-md:text-title"
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') move(1);
            else if (e.key === 'ArrowUp') move(-1);
            else if (e.key === 'Home') setHi(0);
            else if (e.key === 'End') setHi(Math.max(0, rows.length - 1));
            else if (e.key === 'Enter') run(rows[hi]);
            else return;
            e.preventDefault();
          }}
        />
        <span className="kbd">Esc</span>
      </div>
      <div ref={list} id="palette-list" role="listbox" aria-label="Results" className="min-h-0 flex-1 overflow-y-auto p-1.5">
        {rows.length === 0 && (
          <div className="px-3 py-10 text-center text-body text-subtle">
            Nothing matches "{q}". Try what you want to do, such as "shrink" or "sign".
          </div>
        )}
        {rows.map((r, i) => {
          const Icon = r.icon;
          return (
            <div key={r.id} role="presentation">
              {rows[i - 1]?.group !== r.group && <div className="px-2.5 pt-2 pb-1 text-caption font-medium text-subtle">{r.group}</div>}
              <div
                id={`palette-${i}`}
                data-i={i}
                role="option"
                aria-selected={i === hi}
                onMouseMove={() => setHi(i)}
                onClick={() => run(r)}
                className={cx('flex h-9 items-center gap-3 rounded-md px-2.5 max-md:h-12', i === hi && 'bg-ink/[0.08]')}
              >
                <Icon className={cx('size-4 shrink-0', i === hi ? 'text-accent' : 'text-subtle')} strokeWidth={1.75} aria-hidden />
                <span className={cx('min-w-0 flex-1 truncate', r.mono ? 'font-mono text-small' : 'text-body')}>{r.label}</span>
                {r.meta && <span className="shrink-0 text-small text-subtle">{r.meta}</span>}
              </div>
            </div>
          );
        })}
      </div>
      <div className="hidden shrink-0 items-center gap-4 border-t border-line px-4 py-2 text-caption text-subtle md:flex">
        <span>
          <span className="kbd">↑</span> <span className="kbd">↓</span> move
        </span>
        <span>
          <span className="kbd">Enter</span> open
        </span>
        <span>
          <span className="kbd">Esc</span> close
        </span>
      </div>
    </>
  );
}
