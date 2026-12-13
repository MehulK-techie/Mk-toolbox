// In-app updates through Tauri's updater plugin (desktop only).
//
// The updater and process plugins are imported on demand, so they never touch
// cold start: the first check runs well after the first paint. When a release
// is not signed (no TAURI_SIGNING_PRIVATE_KEY in CI), or anything about the
// download fails, we fall back to opening the GitHub Release page instead.
import type { Update } from '@tauri-apps/plugin-updater';
import { openExternal } from './tauri';

export const RELEASES_URL = 'https://github.com/MehulK-techie/Mk-toolbox/releases';

export interface AvailableUpdate {
  version: string;
  notes?: string;
  /** False when latest.json carries no signatures: the in-app install can't verify it. */
  signed: boolean;
  handle: Update;
}

/** Asks the update endpoint for a newer release. Resolves to null when up to date. */
export async function checkForUpdate(): Promise<AvailableUpdate | null> {
  const { check } = await import('@tauri-apps/plugin-updater');
  const update = await check({ timeout: 15000 });
  if (!update) return null;
  // The release workflow writes "signed": false into latest.json for unsigned
  // releases. Missing field means a standard (signed) manifest.
  const signed = update.rawJson?.signed !== false;
  return { version: update.version.replace(/^v/, ''), notes: update.body, signed, handle: update };
}

/**
 * Downloads, verifies and installs the update, then restarts the app.
 * On Windows the installer exits the app by itself before this returns.
 */
export async function installAndRestart(update: AvailableUpdate, onProgress: (fraction: number | null) => void): Promise<void> {
  let total = 0;
  let done = 0;
  await update.handle.downloadAndInstall((e) => {
    if (e.event === 'Started') {
      total = e.data.contentLength ?? 0;
      onProgress(total ? 0 : null);
    } else if (e.event === 'Progress') {
      done += e.data.chunkLength;
      onProgress(total ? Math.min(1, done / total) : null);
    }
  });
  const { relaunch } = await import('@tauri-apps/plugin-process');
  await relaunch();
}

/** Fallback path: let the user grab the installer from GitHub. */
export function openReleasePage(version?: string) {
  return openExternal(version ? `${RELEASES_URL}/tag/v${version}` : `${RELEASES_URL}/latest`);
}
