// Post-processing for OCR / PDF text: undo hard line wraps, tidy whitespace.

export interface CleanupOptions {
  /** Join lines that a column or page width broke mid-sentence; fix "hyph-\nenation". */
  mergeWraps: boolean;
  /** Keep leading spaces (code, nested lists). When off, lines are left-trimmed. */
  preserveIndent: boolean;
  /** Trim trailing spaces, collapse runs of blank lines, strip stray spaces. */
  trim: boolean;
}

const LIST_ITEM = /^\s*(?:[-*•◦▪‣·]|\d{1,3}[.)]|[a-z][.)]|\([a-z0-9]{1,3}\))\s+/i;
const HEADING = /^\s*(?:#{1,6}\s|[A-Z0-9][A-Z0-9 ,:&'-]{2,60}$)/;
const ENDS_SENTENCE = /[.!?:;"”’)\]]$/;

export function cleanupText(input: string, o: CleanupOptions): string {
  let lines = input.replace(/\r\n?/g, '\n').split('\n');
  if (!o.preserveIndent) lines = lines.map((l) => l.trimStart());
  if (o.trim) lines = lines.map((l) => l.replace(/[ \t]+$/, '').replace(/(\S)[ \t]{2,}(?=\S)/g, o.preserveIndent ? '$1  ' : '$1 '));

  if (o.mergeWraps) {
    const out: string[] = [];
    for (const raw of lines) {
      const line = raw;
      const prev = out.length ? out[out.length - 1] : null;
      const canJoin =
        prev != null &&
        prev.trim() !== '' &&
        line.trim() !== '' &&
        !line.trimStart().startsWith('## Page') &&
        !LIST_ITEM.test(line) &&
        !HEADING.test(prev) &&
        // indented lines are code or nested content: keep them as they are
        !(o.preserveIndent && /^\s{2,}/.test(line)) &&
        (!ENDS_SENTENCE.test(prev.trimEnd()) || /^[a-z]/.test(line.trimStart()));
      if (canJoin) {
        const p = prev!.trimEnd();
        // "exam-" + "ple" → "example" (only for a lowercase continuation)
        if (/[A-Za-z]-$/.test(p) && /^[a-z]/.test(line.trimStart())) out[out.length - 1] = p.slice(0, -1) + line.trimStart();
        else out[out.length - 1] = `${p} ${line.trimStart()}`;
      } else out.push(line);
    }
    lines = out;
  }

  let text = lines.join('\n');
  if (o.trim) text = text.replace(/\n{3,}/g, '\n\n').replace(/^\s*\n+/, '').trimEnd();
  return text;
}
