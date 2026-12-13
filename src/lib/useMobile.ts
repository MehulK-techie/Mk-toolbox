import { useSyncExternalStore } from 'react';
import { isAndroid, MOBILE_QUERY } from './platform';

const mq = typeof window !== 'undefined' ? window.matchMedia(MOBILE_QUERY) : null;
const subscribe = (cb: () => void) => {
  mq?.addEventListener('change', cb);
  return () => mq?.removeEventListener('change', cb);
};

/** True on Android and on viewports narrower than 768px. */
export function useIsMobile(): boolean {
  return useSyncExternalStore(subscribe, () => isAndroid || !!mq?.matches);
}
