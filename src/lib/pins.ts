// Tools pinned to the top of the sidebar ("module/tool" keys).
import { useSyncExternalStore } from 'react';
import { pinList, readLocal } from './schema';

const KEY = 'mk.pins';
let pins: string[] = typeof localStorage === 'undefined' ? [] : readLocal(KEY, pinList, ['pdf/compress', 'image/compress', 'ocr/ocr']);
const listeners = new Set<() => void>();

export function togglePin(key: string) {
  pins = pins.includes(key) ? pins.filter((p) => p !== key) : [...pins, key].slice(-12);
  localStorage.setItem(KEY, JSON.stringify(pins));
  listeners.forEach((l) => l());
}

export const usePins = () =>
  useSyncExternalStore(
    (cb) => (listeners.add(cb), () => void listeners.delete(cb)),
    () => pins,
  );
