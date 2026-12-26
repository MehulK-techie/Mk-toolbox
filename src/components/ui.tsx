// The app's component kit: Radix primitives for behaviour and accessibility,
// styled with the tokens from index.css. Tools build on these and nothing else.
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
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { AlertDialog, Collapsible, Dialog, RadioGroup, Select as RSelect, Slider as RSlider, Switch as RSwitch, Tooltip as RTooltip } from 'radix-ui';
import { AlertTriangle, Check, CheckCircle2, ChevronDown, ChevronRight, Copy, Info, Loader2, Star, Upload, X } from 'lucide-react';
import { copyText } from '../lib/tauri';
import { answer, useConfirmRequest } from '../lib/confirm';
import { moduleById, sectionOf, toolInfo, useNav, ViewCtx } from '../lib/nav';
import { togglePin, usePins } from '../lib/pins';
import { useBackHandler } from '../lib/back';
import { useIsMobile } from '../lib/useMobile';

export function cx(...c: (string | false | null | undefined)[]) {
  return c.filter(Boolean).join(' ');
}

// ------------------------------------------------------------------ Button

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'subtle';
const variants: Record<Variant, string> = {
  primary: 'bg-accent text-accent-ink hover:bg-accent-strong',
  secondary: 'border border-line-strong bg-raised text-fg hover:bg-control',
  subtle: 'bg-ink/[0.05] text-fg hover:bg-ink/[0.09]',
  ghost: 'text-muted hover:bg-ink/[0.06] hover:text-fg',
  danger: 'border border-err/30 bg-err/10 text-err hover:bg-err/20',
};
const buttonSizes = { sm: 'h-7 gap-1.5 px-2.5 text-small', md: 'h-8 gap-2 px-3 text-body', lg: 'h-9 gap-2 px-4 text-body' };

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: 'sm' | 'md' | 'lg'; icon?: ReactNode; loading?: boolean };
export function Button({ variant = 'secondary', size = 'md', icon, loading, className, children, ...rest }: ButtonProps) {
  return (
    <button
      type="button"
      {...rest}
      disabled={rest.disabled || loading}
      aria-busy={loading || undefined}
      className={cx(
        'inline-flex shrink-0 items-center justify-center rounded-md font-medium whitespace-nowrap transition-[background-color,border-color,color,opacity] duration-100 disabled:cursor-not-allowed disabled:opacity-45',
        buttonSizes[size],
        variants[variant],
        className,
      )}
    >
      {loading ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : icon}
      {children}
    </button>
  );
}

/** Hover and focus hint. Icon-only controls always carry one. */
export function Tooltip({ label, keys, side = 'bottom', children }: { label: ReactNode; keys?: string; side?: 'top' | 'right' | 'bottom' | 'left'; children: ReactNode }) {
  return (
    <RTooltip.Root>
      <RTooltip.Trigger asChild>{children}</RTooltip.Trigger>
      <RTooltip.Portal>
        <RTooltip.Content side={side} sideOffset={6} collisionPadding={8} className="animate-fade-in z-[120] flex max-w-72 items-center gap-2 rounded-md bg-raised px-2 py-1 text-small text-fg shadow-pop">
          {label}
          {keys && <span className="kbd">{keys}</span>}
        </RTooltip.Content>
      </RTooltip.Portal>
    </RTooltip.Root>
  );
}

export function IconButton({ label, keys, side, className, children, active, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { label: string; keys?: string; side?: 'top' | 'right' | 'bottom' | 'left'; active?: boolean }) {
  return (
    <Tooltip label={label} keys={keys} side={side}>
      <button
        type="button"
        aria-label={label}
        {...rest}
        className={cx(
          'inline-flex size-7 shrink-0 items-center justify-center rounded-md text-muted transition-colors duration-100 hover:bg-ink/[0.06] hover:text-fg disabled:opacity-40',
          active && 'bg-ink/[0.08] text-fg',
          className,
        )}
      >
        {children}
      </button>
    </Tooltip>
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
          toast.error(`Couldn't copy: ${String(e)}`);
        }
      }}
    >
      <span aria-live="polite">{done ? 'Copied' : label}</span>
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

/** Single choice in a row. Arrow keys move the selection. */
export function Segmented<T extends string>({
  options,
  value,
  onChange,
  size = 'md',
  className,
  full,
  scroll,
  label,
}: {
  options: SegOption<T>[];
  value: T;
  onChange: (v: T) => void;
  size?: 'sm' | 'md';
  className?: string;
  full?: boolean;
  /** Scroll horizontally instead of clipping when the options do not fit. */
  scroll?: boolean;
  label?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (scroll) ref.current?.querySelector<HTMLElement>('[aria-checked="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [scroll, value]);
  const group = (
    <RadioGroup.Root
      ref={ref}
      aria-label={label}
      orientation="horizontal"
      value={value}
      onValueChange={(v) => onChange(v as T)}
      className={cx('inline-flex items-center gap-0.5 rounded-lg border border-line bg-canvas p-0.5', full && 'flex w-full', className)}
    >
      {options.map((o) => (
        <RadioGroup.Item
          key={o.value}
          value={o.value}
          title={o.hint}
          disabled={o.disabled}
          className={cx(
            'inline-flex items-center justify-center gap-1.5 rounded-md font-medium whitespace-nowrap text-muted transition-colors duration-100 hover:text-fg disabled:opacity-40 data-[state=checked]:bg-control data-[state=checked]:text-fg',
            size === 'sm' ? 'h-6 px-2 text-small' : 'h-7 px-2.5 text-body',
            full && 'min-w-0 flex-1',
          )}
        >
          {o.icon}
          {o.label}
        </RadioGroup.Item>
      ))}
    </RadioGroup.Root>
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
  const id = useId();
  return (
    <div className={cx('flex items-start gap-2.5', disabled && 'opacity-50')}>
      <RSwitch.Root
        id={id}
        checked={checked}
        disabled={disabled}
        onCheckedChange={onChange}
        aria-describedby={hint ? `${id}-hint` : undefined}
        className="touch-exempt mt-px inline-flex h-[18px] w-[30px] shrink-0 items-center rounded-full bg-ink/20 transition-colors duration-100 data-[state=checked]:bg-accent"
      >
        <RSwitch.Thumb className="block size-3.5 translate-x-0.5 rounded-full bg-white shadow-sm transition-transform duration-100 data-[state=checked]:translate-x-[14px]" />
      </RSwitch.Root>
      {(label || hint) && (
        <span className="flex min-w-0 flex-col">
          {label && (
            <label htmlFor={id} className="text-body text-fg">
              {label}
            </label>
          )}
          {hint && (
            <span id={`${id}-hint`} className="text-small text-subtle">
              {hint}
            </span>
          )}
        </span>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ Slider

export function Slider({ value, onChange, min, max, step = 1, label, format }: { value: number; onChange: (v: number) => void; min: number; max: number; step?: number; label?: ReactNode; format?: (v: number) => ReactNode }) {
  const id = useId();
  return (
    <div className="flex w-full flex-col gap-2">
      {label && (
        <div className="flex items-center justify-between gap-3">
          <span id={id} className="label">
            {label}
          </span>
          <span className="font-mono text-small text-fg tabular-nums">{format ? format(value) : value}</span>
        </div>
      )}
      <RSlider.Root value={[value]} min={min} max={max} step={step} onValueChange={([v]) => onChange(v)} className="relative flex h-4 w-full touch-none items-center select-none">
        <RSlider.Track className="relative h-1 flex-1 rounded-full bg-ink/15">
          <RSlider.Range className="absolute h-full rounded-full bg-accent" />
        </RSlider.Track>
        <RSlider.Thumb aria-labelledby={label ? id : undefined} aria-label={label ? undefined : 'Value'} className="touch-exempt block size-4 rounded-full border border-black/20 bg-white shadow-sm" />
      </RSlider.Root>
    </div>
  );
}

// ------------------------------------------------------------------ Select

const NONE = '\u0000none'; // Radix reserves the empty string

export function Select<T extends string>({ value, options, onChange, className, placeholder = 'Choose…', label }: { value: T | null; options: { value: T; label: ReactNode; hint?: ReactNode }[]; onChange: (v: T) => void; className?: string; placeholder?: string; label?: string }) {
  return (
    <div className={className}>
      <RSelect.Root value={value === null ? undefined : value || NONE} onValueChange={(v) => onChange((v === NONE ? '' : v) as T)}>
        <RSelect.Trigger aria-label={label} className="input flex items-center justify-between gap-2 text-left data-[placeholder]:text-subtle">
          <span className="min-w-0 truncate">
            <RSelect.Value placeholder={placeholder} />
          </span>
          <ChevronDown className="size-3.5 shrink-0 text-subtle" />
        </RSelect.Trigger>
        <RSelect.Portal>
          <RSelect.Content position="popper" sideOffset={4} collisionPadding={8} className="animate-pop-in z-[110] max-h-[min(20rem,var(--radix-select-content-available-height))] min-w-[var(--radix-select-trigger-width)] overflow-hidden rounded-lg bg-raised shadow-pop">
            <RSelect.Viewport className="p-1">
              {options.map((o) => (
                <RSelect.Item key={o.value} value={o.value || NONE} className="flex min-h-8 items-center justify-between gap-3 rounded-md px-2 text-body text-muted outline-none data-[highlighted]:bg-ink/[0.07] data-[highlighted]:text-fg data-[state=checked]:text-fg">
                  <RSelect.ItemText>{o.label}</RSelect.ItemText>
                  <span className="flex items-center gap-2">
                    {o.hint && <span className="font-mono text-caption text-subtle">{o.hint}</span>}
                    <RSelect.ItemIndicator>
                      <Check className="size-3.5 text-accent" />
                    </RSelect.ItemIndicator>
                  </span>
                </RSelect.Item>
              ))}
            </RSelect.Viewport>
          </RSelect.Content>
        </RSelect.Portal>
      </RSelect.Root>
    </div>
  );
}

// ---------------------------------------------------------- Field / Panel

export function Field({ label, hint, children, className }: { label: ReactNode; hint?: ReactNode; children: ReactNode; className?: string }) {
  const id = useId();
  return (
    <div role="group" aria-labelledby={id} className={cx('flex flex-col gap-1.5', className)}>
      <div className="flex items-baseline justify-between gap-2">
        <span id={id} className="label">
          {label}
        </span>
        {hint && <span className="text-caption text-subtle">{hint}</span>}
      </div>
      {children}
    </div>
  );
}

/** Options most people never touch: closed until asked for. */
export function Disclosure({ label, children, open, onOpenChange, note }: { label: ReactNode; children: ReactNode; open?: boolean; onOpenChange?: (o: boolean) => void; note?: ReactNode }) {
  const [own, setOwn] = useState(false);
  const isOpen = open ?? own;
  return (
    <Collapsible.Root open={isOpen} onOpenChange={onOpenChange ?? setOwn} className="flex flex-col">
      <Collapsible.Trigger className="flex h-8 items-center gap-1.5 rounded-md text-left text-body font-medium text-muted hover:text-fg">
        <ChevronRight className={cx('size-3.5 transition-transform duration-100', isOpen && 'rotate-90')} />
        {label}
        {note && <span className="ml-auto text-caption font-normal text-subtle">{note}</span>}
      </Collapsible.Trigger>
      <Collapsible.Content className="flex flex-col gap-4 pt-2">{children}</Collapsible.Content>
    </Collapsible.Root>
  );
}

export function Panel({ children, className, title, actions }: { children: ReactNode; className?: string; title?: ReactNode; actions?: ReactNode }) {
  return (
    <section className={cx('rounded-lg border border-line bg-card', className)}>
      {(title || actions) && (
        <header className="flex min-h-10 items-center justify-between gap-3 border-b border-line px-4 py-1.5">
          <h3 className="text-body font-medium text-fg">{title}</h3>
          <div className="flex items-center gap-1.5">{actions}</div>
        </header>
      )}
      {children}
    </section>
  );
}

type Tone = 'neutral' | 'ok' | 'warn' | 'err' | 'accent';
export function Badge({ children, tone = 'neutral', className }: { children: ReactNode; tone?: Tone; className?: string }) {
  const tones: Record<Tone, string> = { neutral: 'bg-ink/[0.06] text-muted', ok: 'bg-ok/10 text-ok', warn: 'bg-warn/10 text-warn', err: 'bg-err/10 text-err', accent: 'bg-accent/10 text-accent' };
  return <span className={cx('inline-flex h-5 shrink-0 items-center gap-1 rounded px-1.5 text-caption font-medium whitespace-nowrap', tones[tone], className)}>{children}</span>;
}

/** What failed and what to do next. Use this instead of a bare red line. */
export function Notice({ tone = 'err', title, children, actions, testId }: { tone?: 'err' | 'warn' | 'ok' | 'info'; title: ReactNode; children?: ReactNode; actions?: ReactNode; testId?: string }) {
  const Icon = tone === 'ok' ? CheckCircle2 : tone === 'info' ? Info : AlertTriangle;
  const color = { err: 'text-err', warn: 'text-warn', ok: 'text-ok', info: 'text-accent' }[tone];
  const box = { err: 'border-err/25 bg-err/[0.06]', warn: 'border-warn/25 bg-warn/[0.05]', ok: 'border-ok/25 bg-ok/[0.05]', info: 'border-line bg-card' }[tone];
  return (
    <div role={tone === 'err' ? 'alert' : 'status'} data-testid={testId} className={cx('flex items-start gap-3 rounded-lg border px-3.5 py-3', box)}>
      <Icon className={cx('mt-0.5 size-4 shrink-0', color)} aria-hidden />
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <div className="text-body font-medium text-fg">{title}</div>
        {children && <div className="selectable text-small break-words text-muted">{children}</div>}
        {actions && <div className="flex flex-wrap items-center gap-2 pt-1.5">{actions}</div>}
      </div>
    </div>
  );
}

export function Progress({ value, tone = 'accent', className, indeterminate, label = 'Progress' }: { value: number; tone?: 'accent' | 'ok' | 'err'; className?: string; indeterminate?: boolean; label?: string }) {
  const colors = { accent: 'bg-accent', ok: 'bg-ok', err: 'bg-err' };
  const v = Math.max(0, Math.min(100, value));
  return (
    <div role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={indeterminate ? undefined : Math.round(v)} className={cx('relative h-1 w-full overflow-hidden rounded-full bg-ink/10', className)}>
      <div className={cx('h-full w-full origin-left rounded-full', colors[tone], indeterminate ? 'animate-indeterminate' : 'transition-transform duration-200 ease-out')} style={indeterminate ? undefined : { transform: `scaleX(${v / 100})` }} />
    </div>
  );
}

export function Spinner({ className }: { className?: string }) {
  return <Loader2 role="status" aria-label="Loading" className={cx('size-4 animate-spin text-muted', className)} />;
}

export function Empty({ icon, title, children }: { icon: ReactNode; title: ReactNode; children?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-1.5 py-10 text-center">
      <div className="mb-1 text-subtle">{icon}</div>
      <div className="text-body font-medium text-fg">{title}</div>
      {children && <div className="max-w-sm text-small text-subtle">{children}</div>}
    </div>
  );
}

/** Placeholder rows while something loads. */
export function Skeleton({ rows = 3 }: { rows?: number }) {
  return (
    <div role="status" aria-label="Loading" className="flex flex-col gap-2 p-4">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="h-9 animate-pulse rounded-md bg-ink/[0.05]" />
      ))}
    </div>
  );
}

// --------------------------------------------------------------- Dropzone

/**
 * HTML5 drop target and click-to-browse. Native drag & drop is disabled in
 * tauri.conf.json so that the webview receives real File objects.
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
  onPick,
}: {
  onFiles: (files: File[]) => void;
  /** Opens a native dialog instead of the browser's file picker. */
  onPick?: () => void;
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

  const toast = useToast();
  const take = (all: File[]) => {
    const ok = all.filter(accepts);
    if (ok.length < all.length) {
      const names = all.filter((f) => !accepts(f)).map((f) => f.name);
      toast.error(`${names.length === 1 ? `"${names[0]}" isn't` : `${names.length} files aren't`} a type this tool opens${ok.length ? '; the rest were added' : ''}.`);
    }
    if (ok.length) onFiles(multiple ? ok : ok.slice(0, 1));
  };
  const choose = () => (onPick ? onPick() : input.current?.click());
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
      onClick={choose}
      onKeyDown={(e) => {
        if (e.key !== 'Enter' && e.key !== ' ') return;
        e.preventDefault();
        choose();
      }}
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
        take(Array.from(e.dataTransfer.files));
      }}
      className={cx(
        'group flex cursor-default flex-col items-center justify-center rounded-lg border border-dashed text-center transition-colors duration-100',
        compact ? 'gap-1 px-4 py-4' : 'gap-2 px-6 py-10',
        over ? 'dropzone-active bg-accent/[0.06]' : 'border-line-strong bg-card/50 hover:border-ink/30 hover:bg-card',
        className,
      )}
    >
      <div className={cx('text-subtle transition-colors group-hover:text-fg', !compact && 'mb-1 [&>svg]:size-6', over && 'text-accent')}>{icon ?? <Upload className="size-4" />}</div>
      <div className="text-body font-medium text-fg">{title}</div>
      {subtitle && <div className="text-small text-subtle">{subtitle}</div>}
      <input
        ref={input}
        type="file"
        hidden
        accept={accept}
        multiple={multiple}
        onChange={(e) => {
          take(Array.from(e.target.files ?? []));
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
  count: number;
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
  const timers = useRef(new Map<number, number>());
  const remove = useCallback((id: number) => {
    window.clearTimeout(timers.current.get(id));
    timers.current.delete(id);
    setItems((it) => it.filter((t) => t.id !== id));
  }, []);
  const push = useCallback(
    (kind: ToastKind, msg: ReactNode, action?: ToastItem['action']) => {
      const id = nextId.current++;
      // The same message again replaces the old one and shows a count.
      setItems((it) => {
        const same = it.find((t) => t.kind === kind && typeof msg === 'string' && t.msg === msg);
        return [...it.filter((t) => t !== same).slice(-2), { id, kind, msg, action, count: (same?.count ?? 0) + 1 }];
      });
      timers.current.set(id, window.setTimeout(() => remove(id), kind === 'error' ? 8000 : 4200));
    },
    [remove],
  );
  const api = useRef<ToastApi>({
    info: (m, a) => push('info', m, a),
    ok: (m, a) => push('ok', m, a),
    error: (m) => push('error', m),
  }).current;
  const tone = { ok: 'text-ok', error: 'text-err', info: 'text-accent' };
  return (
    <ToastCtx.Provider value={api}>
      <RTooltip.Provider delayDuration={450} skipDelayDuration={200}>
        {children}
      </RTooltip.Provider>
      <div role="region" aria-label="Notifications" aria-live="polite" className="pointer-events-none fixed inset-x-3 bottom-[calc(80px+env(safe-area-inset-bottom))] z-[100] flex flex-col gap-2 md:inset-x-auto md:right-4 md:bottom-11 md:w-[340px]">
        {items.map((t) => {
          const Icon = t.kind === 'ok' ? CheckCircle2 : t.kind === 'error' ? AlertTriangle : Info;
          return (
            <div key={t.id} data-testid="toast" className="animate-pop-in pointer-events-auto flex items-start gap-2.5 rounded-lg bg-raised px-3 py-2.5 text-body shadow-pop">
              <Icon className={cx('mt-0.5 size-3.5 shrink-0', tone[t.kind])} aria-hidden />
              <div className="selectable min-w-0 flex-1 break-words text-fg">
                {t.msg}
                {t.count > 1 && <span className="ml-1.5 text-subtle tabular-nums">×{t.count}</span>}
              </div>
              {t.action && (
                <button
                  type="button"
                  className="touch-exempt shrink-0 rounded px-1.5 font-medium text-accent hover:bg-accent/10"
                  onClick={() => {
                    t.action!.run();
                    remove(t.id);
                  }}
                >
                  {t.action.label}
                </button>
              )}
              <button type="button" aria-label="Dismiss" className="touch-exempt mt-0.5 shrink-0 text-subtle hover:text-fg" onClick={() => remove(t.id)}>
                <X className="size-3.5" />
              </button>
            </div>
          );
        })}
      </div>
    </ToastCtx.Provider>
  );
}

// ------------------------------------------------------------ Confirmation

/** Renders confirmAction() requests. Mounted once, in App. */
export function ConfirmHost() {
  const req = useConfirmRequest();
  // Keep the text while the dialog closes.
  const shown = useRef(req);
  if (req) shown.current = req;
  const r = shown.current;
  const items = r?.items ?? [];
  return (
    <AlertDialog.Root open={!!req} onOpenChange={(o) => !o && answer(false)}>
      <AlertDialog.Portal>
        <AlertDialog.Overlay className="animate-fade-in fixed inset-0 z-[130] bg-black/60" />
        <AlertDialog.Content data-testid="confirm" className="animate-pop-in fixed top-1/2 left-1/2 z-[131] flex w-[440px] max-w-[calc(100vw-2rem)] -translate-x-1/2 -translate-y-1/2 flex-col gap-4 rounded-xl bg-raised p-5 shadow-pop">
          <div className="flex flex-col gap-1.5">
            <AlertDialog.Title className="text-title font-semibold">{r?.title}</AlertDialog.Title>
            <AlertDialog.Description className="text-body text-muted">{r?.body}</AlertDialog.Description>
          </div>
          {items.length > 0 && (
            <div className="flex flex-col gap-1">
              {items.length > 1 && <span className="label tabular-nums">{items.length} items affected</span>}
              <ul className="selectable max-h-40 overflow-y-auto rounded-md border border-line bg-canvas px-3 py-2 font-mono text-small text-muted">
                {items.map((i, n) => (
                  <li key={n} className="break-all">
                    {i}
                  </li>
                ))}
              </ul>
            </div>
          )}
          <div className="flex justify-end gap-2">
            <AlertDialog.Cancel asChild>
              <Button>Cancel</Button>
            </AlertDialog.Cancel>
            <Button data-testid="confirm-ok" variant={r?.danger ? 'danger' : 'primary'} onClick={() => answer(true)}>
              {r?.confirm}
            </Button>
          </div>
        </AlertDialog.Content>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}

// ------------------------------------------------------------- Page chrome

/** Is this pane (tool inside a module) the one on screen? */
export const PaneCtx = createContext(true);
const slots = new Map<string, HTMLElement>();
const slotListeners = new Set<() => void>();

/**
 * Puts a tool's primary action into the header, where every tool has it. On
 * phones it renders nothing (the action sits in the bottom bar), or stays where
 * it is with `inline`.
 */
export function HeaderAction({ children, inline }: { children: ReactNode; inline?: boolean }) {
  const view = useContext(ViewCtx);
  const shown = useContext(PaneCtx);
  const mobile = useIsMobile();
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const read = () => setSlot((view && slots.get(view)) || null);
    read();
    slotListeners.add(read);
    return () => void slotListeners.delete(read);
  }, [view]);
  if (mobile || !view) return inline ? children : null;
  return slot && shown ? createPortal(children, slot) : null;
}

/** Title, one-line description, pin, and the tool's main action on the right. */
export function ToolHeader({ title, description, actions, tabs }: { title: ReactNode; description?: ReactNode; actions?: ReactNode; tabs?: ReactNode }) {
  const view = useContext(ViewCtx);
  const nav = useNav();
  const mobile = useIsMobile();
  const pins = usePins();
  const slot = useCallback(
    (el: HTMLDivElement | null) => {
      if (!view) return;
      if (el) slots.set(view, el);
      else slots.delete(view);
      slotListeners.forEach((l) => l());
    },
    [view],
  );
  const tool = view ? toolInfo(view, nav.tools[view]) : undefined;
  if (mobile)
    return (
      <div className="flex shrink-0 flex-col gap-3 border-b border-line px-4 pt-3 pb-3">
        <SectionSwitch />
        {description && <p className="line-clamp-2 text-body text-muted">{description}</p>}
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
        {tabs && <div className="flex min-w-0 [&>*]:min-w-0">{tabs}</div>}
      </div>
    );
  const pinned = !!tool && pins.includes(tool.key);
  return (
    <header className="flex min-h-15 shrink-0 items-center gap-4 border-b border-line px-6 py-2.5">
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1">
          <h1 className="truncate text-title font-semibold tracking-tight">{tool?.label ?? title}</h1>
          {tool && (
            <IconButton label={pinned ? 'Unpin from sidebar' : 'Pin to sidebar'} aria-pressed={pinned} className="size-6" onClick={() => togglePin(tool.key)}>
              <Star className={cx('size-3.5', pinned && 'fill-current text-accent')} />
            </IconButton>
          )}
        </div>
        {description && <p className="truncate text-small text-muted">{description}</p>}
      </div>
      <div className="flex shrink-0 items-center gap-2">
        {actions}
        <div ref={slot} className="flex items-center gap-2 empty:hidden" data-testid="header-action" />
      </div>
    </header>
  );
}

/** Phones: switches between the modules that share one navigation section. */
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
        label="Tools in this section"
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
        <div key={i.label} className="flex flex-col gap-0.5 bg-card px-3 py-2.5">
          <span className="text-caption font-medium text-subtle">{i.label}</span>
          <span
            className={cx(
              'font-mono text-lead tabular-nums',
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
  return (
    <Dialog.Root open={open} onOpenChange={(o) => !o && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="animate-fade-in fixed inset-0 z-[75] bg-black/50" />
        <Dialog.Content aria-describedby={undefined} data-testid={testId} className="mobile-touch animate-sheet-up pb-safe fixed inset-x-0 bottom-0 z-[76] flex max-h-[85vh] flex-col rounded-t-xl border-t border-line bg-card">
          <span className="mx-auto mt-2 mb-1 block h-1 w-10 shrink-0 rounded-full bg-ink/20" />
          <div className="flex shrink-0 items-center px-4">
            <Dialog.Title className="flex-1 text-lead font-semibold">{title}</Dialog.Title>
            <Dialog.Close aria-label="Close" className="flex size-11 items-center justify-center rounded-lg text-muted">
              <X className="size-5" />
            </Dialog.Close>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-5">
            <div className="flex flex-col gap-5">{children}</div>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
