// Updates, two ways:
//  1. Desktop builds: Tauri's updater plugin (signed latest.json, in-app
//     install + restart). Imported on demand, so it never touches cold start.
//  2. Android, browsers, and desktop builds whose updater can't run (unsigned
//     dev builds, missing pubkey, broken latest.json): the public GitHub
//     Releases API, compared by semver, with a direct link to the right
//     installer / .apk asset.
import type { Update } from '@tauri-apps/plugin-updater';
import { openExternal } from './tauri';

export const RELEASES_URL = 'https://github.com/MehulK-techie/Mk-toolbox/releases';
export const LATEST_RELEASE_API = 'https://api.github.com/repos/MehulK-techie/Mk-toolbox/releases/latest';

export interface ReleaseAsset {
  name: string;
  url: string;
  size: number;
}

export interface AvailableUpdate {
  version: string;
  notes?: string;
  /** Where the update was found. Only "native" updates can install in-app. */
  source: 'native' | 'github';
  /** False when latest.json carries no signatures: the in-app install can't verify it. */
  signed: boolean;
  /** GitHub release page for this version. */
  releaseUrl: string;
  /** Best installer for this platform (GitHub source). */
  asset?: ReleaseAsset;
  handle?: Update;
}

// ------------------------------------------------------------------ semver

/** Compare two versions ("v1.2.10" vs "1.2.9"). Pre-releases sort before releases. */
export function compareSemver(a: string, b: string): number {
  const parse = (v: string) => {
    const [core, pre = ''] = v.trim().replace(/^v/i, '').split('+')[0].split(/-(.*)/s);
    const nums = core.split('.').map((n) => parseInt(n, 10) || 0);
    while (nums.length < 3) nums.push(0);
    return { nums, pre };
  };
  const x = parse(a);
  const y = parse(b);
  for (let i = 0; i < Math.max(x.nums.length, y.nums.length); i++) {
    const d = (x.nums[i] ?? 0) - (y.nums[i] ?? 0);
    if (d) return Math.sign(d);
  }
  if (x.pre === y.pre) return 0;
  if (!x.pre) return 1;
  if (!y.pre) return -1;
  return x.pre.localeCompare(y.pre, undefined, { numeric: true });
}

// --------------------------------------------------------- native (Tauri)

/** Asks the signed update endpoint for a newer release. Resolves to null when up to date. */
export async function checkForUpdate(): Promise<AvailableUpdate | null> {
  const { check } = await import('@tauri-apps/plugin-updater');
  const update = await check({ timeout: 15000 });
  if (!update) return null;
  const version = update.version.replace(/^v/, '');
  // The release workflow writes "signed": false into latest.json for unsigned
  // releases. Missing field means a standard (signed) manifest.
  const signed = update.rawJson?.signed !== false;
  return { version, notes: update.body, signed, source: 'native', releaseUrl: `${RELEASES_URL}/tag/v${version}`, handle: update };
}

/**
 * Downloads, verifies and installs the update, then restarts the app.
 * On Windows the installer exits the app by itself before this returns.
 */
export async function installAndRestart(update: AvailableUpdate, onProgress: (fraction: number | null) => void): Promise<void> {
  if (!update.handle) throw new Error('This update has to be downloaded from GitHub');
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

// --------------------------------------------------------- GitHub fallback

interface GhAsset {
  name: string;
  browser_download_url: string;
  size: number;
}
interface GhRelease {
  tag_name: string;
  name?: string;
  body?: string;
  html_url: string;
  draft?: boolean;
  prerelease?: boolean;
  assets?: GhAsset[];
}

/** Pick the installer a person on this platform should download. */
export function pickAsset(assets: GhAsset[], platform: string, arch: string): ReleaseAsset | undefined {
  const arm = /aarch64|arm64/i.test(arch);
  const byExt = (...exts: string[]) => {
    for (const ext of exts) {
      const list = assets.filter((a) => a.name.toLowerCase().endsWith(ext) && !a.name.endsWith('.sig'));
      if (!list.length) continue;
      // Prefer the matching CPU architecture when there are several.
      const archMatch = list.find((a) => (arm ? /aarch64|arm64/i.test(a.name) : /x64|x86_64|amd64/i.test(a.name)));
      return archMatch ?? list.find((a) => !/aarch64|arm64/i.test(a.name)) ?? list[0];
    }
    return undefined;
  };
  const a =
    platform === 'android'
      ? byExt('-universal-release.apk', '.apk')
      : platform === 'windows'
        ? byExt('-setup.exe', '.exe', '.msi')
        : platform === 'macos'
          ? byExt('.dmg', '.app.tar.gz')
          : platform === 'linux'
            ? byExt('.appimage', '.deb', '.rpm')
            : undefined;
  return a && { name: a.name, url: a.browser_download_url, size: a.size };
}

function ghError(status: number, remaining: string | null): string {
  if (status === 403 || status === 429) return remaining === '0' ? 'GitHub rate limit reached, try again in an hour' : 'GitHub refused the request (HTTP 403)';
  if (status === 404) return 'No published release was found on GitHub';
  return `GitHub answered HTTP ${status}`;
}

const GH_CACHE = 'mk.update.github';

/**
 * Unauthenticated GitHub API calls are limited to 60 an hour per IP (shared by
 * everyone behind the same campus / office NAT), so answers are reused for a
 * few minutes.
 */
async function latestRelease(maxAgeMs: number): Promise<GhRelease> {
  try {
    const hit = JSON.parse(localStorage.getItem(GH_CACHE) || 'null') as { at: number; rel: GhRelease } | null;
    if (hit && Date.now() - hit.at < maxAgeMs) return hit.rel;
  } catch {
    /* ignore */
  }
  const ctl = new AbortController();
  const timer = window.setTimeout(() => ctl.abort(), 12000);
  let res: Response;
  try {
    res = await fetch(LATEST_RELEASE_API, { headers: { Accept: 'application/vnd.github+json' }, signal: ctl.signal, cache: 'no-store' });
  } catch (e) {
    throw new Error(ctl.signal.aborted ? 'GitHub did not answer within 12 seconds' : navigator.onLine === false ? "You're offline" : `Couldn't reach GitHub (${e instanceof Error ? e.message : String(e)})`);
  } finally {
    window.clearTimeout(timer);
  }
  if (!res.ok) throw new Error(ghError(res.status, res.headers.get('x-ratelimit-remaining')));
  const full = (await res.json()) as GhRelease;
  // Keep only what the app needs (release bodies and asset lists can be large).
  const rel: GhRelease = { tag_name: full.tag_name, body: full.body?.slice(0, 4000), html_url: full.html_url, assets: (full.assets ?? []).map(({ name, browser_download_url, size }) => ({ name, browser_download_url, size })) };
  try {
    localStorage.setItem(GH_CACHE, JSON.stringify({ at: Date.now(), rel }));
  } catch {
    /* storage full: no cache */
  }
  return rel;
}

/** Latest public release from GitHub, and an update if it is newer than `current`. */
export async function checkGitHubRelease(current: string, platform: string, arch: string, maxAgeMs = 2 * 60 * 1000): Promise<{ latest: string; update: AvailableUpdate | null }> {
  const rel = await latestRelease(maxAgeMs);
  const latest = rel.tag_name.replace(/^v/i, '');
  if (!latest || compareSemver(latest, current) <= 0) return { latest: latest || current, update: null };
  return {
    latest,
    update: {
      version: latest,
      notes: rel.body?.trim() || undefined,
      source: 'github',
      signed: false,
      releaseUrl: rel.html_url || `${RELEASES_URL}/tag/${rel.tag_name}`,
      asset: pickAsset(rel.assets ?? [], platform, arch),
    },
  };
}

/** Fallback path: let the user grab the installer from GitHub. */
export function openReleasePage(version?: string) {
  return openExternal(version ? `${RELEASES_URL}/tag/v${version}` : `${RELEASES_URL}/latest`);
}
