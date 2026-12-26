// Central error reporting. Everything goes to the rotating log file in Rust
// (which also redacts secrets); nothing is ever sent anywhere.
import { errMsg } from './format';
import { invoke, isTauri } from './tauri';

const recent = new Map<string, number>();

export function logEvent(level: 'info' | 'warn' | 'error', scope: string, message: string) {
  const key = `${scope}|${message}`;
  const now = Date.now();
  if (now - (recent.get(key) ?? 0) < 5000) return; // a render loop must not fill the log
  if (recent.size > 200) recent.clear();
  recent.set(key, now);
  if (isTauri) void invoke('log_event', { level, scope, message: message.slice(0, 2000) }).catch(() => {});
  else if (level === 'error') console.error(`[${scope}] ${message}`);
}

export const logError = (scope: string, e: unknown) => logEvent('error', scope, e instanceof Error ? `${e.name}: ${e.message}` : errMsg(e));

/** Errors nobody handled: logged, and reported once in plain words. */
export function installGlobalHandlers(notify: (msg: string) => void) {
  const onRejection = (e: PromiseRejectionEvent) => {
    const m = errMsg(e.reason);
    if (/abort|cancel/i.test(m)) return;
    logError('unhandled', e.reason);
    notify('Something went wrong in the background. Your files are untouched. Details are in Settings, Diagnostics.');
  };
  const onError = (e: ErrorEvent) => {
    if (/ResizeObserver loop/.test(e.message)) return;
    logError('window', e.error ?? e.message);
  };
  window.addEventListener('unhandledrejection', onRejection);
  window.addEventListener('error', onError);
  return () => {
    window.removeEventListener('unhandledrejection', onRejection);
    window.removeEventListener('error', onError);
  };
}
