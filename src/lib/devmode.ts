// Everyday vs Developer mode. Developer Tools (API Tester, Developer
// Utilities, Whiteboard, system binaries) stay out of the way until switched
// on in Settings. Fresh installs start in Everyday mode; installs that were
// already in use before v2.0 keep their developer tools visible.
import { useSyncExternalStore } from 'react';

const KEY = 'mk.devtools';
const listeners = new Set<() => void>();

function initial(): boolean {
  const v = localStorage.getItem(KEY);
  if (v === '1' || v === '0') return v === '1';
  const upgraded = localStorage.getItem('mk.tools') !== null;
  localStorage.setItem(KEY, upgraded ? '1' : '0');
  return upgraded;
}

let current = typeof localStorage !== 'undefined' ? initial() : false;

export const getDevTools = () => current;

export function setDevTools(on: boolean) {
  current = on;
  localStorage.setItem(KEY, on ? '1' : '0');
  listeners.forEach((l) => l());
}

function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

export function useDevTools(): boolean {
  return useSyncExternalStore(subscribe, getDevTools);
}
