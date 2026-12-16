// Smart clipboard: a local-only history of what was copied (in this app or,
// when the window regains focus, anywhere on the system), type detection, and
// the 1-click handoffs that route a clipboard item into the right tool.
//
// Nothing here ever leaves the device. History lives in localStorage; full
// images are kept in memory for the session and persisted as small previews.
import { useSyncExternalStore } from 'react';
import { readImage, readText, writeImage } from '@tauri-apps/plugin-clipboard-manager';
import { Image } from '@tauri-apps/api/image';
import { rgbaToPng } from './clipboardImage';
import { copyListeners, isTauri } from './tauri';

export type ClipKind = 'url' | 'json' | 'jwt' | 'base64' | 'color' | 'text' | 'image';

export interface ClipItem {
  id: string;
  kind: ClipKind;
  /** Text content (all kinds except image). */
  text?: string;
  /** Small data-URL preview for images (persisted). */
  preview?: string;
  width?: number;
  height?: number;
  pinned?: boolean;
  at: number;
}

const HISTORY_KEY = 'mk.clip.history';
const PAUSE_KEY = 'mk.clip.paused';
const PERSIST_KEY = 'mk.clip.persist';
const LIMIT = 150;
const MAX_TEXT = 100_000;

// ------------------------------------------------------------------ detect

const URL_RE = /^https?:\/\/[^\s/$.?#].[^\s]*$/i;
const JWT_RE = /^eyJ[A-Za-z0-9_-]+\.eyJ[A-Za-z0-9_-]*\.[A-Za-z0-9_-]*$/;
const COLOR_RE = /^(#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})|rgba?\([^)]{5,40}\)|hsla?\([^)]{5,40}\))$/i;
const B64_RE = /^[A-Za-z0-9+/_-]+={0,2}$/;

function looksLikeBase64(t: string): boolean {
  if (t.length < 12 || t.length > MAX_TEXT || !B64_RE.test(t) || /^\d+$/.test(t) || /^[a-z]+$/i.test(t)) return false;
  try {
    const norm = t.replace(/-/g, '+').replace(/_/g, '/');
    const bin = atob(norm + '='.repeat((4 - (norm.length % 4)) % 4));
    const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    // Mostly printable → real encoded text, not a random identifier.
    const printable = text.replace(/[\x20-\x7e\n\r\t -￿]/g, '').length;
    return text.length >= 4 && printable / text.length < 0.05;
  } catch {
    return false;
  }
}

/** Classify a clipboard string. */
export function detectKind(raw: string): Exclude<ClipKind, 'image'> {
  const t = raw.trim();
  if (!t) return 'text';
  if (URL_RE.test(t)) return 'url';
  if (JWT_RE.test(t)) return 'jwt';
  if (COLOR_RE.test(t)) return 'color';
  if ((t.startsWith('{') && t.endsWith('}')) || (t.startsWith('[') && t.endsWith(']'))) {
    try {
      JSON.parse(t);
      return 'json';
    } catch {
      /* not JSON */
    }
  }
  if (looksLikeBase64(t)) return 'base64';
  return 'text';
}

export const KIND_LABEL: Record<ClipKind, string> = {
  url: 'Link',
  json: 'JSON',
  jwt: 'JWT',
  base64: 'Base64',
  color: 'Color',
  text: 'Text',
  image: 'Image',
};

// ------------------------------------------------------------------- store

interface State {
  items: ClipItem[];
  paused: boolean;
  persist: boolean;
  /** Latest detection for the smart banner (cleared when dismissed). */
  detected: ClipItem | null;
}

function loadItems(): ClipItem[] {
  try {
    if (localStorage.getItem(PERSIST_KEY) === '0') return [];
    const v = JSON.parse(localStorage.getItem(HISTORY_KEY) || '[]');
    return Array.isArray(v) ? v.slice(0, LIMIT) : [];
  } catch {
    return [];
  }
}

let state: State = {
  items: typeof localStorage !== 'undefined' ? loadItems() : [],
  paused: typeof localStorage !== 'undefined' && localStorage.getItem(PAUSE_KEY) === '1',
  persist: typeof localStorage === 'undefined' || localStorage.getItem(PERSIST_KEY) !== '0',
  detected: null,
};
const listeners = new Set<() => void>();
/** Full-resolution images for this session, by item id. */
const images = new Map<string, Blob>();
let lastSeen = '';

function set(next: Partial<State>) {
  state = { ...state, ...next };
  if ('items' in next) save();
  listeners.forEach((l) => l());
}

let saveTimer = 0;
function save() {
  window.clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => {
    try {
      if (state.persist) localStorage.setItem(HISTORY_KEY, JSON.stringify(state.items));
      else localStorage.removeItem(HISTORY_KEY);
    } catch {
      // Quota: drop image previews from unpinned items and retry once.
      const slim = state.items.map((i) => (i.kind === 'image' && !i.pinned ? { ...i, preview: undefined } : i));
      try {
        localStorage.setItem(HISTORY_KEY, JSON.stringify(slim));
      } catch {
        /* give up silently: history still works for the session */
      }
    }
  }, 250);
}

const subscribe = (cb: () => void) => {
  listeners.add(cb);
  return () => listeners.delete(cb);
};

export function useClipboardState(): State {
  return useSyncExternalStore(subscribe, () => state);
}

export const clipboardStore = {
  get: () => state,
  setPaused(paused: boolean) {
    localStorage.setItem(PAUSE_KEY, paused ? '1' : '0');
    set({ paused });
  },
  setPersist(persist: boolean) {
    localStorage.setItem(PERSIST_KEY, persist ? '1' : '0');
    set({ persist, items: state.items });
  },
  togglePin(id: string) {
    set({ items: state.items.map((i) => (i.id === id ? { ...i, pinned: !i.pinned } : i)) });
  },
  remove(id: string) {
    images.delete(id);
    set({ items: state.items.filter((i) => i.id !== id), detected: state.detected?.id === id ? null : state.detected });
  },
  /** Clears everything except pinned items. */
  clear() {
    for (const i of state.items) if (!i.pinned) images.delete(i.id);
    set({ items: state.items.filter((i) => i.pinned), detected: null });
  },
  dismiss() {
    set({ detected: null });
  },
  imageOf(id: string): Blob | undefined {
    return images.get(id);
  },
};

const newId = () => (crypto.randomUUID?.() ?? `${Date.now()}-${Math.random()}`).slice(0, 18);

/** Record a text clip. Returns the item (existing one moved to the top on repeats). */
export function recordText(text: string, opts: { detect?: boolean } = {}): ClipItem | null {
  const t = text.length > MAX_TEXT ? text.slice(0, MAX_TEXT) : text;
  if (!t.trim()) return null;
  lastSeen = `t:${t}`;
  const existing = state.items.find((i) => i.text === t);
  const item: ClipItem = existing ? { ...existing, at: Date.now() } : { id: newId(), kind: detectKind(t), text: t, at: Date.now() };
  if (!state.paused) set({ items: [item, ...state.items.filter((i) => i.id !== item.id)].slice(0, LIMIT) });
  if (opts.detect) set({ detected: item });
  return item;
}

/** A note typed by the user: saved pinned, even while clipboard tracking is paused. */
export function addNote(text: string): ClipItem | null {
  const t = text.trim().slice(0, MAX_TEXT);
  if (!t) return null;
  const item: ClipItem = { id: newId(), kind: detectKind(t), text: t, at: Date.now(), pinned: true };
  set({ items: [item, ...state.items.filter((i) => i.text !== t)].slice(0, LIMIT) });
  return item;
}

async function previewOf(blob: Blob): Promise<{ preview: string; width: number; height: number }> {
  const bmp = await createImageBitmap(blob);
  const scale = Math.min(1, 240 / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(bmp.width * scale));
  c.height = Math.max(1, Math.round(bmp.height * scale));
  c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height);
  const out = { preview: c.toDataURL('image/webp', 0.8), width: bmp.width, height: bmp.height };
  bmp.close();
  return out;
}

/** Record an image clip (screenshot, copied picture). */
export async function recordImage(blob: Blob, opts: { detect?: boolean; signature?: string } = {}): Promise<ClipItem | null> {
  try {
    const { preview, width, height } = await previewOf(blob);
    lastSeen = opts.signature ?? `i:${width}x${height}:${blob.size}`;
    const item: ClipItem = { id: newId(), kind: 'image', preview, width, height, at: Date.now() };
    images.set(item.id, blob);
    if (!state.paused) set({ items: [item, ...state.items].slice(0, LIMIT) });
    if (opts.detect) set({ detected: item });
    return item;
  } catch {
    return null;
  }
}

/** The image of an item as a File (full resolution when still in memory). */
export async function clipImageFile(item: ClipItem): Promise<File | null> {
  const blob = images.get(item.id) ?? (item.preview ? await (await fetch(item.preview)).blob() : null);
  if (!blob) return null;
  const ext = blob.type === 'image/webp' ? 'webp' : 'png';
  return new File([blob], `clipboard-${new Date(item.at).toISOString().slice(0, 19).replace(/[:T]/g, '-')}.${ext}`, { type: blob.type || 'image/png' });
}

// -------------------------------------------------------- system clipboard

/** Reads the system clipboard (text first, then image). Never throws. */
export async function readSystemClipboard(): Promise<{ text?: string; image?: Blob; signature?: string }> {
  if (isTauri) {
    try {
      const text = await readText();
      if (text && text.trim()) return { text };
    } catch {
      /* not text */
    }
    try {
      const img = await readImage();
      const { width, height } = await img.size();
      const rgba = await img.rgba();
      // Cheap signature so the same screenshot isn't re-added on every focus.
      let h = 0;
      for (let i = 0; i < rgba.length; i += 997) h = (h * 31 + rgba[i]) | 0;
      const signature = `i:${width}x${height}:${h}`;
      if (signature === lastSeen) return { signature };
      return { image: await rgbaToPng(rgba, width, height), signature };
    } catch {
      return {};
    }
  }
  try {
    if (navigator.clipboard?.read) {
      for (const item of await navigator.clipboard.read()) {
        const type = item.types.find((t) => t.startsWith('image/'));
        if (type) return { image: await item.getType(type) };
        if (item.types.includes('text/plain')) return { text: await (await item.getType('text/plain')).text() };
      }
    }
  } catch {
    /* permission denied or unsupported */
  }
  try {
    return { text: await navigator.clipboard.readText() };
  } catch {
    return {};
  }
}

/**
 * Inspect the clipboard (on window focus): new content is added to history and
 * surfaced to the smart banner. Does nothing while tracking is paused.
 */
export async function syncFromSystem(): Promise<void> {
  if (state.paused) return;
  const r = await readSystemClipboard();
  if (r.text !== undefined) {
    if (`t:${r.text}` === lastSeen) return;
    recordText(r.text, { detect: true });
  } else if (r.image) {
    if (r.signature && r.signature === lastSeen) return;
    await recordImage(r.image, { detect: true, signature: r.signature });
  }
}

// Everything the app itself copies lands in history (without a banner).
copyListeners.add((text) => void recordText(text));

/** Write an image (PNG blob) to the system clipboard. */
export async function writeImageBlob(blob: Blob): Promise<void> {
  try {
    if (typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write) {
      await navigator.clipboard.write([new ClipboardItem({ [blob.type || 'image/png']: blob })]);
      return;
    }
  } catch (e) {
    if (!isTauri) throw e;
  }
  if (!isTauri) throw new Error('Copying images is not supported here');

  const bmp = await createImageBitmap(blob);
  const c = document.createElement('canvas');
  c.width = bmp.width;
  c.height = bmp.height;
  const g = c.getContext('2d')!;
  g.drawImage(bmp, 0, 0);
  bmp.close();
  const data = g.getImageData(0, 0, c.width, c.height).data;
  const img = await Image.new(new Uint8Array(data.buffer), c.width, c.height);
  await writeImage(img);
}
