// Recent activity: files the user saved or downloaded, newest first, so Home
// can reopen them in one tap. Kept in localStorage (paths and names only).
import { useSyncExternalStore } from 'react';
import type { Intent, ModuleId } from './nav';

export type RecentKind = 'pdf' | 'video' | 'audio' | 'image' | 'text' | 'file';

export interface RecentItem {
  id: string;
  kind: RecentKind;
  title: string;
  /** Absolute path on desktop; just a file name in a browser. */
  path?: string;
  module: ModuleId;
  tool?: string;
  intent?: Intent;
  detail?: string;
  at: number;
}

const KEY = 'mk.recent';
const MAX = 24;
const listeners = new Set<() => void>();

function load(): RecentItem[] {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) || '[]');
    return Array.isArray(v) ? (v as RecentItem[]).slice(0, MAX) : [];
  } catch {
    return [];
  }
}

let items: RecentItem[] = typeof localStorage !== 'undefined' ? load() : [];

/** Which module is on screen: App keeps this current so saves can be attributed. */
let activeModule: ModuleId = 'home';
let activeTool: string | undefined;
export function setActiveView(m: ModuleId, tool?: string) {
  activeModule = m;
  activeTool = tool;
}

export function kindFromName(name: string): RecentKind {
  const ext = name.toLowerCase().split('.').pop() ?? '';
  if (ext === 'pdf') return 'pdf';
  if (['mp4', 'mkv', 'webm', 'mov', 'm4v', 'gif'].includes(ext)) return 'video';
  if (['mp3', 'm4a', 'aac', 'wav', 'flac', 'ogg', 'opus'].includes(ext)) return 'audio';
  if (['png', 'jpg', 'jpeg', 'webp', 'avif', 'ico', 'bmp', 'svg'].includes(ext)) return 'image';
  if (['txt', 'md', 'srt', 'vtt', 'json', 'csv', 'yaml', 'yml', 'html'].includes(ext)) return 'text';
  return 'file';
}

const baseName = (p: string) => p.split(/[\\/]/).pop() || p;

export function addRecent(entry: Omit<RecentItem, 'id' | 'at' | 'kind' | 'module' | 'title'> & Partial<Pick<RecentItem, 'kind' | 'module' | 'title'>>) {
  const title = entry.title ?? (entry.path ? baseName(entry.path) : 'Untitled');
  const item: RecentItem = {
    id: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
    at: Date.now(),
    kind: entry.kind ?? kindFromName(entry.path ?? title),
    module: entry.module ?? activeModule,
    tool: entry.tool ?? (entry.module ? undefined : activeTool),
    title,
    path: entry.path,
    intent: entry.intent,
    detail: entry.detail,
  };
  items = [item, ...items.filter((i) => !(item.path && i.path === item.path))].slice(0, MAX);
  try {
    localStorage.setItem(KEY, JSON.stringify(items));
  } catch {
    /* storage full: keep the in-memory list */
  }
  listeners.forEach((l) => l());
}

export function removeRecent(id: string) {
  items = items.filter((i) => i.id !== id);
  localStorage.setItem(KEY, JSON.stringify(items));
  listeners.forEach((l) => l());
}

export function clearRecent() {
  items = [];
  localStorage.removeItem(KEY);
  listeners.forEach((l) => l());
}

function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

export function useRecent(): RecentItem[] {
  return useSyncExternalStore(subscribe, () => items);
}
