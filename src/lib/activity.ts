// Every task the app runs (downloads, conversions, OCR, model downloads…), in
// one place: the status bar shows the running ones, Activity keeps the history.
import { useSyncExternalStore } from 'react';
import { logEvent } from './diag';
import { errMsg, uid } from './format';
import type { ModuleId } from './nav';
import { activityList, readLocal, type ActivityItem } from './schema';

export type { ActivityItem } from './schema';

export interface Task extends ActivityItem {
  /** 0-100, or null while the length is unknown. */
  percent: number | null;
  detail?: string;
  cancel?: () => void;
  cancelling?: boolean;
  /** Finished text that can be copied from the status bar. */
  copy?: string;
}

const KEY = 'mk.activity';
const MAX = 100;

let running: Task[] = [];
let history: ActivityItem[] = typeof localStorage === 'undefined' ? [] : readLocal(KEY, activityList, []);
/** Most recent finished task, shown in the status bar until dismissed. */
let last: Task | null = null;
interface Snapshot {
  running: Task[];
  history: ActivityItem[];
  last: Task | null;
}
let snapshot: Snapshot = { running, history, last };
const listeners = new Set<() => void>();

function emit() {
  snapshot = { running, history, last };
  listeners.forEach((l) => l());
}

export const useActivity = () =>
  useSyncExternalStore(
    (cb) => (listeners.add(cb), () => void listeners.delete(cb)),
    () => snapshot,
  );
export const getActivity = () => snapshot;

function save() {
  try {
    localStorage.setItem(KEY, JSON.stringify(history));
  } catch {
    /* storage full: the list still works for this session */
  }
}

/** Thrown out of a task's progress callback once the person pressed Cancel. */
export class Cancelled extends Error {
  constructor() {
    super('Cancelled');
    this.name = 'AbortError';
  }
}
export const isCancelled = (e: unknown) => e instanceof Cancelled || errMsg(e) === 'Cancelled' || (e instanceof DOMException && e.name === 'AbortError');

export interface TaskInfo {
  id?: string;
  title: string;
  module: ModuleId;
  tool?: string;
  cancel?: () => void;
}

export interface TaskHandle {
  id: string;
  signal: AbortSignal;
  /** Report progress (0-1). Throws once cancelled, which unwinds the work. */
  tick: (fraction: number | null, detail?: string) => void;
}

export function beginTask(info: TaskInfo): string {
  const id = info.id ?? uid('task');
  const t: Task = { id, title: info.title, module: info.module, tool: info.tool, status: 'running', startedAt: Date.now(), percent: null, cancel: info.cancel };
  running = [...running.filter((x) => x.id !== id), t];
  emit();
  return id;
}

export function updateTask(id: string, p: Partial<Pick<Task, 'percent' | 'detail' | 'title'>>) {
  const cur = running.find((t) => t.id === id);
  if (!cur || (Object.keys(p) as (keyof typeof p)[]).every((k) => cur[k] === p[k])) return;
  running = running.map((t) => (t.id === id ? { ...t, ...p } : t));
  emit();
}

export function endTask(id: string, r: { status: 'done' | 'error' | 'cancelled'; message?: string; path?: string; size?: number; copy?: string }) {
  const t = running.find((x) => x.id === id);
  if (!t) return;
  running = running.filter((x) => x.id !== id);
  const { copy, ...stored } = r;
  const item: ActivityItem = { id, title: t.title, module: t.module, tool: t.tool, startedAt: t.startedAt, endedAt: Date.now(), ...stored, message: r.message?.slice(0, 400) };
  history = [item, ...history.filter((h) => h.id !== id)].slice(0, MAX);
  last = { ...item, percent: 100, copy };
  save();
  emit();
  if (r.status === 'error') logEvent('error', `task.${t.module}`, r.message ?? 'failed');
}

export function cancelTask(id: string) {
  const t = running.find((x) => x.id === id);
  if (!t || t.cancelling) return;
  running = running.map((x) => (x.id === id ? { ...x, cancelling: true } : x));
  emit();
  t.cancel?.();
}

/** Run work as a visible, cancellable task. Rethrows, so callers keep their own error handling. */
export async function runTask<T>(info: Omit<TaskInfo, 'id' | 'cancel'>, work: (t: TaskHandle) => Promise<T>, result?: (r: T) => { path?: string; size?: number; copy?: string; message?: string }): Promise<T> {
  const ctl = new AbortController();
  const id = beginTask({ ...info, cancel: () => ctl.abort() });
  const tick: TaskHandle['tick'] = (f, detail) => {
    if (ctl.signal.aborted) throw new Cancelled();
    updateTask(id, { percent: f === null ? null : Math.max(0, Math.min(100, f * 100)), detail });
  };
  try {
    const r = await work({ id, signal: ctl.signal, tick });
    if (ctl.signal.aborted) throw new Cancelled();
    endTask(id, { status: 'done', ...result?.(r) });
    return r;
  } catch (e) {
    const c = ctl.signal.aborted || isCancelled(e);
    endTask(id, c ? { status: 'cancelled' } : { status: 'error', message: errMsg(e) });
    throw c ? new Cancelled() : e;
  }
}

/** Attach a saved file to a finished task, so "Show in folder" works from the status bar. */
export function attachPath(id: string | null, path: string) {
  if (!id) return;
  history = history.map((h) => (h.id === id ? { ...h, path } : h));
  if (last?.id === id) last = { ...last, path };
  save();
  emit();
}

export function dismissLast() {
  last = null;
  emit();
}

export function clearHistory() {
  history = [];
  last = null;
  save();
  emit();
}

/** Result of a task that ended in a save dialog; closing the dialog cancels the task. */
export function saved(path: string | null, size?: number): { path: string; size?: number } {
  if (!path) throw new Cancelled();
  return { path, size };
}
