import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type CSSProperties,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, Copy, Loader2, Upload, X } from 'lucide-react';
import { copyText } from '../lib/tauri';
import { moduleById, sectionOf, useNav, ViewCtx } from '../lib/nav';
import { useBackHandler } from '../lib/back';

export function cx(...c: (string | false | null | undefined)[]) {
  return c.filter(Boolean).join(' ');
}

// ------------------------------------------------------ Sliding indicator

/**
 * Measures the active child (matched by `selector`) inside `container` so a
 * single absolutely-positioned pill can glide between items. Re-measures on
 * resize, so collapsing the sidebar or wrapping tabs keeps it aligned.
 */
export function useSlidingIndicator(selector: string, key: unknown) {
  const ref = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState<CSSProperties | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => {
      const a = el.querySelector<HTMLElement>(selector);
      if (!a) return setBox(null);
      setBox({ transform: `translate(${a.offsetLeft}px, ${a.offsetTop}px)`, width: a.offsetWidth, height: a.offsetHeight });
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [selector, key]);
  return { ref, box };
}

// ------------------------------------------------------------------ Button

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'subtle';
const variants: Record<Variant, string> = {
  primary:
    'bg-accent text-accent-ink font-medium shadow-[inset_0_1px_0_rgb(255_255_255/0.22),0_1px_2px_rgb(0_0_0/0.3)] hover:bg-accent-strong disabled:bg-accent/40',
  secondary: 'bg-panel-3 text-fg border border-line shadow-[inset_0_1px_0_rgb(255_255_255/0.04)] hover:border-line-strong hover:bg-panel-3/80',
  subtle: 'bg-ink/[0.05] text-fg hover:bg-ink/[0.09]',
  ghost: 'text-muted hover:text-fg hover:bg-ink/[0.06]',
  danger: 'bg-err/10 text-err border border-err/20 hover:bg-err/20',
};

export function Button({
  variant = 'secondary',
  size = 'md',
  icon,
  loading,
  className,
  children,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: 'sm' | 'md' | 'lg'; icon?: ReactNode; loading?: boolean }) {
  // Three fixed heights (28 / 32 / 40 px) keep rows of mixed buttons aligned.
  const sizes = { sm: 'h-7 px-2.5 text-[12px] gap-1.5', md: 'h-8 px-3 text-[12.5px] gap-2', lg: 'h-10 px-4 text-[13.5px] gap-2' };
  return (
    <button
      type="button"
      {...rest}
      disabled={rest.disabled || loading}
      className={cx(
        'inline-flex shrink-0 select-none items-center justify-center rounded-lg font-medium whitespace-nowrap transition-[background-color,border-color,color,opacity,transform,box-shadow] duration-150 ease-out enabled:active:scale-[0.97] disabled:cursor-not-allowed disabled:opacity-50',
        sizes[size],
        variants[variant],
        className,
      )}
    >
      {loading ? <Loader2 className="size-3.5 animate-spin" /> : icon}
      {children}
    </button>
  );
}

export function IconButton({
  label,
  className,
  children,
  active,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { label: string; active?: boolean }) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      {...rest}
      className={cx(
        'inline-flex size-7 shrink-0 items-center justify-center rounded-md text-muted transition-[background-color,color,transform] duration-150 hover:bg-ink/[0.06] hover:text-fg enabled:active:scale-90 disabled:opacity-40',
        active && 'bg-ink/[0.08] text-fg',
        className,
      )}
    >
      {children}
    </button>
  );
}

export function CopyButton({ text, label = 'Copy', size = 'sm', variant = 'secondary' }: { text: string; label?: string; size?: 'sm' | 'md'; variant?: Variant }) {
  const [done, setDone] = useState(false);
  const toast = useToast();
  return (
    <Button
      size={size}
      variant={variant}
      disabled={!text}
      icon={done ? <Check className="size-3.5 text-ok" /> : <Copy className="size-3.5" />}
      onClick={async () => {
        try {
          await copyText(text);
          setDone(true);
          setTimeout(() => setDone(false), 1400);
        } catch (e) {
          toast.error(`Copy failed: ${String(e)}`);
        }
      }}
    >
      {done ? 'Copied ✓' : label}
    </Button>
  );
}

// --------------------------------------------------------------- Segmented

export interface SegOption<T extends string> {
  value: T;
  label: ReactNode;
  icon?: ReactNode;
  hint?: string;
  disabled?: boolean;
}

/** Tactile pill toggle group: the app-wide replacement for radios/selects. */
export function Segmented<T extends string>({
  options,
  value,
  onChange,
  size = 'md',
  className,
  full,
  scroll,
}: {
  options: SegOption<T>[];
  value: T;
  onChange: (v: T) => void;
  size?: 'sm' | 'md';
  className?: string;
  full?: boolean;
  /** Scroll horizontally instead of clipping when the tabs do not fit (narrow windows). */
  scroll?: boolean;
}) {
  const { ref, box } = useSlidingIndicator('[aria-checked="true"]', `${value}|${options.length}|${size}`);
  useEffect(() => {
    if (scroll) ref.current?.querySelector<HTMLElement>('[aria-checked="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [scroll, value, ref]);
  const group = (
    <div
      ref={ref}
      role="radiogroup"
      className={cx('relative inline-flex items-center gap-0.5 rounded-[10px] bg-panel-2 p-0.5', full && 'flex w-full', className)}
    >
      {box && (
        <span
          aria-hidden
          className="pointer-events-none absolute top-0 left-0 rounded-lg bg-panel shadow-[0_0_0_1px_var(--color-line-strong),0_1px_2px_rgb(0_0_0/0.18)] transition-[transform,width] duration-300 ease-[var(--ease-out-expo)]"
          style={box}
        />
      )}
      {options.map((o) => {
        const active = o.value === value;
        return (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={active}
            title={o.hint}
            disabled={o.disabled}
            onClick={() => onChange(o.value)}
            className={cx(
              'relative inline-flex items-center justify-center gap-1.5 rounded-lg font-medium whitespace-nowrap transition-colors duration-150 disabled:opacity-40',
              size === 'sm' ? 'h-6 px-2 text-[11.5px]' : 'h-7 px-3 text-[12.5px]',
              full && 'flex-1',
              active ? 'text-fg' : 'text-muted hover:text-fg',
            )}
          >
            {o.icon}
            {o.label}
          </button>
        );
      })}
    </div>
  );
  return scroll ? <ScrollFade>{group}</ScrollFade> : group;
}

/**
 * Horizontal scroller with soft edge fades that appear only on the sides that
 * have more content, so a long tab row never wraps into three lines.
 */
export function ScrollFade({ children, className }: { children: ReactNode; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState({ l: false, r: false });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => {
      const l = el.scrollLeft > 2;
      const r = el.scrollLeft + el.clientWidth < el.scrollWidth - 2;
      setEdges((e) => (e.l === l && e.r === r ? e : { l, r }));
    };
    update();
    el.addEventListener('scroll', update, { passive: true });
    const ro = new ResizeObserver(update);
    ro.observe(el);
    if (el.firstElementChild) ro.observe(el.firstElementChild);
    return () => {
      el.removeEventListener('scroll', update);
      ro.disconnect();
    };
  }, []);
  const mask = `linear-gradient(to right, ${edges.l ? 'transparent' : '#000'} 0, #000 ${edges.l ? '28px' : '0'}, #000 calc(100% - ${edges.r ? '28px' : '0px'}), ${edges.r ? 'transparent' : '#000'} 100%)`;
  return (
    <div
      ref={ref}
      data-fade-left={edges.l || undefined}
      data-fade-right={edges.r || undefined}
      className={cx('no-scrollbar -mx-1 max-w-full overflow-x-auto overscroll-x-contain px-1 pb-0.5', className)}
      style={{ maskImage: mask, WebkitMaskImage: mask, scrollBehavior: 'smooth' }}
    >
      {children}
    </div>
  );
}

// ------------------------------------------------------------------ Switch

export function Switch({ checked, onChange, label, hint, disabled }: { checked: boolean; onChange: (v: boolean) => void; label?: ReactNode; hint?: ReactNode; disabled?: boolean }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className="group inline-flex items-center gap-2.5 text-left disabled:opacity-50"
    >
      <span
        className={cx(
          'relative inline-flex h-[18px] w-[30px] shrink-0 items-center rounded-full border transition-colors duration-150',
          checked ? 'border-accent/60 bg-accent' : 'border-line-strong bg-panel-3',
        )}
      >
        <span
          className={cx(
            'absolute size-3 rounded-full bg-white shadow transition-transform duration-150',
            checked ? 'translate-x-[14px]' : 'translate-x-[2px] bg-white/70',
          )}
        />
      </span>
      {(label || hint) && (
        <span className="flex flex-col">
          {label && <span className="text-[12.5px] text-fg">{label}</span>}
          {hint && <span className="text-[11px] text-subtle">{hint}</span>}
        </span>
      )}
    </button>
  );
}

// ------------------------------------------------------------------ Slider

export function Slider({
  value,
  onChange,
  min,
  max,
  step = 1,
  label,
  format,
}: {
  value: number;
  onChange: (v: number) => void;
  min: number;
  max: number;
  step?: number;
  label?: ReactNode;
  format?: (v: number) => ReactNode;
}) {
  const fill = ((value - min) / (max - min)) * 100;
  return (
    <div className="flex w-full flex-col gap-1.5">
      {label && (
        <div className="flex items-center justify-between">
          <span className="text-[12px] text-muted">{label}</span>
          <span className="font-mono text-[11.5px] text-fg tabular-nums">{format ? format(value) : value}</span>
        </div>
      )}
      <input
        type="range"
        className="range"
        min={min}
        max={max}
        step={step}
        value={value}
        style={{ '--fill': `${fill}%` } as CSSProperties}
        onChange={(e) => onChange(Number(e.target.value))}
      />
    </div>
  );
}

// ------------------------------------------------------------------ Select

/** Custom popover select (no native <select> anywhere in the app). */
export function Select<T extends string>({
  value,
  options,
  onChange,
  className,
  placeholder = 'Select…',
}: {
  value: T | null;
  options: { value: T; label: ReactNode; hint?: ReactNode }[];
  onChange: (v: T) => void;
  className?: string;
  placeholder?: string;
}) {
  const [open, setOpen] = useState(false);
  const [hi, setHi] = useState(0);
  const ref = useRef<HTMLDivElement>(null);
  const current = options.find((o) => o.value === value);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener('mousedown', onDown);
    return () => window.removeEventListener('mousedown', onDown);
  }, [open]);

  return (
    <div ref={ref} className={cx('relative', className)}>
      <button
        type="button"
        className="input flex items-center justify-between gap-2 text-left"
        onClick={() => {
          setOpen((o) => !o);
          setHi(Math.max(0, options.findIndex((o) => o.value === value)));
        }}
        onKeyDown={(e) => {
          if (!open) return;
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            setHi((h) => Math.min(options.length - 1, h + 1));
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setHi((h) => Math.max(0, h - 1));
          } else if (e.key === 'Enter') {
            e.preventDefault();
            onChange(options[hi].value);
            setOpen(false);
          } else if (e.key === 'Escape') setOpen(false);
        }}
      >
        <span className={cx('truncate', !current && 'text-subtle')}>{current ? current.label : placeholder}</span>
        <ChevronDown className="size-3.5 shrink-0 text-subtle" />
      </button>
      {open && (
        <div className="animate-pop-in absolute top-full right-0 left-0 z-40 mt-1 max-h-72 overflow-auto rounded-lg bg-panel-2 p-1 shadow-pop">
          {options.map((o, i) => (
            <button
              key={o.value}
              type="button"
              onMouseEnter={() => setHi(i)}
              onClick={() => {
                onChange(o.value);
                setOpen(false);
              }}
              className={cx(
                'flex w-full items-center justify-between gap-3 rounded-md px-2 py-1.5 text-left text-[12.5px]',
                i === hi ? 'bg-ink/[0.07] text-fg' : 'text-muted',
              )}
            >
              <span className="truncate">{o.label}</span>
              <span className="flex items-center gap-2">
                {o.hint && <span className="font-mono text-[11px] text-subtle">{o.hint}</span>}
                {o.value === value && <Check className="size-3.5 text-accent" />}
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------- Field / Panel

export function Field({ label, hint, children, className }: { label: ReactNode; hint?: ReactNode; children: ReactNode; className?: string }) {
  const id = useId();
  return (
    <div className={cx('flex flex-col gap-1.5', className)} id={id}>
      <div className="flex items-baseline justify-between gap-2">
        <span className="label">{label}</span>
        {hint && <span className="text-[11px] text-subtle">{hint}</span>}
      </div>
      {children}
    </div>
  );
}

export function Panel({ children, className, title, actions }: { children: ReactNode; className?: string; title?: ReactNode; actions?: ReactNode }) {
  return (
    <section className={cx('rounded-xl border border-line bg-panel', className)}>
      {(title || actions) && (
        <header className="flex h-11 items-center justify-between gap-3 border-b border-line px-4">
          <h3 className="text-[12.5px] font-medium text-fg">{title}</h3>
          <div className="flex items-center gap-1.5">{actions}</div>
        </header>
      )}
      {children}
    </section>
  );
}

export function Badge({ children, tone = 'neutral', className }: { children: ReactNode; tone?: 'neutral' | 'ok' | 'warn' | 'err' | 'accent'; className?: string }) {
  const tones = {
    neutral: 'bg-ink/[0.05] text-muted border-line',
    ok: 'bg-ok/10 text-ok border-ok/20',
    warn: 'bg-warn/10 text-warn border-warn/20',
    err: 'bg-err/10 text-err border-err/20',
    accent: 'bg-accent/10 text-accent border-accent/25',
  };
  return <span className={cx('inline-flex h-5 items-center gap-1 rounded-md border px-1.5 text-[11px] font-medium whitespace-nowrap', tones[tone], className)}>{children}</span>;
}

export function Progress({ value, tone = 'accent', className, indeterminate }: { value: number; tone?: 'accent' | 'ok' | 'err'; className?: string; indeterminate?: boolean }) {
  const colors = { accent: 'bg-accent', ok: 'bg-ok', err: 'bg-err' };
  return (
    <div className={cx('relative h-1.5 w-full overflow-hidden rounded-full bg-ink/[0.07]', className)}>
      {indeterminate ? (
        <div className={cx('absolute inset-y-0 w-1/3 animate-[indeterminate_1.1s_ease-in-out_infinite] rounded-full', colors[tone])} />
      ) : (
        <div
          className={cx('relative h-full overflow-hidden rounded-full transition-[width] duration-300 ease-out', tone === 'accent' ? 'bg-accent' : colors[tone])}
          style={{ width: `${Math.max(0, Math.min(100, value))}%` }}
        >
          {tone === 'accent' && value > 0 && value < 100 && <span className="progress-sheen absolute inset-0" />}
        </div>
      )}
      <style>{`@keyframes indeterminate{0%{left:-35%}100%{left:100%}}`}</style>
    </div>
  );
}

export function Spinner({ className }: { className?: string }) {
  return <Loader2 className={cx('size-4 animate-spin text-muted', className)} />;
}

export function Empty({ icon, title, children }: { icon: ReactNode; title: ReactNode; children?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 py-10 text-center">
      <div className="mb-1 flex size-10 items-center justify-center rounded-xl border border-line bg-panel-2 text-muted">{icon}</div>
      <div className="text-[13px] font-medium text-fg">{title}</div>
      {children && <div className="max-w-sm text-[12px] text-subtle">{children}</div>}
    </div>
  );
}

// --------------------------------------------------------------- Dropzone

/**
 * HTML5 drop target + click-to-browse. Window-level native drag & drop is
 * disabled in tauri.conf.json so that the webview receives real File objects.
 */
export function Dropzone({
  onFiles,
  accept,
  multiple = true,
  title,
  subtitle,
  compact,
  className,
  icon,
}: {
  onFiles: (files: File[]) => void;
  accept?: string;
  multiple?: boolean;
  title: ReactNode;
  subtitle?: ReactNode;
  compact?: boolean;
  className?: string;
  icon?: ReactNode;
}) {
  const [over, setOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const depth = useRef(0);

  const accepts = useCallback(
    (f: File) => {
      if (!accept) return true;
      return accept.split(',').some((a) => {
        const t = a.trim().toLowerCase();
        if (t.startsWith('.')) return f.name.toLowerCase().endsWith(t);
        if (t.endsWith('/*')) return f.type.startsWith(t.slice(0, -1));
        return f.type === t;
      });
    },
    [accept],
  );

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={() => input.current?.click()}
      onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && input.current?.click()}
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
        const files = Array.from(e.dataTransfer.files).filter(accepts);
        if (files.length) onFiles(multiple ? files : files.slice(0, 1));
      }}
      className={cx(
        'group flex cursor-default flex-col items-center justify-center rounded-xl border border-dashed text-center transition-all duration-200 ease-[var(--ease-spring)] outline-none',
        compact ? 'gap-1 px-4 py-4' : 'gap-2 px-6 py-10',
        over ? 'dropzone-active scale-[1.01] border-transparent bg-accent/[0.06]' : 'border-line-strong bg-panel/60 hover:border-ink/25 hover:bg-panel',
        className,
      )}
    >
      <div
        className={cx(
          'flex items-center justify-center rounded-xl border border-line bg-panel-2 text-muted transition-transform duration-300 ease-[var(--ease-spring)] group-hover:-translate-y-0.5',
          compact ? 'size-8' : 'mb-1 size-11',
          over && '-translate-y-1 scale-110 border-accent/50 text-accent',
        )}
      >
        {icon ?? <Upload className="size-4" />}
      </div>
      <div className="text-[13px] font-medium text-fg">{title}</div>
      {subtitle && <div className="text-[11.5px] text-subtle">{subtitle}</div>}
      <input
        ref={input}
        type="file"
        hidden
        accept={accept}
        multiple={multiple}
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []).filter(accepts);
          if (files.length) onFiles(files);
          e.target.value = '';
        }}
      />
    </div>
  );
}

// ------------------------------------------------------------------ Toasts

type ToastKind = 'info' | 'ok' | 'error';
interface ToastItem {
  id: number;
  kind: ToastKind;
  msg: ReactNode;
  action?: { label: string; run: () => void };
}
interface ToastApi {
  info: (m: ReactNode, action?: ToastItem['action']) => void;
  ok: (m: ReactNode, action?: ToastItem['action']) => void;
  error: (m: ReactNode) => void;
}
const ToastCtx = createContext<ToastApi>({ info: () => {}, ok: () => {}, error: () => {} });
export const useToast = () => useContext(ToastCtx);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const nextId = useRef(1);
  const push = useCallback((kind: ToastKind, msg: ReactNode, action?: ToastItem['action']) => {
    const id = nextId.current++;
    setItems((it) => [...it.slice(-3), { id, kind, msg, action }]);
    setTimeout(() => setItems((it) => it.filter((t) => t.id !== id)), kind === 'error' ? 7000 : 4200);
  }, []);
  const api = useRef<ToastApi>({
    info: (m, a) => push('info', m, a),
    ok: (m, a) => push('ok', m, a),
    error: (m) => push('error', m),
  }).current;
  return (
    <ToastCtx.Provider value={api}>
      {children}
      <div className="pointer-events-none fixed inset-x-3 bottom-[calc(80px+env(safe-area-inset-bottom))] z-[100] flex flex-col gap-2 md:inset-x-auto md:right-4 md:bottom-4 md:w-[360px]">
        {items.map((t) => (
          <div
            key={t.id}
            className="animate-pop-in pointer-events-auto flex items-start gap-2.5 rounded-xl bg-panel-2 px-3.5 py-3 text-[12.5px] shadow-pop"
          >
            <span className={cx('mt-1 size-1.5 shrink-0 rounded-full', t.kind === 'ok' ? 'bg-ok' : t.kind === 'error' ? 'bg-err' : 'bg-accent')} />
            <div className="selectable min-w-0 flex-1 break-words text-fg">{t.msg}</div>
            {t.action && (
              <button
                type="button"
                className="shrink-0 rounded-md px-1.5 text-[12px] font-medium text-accent hover:bg-accent/10"
                onClick={() => {
                  t.action!.run();
                  setItems((it) => it.filter((x) => x.id !== t.id));
                }}
              >
                {t.action.label}
              </button>
            )}
            <button type="button" className="shrink-0 text-subtle hover:text-fg" onClick={() => setItems((it) => it.filter((x) => x.id !== t.id))}>
              <X className="size-3.5" />
            </button>
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}

// ------------------------------------------------------------- Page chrome

export function ToolHeader({ title, description, actions, tabs }: { title: ReactNode; description?: ReactNode; actions?: ReactNode; tabs?: ReactNode }) {
  const view = useContext(ViewCtx);
  const switched = !!view && (sectionOf(view)?.modules.length ?? 0) > 1;
  return (
    <div className="flex shrink-0 flex-col gap-3 border-b border-line px-4 pt-3 pb-3 md:px-6 md:pt-5 md:pb-4">
      <SectionSwitch />
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2 empty:hidden">
        {(title || description) && (
          <div className="min-w-0 flex-1">
            {!switched && <h1 className="hidden text-[18px] font-semibold tracking-tight text-fg md:block">{title}</h1>}
            {description && <p className="mt-0.5 line-clamp-2 text-[12.5px] text-muted">{description}</p>}
          </div>
        )}
        {actions && <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>}
      </div>
      {tabs && <div className="flex min-w-0 [&>*]:min-w-0">{tabs}</div>}
    </div>
  );
}

/** Switches between the modules that share one navigation section (e.g. Images | QR Codes). */
function SectionSwitch() {
  const view = useContext(ViewCtx);
  const nav = useNav();
  const section = view ? sectionOf(view) : undefined;
  if (!view || !section || section.modules.length < 2) return null;
  return (
    <div data-testid="section-switch" className="-mb-1 flex min-w-0">
      <Segmented
        size="sm"
        scroll
        value={view}
        onChange={(m) => nav.go(m)}
        options={section.modules.map((m) => {
          const def = moduleById(m);
          const Icon = def.icon;
          return { value: m, label: def.label, icon: <Icon className="size-3.5" /> };
        })}
      />
    </div>
  );
}

export function StatRow({ items }: { items: { label: string; value: ReactNode; tone?: 'ok' | 'err' | 'accent' }[] }) {
  return (
    <div className="grid gap-px overflow-hidden rounded-lg border border-line bg-line" style={{ gridTemplateColumns: `repeat(${items.length}, minmax(0,1fr))` }}>
      {items.map((i) => (
        <div key={i.label} className="flex flex-col gap-0.5 bg-panel px-3 py-2.5">
          <span className="text-[11px] font-medium text-subtle">{i.label}</span>
          <span
            className={cx(
              'font-mono text-[14px] tabular-nums',
              i.tone === 'ok' ? 'text-ok' : i.tone === 'err' ? 'text-err' : i.tone === 'accent' ? 'text-accent' : 'text-fg',
            )}
          >
            {i.value}
          </span>
        </div>
      ))}
    </div>
  );
}

// -------------------------------------------------------- Responsive split

/**
 * Two panes side by side on wide screens; on phones a segmented
 * "Input | Output" switch shows one full-width pane at a time.
 */
export function Workbench({
  left,
  right,
  labels = ['Input', 'Output'],
  className,
  mobileTab,
  onMobileTab,
}: {
  left: ReactNode;
  right: ReactNode;
  labels?: [string, string];
  className?: string;
  mobileTab?: 0 | 1;
  onMobileTab?: (t: 0 | 1) => void;
}) {
  const [own, setOwn] = useState<0 | 1>(0);
  const tab = mobileTab ?? own;
  const setTab = onMobileTab ?? setOwn;
  return (
    <div className={cx('flex min-h-0 flex-1 flex-col gap-3', className)}>
      <div className="md:hidden">
        <Segmented
          full
          value={tab === 1 ? 'b' : 'a'}
          onChange={(v) => setTab(v === 'b' ? 1 : 0)}
          options={[
            { value: 'a', label: labels[0] },
            { value: 'b', label: labels[1] },
          ]}
        />
      </div>
      <div className="grid min-h-0 flex-1 gap-4 md:grid-cols-2">
        <div className={cx('min-h-0 min-w-0 flex-col', tab === 0 ? 'flex' : 'hidden md:flex')}>{left}</div>
        <div className={cx('min-h-0 min-w-0 flex-col', tab === 1 ? 'flex' : 'hidden md:flex')}>{right}</div>
      </div>
    </div>
  );
}

// ------------------------------------------------------------ Bottom sheet

/** Phone bottom sheet (drag handle, scrim, Android Back closes it). */
export function BottomSheet({ open, onClose, title, children, testId }: { open: boolean; onClose: () => void; title: ReactNode; children: ReactNode; testId?: string }) {
  useBackHandler(open, onClose);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);
  if (!open) return null;
  // Portalled: module views animate with transforms, which would otherwise
  // trap a fixed-position sheet inside the view and under the navigation.
  return createPortal(
    <div className="animate-fade-in fixed inset-0 z-[75] bg-black/45" onPointerDown={onClose}>
      <div
        role="dialog"
        aria-label={typeof title === 'string' ? title : undefined}
        data-testid={testId}
        onPointerDown={(e) => e.stopPropagation()}
        className="animate-sheet-up pb-safe absolute inset-x-0 bottom-0 flex max-h-[85vh] flex-col rounded-t-2xl border-t border-line bg-panel"
      >
        <span className="mx-auto mt-2 mb-1 block h-1 w-10 shrink-0 rounded-full bg-ink/20" />
        <div className="flex shrink-0 items-center px-4">
          <h2 className="flex-1 text-[15px] font-semibold">{title}</h2>
          <button type="button" onClick={onClose} aria-label="Close" className="flex size-11 items-center justify-center rounded-xl text-muted">
            <X className="size-5" />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-5">
          <div className="flex flex-col gap-5">{children}</div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
