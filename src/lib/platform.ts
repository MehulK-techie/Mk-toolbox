// Platform detection for shortcut hints. Shortcuts themselves accept both
// Ctrl and ⌘ everywhere; only the labels change.
const ua = typeof navigator !== 'undefined' ? `${navigator.userAgent} ${(navigator as { platform?: string }).platform ?? ''}` : '';

/** macOS desktop (not iPhone/iPad). */
export const isMac = /Mac/i.test(ua) && !/iPhone|iPad|iPod/i.test(ua);

/** Label of the primary modifier: "⌘" on macOS, "Ctrl" elsewhere. */
export const MOD = isMac ? '⌘' : 'Ctrl';

/**
 * A shortcut label for tooltips and text, e.g. shortcut('K') → "⌘K" on macOS
 * and "Ctrl+K" on Windows/Linux. Pass 'shift' / 'alt' for extra modifiers.
 */
export function shortcut(key: string, ...mods: ('shift' | 'alt')[]): string {
  const k = keyName(key);
  if (isMac) return `${mods.includes('alt') ? '⌥' : ''}${mods.includes('shift') ? '⇧' : ''}⌘${k}`;
  return ['Ctrl', ...mods.map((m) => (m === 'shift' ? 'Shift' : 'Alt')), k].join('+');
}

const keyName = (key: string) => (key.length === 1 ? key.toUpperCase() : key === 'Enter' && isMac ? '↩' : key);

/** Same as shortcut() but spaced for <kbd> badges: "⌘ K" / "Ctrl K". */
export function kbdLabel(key: string): string {
  return `${MOD} ${keyName(key)}`;
}
