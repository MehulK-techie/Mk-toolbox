import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ClipboardList, CornerDownLeft, Search } from 'lucide-react';
import { COMMANDS, fuzzyScore, isDevModule, moduleById, useNav, type PaletteCommand } from '../lib/nav';
import { useDevTools } from '../lib/devmode';
import { KIND_LABEL, useClipboardState, type ClipItem } from '../lib/clipboard';
import { MOD } from '../lib/platform';
import { recopy, timeAgo } from './Clipboard';
import { cx, useToast } from './ui';

type Row = { kind: 'cmd'; cmd: PaletteCommand; score: number } | { kind: 'clip'; item: ClipItem; score: number } | { kind: 'open-clip'; score: number };

/**
 * Ctrl/⌘+K: fuzzy jump to any tool, sub-action ("Compress PDF", "QR with
 * Logo", "Compress under 100KB", "Decode JWT") or clipboard item.
 */
export function CommandPalette({ open, onClose, onOpenClipboard }: { open: boolean; onClose: () => void; onOpenClipboard: () => void }) {
  const nav = useNav();
  const toast = useToast();
  const { items } = useClipboardState();
  const dev = useDevTools();
  const [q, setQ] = useState('');
  const [hi, setHi] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (open) {
      setQ('');
      setHi(0);
      requestAnimationFrame(() => inputRef.current?.focus());
    }
  }, [open]);

  const rows = useMemo<Row[]>(() => {
    const cmds: Row[] = COMMANDS.filter((c) => dev || !isDevModule(c.module)).map((c) => {
      const mod = moduleById(c.module);
      const score = Math.max(fuzzyScore(q, c.label), fuzzyScore(q, `${c.keywords ?? ''} ${mod.label}`) - 25);
      return { kind: 'cmd' as const, cmd: c, score };
    }).filter((r) => r.score >= 0);
    cmds.sort((a, b) => b.score - a.score);
    const needle = q.trim().toLowerCase();
    const clips: Row[] = (needle
      ? items.filter((i) => i.text?.toLowerCase().includes(needle) || (needle.length > 2 && 'clipboard'.startsWith(needle)))
      : items
    )
      .slice(0, needle ? 6 : 4)
      .map((item) => ({ kind: 'clip' as const, item, score: 0 }));
    const out = [...cmds.slice(0, needle ? 30 : 14), ...clips];
    if (!needle || 'clipboard history'.includes(needle)) out.push({ kind: 'open-clip', score: 0 });
    return out;
  }, [q, items, dev]);

  useEffect(() => setHi(0), [q]);
  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>(`[data-i="${hi}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [hi]);

  if (!open) return null;

  const run = (r: Row | undefined) => {
    if (!r) return;
    if (r.kind === 'cmd') nav.go(r.cmd.module, r.cmd.tool, r.cmd.intent);
    else if (r.kind === 'clip')
      void recopy(r.item)
        .then(() => toast.ok('Copied ✓'))
        .catch((e) => toast.error(String(e)));
    else onOpenClipboard();
    onClose();
  };

  let lastSection = '';
  return (
    <div className="animate-fade-in fixed inset-0 z-[90] flex items-start justify-center bg-black/55 px-3 pt-[max(12px,12vh)] backdrop-blur-[2px]" onMouseDown={onClose}>
      <div data-testid="palette" className="animate-spring-in w-[620px] max-w-full overflow-hidden rounded-2xl border border-line bg-panel shadow-pop" onMouseDown={(e) => e.stopPropagation()}>
        <div className="flex items-center gap-3 border-b border-line px-4">
          <Search className="size-4 shrink-0 text-subtle" />
          <input
            ref={inputRef}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search tools, actions or clipboard…"
            className="h-13 min-w-0 flex-1 bg-transparent text-[15px] text-fg outline-none placeholder:text-subtle"
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                setHi((h) => Math.min(rows.length - 1, h + 1));
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setHi((h) => Math.max(0, h - 1));
              } else if (e.key === 'Enter') {
                e.preventDefault();
                run(rows[hi]);
              } else if (e.key === 'Escape') {
                e.preventDefault();
                onClose();
              }
            }}
          />
          <button type="button" className="kbd touch-exempt" onClick={onClose}>
            Esc
          </button>
        </div>
        <div ref={listRef} className="max-h-[min(60vh,480px)] overflow-y-auto p-1.5">
          {rows.length === 0 && <div className="px-3 py-8 text-center text-[12.5px] text-subtle">No matching tools</div>}
          {rows.map((r, i) => {
            const section = r.kind === 'cmd' ? 'Tools & actions' : 'Clipboard';
            const header = section !== lastSection ? section : null;
            lastSection = section;
            let icon: ReactNode;
            let label: ReactNode;
            let meta: ReactNode;
            if (r.kind === 'cmd') {
              const mod = moduleById(r.cmd.module);
              const Icon = mod.icon;
              icon = <Icon className={cx('size-4 shrink-0', i === hi ? 'text-accent' : 'text-subtle')} strokeWidth={1.8} />;
              label = r.cmd.label;
              meta = mod.label;
            } else if (r.kind === 'clip') {
              icon = r.item.preview ? (
                <img src={r.item.preview} alt="" className="size-5 shrink-0 rounded object-cover" />
              ) : (
                <ClipboardList className={cx('size-4 shrink-0', i === hi ? 'text-accent' : 'text-subtle')} />
              );
              label = <span className="font-mono text-[12px]">{r.item.kind === 'image' ? `Image ${r.item.width}×${r.item.height}` : (r.item.text ?? '').replace(/\s+/g, ' ').slice(0, 90)}</span>;
              meta = `${KIND_LABEL[r.item.kind]} · ${timeAgo(r.item.at)}`;
            } else {
              icon = <ClipboardList className={cx('size-4 shrink-0', i === hi ? 'text-accent' : 'text-subtle')} />;
              label = 'Open clipboard history';
              meta = `${items.length} items`;
            }
            return (
              <div key={r.kind === 'cmd' ? r.cmd.id : r.kind === 'clip' ? r.item.id : 'open'}>
                {header && <div className="label px-3 pt-2.5 pb-1">{header}</div>}
                <button
                  data-i={i}
                  type="button"
                  onMouseMove={() => setHi(i)}
                  onClick={() => run(r)}
                  className={cx('flex min-h-10 w-full items-center gap-3 rounded-lg px-3 py-1.5 text-left', i === hi ? 'bg-ink/[0.07]' : '')}
                >
                  {icon}
                  <span className="min-w-0 flex-1 truncate text-[13px] text-fg">{label}</span>
                  <span className="hidden shrink-0 text-[11.5px] text-subtle sm:inline">{meta}</span>
                  {i === hi && <CornerDownLeft className="hidden size-3.5 shrink-0 text-subtle sm:block" />}
                </button>
              </div>
            );
          })}
        </div>
        <div className="hidden items-center gap-4 border-t border-line px-4 py-2 text-[11px] text-subtle sm:flex">
          <span className="flex items-center gap-1.5">
            <span className="kbd">↑</span>
            <span className="kbd">↓</span> navigate
          </span>
          <span className="flex items-center gap-1.5">
            <span className="kbd">↵</span> open · copy
          </span>
          <span className="ml-auto flex items-center gap-1.5">
            <span className="kbd">{MOD} 0–9</span> switch tool
          </span>
        </div>
      </div>
    </div>
  );
}
