// What this build of the app can do, asked once from Rust
// (`get_platform_capabilities`) so that the UI adapts instead of failing:
// Android has no yt-dlp/ffmpeg/whisper processes and no in-app updater.
import { useEffect, useState } from 'react';
import { isAndroid, isMac } from './platform';
import { invoke, isTauri } from './tauri';

export interface PlatformCapabilities {
  /** "windows" | "macos" | "linux" | "android" | "ios" | "web" */
  platform: string;
  /** "x86_64" | "aarch64" | … ("unknown" in a browser) */
  arch: string;
  supportsYtDlp: boolean;
  supportsFfmpeg: boolean;
  /** Offline transcription works (built-in whisper.cpp engine, or an external Whisper CLI). */
  supportsWhisper: boolean;
  /** Signed in-app updates through the Tauri updater plugin (desktop builds). */
  supportsUpdater: boolean;
  appVersion: string;
}

function browserCaps(): PlatformCapabilities {
  const ua = navigator.userAgent;
  return {
    platform: isAndroid ? 'android' : /Windows/.test(ua) ? 'windows' : isMac ? 'macos' : /Linux/.test(ua) ? 'linux' : 'web',
    arch: /arm64|aarch64/i.test(ua) ? 'aarch64' : 'unknown',
    supportsYtDlp: false,
    supportsFfmpeg: false,
    supportsWhisper: false,
    supportsUpdater: false,
    appVersion: __APP_VERSION__,
  };
}

let cached: Promise<PlatformCapabilities> | null = null;

/** Cached for the session; pass refresh after installing a tool. */
export function getCapabilities(refresh = false): Promise<PlatformCapabilities> {
  if (!cached || refresh) {
    cached = isTauri
      ? invoke<PlatformCapabilities>('get_platform_capabilities').catch(() => ({ ...browserCaps(), platform: isAndroid ? 'android' : browserCaps().platform }))
      : Promise.resolve(browserCaps());
  }
  return cached;
}

export function useCapabilities(): PlatformCapabilities | null {
  const [caps, setCaps] = useState<PlatformCapabilities | null>(null);
  useEffect(() => {
    let live = true;
    void getCapabilities().then((c) => live && setCaps(c));
    return () => {
      live = false;
    };
  }, []);
  return caps;
}

/** Runs yt-dlp/ffmpeg child processes: false on Android and in a browser. */
export const desktopProcesses = isTauri && !isAndroid;
