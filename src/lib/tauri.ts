// Typed bridge to the Rust backend and the Tauri plugins, with graceful
// fallbacks so the UI can still be developed in a plain browser (`npm run dev`).
import { invoke as tauriInvoke } from '@tauri-apps/api/core';
import { addRecent, kindFromName } from './recent';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import { convertFileSrc } from '@tauri-apps/api/core';
import { writeText } from '@tauri-apps/plugin-clipboard-manager';
import { confirmAction } from './confirm';

/** File type offered in a native dialog. */
export interface DialogFilter {
  name: string;
  extensions: string[];
}

export const isTauri = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

export function invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  if (!isTauri) return Promise.reject(new Error('This feature needs the MK Toolbox desktop app'));
  return tauriInvoke<T>(cmd, args);
}

/** Invoke with a raw binary body (no JSON number arrays over IPC). */
export function invokeRaw<T>(cmd: string, body: Uint8Array, headers: Record<string, string>): Promise<T> {
  if (!isTauri) return Promise.reject(new Error('This feature needs the MK Toolbox desktop app'));
  return tauriInvoke<T>(cmd, body, { headers });
}

export function onEvent<T>(name: string, cb: (payload: T) => void): Promise<UnlistenFn> {
  if (!isTauri) return Promise.resolve(() => {});
  return listen<T>(name, (e) => cb(e.payload));
}

// ------------------------------------------------------------------ system

export type BinaryName = 'yt-dlp' | 'ffmpeg' | 'tesseract' | 'whisper';
export interface BinaryStatus {
  name: BinaryName;
  found: boolean;
  path: string | null;
  version: string | null;
  source?: 'bundled' | 'system' | null;
}
export interface SystemReport {
  os: 'linux' | 'windows' | 'macos' | string;
  binaries: BinaryStatus[];
  localsend: boolean;
}

export const api = {
  checkBinaries: () => invoke<SystemReport>('check_binaries'),
  launchLocalSend: () => invoke<string>('launch_localsend'),
  defaultOutputDir: () => invoke<string>('default_output_dir'),
  reveal: (path: string) => invoke<void>('reveal_in_folder', { path }),
  openPath: (path: string) => invoke<void>('open_in_default_app', { path }),
  /** Small app files under ~/.mk-toolbox (desktop) or app data (Android). */
  storeRead: (name: string) => invoke<string | null>('store_read', { name }),
  storeWrite: (name: string, content: string) => invoke<void>('store_write', { name, content }),
  storePath: (name: string) => invoke<string>('store_path', { name }),
  /** Move an unreadable store file out of the way (kept, never deleted). Returns its new path. */
  storeSetAside: (name: string) => invoke<string>('store_set_aside', { name }),
  storeMigrate: (settings: string) => invoke<{ from: number; to: number; backup: string | null }>('store_migrate', { settings }),
  storeBackup: (settings: string) => invoke<string | null>('store_backup', { settings }),
  hasAccess: (path: string) => invoke<boolean>('has_access', { path }),
  listAccess: () => invoke<[number, string[]]>('list_access'),
  clearAccess: () => invoke<void>('clear_access'),
  readLog: (lines: number) => invoke<string[]>('read_log', { lines }),
  openLogs: () => invoke<void>('open_logs'),
  cancelJob: (id: string) => invoke<boolean>('cancel_job', { id }),
};

// ---------------------------------------------------------------- files

let cachedOutputDir: string | null = null;
export async function getOutputDir(): Promise<string> {
  if (cachedOutputDir) return cachedOutputDir;
  cachedOutputDir = await api.defaultOutputDir();
  return cachedOutputDir;
}

export function baseName(path: string): string {
  return path.split(/[\\/]/).pop() ?? path;
}
export function stripExt(name: string): string {
  const i = name.lastIndexOf('.');
  return i > 0 ? name.slice(0, i) : name;
}
export function dirName(path: string): string {
  const i = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'));
  return i > 0 ? path.slice(0, i) : path;
}
export function safeFileName(name: string): string {
  // oxlint-disable-next-line no-control-regex -- control chars are invalid in file names
  return name.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').replace(/\s+/g, ' ').trim().slice(0, 180) || 'file';
}

function browserDownload(name: string, bytes: Uint8Array | string, mime = 'application/octet-stream') {
  const blob = new Blob([typeof bytes === 'string' ? bytes : (bytes as Uint8Array<ArrayBuffer>)], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

const toBytes = (data: Uint8Array | string) => (typeof data === 'string' ? new TextEncoder().encode(data) : data);

/**
 * Ask where to save, then write the bytes. Rust opens the dialog and writes
 * the file atomically, so this page never holds a writable path. Returns the
 * saved path, or null if the user cancelled. In a browser it downloads instead.
 */
export async function saveBytes(suggestedName: string, data: Uint8Array | string, filters?: DialogFilter[]): Promise<string | null> {
  if (!isTauri) {
    browserDownload(suggestedName, data);
    addRecent({ title: suggestedName });
    return suggestedName;
  }
  const f = filters?.[0];
  const path = await invokeRaw<string | null>('save_file', toBytes(data), {
    'x-name': encodeURIComponent(suggestedName),
    'x-ext': encodeURIComponent(f?.extensions[0] ?? ''),
    'x-filter-name': encodeURIComponent(f?.name ?? 'File'),
  });
  if (path) addRecent({ path });
  return path;
}

/** Pick an output folder (starts at ~/Downloads/MK-Toolbox). */
export async function pickFolder(title = 'Choose output folder'): Promise<string | null> {
  if (!isTauri) return 'browser-downloads';
  return invoke<string | null>('pick_folder', { title });
}

/** Where should a job write its result? One dialog answer allows one write. */
export const pickSavePath = (name: string, beside: string | null, filters: DialogFilter[]) => invoke<string | null>('pick_save_path', { name, beside, accept: filters });

/** Write many files into a picked folder. Existing files are kept ("name (2)"). Returns full paths. */
export async function writeFilesToFolder(folder: string, files: { name: string; data: Uint8Array }[]): Promise<string[]> {
  if (!isTauri) {
    for (const f of files) browserDownload(f.name, f.data);
    return files.map((f) => f.name);
  }
  const out: string[] = [];
  for (const f of files) out.push(await invokeRaw<string>('write_in_folder', f.data, { 'x-folder': encodeURIComponent(folder), 'x-name': encodeURIComponent(f.name) }));
  if (out.length === 1) addRecent({ path: out[0] });
  else if (out.length > 1) addRecent({ path: folder, title: `${out.length} files in ${folder.split(/[\\/]/).pop()}`, kind: kindFromName(files[0].name) });
  return out;
}

/** Native open dialog returning paths (used where Rust needs a real path, e.g. ffmpeg). */
export async function pickFiles(opts: { multiple?: boolean; filters?: DialogFilter[]; title?: string }): Promise<string[]> {
  if (!isTauri) return [];
  return invoke<string[]>('pick_files', { multiple: !!opts.multiple, title: opts.title ?? null, accept: opts.filters ?? [] });
}

/** Listeners told about every successful copyText (the clipboard history). */
export const copyListeners = new Set<(text: string) => void>();

export async function copyText(text: string): Promise<void> {
  let done = false;
  if (isTauri) {
    try {
      await writeText(text);
      done = true;
    } catch {
      /* fall through */
    }
  }
  if (!done) {
    try {
      await navigator.clipboard.writeText(text);
    } catch (e) {
      // Older WebViews without the async clipboard API (or no focus): execCommand fallback.
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.cssText = 'position:fixed;opacity:0;pointer-events:none';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      if (!ok) throw e;
    }
  }
  copyListeners.forEach((l) => l(text));
}

/**
 * Open a web page in the browser. Only https: links open straight away; a
 * plain http: link is shown first, and every other scheme is refused.
 */
export async function openExternal(raw: string) {
  const url = externalUrl(raw);
  if (!url) throw new Error('Only web links can be opened');
  const insecure = url.protocol === 'http:';
  if (insecure && !(await confirmAction({ title: 'Open an unencrypted link?', body: 'This page does not use https, so others on your network could see or change it.', items: [url.href], confirm: 'Open link' }))) return;
  if (isTauri) await invoke('open_external', { url: url.href, allowHttp: insecure });
  else window.open(url.href, '_blank', 'noopener,noreferrer');
}

/** The link if it is http(s) without embedded credentials, else null. */
export function externalUrl(raw: string): URL | null {
  try {
    const u = new URL(raw.trim());
    return (u.protocol === 'https:' || u.protocol === 'http:') && u.hostname && !u.username && !u.password ? u : null;
  } catch {
    return null;
  }
}

export async function revealPath(path: string) {
  if (!isTauri) return;
  await api.reveal(path);
}

const CHUNK = 4 * 1024 * 1024;
/**
 * Give a dropped File (which has no path in a webview) a real path that Rust
 * tools like ffmpeg can open: it is streamed into the app's private scratch
 * folder, which is emptied when the app quits.
 */
export async function fileToTempPath(file: File): Promise<string> {
  if (!isTauri) throw new Error('This feature needs the MK Toolbox desktop app');
  let path = '';
  for (let at = 0; at === 0 || at < file.size; at += CHUNK) {
    const part = new Uint8Array(await file.slice(at, at + CHUNK).arrayBuffer());
    path = await invokeRaw<string>('stage_chunk', part, path ? { 'x-path': encodeURIComponent(path) } : { 'x-name': encodeURIComponent(file.name) });
  }
  return path;
}

/** Delete the scratch copy made by fileToTempPath (does nothing for other paths). */
export const releaseTemp = (path: string | null | undefined) => {
  if (path && isTauri) void invoke('unstage', { path }).catch(() => {});
};

/** URL a <video> or <img> can load for a picked or generated file. */
export const mediaSrc = (path: string) => convertFileSrc(path);

/** Let a file picked in an earlier session play again. */
export const allowMedia = (path: string) => invoke<string>('allow_media', { path });

/**
 * True where the Web Share API can send files (Chrome on Android, Safari,
 * Edge/Chrome on Windows). Android's System WebView (the APK) has no Web
 * Share, so there the buttons fall back to saving the file.
 */
export function canShareFiles(): boolean {
  if (typeof navigator === 'undefined' || typeof navigator.share !== 'function' || typeof navigator.canShare !== 'function') return false;
  try {
    return navigator.canShare({ files: [new File(['x'], 'x.txt', { type: 'text/plain' })] });
  } catch {
    return false;
  }
}

/** Open the system share sheet (WhatsApp, Gmail, Classroom…). Resolves false if the user cancelled. */
export async function shareFile(name: string, data: Uint8Array | Blob | string, type: string): Promise<boolean> {
  const blob = data instanceof Blob ? data : new Blob([typeof data === 'string' ? data : (data as Uint8Array<ArrayBuffer>)], { type });
  const file = new File([blob], name, { type });
  try {
    await navigator.share({ files: [file], title: name });
    return true;
  } catch (e) {
    if (e instanceof DOMException && e.name === 'AbortError') return false;
    throw e;
  }
}
