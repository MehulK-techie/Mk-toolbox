// Cron (5-field, Vixie semantics) parser, English explanation and next runs.

const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
const DAYS = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];
const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

export const MACROS: Record<string, string> = {
  '@yearly': '0 0 1 1 *',
  '@annually': '0 0 1 1 *',
  '@monthly': '0 0 1 * *',
  '@weekly': '0 0 * * 0',
  '@daily': '0 0 * * *',
  '@midnight': '0 0 * * *',
  '@hourly': '0 * * * *',
};

interface Field {
  values: Set<number>;
  any: boolean;
  raw: string;
}

export interface Cron {
  minute: Field;
  hour: Field;
  dom: Field;
  month: Field;
  dow: Field;
}

function parseField(raw: string, min: number, max: number, names?: string[], isDow = false): Field {
  const values = new Set<number>();
  const val = (t: string) => {
    const up = t.toUpperCase();
    const idx = names?.indexOf(up) ?? -1;
    const n = idx >= 0 ? idx + (names === MONTHS ? 1 : 0) : Number(t);
    if (!Number.isInteger(n)) throw new Error(`"${t}" is not a number`);
    const v = isDow && n === 7 ? 0 : n;
    if (v < min || v > max) throw new Error(`${t} is outside ${min}–${max}`);
    return v;
  };
  for (const part of raw.split(',')) {
    const [range, stepS] = part.split('/');
    const step = stepS === undefined ? 1 : Number(stepS);
    if (!Number.isInteger(step) || step < 1) throw new Error(`Bad step in "${part}"`);
    let a: number;
    let b: number;
    if (range === '*' || range === '?') {
      a = min;
      b = isDow ? 6 : max;
    } else if (range.includes('-')) {
      const [x, y] = range.split('-');
      a = val(x);
      b = val(y);
      if (isDow && y === '7') b = 6;
      if (b < a) throw new Error(`Range "${range}" goes backwards`);
    } else {
      a = val(range);
      b = stepS === undefined ? a : isDow ? 6 : max;
    }
    for (let i = a; i <= b; i += step) values.add(i);
  }
  return { values, any: raw === '*' || raw === '?', raw };
}

export function parseCron(expr: string): Cron {
  const e = MACROS[expr.trim().toLowerCase()] ?? expr.trim();
  const parts = e.split(/\s+/);
  if (parts.length !== 5) throw new Error(`Expected 5 fields (minute hour day month weekday), got ${parts.length}`);
  return {
    minute: parseField(parts[0], 0, 59),
    hour: parseField(parts[1], 0, 23),
    dom: parseField(parts[2], 1, 31),
    month: parseField(parts[3], 1, 12, MONTHS),
    dow: parseField(parts[4], 0, 7, DAYS, true),
  };
}

function matches(c: Cron, d: Date): boolean {
  if (!c.minute.values.has(d.getMinutes()) || !c.hour.values.has(d.getHours()) || !c.month.values.has(d.getMonth() + 1)) return false;
  const domOk = c.dom.values.has(d.getDate());
  const dowOk = c.dow.values.has(d.getDay());
  // Vixie cron: when both day fields are restricted, either may match.
  if (!c.dom.any && !c.dow.any) return domOk || dowOk;
  return domOk && dowOk;
}

export function nextRuns(c: Cron, count = 6, from = new Date()): Date[] {
  const out: Date[] = [];
  const d = new Date(from);
  d.setSeconds(0, 0);
  d.setMinutes(d.getMinutes() + 1);
  for (let i = 0; i < 60 * 24 * 366 * 2 && out.length < count; i++) {
    if (matches(c, d)) out.push(new Date(d));
    d.setMinutes(d.getMinutes() + 1);
  }
  return out;
}

const pad = (n: number) => String(n).padStart(2, '0');
const list = (xs: string[]) => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);

function stepOf(f: Field): number | null {
  const m = f.raw.match(/^\*\/(\d+)$/);
  return m ? Number(m[1]) : null;
}

function ranged(f: Field, names: (n: number) => string): string {
  const m = f.raw.match(/^(\w+)-(\w+)$/);
  if (m) {
    const vs = [...f.values].sort((a, b) => a - b);
    return `${names(vs[0])} through ${names(vs[vs.length - 1])}`;
  }
  return list([...f.values].sort((a, b) => a - b).map(names));
}

/** Human-readable description, e.g. "At 09:30, Monday through Friday". */
export function explainCron(c: Cron): string {
  const parts: string[] = [];
  const ms = stepOf(c.minute);
  const hs = stepOf(c.hour);
  const singleMin = c.minute.values.size === 1 ? [...c.minute.values][0] : null;
  const hours = [...c.hour.values].sort((a, b) => a - b);

  if (c.minute.any && c.hour.any) parts.push('Every minute');
  else if (ms && c.hour.any) parts.push(`Every ${ms} minutes`);
  else if (singleMin !== null && c.hour.any) parts.push(singleMin === 0 ? 'Every hour, on the hour' : `At minute ${singleMin} past every hour`);
  else if (singleMin !== null && hs) parts.push(`At minute ${singleMin} past every ${hs} hours`);
  else if (singleMin !== null && hours.length <= 6) parts.push(`At ${list(hours.map((h) => `${pad(h)}:${pad(singleMin)}`))}`);
  else {
    parts.push(ms ? `Every ${ms} minutes` : c.minute.any ? 'Every minute' : `At minute ${ranged(c.minute, String)}`);
    if (!c.hour.any) parts.push(hs ? `past every ${hs} hours` : `past hour ${ranged(c.hour, String)}`);
  }

  const dayParts: string[] = [];
  if (!c.dom.any) {
    const ds = stepOf(c.dom);
    dayParts.push(ds ? `every ${ds} days` : `on day ${ranged(c.dom, String)} of the month`);
  }
  if (!c.dow.any) dayParts.push(c.dow.values.size === 5 && [1, 2, 3, 4, 5].every((d) => c.dow.values.has(d)) ? 'on weekdays' : `on ${ranged(c.dow, (n) => DAY_NAMES[n])}`);
  if (dayParts.length) parts.push(dayParts.join(!c.dom.any && !c.dow.any ? ' or ' : ', '));
  if (!c.month.any) parts.push(`in ${ranged(c.month, (n) => MONTH_NAMES[n - 1])}`);
  return parts.join(', ');
}
