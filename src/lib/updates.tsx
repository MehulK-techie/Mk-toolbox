// App-wide update state: one checker shared by Settings ("Check for Updates"),
// the sidebar status row and the update pill in the shell.
//
// Every manual check ends in a visible state (and a toast): available, latest
// or failed-with-reason. Background checks stay silent unless an update exists.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useToast } from '../components/ui';
import { getCapabilities } from './capabilities';
import { errMsg } from './format';
import { isAndroid } from './platform';
import { isTauri, openExternal } from './tauri';
import { checkForUpdate, checkGitHubRelease, installAndRestart, RELEASES_URL, type AvailableUpdate } from './updater';

export type UpdateState =
  | { kind: 'idle' }
  | { kind: 'checking'; manual: boolean }
  | { kind: 'latest'; version: string; at: number }
  | { kind: 'available'; update: AvailableUpdate }
  | { kind: 'installing'; update: AvailableUpdate; progress: number | null }
  | { kind: 'error'; message: string };

interface UpdatesApi {
  /** Signed in-app install is possible (desktop app). Elsewhere updates come from GitHub. */
  inApp: boolean;
  current: string;
  state: UpdateState;
  check: (manual: boolean) => Promise<void>;
  apply: () => Promise<void>;
}

const Ctx = createContext<UpdatesApi>({ inApp: false, current: __APP_VERSION__, state: { kind: 'idle' }, check: async () => {}, apply: async () => {} });
export const useUpdates = () => useContext(Ctx);

const FIRST_CHECK_MS = 8000;
const RECHECK_MS = 6 * 60 * 60 * 1000;

async function findUpdate(inApp: boolean, manual: boolean): Promise<{ update: AvailableUpdate | null; latest: string }> {
  const caps = await getCapabilities();
  const current = caps.appVersion || __APP_VERSION__;
  if (inApp) {
    try {
      const update = await checkForUpdate();
      return { update, latest: update?.version ?? current };
    } catch {
      // Unsigned dev build, missing pubkey, latest.json not published yet…:
      // the public Releases API still tells us whether something newer exists.
    }
  }
  // Background checks reuse an answer up to 30 minutes old; manual ones 2 minutes.
  return checkGitHubRelease(current, caps.platform, caps.arch, manual ? 2 * 60 * 1000 : 30 * 60 * 1000);
}

export function UpdatesProvider({ children }: { children: ReactNode }) {
  const toast = useToast();
  const inApp = isTauri && !isAndroid;
  const [state, setState] = useState<UpdateState>({ kind: 'idle' });
  const ref = useRef(state);
  ref.current = state;

  const check = useCallback(
    async (manual: boolean) => {
      const cur = ref.current.kind;
      if (cur === 'checking' || cur === 'installing') {
        if (manual) toast.info('Already checking for updates…');
        return;
      }
      if (!manual && cur === 'available') return;
      setState({ kind: 'checking', manual });
      try {
        const { update, latest } = await findUpdate(inApp, manual);
        if (update) {
          setState({ kind: 'available', update });
          if (manual) toast.ok(`Update available: v${update.version}`);
        } else if (manual) {
          setState({ kind: 'latest', version: latest, at: Date.now() });
          toast.ok(`You're on the latest version (v${__APP_VERSION__})`);
        } else setState({ kind: 'idle' });
      } catch (e) {
        // Background checks stay silent (offline, no release yet, …).
        if (manual) {
          const message = errMsg(e);
          setState({ kind: 'error', message });
          toast.error(`Update check failed: ${message}`);
        } else setState({ kind: 'idle' });
      }
    },
    [inApp, toast],
  );

  const apply = useCallback(async () => {
    const s = ref.current;
    if (s.kind !== 'available') return;
    const { update } = s;
    if (update.source !== 'native' || !update.signed || !update.handle) {
      // Can't verify in-app (Android, unsigned release): hand off to the
      // installer download, or the release page when no asset matches.
      await openExternal(update.asset?.url ?? update.releaseUrl ?? `${RELEASES_URL}/latest`);
      return;
    }
    setState({ kind: 'installing', update, progress: null });
    try {
      await installAndRestart(update, (progress) => setState({ kind: 'installing', update, progress }));
    } catch (e) {
      setState({ kind: 'available', update });
      toast.error(`Update failed: ${errMsg(e)}. Opening the release page instead.`);
      void openExternal(update.releaseUrl);
    }
  }, [toast]);

  useEffect(() => {
    // Only the app checks on its own (desktop + Android); a plain browser tab
    // checks when asked. Deferred so the check never competes with startup.
    if (!isTauri) return;
    const first = window.setTimeout(() => void check(false), FIRST_CHECK_MS);
    const every = window.setInterval(() => void check(false), RECHECK_MS);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(every);
    };
  }, [check]);

  const api = useMemo(() => ({ inApp, current: __APP_VERSION__, state, check, apply }), [inApp, state, check, apply]);
  return <Ctx.Provider value={api}>{children}</Ctx.Provider>;
}
