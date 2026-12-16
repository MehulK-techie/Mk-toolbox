// Typed bridge to the Rust backend and the Tauri plugins, with graceful
// fallbacks so the UI can still be developed in a plain browser (`npm run dev`).
import { invoke as tauriInvoke } from '@tauri-apps/api/core';
import { addRecent, kindFromName } from './recent';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import { join, tempDir } from '@tauri-apps/api/path';
import { open as openDialog, save as saveDialog, type DialogFilter } from '@tauri-apps/plugin-dialog';
import { writeFile, mkdir } from '@tauri-apps/plugin-fs';
import { writeText } from '@tauri-apps/plugin-clipboard-manager';
import { openUrl } from '@tauri-apps/plugin-opener';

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

export interface BinaryStatus {
  name: 'yt-dlp' | 'ffmpeg' | 'tesseract';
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
  ensureDir: (path: string) => invoke<void>('ensure_dir', { path }),
  fileSize: (path: string) => invoke<number>('file_size', { path }),
  reveal: (path: string) => invoke<void>('reveal_in_folder', { path }),
  openPath: (path: string) => invoke<void>('open_in_default_app', { path }),
  /** Small app files under ~/.mk-toolbox (desktop) or app data (Android). */
  storeRead: (name: string) => invoke<string | null>('store_read', { name }),
  storeWrite: (name: string, content: string) => invoke<void>('store_write', { name, content }),
  storePath: (name: string) => invoke<string>('store_path', { name }),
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

/**
 * Ask where to save, then write the bytes. Returns the saved path, or null if
 * the user cancelled. In a browser it triggers a download instead.
 */
export async function saveBytes(
  suggestedName: string,
  data: Uint8Array | string,
  filters?: DialogFilter[],
): Promise<string | null> {
  if (!isTauri) {
    browserDownload(suggestedName, data);
    addRecent({ title: suggestedName });
    return suggestedName;
  }
  const dir = await getOutputDir().catch(() => '');
  const path = await saveDialog({
    defaultPath: dir ? await join(dir, suggestedName) : suggestedName,
    filters,
  });
  if (!path) return null;
  const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data;
  await writeFile(path, bytes);
  addRecent({ path });
  return path;
}

/** Pick a folder (defaults to ~/Downloads/MK-Toolbox). */
export async function pickFolder(title = 'Choose output folder'): Promise<string | null> {
  if (!isTauri) return 'browser-downloads';
  const dir = await getOutputDir().catch(() => undefined);
  const res = await openDialog({ directory: true, recursive: true, defaultPath: dir, title });
  return typeof res === 'string' ? res : null;
}

/** Write many files into a folder (creating it). Returns full paths. */
export async function writeFilesToFolder(folder: string, files: { name: string; data: Uint8Array }[]): Promise<string[]> {
  if (!isTauri) {
    for (const f of files) browserDownload(f.name, f.data);
    return files.map((f) => f.name);
  }
  await mkdir(folder, { recursive: true }).catch(() => api.ensureDir(folder));
  const out: string[] = [];
  for (const f of files) {
    const p = await join(folder, f.name);
    await writeFile(p, f.data);
    out.push(p);
  }
  if (out.length === 1) addRecent({ path: out[0] });
  else if (out.length > 1) addRecent({ path: folder, title: `${out.length} files in ${folder.split(/[\\/]/).pop()}`, kind: kindFromName(files[0].name) });
  return out;
}

/** Native open dialog returning paths (used where Rust needs a real path, e.g. ffmpeg). */
export async function pickFiles(opts: { multiple?: boolean; filters?: DialogFilter[]; title?: string }): Promise<string[]> {
  if (!isTauri) return [];
  const res = await openDialog({ multiple: !!opts.multiple, filters: opts.filters, title: opts.title });
  if (!res) return [];
  return Array.isArray(res) ? res : [res];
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

export async function openExternal(url: string) {
  if (isTauri) await openUrl(url);
  else window.open(url, '_blank', 'noopener');
}

export async function revealPath(path: string) {
  if (!isTauri) return;
  await api.reveal(path);
}

/**
 * Give a dropped File (which has no path in a webview) a real path that Rust
 * tools like ffmpeg can open: it is streamed into $TEMP/mk-toolbox.
 */
export async function fileToTempPath(file: File): Promise<string> {
  if (!isTauri) throw new Error('This feature needs the MK Toolbox desktop app');
  const dir = await join(await tempDir(), 'mk-toolbox');
  await mkdir(dir, { recursive: true }).catch(() => api.ensureDir(dir));
  const path = await join(dir, `${Date.now().toString(36)}-${safeFileName(file.name)}`);
  await writeFile(path, file.stream());
  return path;
}

/** True for files created by fileToTempPath (outputs should not go next to them). */
export const isTempCopy = (path: string) => /[\\/]mk-toolbox[\\/][0-9a-z]+-[^\\/]+$/.test(path) && /te?mp/i.test(path);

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
