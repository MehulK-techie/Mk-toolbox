// One confirmation dialog for the whole app. Anything that deletes or replaces
// something calls confirmAction() with the exact items affected.
import { useSyncExternalStore } from 'react';

export interface ConfirmRequest {
  title: string;
  body?: string;
  /** What will be affected, listed one per line (paths, names). */
  items?: string[];
  /** Verb on the confirming button. */
  confirm: string;
  danger?: boolean;
}

interface Pending extends ConfirmRequest {
  resolve: (ok: boolean) => void;
}

let current: Pending | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

export function confirmAction(req: ConfirmRequest): Promise<boolean> {
  current?.resolve(false);
  return new Promise((resolve) => {
    current = { ...req, resolve };
    emit();
  });
}

export function answer(ok: boolean) {
  const c = current;
  current = null;
  emit();
  c?.resolve(ok);
}

export const useConfirmRequest = () =>
  useSyncExternalStore(
    (cb) => (listeners.add(cb), () => void listeners.delete(cb)),
    () => current,
  );
