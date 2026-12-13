import { useEffect, useMemo, useState } from 'react';
import { CalendarClock } from 'lucide-react';
import { CopyButton, Field } from '../../components/ui';
import { useIntent } from '../../lib/nav';
import { explainCron, MACROS, nextRuns, parseCron } from '../../lib/cron';

const EXAMPLES: [string, string][] = [
  ['*/15 * * * *', 'Every 15 minutes'],
  ['0 * * * *', 'Hourly'],
  ['30 9 * * 1-5', 'Weekdays 09:30'],
  ['0 0 * * 0', 'Weekly, Sunday'],
  ['0 0 1 * *', 'Monthly'],
  ['0 18 * * FRI', 'Friday 18:00'],
];

export default function CronTool() {
  const intent = useIntent('dev', 'cron');
  const [expr, setExpr] = useState('30 9 * * 1-5');
  useEffect(() => {
    if (intent?.data.expr) setExpr(intent.data.expr);
  }, [intent?.seq]);

  const res = useMemo(() => {
    try {
      const c = parseCron(expr);
      return { text: explainCron(c), runs: nextRuns(c, 8), error: null };
    } catch (e) {
      return { text: '', runs: [], error: e instanceof Error ? e.message : String(e) };
    }
  }, [expr]);

  const fields = (MACROS[expr.trim().toLowerCase()] ?? expr.trim()).split(/\s+/);

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto p-4 md:p-6">
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-4">
        <Field label="Cron expression" hint="minute hour day month weekday">
          <div className="flex gap-2">
            <input className="input h-11 font-mono text-[15px]" spellCheck={false} value={expr} onChange={(e) => setExpr(e.target.value)} />
            <CopyButton text={expr} size="md" />
          </div>
        </Field>
        <div className="grid grid-cols-5 gap-1.5 text-center">
          {['minute', 'hour', 'day', 'month', 'weekday'].map((label, i) => (
            <div key={label} className="rounded-lg border border-line bg-panel px-1 py-2">
              <div className="truncate font-mono text-[13px] text-accent">{fields[i] ?? '?'}</div>
              <div className="text-[10.5px] text-subtle">{label}</div>
            </div>
          ))}
        </div>
        <div className="card flex items-start gap-3 p-4">
          <CalendarClock className="mt-0.5 size-5 shrink-0 text-accent" />
          {res.error ? <span className="text-[13px] text-err">{res.error}</span> : <span className="text-[15px] font-medium">{res.text}</span>}
        </div>
        {res.runs.length > 0 && (
          <div className="card overflow-hidden">
            <div className="label border-b border-line px-4 py-2.5">Next runs (your local time)</div>
            {res.runs.map((d, i) => (
              <div key={i} className="flex items-center justify-between border-b border-line px-4 py-2 font-mono text-[12.5px] last:border-b-0">
                <span>{d.toLocaleString(undefined, { weekday: 'short', year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</span>
                <span className="text-subtle">{i === 0 ? 'next' : ''}</span>
              </div>
            ))}
          </div>
        )}
        <div className="flex flex-wrap gap-1.5">
          {EXAMPLES.map(([e, l]) => (
            <button key={e} type="button" onClick={() => setExpr(e)} className="flex h-8 items-center gap-2 rounded-lg border border-line bg-panel-2 px-2.5 text-[11.5px] text-muted hover:text-fg">
              <span className="font-mono text-fg">{e}</span>
              <span className="hidden sm:inline">{l}</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
