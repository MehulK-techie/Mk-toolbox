// "Send to Scratchpad" from any tool. The scratchpad may not be mounted yet
// (modules load lazily), so snippets queue until it subscribes.
import { useEffect, useRef } from 'react';

type Handler = (markdown: string) => void;
let handler: Handler | null = null;
const queue: string[] = [];

/** Append `markdown` to the scratchpad (under an optional heading). */
export function sendToScratchpad(markdown: string, heading?: string) {
  const block = heading ? `## ${heading}\n\n${markdown.trim()}` : markdown.trim();
  if (handler) handler(block);
  else queue.push(block);
}

export function useScratchInbox(ready: boolean, onText: Handler) {
  const ref = useRef(onText);
  useEffect(() => {
    ref.current = onText;
  });
  useEffect(() => {
    if (!ready) return;
    const h: Handler = (t) => ref.current(t);
    handler = h;
    queue.splice(0).forEach(h);
    return () => {
      if (handler === h) handler = null;
    };
  }, [ready]);
}
