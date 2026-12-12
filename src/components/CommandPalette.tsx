import { useEffect, useMemo, useRef, useState } from 'react';
import { CornerDownLeft, Search } from 'lucide-react';
import { COMMANDS, fuzzyScore, MODULES, useNav, type PaletteCommand } from '../lib/nav';
import { cx } from './ui';
import { MOD } from '../lib/platform';

export function CommandPalette({ open, onClose }: { open: boolean; onClose: () => void }) {
  const nav = useNav();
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

  const results = useMemo(() => {
    const scored = COMMANDS.map((c) => {
      const mod = MODULES.find((m) => m.id === c.module)!;
      const s = Math.max(fuzzyScore(q, c.label), fuzzyScore(q, `${c.keywords ?? ''} ${mod.label}`) - 25);
      return { c, s };
    })
      .filter((r) => r.s >= 0)
      .sort((a, b) => b.s - a.s);
    return scored.map((r) => r.c).slice(0, 40);
  }, [q]);

  useEffect(() => setHi(0), [q]);
  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>(`[data-i="${hi}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [hi]);

  if (!open) return null;

  const run = (c: PaletteCommand | undefined) => {
    if (!c) return;
    nav.go(c.module, c.tool, c.intent);
    onClose();
  };

  return (
    <div className="animate-fade-in fixed inset-0 z-[90] flex items-start justify-center bg-black/55 pt-[14vh] backdrop-blur-[2px]" onMouseDown={onClose}>
      <div className="animate-spring-in w-[600px] max-w-[90vw] overflow-hidden rounded-2xl bg-panel shadow-pop" onMouseDown={(e) => e.stopPropagation()}>
        <div className="flex h-13 items-center gap-3 border-b border-line px-4">
          <Search className="size-4 text-subtle" />
          <input
            ref={inputRef}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search tools — try “merge”, “mp3”, “webp”, “jwt”…"
            className="h-12 flex-1 bg-transparent text-[14px] text-fg outline-none placeholder:text-subtle"
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                setHi((h) => Math.min(results.length - 1, h + 1));
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setHi((h) => Math.max(0, h - 1));
              } else if (e.key === 'Enter') {
                e.preventDefault();
                run(results[hi]);
              } else if (e.key === 'Escape') {
                e.preventDefault();
                onClose();
              }
            }}
          />
          <span className="kbd">Esc</span>
        </div>
        <div ref={listRef} className="max-h-[52vh] overflow-y-auto p-1.5">
          {results.length === 0 && <div className="px-3 py-8 text-center text-[12.5px] text-subtle">No matching tools</div>}
          {results.map((c, i) => {
            const mod = MODULES.find((m) => m.id === c.module)!;
            const Icon = mod.icon;
            return (
              <button
                key={c.id}
                data-i={i}
                type="button"
                onMouseMove={() => setHi(i)}
                onClick={() => run(c)}
                className={cx('flex h-10 w-full items-center gap-3 rounded-lg px-3 text-left', i === hi ? 'bg-white/[0.07]' : '')}
              >
                <Icon className={cx('size-4', i === hi ? 'text-accent' : 'text-subtle')} strokeWidth={1.8} />
                <span className="flex-1 truncate text-[13px] text-fg">{c.label}</span>
                <span className="text-[11.5px] text-subtle">{mod.label}</span>
                {i === hi && <CornerDownLeft className="size-3.5 text-subtle" />}
              </button>
            );
          })}
        </div>
        <div className="flex items-center gap-4 border-t border-line px-4 py-2 text-[11px] text-subtle">
          <span className="flex items-center gap-1.5">
            <span className="kbd">↑</span>
            <span className="kbd">↓</span> navigate
          </span>
          <span className="flex items-center gap-1.5">
            <span className="kbd">↵</span> open
          </span>
          <span className="ml-auto flex items-center gap-1.5">
            <span className="kbd">{MOD} 0–8</span> switch module
          </span>
        </div>
      </div>
    </div>
  );
}
