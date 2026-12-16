// Downloader login session: which browser's cookies yt-dlp may read, or an
// imported cookies.txt. Shared by Settings and the Downloader's login prompt.
import { useSyncExternalStore } from 'react';

export const COOKIE_BROWSERS = ['chrome', 'firefox', 'edge', 'brave'] as const;
export type CookieSource = '' | (typeof COOKIE_BROWSERS)[number] | 'file';

export interface CookiePrefs {
  source: CookieSource;
  /** Absolute path of an imported Netscape cookies.txt (source "file"). */
  file: string;
}

const listeners = new Set<() => void>();

function read(): CookiePrefs {
  const src = localStorage.getItem('mk.media.cookies') ?? '';
  const file = localStorage.getItem('mk.media.cookiesFile') ?? '';
  const ok = src === 'file' || (COOKIE_BROWSERS as readonly string[]).includes(src);
  return { source: ok ? (src as CookieSource) : '', file };
}

let prefs: CookiePrefs = typeof localStorage !== 'undefined' ? read() : { source: '', file: '' };

export function setCookiePrefs(next: Partial<CookiePrefs>) {
  prefs = { ...prefs, ...next };
  localStorage.setItem('mk.media.cookies', prefs.source);
  localStorage.setItem('mk.media.cookiesFile', prefs.file);
  listeners.forEach((l) => l());
}

export const getCookiePrefs = () => prefs;

export function useCookiePrefs(): CookiePrefs {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => prefs,
  );
}

/** Arguments for the Rust side: at most one of the two is set. */
export function cookieArgs(p: CookiePrefs = prefs): { cookiesBrowser: string | null; cookiesFile: string | null } {
  if (p.source === 'file') return { cookiesBrowser: null, cookiesFile: p.file || null };
  return { cookiesBrowser: p.source || null, cookiesFile: null };
}

export const cookieLabel = (s: CookieSource) => (s === 'file' ? 'cookies.txt' : s ? s[0].toUpperCase() + s.slice(1) : 'Off');

/** yt-dlp errors that mean "log in first" (Instagram, private posts, age gates). */
export const LOGIN_WALL = /LOGIN_REQUIRED|login required|log in|sign in to confirm|rate-limit reached|cookies|private|not available.*(log|sign)|requested content is not available|empty media response|authentication/i;
