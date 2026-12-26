export function formatBytes(n: number | null | undefined, digits = 1): string {
  if (n == null || !Number.isFinite(n)) return '—';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0;
  let v = n;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${i === 0 ? v.toFixed(0) : v.toFixed(digits)} ${units[i]}`;
}

export function formatDuration(sec: number | null | undefined): string {
  if (sec == null || !Number.isFinite(sec)) return '—';
  const s = Math.max(0, Math.round(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}` : `${m}:${String(r).padStart(2, '0')}`;
}

/** Seconds -> "HH:MM:SS(.mmm)" */
export function toTimestamp(sec: number, withMs = false): string {
  // Work in whole milliseconds, so 1.9996 becomes 00:00:02 and never "01.1000".
  const total = withMs ? Math.round(Math.max(0, sec) * 1000) : Math.floor(Math.max(0, sec)) * 1000;
  const s = Math.floor(total / 1000);
  const ms = total % 1000;
  const base = [Math.floor(s / 3600), Math.floor((s % 3600) / 60), s % 60].map((n) => String(n).padStart(2, '0')).join(':');
  return ms ? `${base}.${String(ms).padStart(3, '0')}` : base;
}

/** "HH:MM:SS(.ms)" / "MM:SS" / "SS" -> seconds, or null when invalid. */
export function parseTimestamp(t: string): number | null {
  const parts = t.trim().split(':');
  if (!t.trim() || parts.length > 3) return null;
  let total = 0;
  for (const p of parts) {
    if (!/^\d+(\.\d+)?$/.test(p.trim())) return null;
    total = total * 60 + Number(p);
  }
  return total;
}

export function savings(before: number, after: number): string {
  if (!before) return '—';
  const pct = (1 - after / before) * 100;
  return `${pct >= 0 ? '−' : '+'}${Math.abs(pct).toFixed(1)}%`;
}

export function formatSpeed(bps: number | null | undefined): string {
  if (!bps) return '—';
  return `${formatBytes(bps)}/s`;
}

export function uid(prefix = 'id'): string {
  return `${prefix}-${crypto.randomUUID().slice(0, 8)}`;
}

export function errMsg(e: unknown): string {
  if (e instanceof Error) return e.message;
  if (typeof e === 'string') return e;
  try {
    return JSON.stringify(e);
  } catch {
    return String(e);
  }
}
