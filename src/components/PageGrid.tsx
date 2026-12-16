// Touch-first sortable grid for page thumbnails (Images → PDF, Organize & Merge).
//
// - Mouse: drag after a 4px move. Touch: press and hold 180ms on a card (so a
//   normal vertical swipe still scrolls), or drag the ⠿ handle right away.
// - The page auto-scrolls while a card is held near the top or bottom edge.
// - Every card keeps visible controls: handle, ◀ / ▶ nudge, rotate, delete,
//   and a #n badge that opens "Move to position…".
// - "Tap in Order" mode: tap cards 1 → 2 → 3… to set the exact order.
import { useCallback, useEffect, useRef, useState, type MouseEvent as ReactMouseEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { ChevronLeft, ChevronRight, GripVertical, ListOrdered, RotateCw, Trash2, Undo2, X } from 'lucide-react';
import { Button, cx } from './ui';
import { useBackHandler } from '../lib/back';

export const LONG_PRESS_MS = 180;
const MOVE_SLOP = 8;
const EDGE = 72;

interface Props<T> {
  items: T[];
  getKey: (t: T) => string;
  renderThumb: (t: T, i: number) => ReactNode;
  caption?: (t: T, i: number) => ReactNode;
  selected: Set<string>;
  onTap: (i: number, key: string, e: ReactMouseEvent) => void;
  /** Move `key` so that it lands before the item now at index `before` (0..n). */
  onMove: (key: string, before: number) => void;
  onRotate: (key: string) => void;
  onDelete: (key: string) => void;
  /** Tap in Order result: the full new order of keys. */
  onOrder: (keys: string[]) => void;
  /** Singular noun for labels: "page" or "image". */
  noun?: string;
  minCol: number;
  /** Extra classes for the frame (e.g. a checkerboard behind transparent images). */
  frameClass?: string;
}

interface DragState {
  key: string;
  from: number;
  el: HTMLElement;
  startX: number;
  startY: number;
  x: number;
  y: number;
  scroller: HTMLElement | null;
  startScroll: number;
}

function scrollParent(el: HTMLElement | null): HTMLElement | null {
  for (let p = el?.parentElement ?? null; p; p = p.parentElement) {
    const oy = getComputedStyle(p).overflowY;
    if ((oy === 'auto' || oy === 'scroll') && p.scrollHeight > p.clientHeight) return p;
  }
  return null;
}

export function PageGrid<T>({ items, getKey, renderThumb, caption, selected, onTap, onMove, onRotate, onDelete, onOrder, noun = 'page', minCol, frameClass }: Props<T>) {
  const cards = useRef(new Map<string, HTMLElement>());
  const drag = useRef<DragState | null>(null);
  const pending = useRef<{ timer: number; key: string; x: number; y: number; el: HTMLElement } | null>(null);
  const suppressClick = useRef(false);
  const raf = useRef(0);
  const [dragKey, setDragKey] = useState<string | null>(null);
  const [at, setAt] = useState<number | null>(null);
  const atRef = useRef<number | null>(null);
  const [tapOrder, setTapOrder] = useState<string[] | null>(null);
  const [moving, setMoving] = useState<string | null>(null);
  const keys = items.map(getKey);
  const keysRef = useRef(keys);
  keysRef.current = keys;

  // ---------------------------------------------------------------- drag

  const hitTest = useCallback((x: number, y: number): number | null => {
    const d = drag.current;
    let best: { i: number; dist: number; r: DOMRect } | null = null;
    keysRef.current.forEach((k, i) => {
      if (k === d?.key) return;
      const el = cards.current.get(k);
      if (!el) return;
      const r = el.getBoundingClientRect();
      const cx_ = r.left + r.width / 2;
      const cy = r.top + r.height / 2;
      const inside = x >= r.left - 8 && x <= r.right + 8 && y >= r.top - 8 && y <= r.bottom + 8;
      const dist = inside ? -1 : Math.hypot(x - cx_, y - cy);
      if (!best || dist < best.dist) best = { i, dist, r };
    });
    if (!best) return null;
    const { i, r } = best as { i: number; dist: number; r: DOMRect };
    return x < r.left + r.width / 2 ? i : i + 1;
  }, []);

  const paint = useCallback(() => {
    const d = drag.current;
    if (!d) return;
    const scrolled = d.scroller ? d.scroller.scrollTop - d.startScroll : 0;
    d.el.style.transform = `translate(${d.x - d.startX}px, ${d.y - d.startY + scrolled}px) scale(1.04)`;
    const next = hitTest(d.x, d.y);
    if (next !== atRef.current) {
      atRef.current = next;
      setAt(next);
    }
  }, [hitTest]);

  const tick = useCallback(() => {
    const d = drag.current;
    if (!d) return;
    const s = d.scroller;
    if (s) {
      const r = s.getBoundingClientRect();
      const top = Math.max(r.top, 0);
      const bottom = Math.min(r.bottom, window.innerHeight);
      let v = 0;
      if (d.y < top + EDGE) v = -Math.ceil(((top + EDGE - d.y) / EDGE) * 16);
      else if (d.y > bottom - EDGE) v = Math.ceil(((d.y - (bottom - EDGE)) / EDGE) * 16);
      if (v) s.scrollTop += v;
    }
    paint();
    raf.current = requestAnimationFrame(tick);
  }, [paint]);

  const begin = useCallback(
    (key: string, el: HTMLElement, x: number, y: number) => {
      const scroller = scrollParent(el);
      drag.current = { key, from: keysRef.current.indexOf(key), el, startX: x, startY: y, x, y, scroller, startScroll: scroller?.scrollTop ?? 0 };
      el.style.zIndex = '30';
      el.style.transition = 'none';
      el.style.pointerEvents = 'none';
      setDragKey(key);
      navigator.vibrate?.(8);
      cancelAnimationFrame(raf.current);
      raf.current = requestAnimationFrame(tick);
    },
    [tick],
  );

  const finish = useCallback(
    (commit: boolean) => {
      const d = drag.current;
      cancelAnimationFrame(raf.current);
      if (!d) return;
      drag.current = null;
      d.el.style.transform = '';
      d.el.style.zIndex = '';
      d.el.style.transition = '';
      d.el.style.pointerEvents = '';
      const target = atRef.current;
      atRef.current = null;
      setAt(null);
      setDragKey(null);
      suppressClick.current = true;
      setTimeout(() => (suppressClick.current = false), 50);
      if (commit && target != null && target !== d.from && target !== d.from + 1) onMove(d.key, target);
    },
    [onMove],
  );

  const cancelPending = () => {
    if (pending.current) clearTimeout(pending.current.timer);
    pending.current = null;
  };

  // Window listeners live for the whole component; they only act while a
  // press is pending or a drag is active.
  useEffect(() => {
    const onTouchMove = (e: TouchEvent) => {
      const t = e.touches[0];
      if (!t) return;
      if (drag.current) {
        e.preventDefault(); // the finger moves the card, not the page
        drag.current.x = t.clientX;
        drag.current.y = t.clientY;
        return;
      }
      const p = pending.current;
      if (p && Math.hypot(t.clientX - p.x, t.clientY - p.y) > MOVE_SLOP) cancelPending(); // it's a scroll
    };
    const onTouchEnd = () => {
      cancelPending();
      if (drag.current) finish(true);
    };
    const onPointerMove = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse') return;
      const d = drag.current;
      if (d) {
        d.x = e.clientX;
        d.y = e.clientY;
        return;
      }
      const p = pending.current;
      if (p && Math.hypot(e.clientX - p.x, e.clientY - p.y) > 4) {
        cancelPending();
        begin(p.key, p.el, p.x, p.y);
        if (drag.current) {
          (drag.current as DragState).x = e.clientX;
          (drag.current as DragState).y = e.clientY;
        }
      }
    };
    const onPointerUp = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse') return;
      cancelPending();
      if (drag.current) finish(true);
    };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && drag.current && finish(false);
    window.addEventListener('touchmove', onTouchMove, { passive: false });
    window.addEventListener('touchend', onTouchEnd);
    window.addEventListener('touchcancel', onTouchEnd);
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('touchmove', onTouchMove);
      window.removeEventListener('touchend', onTouchEnd);
      window.removeEventListener('touchcancel', onTouchEnd);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('keydown', onKey);
      cancelAnimationFrame(raf.current);
    };
  }, [begin, finish]);

  const onTouchStart = (key: string) => (e: React.TouchEvent<HTMLElement>) => {
    if (tapOrder || e.touches.length > 1) return;
    const target = e.target as HTMLElement;
    const el = cards.current.get(key);
    if (!el) return;
    const t = e.touches[0];
    if (target.closest('[data-drag-handle]')) {
      begin(key, el, t.clientX, t.clientY);
      return;
    }
    if (target.closest('button, input')) return;
    cancelPending();
    pending.current = {
      key,
      el,
      x: t.clientX,
      y: t.clientY,
      timer: window.setTimeout(() => {
        const p = pending.current;
        pending.current = null;
        if (p) begin(p.key, p.el, p.x, p.y);
      }, LONG_PRESS_MS),
    };
  };

  const onPointerDown = (key: string) => (e: React.PointerEvent<HTMLElement>) => {
    if (e.pointerType !== 'mouse' || e.button !== 0 || tapOrder) return;
    const target = e.target as HTMLElement;
    if (target.closest('button:not([data-drag-handle]), input')) return;
    const el = cards.current.get(key);
    if (!el) return;
    e.preventDefault(); // no text selection / native image drag
    pending.current = { key, el, x: e.clientX, y: e.clientY, timer: 0 };
  };

  // --------------------------------------------------------- tap in order

  const tapCard = (i: number, key: string, e: ReactMouseEvent) => {
    if (suppressClick.current) return;
    if (!tapOrder) return onTap(i, key, e);
    const next = tapOrder.includes(key) ? tapOrder.filter((k) => k !== key) : [...tapOrder, key];
    if (next.length === keys.length) {
      onOrder(next);
      setTapOrder(null);
    } else setTapOrder(next);
  };
  const applyTapOrder = () => {
    if (tapOrder?.length) onOrder([...tapOrder, ...keys.filter((k) => !tapOrder.includes(k))]);
    setTapOrder(null);
  };
  useBackHandler(!!tapOrder, () => setTapOrder(null));

  const nudge = (key: string, by: -1 | 1) => {
    const i = keys.indexOf(key);
    const j = i + by;
    if (j < 0 || j >= keys.length) return;
    onMove(key, by < 0 ? j : j + 1);
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="flex min-h-9 flex-wrap items-center gap-2">
        {tapOrder ? (
          <div data-testid="tap-order-bar" className="animate-reveal flex w-full flex-wrap items-center gap-2 rounded-xl border border-accent/40 bg-accent/[0.06] px-3 py-2">
            <ListOrdered className="size-4 shrink-0 text-accent" />
            <span className="min-w-0 flex-1 text-[12.5px]">
              Tap {noun}s in the order you want. <span className="font-mono text-fg">{tapOrder.length}</span>
              <span className="text-subtle"> of {keys.length}</span>
            </span>
            <Button size="sm" variant="ghost" icon={<Undo2 className="size-3.5" />} disabled={!tapOrder.length} onClick={() => setTapOrder(tapOrder.slice(0, -1))}>
              Undo
            </Button>
            <Button size="sm" variant="ghost" icon={<X className="size-3.5" />} onClick={() => setTapOrder(null)}>
              Cancel
            </Button>
            <Button size="sm" variant="primary" data-testid="tap-order-done" disabled={!tapOrder.length} onClick={applyTapOrder}>
              Done
            </Button>
          </div>
        ) : (
          <>
            <span className="min-w-0 flex-1 text-[12px] text-subtle">
              <span className="hidden md:inline">Drag to reorder, or use the arrows.</span>
              <span className="md:hidden">
                Hold {/^[aeiou]/.test(noun) ? 'an' : 'a'} {noun}, or drag its ⠿ handle, to move it.
              </span>
            </span>
            <Button size="sm" variant="secondary" data-testid="tap-order" icon={<ListOrdered className="size-3.5" />} disabled={keys.length < 2} onClick={() => setTapOrder([])}>
              Tap in Order
            </Button>
          </>
        )}
      </div>

      <div className="grid gap-3 md:gap-4" data-testid="page-grid" style={{ gridTemplateColumns: `repeat(auto-fill, minmax(${minCol}px, 1fr))` }}>
        {items.map((item, i) => {
          const key = keys[i];
          const isSel = selected.has(key);
          const order = tapOrder ? tapOrder.indexOf(key) : -1;
          return (
            <div
              key={key}
              ref={(el) => {
                if (el) cards.current.set(key, el);
                else cards.current.delete(key);
              }}
              data-testid="page-card"
              data-key={key}
              data-selected={isSel || undefined}
              onTouchStart={onTouchStart(key)}
              onPointerDown={onPointerDown(key)}
              onClick={(e) => tapCard(i, key, e)}
              onContextMenu={(e) => e.preventDefault()}
              className={cx('group relative flex flex-col gap-1.5 [-webkit-touch-callout:none]', dragKey === key && 'cursor-grabbing opacity-90 shadow-pop', dragKey && dragKey !== key && 'transition-transform duration-150')}
            >
              {at === i && dragKey && <span className="absolute top-0 -left-2 z-10 h-[calc(100%-44px)] w-[3px] rounded-full bg-accent" />}
              {at === i + 1 && dragKey && i === items.length - 1 && <span className="absolute top-0 -right-2 z-10 h-[calc(100%-44px)] w-[3px] rounded-full bg-accent" />}
              <div
                className={cx(
                  'relative flex aspect-[3/4] items-center justify-center overflow-hidden rounded-lg border bg-ink/[0.03] p-1.5 transition-[border-color,box-shadow] duration-150',
                  isSel ? 'border-accent ring-2 ring-accent/30' : order >= 0 ? 'border-accent' : 'border-line group-hover:border-line-strong',
                  frameClass,
                )}
              >
                {renderThumb(item, i)}
                <button
                  type="button"
                  data-testid="page-badge"
                  onClick={(e) => {
                    e.stopPropagation();
                    if (!tapOrder) setMoving(key);
                  }}
                  title="Move to position…"
                  className="touch-exempt absolute top-1.5 left-1.5 flex h-7 min-w-7 items-center justify-center rounded-md bg-black/75 px-1.5 font-mono text-[11.5px] text-white"
                >
                  #{i + 1}
                </button>
                <button
                  type="button"
                  data-drag-handle
                  aria-label={`Drag ${noun} ${i + 1}`}
                  title="Drag to reorder"
                  onClick={(e) => e.stopPropagation()}
                  className="touch-exempt absolute top-1.5 right-1.5 flex size-8 cursor-grab touch-none items-center justify-center rounded-md bg-black/60 text-white/90"
                >
                  <GripVertical className="size-4" />
                </button>
                {order >= 0 && (
                  <span className="animate-pop-in absolute inset-0 flex items-center justify-center bg-accent/25">
                    <span className="flex size-11 items-center justify-center rounded-full bg-accent font-mono text-[17px] font-semibold text-white shadow-pop">{order + 1}</span>
                  </span>
                )}
              </div>
              <div className="grid grid-cols-4 gap-1" data-testid="page-controls">
                <CardBtn label={`Move ${noun} earlier`} disabled={i === 0 || !!tapOrder} onClick={() => nudge(key, -1)}>
                  <ChevronLeft className="size-4" />
                </CardBtn>
                <CardBtn label={`Move ${noun} later`} disabled={i === items.length - 1 || !!tapOrder} onClick={() => nudge(key, 1)}>
                  <ChevronRight className="size-4" />
                </CardBtn>
                <CardBtn label={`Rotate ${noun}`} disabled={!!tapOrder} onClick={() => onRotate(key)}>
                  <RotateCw className="size-3.5" />
                </CardBtn>
                <CardBtn label={`Delete ${noun}`} danger disabled={!!tapOrder} onClick={() => onDelete(key)}>
                  <Trash2 className="size-3.5" />
                </CardBtn>
              </div>
              {caption && <div className="flex min-w-0 items-center gap-1.5 px-0.5 text-[11px]">{caption(item, i)}</div>}
            </div>
          );
        })}
      </div>

      {moving && keys.includes(moving) && (
        <MoveDialog
          noun={noun}
          current={keys.indexOf(moving) + 1}
          count={keys.length}
          onClose={() => setMoving(null)}
          onMove={(pos) => {
            const from = keys.indexOf(moving);
            const to = Math.max(0, Math.min(keys.length - 1, pos - 1));
            if (to !== from) onMove(moving, to > from ? to + 1 : to);
            setMoving(null);
          }}
        />
      )}
    </div>
  );
}

function CardBtn({ label, onClick, children, disabled, danger }: { label: string; onClick: () => void; children: ReactNode; disabled?: boolean; danger?: boolean }) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      disabled={disabled}
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
      className={cx(
        'touch-exempt flex h-9 items-center justify-center rounded-md border border-line bg-panel text-muted transition-colors active:scale-95 disabled:opacity-35 md:h-7',
        danger ? 'hover:border-err/40 hover:text-err' : 'hover:border-line-strong hover:text-fg',
      )}
    >
      {children}
    </button>
  );
}

/** "Move to position…": jump page 28 straight to page 2 in two taps. */
function MoveDialog({ noun, current, count, onClose, onMove }: { noun: string; current: number; count: number; onClose: () => void; onMove: (pos: number) => void }) {
  const [value, setValue] = useState('');
  useBackHandler(true, onClose);
  const pos = Number(value);
  const valid = value !== '' && Number.isInteger(pos) && pos >= 1 && pos <= count;
  return createPortal(
    <div className="animate-fade-in fixed inset-0 z-[80] flex items-end justify-center bg-black/45 p-3 sm:items-center" onPointerDown={onClose}>
      <form
        role="dialog"
        aria-label="Move to position"
        data-testid="move-dialog"
        onPointerDown={(e) => e.stopPropagation()}
        onSubmit={(e) => {
          e.preventDefault();
          if (valid) onMove(pos);
        }}
        className="animate-sheet-up pb-safe flex w-full max-w-sm flex-col gap-3 rounded-2xl border border-line bg-panel p-4 shadow-pop sm:animate-pop-in"
      >
        <div className="text-[15px] font-semibold">
          Move {noun} #{current} to…
        </div>
        <input
          autoFocus
          inputMode="numeric"
          pattern="[0-9]*"
          className="input h-12 text-center font-mono text-[18px]"
          placeholder={`1 – ${count}`}
          aria-label="New position"
          value={value}
          onChange={(e) => setValue(e.target.value.replace(/\D/g, ''))}
        />
        <div className="grid grid-cols-2 gap-2">
          <Button size="lg" onClick={() => onMove(1)} disabled={current === 1}>
            Make first
          </Button>
          <Button size="lg" onClick={() => onMove(count)} disabled={current === count}>
            Make last
          </Button>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <Button size="lg" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button size="lg" type="submit" variant="primary" disabled={!valid}>
            Move
          </Button>
        </div>
      </form>
    </div>,
    document.body,
  );
}
