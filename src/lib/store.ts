// JSON documents kept in the app's store folder (~/.mk-toolbox on desktop),
// with a localStorage fallback when running in a plain browser.
import { api, isTauri } from './tauri';

export async function loadJson<T>(name: string, fallback: T): Promise<T> {
  try {
    const raw = isTauri ? await api.storeRead(name) : localStorage.getItem(`mk.store.${name}`);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

export async function saveJson(name: string, value: unknown): Promise<void> {
  const raw = JSON.stringify(value, null, 1);
  if (isTauri) await api.storeWrite(name, raw);
  else localStorage.setItem(`mk.store.${name}`, raw);
}
