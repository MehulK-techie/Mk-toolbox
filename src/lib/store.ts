// JSON documents kept in the app's store folder (~/.mk-toolbox on desktop),
// with a localStorage fallback when running in a plain browser. Rust writes
// them atomically; here they are checked against a schema when read.
import { logEvent } from './diag';
import { z } from './schema';
import { api, isTauri } from './tauri';

/** localStorage keys that hold settings (not the clipboard, which may contain secrets). */
function settingsSnapshot(): string {
  const out: Record<string, string> = {};
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (k?.startsWith('mk.') && k !== 'mk.clip.history' && k !== 'mk.update.github') out[k] = localStorage.getItem(k) ?? '';
  }
  return JSON.stringify(out);
}

/**
 * First start after an update: Rust copies ~/.mk-toolbox (and these settings)
 * to a dated backup before anything new is written. Reads wait for it.
 */
export const storeReady: Promise<void> = isTauri
  ? api.storeMigrate(settingsSnapshot()).then(
      () => {},
      (e) => logEvent('error', 'store', `migration failed: ${String(e)}`),
    )
  : Promise.resolve();

/** Back up settings and tool data now. Returns the backup folder, or null if there was nothing to save. */
export const backupNow = () => api.storeBackup(settingsSnapshot());

const read = async (name: string) => {
  await storeReady;
  return isTauri ? api.storeRead(name) : localStorage.getItem(`mk.store.${name}`);
};

/** The stored text, or a description of what is wrong. A damaged file is renamed, never deleted. */
export async function loadText(name: string, valid: (raw: string) => boolean): Promise<{ raw: string | null; damaged?: string }> {
  const raw = await read(name);
  if (raw === null || valid(raw)) return { raw };
  const kept = isTauri ? await api.storeSetAside(name) : `mk.store.${name}.damaged`;
  if (!isTauri) localStorage.setItem(kept, raw);
  return { raw: null, damaged: kept };
}

export async function loadJson<T extends z.ZodMiniType>(name: string, schema: T, fallback: z.output<T>): Promise<{ value: z.output<T>; damaged?: string }> {
  let value: z.output<T> = fallback;
  const { damaged } = await loadText(name, (raw) => {
    try {
      const r = z.safeParse(schema, JSON.parse(raw));
      if (r.success) value = r.data;
      return r.success;
    } catch {
      return false;
    }
  });
  return { value, damaged };
}

export async function saveJson(name: string, value: unknown): Promise<void> {
  await storeReady;
  const raw = JSON.stringify(value, null, 1);
  if (isTauri) await api.storeWrite(name, raw);
  else localStorage.setItem(`mk.store.${name}`, raw);
}
