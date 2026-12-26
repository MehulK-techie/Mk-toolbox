// Light / Dark / System theme. public/theme.js applies the saved choice (dark unless changed) before the
// first paint; this module keeps it in sync afterwards.
import { useEffect, useSyncExternalStore } from 'react';

export type ThemePref = 'system' | 'dark' | 'light';
const KEY = 'mk.theme';
const media = typeof window !== 'undefined' ? window.matchMedia('(prefers-color-scheme: light)') : null;
const listeners = new Set<() => void>();

export function getThemePref(): ThemePref {
  const v = localStorage.getItem(KEY);
  return v === 'light' || v === 'system' ? v : 'dark';
}

export function resolvedTheme(pref = getThemePref()): 'dark' | 'light' {
  return pref === 'system' ? (media?.matches ? 'light' : 'dark') : pref;
}

function apply() {
  const t = resolvedTheme();
  document.documentElement.dataset.theme = t;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', t === 'light' ? '#f6f7f9' : '#0b0d12');
  listeners.forEach((l) => l());
}

export function setThemePref(p: ThemePref) {
  localStorage.setItem(KEY, p);
  apply();
}

function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

export function useThemePref(): ThemePref {
  return useSyncExternalStore(subscribe, getThemePref);
}

export function useResolvedTheme(): 'dark' | 'light' {
  return useSyncExternalStore(subscribe, () => resolvedTheme());
}

/** Mount once: follows the OS theme while the preference is "system". */
export function useThemeSync() {
  useEffect(() => {
    apply();
    const onChange = () => getThemePref() === 'system' && apply();
    media?.addEventListener('change', onChange);
    return () => media?.removeEventListener('change', onChange);
  }, []);
}
