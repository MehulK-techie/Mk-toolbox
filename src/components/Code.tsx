import { useMemo, type ReactNode } from 'react';
import { highlight } from '../lib/highlight';

/** Only text and class names survive, so no markup from the input can run. */
function toNodes(parent: Node, key = 'n'): ReactNode[] {
  return Array.from(parent.childNodes, (n, i) => {
    if (n.nodeType === Node.TEXT_NODE) return n.textContent;
    if (!(n instanceof HTMLElement)) return null;
    const k = `${key}.${i}`;
    return (
      <span key={k} className={n.className}>
        {toNodes(n, k)}
      </span>
    );
  });
}

/** Syntax-highlighted text. Builds React nodes instead of setting HTML. */
export function Highlighted({ text, lang }: { text: string; lang?: string }) {
  return useMemo(() => toNodes(new DOMParser().parseFromString(highlight(text, lang), 'text/html').body), [text, lang]);
}
