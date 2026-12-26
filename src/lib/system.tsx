import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { logError } from './diag';
import { api, isTauri, type BinaryName, type SystemReport } from './tauri';

interface SystemApi {
  report: SystemReport | null;
  loading: boolean;
  refresh: () => Promise<void>;
  has: (bin: BinaryName) => boolean;
}

const Ctx = createContext<SystemApi>({ report: null, loading: false, refresh: async () => {}, has: () => false });
export const useSystem = () => useContext(Ctx);

export function SystemProvider({ children }: { children: ReactNode }) {
  const [report, setReport] = useState<SystemReport | null>(null);
  const [loading, setLoading] = useState(false);

  const refresh = useCallback(async () => {
    if (!isTauri) {
      setReport({
        os: navigator.userAgent.includes('Windows') ? 'windows' : /Mac/.test(navigator.userAgent) ? 'macos' : 'linux',
        binaries: (['yt-dlp', 'ffmpeg', 'tesseract', 'whisper'] as const).map((name) => ({ name, found: false, path: null, version: null })),
        localsend: false,
      });
      return;
    }
    setLoading(true);
    try {
      setReport(await api.checkBinaries());
    } catch (e) {
      logError('environment', e); // the tools still explain what is missing when used
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    // Probing yt-dlp/ffmpeg/tesseract spawns processes: do it after the first
    // paint so it never competes with startup.
    const idle = window.requestIdleCallback ?? ((cb: () => void) => window.setTimeout(cb, 200));
    idle(() => void refresh());
    // Re-detect when the window regains focus (e.g. after installing a tool).
    let last = Date.now();
    const onFocus = () => {
      if (Date.now() - last > 15000) {
        last = Date.now();
        void refresh();
      }
    };
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [refresh]);

  const has = useCallback((bin: string) => !!report?.binaries.find((b) => b.name === bin)?.found, [report]);

  return <Ctx.Provider value={{ report, loading, refresh, has }}>{children}</Ctx.Provider>;
}

export interface InstallHint {
  fedora: string;
  windows: string;
  macos: string;
  note?: string;
}

/** Which install command to show first for this OS. */
export type InstallOs = 'fedora' | 'windows' | 'macos';
export const installOs = (os: string | undefined): InstallOs => (os === 'windows' ? 'windows' : os === 'macos' ? 'macos' : 'fedora');

export const INSTALL: Record<BinaryName | 'localsend', InstallHint> = {
  'yt-dlp': { fedora: 'sudo dnf install -y yt-dlp', windows: 'winget install yt-dlp.yt-dlp', macos: 'brew install yt-dlp' },
  ffmpeg: {
    fedora:
      'sudo dnf install -y https://mirrors.rpmfusion.org/free/fedora/rpmfusion-free-release-$(rpm -E %fedora).noarch.rpm && sudo dnf swap -y ffmpeg-free ffmpeg --allowerasing',
    windows: 'winget install Gyan.FFmpeg',
    macos: 'brew install ffmpeg',
    note: 'Fedora: full ffmpeg (with libx264) comes from RPM Fusion; plain "sudo dnf install ffmpeg-free" works for trimming only.',
  },
  tesseract: {
    fedora: 'sudo dnf install -y tesseract tesseract-langpack-eng tesseract-langpack-hin',
    windows: 'winget install UB-Mannheim.TesseractOCR',
    macos: 'brew install tesseract tesseract-lang',
    note: 'Optional: OCR also works without it using the bundled engine.',
  },
  whisper: {
    fedora: 'pipx install whisper-ctranslate2',
    windows: 'py -m pip install whisper-ctranslate2',
    macos: 'brew install whisper-cpp',
    note: 'Optional: transcription uses the built-in engine unless you choose an external one.',
  },
  localsend: {
    fedora: 'flatpak install -y flathub org.localsend.localsend_app',
    windows: 'winget install LocalSend.LocalSend',
    macos: 'brew install --cask localsend',
  },
};
