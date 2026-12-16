// Android Back (hardware button or edge-swipe gesture) for a single-page app.
//
// The Android WebView handles Back by going back in its history when it can,
// and only exits the app when there is no history left. So every layer the
// user can "back out of" (a bottom sheet, the clipboard drawer, the command
// palette, a tool opened from Home) pushes a history entry while it is open;
// Back pops the entry and closes the top-most layer instead of quitting.
// The same thing makes the mouse "back" button and Alt+← work on desktop.
import { useEffect, useRef } from 'react';

interface Entry {
  id: number;
  close: () => void;
}

const stack: Entry[] = [];
let nextId = 1;
/** popstate events we caused ourselves (closing a layer from the UI). */
let ignore = 0;

if (typeof window !== 'undefined') {
  window.addEventListener('popstate', () => {
    if (ignore > 0) {
      ignore--;
      return;
    }
    const top = stack.pop();
    top?.close();
  });
}

/**
 * While `active`, Back runs `close` (and does nothing else). Closing the layer
 * some other way (✕ button, Escape) removes its history entry again.
 */
export function useBackHandler(active: boolean, close: () => void) {
  const ref = useRef(close);
  useEffect(() => {
    ref.current = close;
  });
  useEffect(() => {
    if (!active) return;
    const entry: Entry = { id: nextId++, close: () => ref.current() };
    // Push on the next tick: React StrictMode mounts, unmounts and re-mounts
    // effects synchronously, and a back() racing a pushState could otherwise
    // pop one entry too many (leaving the app).
    let pushed = false;
    const timer = window.setTimeout(() => {
      stack.push(entry);
      history.pushState({ mkBack: entry.id }, '');
      pushed = true;
    }, 0);
    return () => {
      window.clearTimeout(timer);
      if (!pushed) return;
      const i = stack.indexOf(entry);
      if (i < 0) return; // closed by Back: its history entry is already gone
      stack.splice(i, 1);
      ignore++;
      history.back();
    };
  }, [active]);
}
