// Visual timeline trimmer for the Downloader's preview card: two handles over
// a thumbnail strip, editable start / end times, and a live clip length.
import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { Scissors } from 'lucide-react';
import { cx } from '../../components/ui';
import { parseTimestamp } from '../../lib/format';
import { useThumbnail } from '../../lib/thumbs';

/** 75 → "01:15", 3725 → "1:02:05" (hours only when the video is that long). */
export function clock(sec: number, long = false): string {
  const s = Math.max(0, Math.round(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  const mm = String(m).padStart(2, '0');
  const ss = String(r).padStart(2, '0');
  return long || h > 0 ? `${String(h).padStart(2, '0')}:${mm}:${ss}` : `${mm}:${ss}`;
}

const MIN_CLIP = 1;

export function ClipTrimmer({ duration, start, end, onChange, thumbnail }: { duration: number; start: number; end: number; onChange: (start: number, end: number) => void; thumbnail?: string | null }) {
  const track = useRef<HTMLDivElement>(null);
  const drag = useRef<'start' | 'end' | null>(null);
  const long = duration >= 3600;
  const { url: strip } = useThumbnail(thumbnail);

  const timeAt = (clientX: number) => {
    const r = track.current!.getBoundingClientRect();
    return Math.round(Math.max(0, Math.min(1, (clientX - r.left) / r.width)) * duration);
  };
  const set = (which: 'start' | 'end', t: number) => {
    if (which === 'start') onChange(Math.max(0, Math.min(t, end - MIN_CLIP)), end);
    else onChange(start, Math.min(duration, Math.max(t, start + MIN_CLIP)));
  };
  const onKey = (which: 'start' | 'end') => (e: KeyboardEvent) => {
    const step = e.shiftKey ? 10 : 1;
    const cur = which === 'start' ? start : end;
    if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') set(which, cur - step);
    else if (e.key === 'ArrowRight' || e.key === 'ArrowUp') set(which, cur + step);
    else if (e.key === 'Home') set(which, 0);
    else if (e.key === 'End') set(which, duration);
    else return;
    e.preventDefault();
  };

  const a = (start / duration) * 100;
  const b = (end / duration) * 100;

  return (
    <div className="flex flex-col gap-3" data-testid="clip-trimmer">
      <div className="flex items-center gap-2">
        <span data-testid="clip-length" className="inline-flex items-center gap-1.5 text-small font-medium tabular-nums text-fg">
          <Scissors className="size-3.5" /> Selected {clock(end - start, long)}
        </span>
        <span className="text-small text-subtle">of {clock(duration, long)}</span>
      </div>

      <div
        ref={track}
        data-testid="trim-track"
        className="relative h-14 touch-none overflow-hidden rounded-lg border border-line bg-raised select-none"
        style={strip ? { backgroundImage: `url("${strip}")`, backgroundSize: 'auto 100%', backgroundRepeat: 'repeat-x', backgroundPosition: 'left center' } : undefined}
        onPointerDown={(e) => {
          const t = timeAt(e.clientX);
          drag.current = Math.abs(t - start) <= Math.abs(t - end) ? 'start' : 'end';
          e.currentTarget.setPointerCapture(e.pointerId);
          set(drag.current, t);
        }}
        onPointerMove={(e) => drag.current && set(drag.current, timeAt(e.clientX))}
        onPointerUp={() => (drag.current = null)}
        onPointerCancel={() => (drag.current = null)}
      >
        {/* Dim everything outside the clip. */}
        <div className="pointer-events-none absolute inset-y-0 left-0 bg-canvas/75" style={{ width: `${a}%` }} />
        <div className="pointer-events-none absolute inset-y-0 right-0 bg-canvas/75" style={{ width: `${100 - b}%` }} />
        <div className="pointer-events-none absolute inset-y-0 border-y-[3px] border-accent" style={{ left: `${a}%`, width: `${Math.max(0, b - a)}%` }} />
        {(['start', 'end'] as const).map((w) => {
          const p = w === 'start' ? a : b;
          const v = w === 'start' ? start : end;
          return (
            <span
              key={w}
              role="slider"
              tabIndex={0}
              data-testid={`trim-${w}`}
              aria-label={w === 'start' ? 'Clip start' : 'Clip end'}
              aria-valuemin={0}
              aria-valuemax={Math.round(duration)}
              aria-valuenow={Math.round(v)}
              aria-valuetext={clock(v, long)}
              onKeyDown={onKey(w)}
              className="absolute inset-y-0 z-10 -ml-4 flex w-8 cursor-ew-resize items-center justify-center outline-none focus-visible:[&>span]:ring-2 focus-visible:[&>span]:ring-accent/60"
              style={{ left: `${p}%` }}
            >
              <span className={cx('flex h-full w-3.5 items-center justify-center bg-accent', w === 'start' ? 'rounded-l-lg' : 'rounded-r-lg')}>
                <span className="h-5 w-0.5 rounded-full bg-white/85" />
              </span>
            </span>
          );
        })}
      </div>

      <div className="grid grid-cols-2 gap-2">
        <TimeField label="Start" value={start} long={long} onCommit={(t) => set('start', t)} testId="trim-start-input" />
        <TimeField label="End" value={end} long={long} onCommit={(t) => set('end', t)} testId="trim-end-input" />
      </div>
    </div>
  );
}

function TimeField({ label, value, long, onCommit, testId }: { label: string; value: number; long: boolean; onCommit: (t: number) => void; testId: string }) {
  const [text, setText] = useState(clock(value, long));
  const [bad, setBad] = useState(false);
  useEffect(() => {
    setText(clock(value, long));
    setBad(false);
  }, [value, long]);
  const commit = () => {
    const t = parseTimestamp(text);
    if (t == null) return setBad(true);
    setBad(false);
    onCommit(t);
  };
  return (
    <label className="flex flex-col gap-1">
      <span className="text-small font-medium text-subtle">{label}</span>
      <input
        data-testid={testId}
        inputMode="numeric"
        className={cx('input text-center font-mono', bad && 'border-err/60')}
        value={text}
        placeholder={long ? 'HH:MM:SS' : 'MM:SS'}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), commit())}
      />
    </label>
  );
}
