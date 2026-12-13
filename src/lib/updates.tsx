// App-wide update state: one background checker, shared by the Settings page
// ("Check for Updates") and the subtle update pill in the shell.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useToast } from '../components/ui';
import { errMsg } from './format';
import { isAndroid } from './platform';
import { isTauri } from './tauri';
import { checkForUpdate, installAndRestart, openReleasePage, type AvailableUpdate } from './updater';

export type UpdateState =
  | { kind: 'idle' }
  | { kind: 'checking'; manual: boolean }
  | { kind: 'latest'; at: number }
  | { kind: 'available'; update: AvailableUpdate }
  | { kind: 'installing'; update: AvailableUpdate; progress: number | null }
  | { kind: 'error'; message: string };

interface UpdatesApi {
  /** False in a browser and on Android (updates ship as a new APK there). */
  supported: boolean;
  state: UpdateState;
  check: (manual: boolean) => Promise<void>;
  apply: () => Promise<void>;
}

const Ctx = createContext<UpdatesApi>({ supported: false, state: { kind: 'idle' }, check: async () => {}, apply: async () => {} });
export const useUpdates = () => useContext(Ctx);

const FIRST_CHECK_MS = 8000;
const RECHECK_MS = 6 * 60 * 60 * 1000;

export function UpdatesProvider({ children }: { children: ReactNode }) {
  const toast = useToast();
  const supported = isTauri && !isAndroid;
  const [state, setState] = useState<UpdateState>({ kind: 'idle' });
  const ref = useRef(state);
  ref.current = state;

  const check = useCallback(
    async (manual: boolean) => {
      if (!supported) return;
      const cur = ref.current.kind;
      if (cur === 'checking' || cur === 'installing' || (!manual && cur === 'available')) return;
      setState({ kind: 'checking', manual });
      try {
        const update = await checkForUpdate();
        setState(update ? { kind: 'available', update } : manual ? { kind: 'latest', at: Date.now() } : { kind: 'idle' });
      } catch (e) {
        // Background checks stay silent (offline, no release yet, …).
        setState(manual ? { kind: 'error', message: errMsg(e) } : { kind: 'idle' });
      }
    },
    [supported],
  );

  const apply = useCallback(async () => {
    const s = ref.current;
    if (s.kind !== 'available') return;
    const { update } = s;
    if (!update.signed) {
      // Unsigned releases can't be verified in-app: hand off to GitHub.
      await openReleasePage(update.version);
      return;
    }
    setState({ kind: 'installing', update, progress: null });
    try {
      await installAndRestart(update, (progress) => setState({ kind: 'installing', update, progress }));
    } catch (e) {
      setState({ kind: 'available', update });
      toast.error(`Update failed: ${errMsg(e)}. Opening the release page instead.`);
      void openReleasePage(update.version);
    }
  }, [toast]);

  useEffect(() => {
    if (!supported) return;
    // Deferred so the check never competes with startup.
    const first = window.setTimeout(() => void check(false), FIRST_CHECK_MS);
    const every = window.setInterval(() => void check(false), RECHECK_MS);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(every);
    };
  }, [supported, check]);

  const api = useMemo(() => ({ supported, state, check, apply }), [supported, state, check, apply]);
  return <Ctx.Provider value={api}>{children}</Ctx.Provider>;
}
