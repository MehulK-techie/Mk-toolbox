// Caption tracks (WebVTT / SRT) → clean, timestamped cues, plus the exports
// the Reel Visualizer offers: plain text, Markdown, SRT and the AI digest.

export interface Cue {
  start: number;
  end: number;
  text: string;
}

const TIME = /(?:(\d+):)?(\d{1,2}):(\d{2})[.,](\d{1,3})/;

function parseTime(t: string): number | null {
  const m = TIME.exec(t);
  if (!m) return null;
  return Number(m[1] ?? 0) * 3600 + Number(m[2]) * 60 + Number(m[3]) + Number(m[4].padEnd(3, '0')) / 1000;
}

function cleanLine(l: string): string {
  return l
    .replace(/<[^>]*>/g, '') // <c>, <00:00:01.000>, <i>, <v Speaker>
    .replace(/\{\\[^}]*\}/g, '') // ASS-style overrides in some SRTs
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Parse WebVTT or SRT. YouTube's auto-captions repeat the previous line in
 * every cue ("rolling" captions); only the new line of each cue is kept.
 */
export function parseCaptions(raw: string): Cue[] {
  const blocks = raw.replace(/^﻿/, '').replace(/\r/g, '').split(/\n{2,}/);
  const cues: Cue[] = [];
  let prev: string[] = [];
  for (const block of blocks) {
    const lines = block.split('\n');
    const ti = lines.findIndex((l) => l.includes('-->'));
    if (ti < 0) continue;
    const [a, b] = lines[ti].split('-->');
    const start = parseTime(a);
    const end = parseTime(b ?? '');
    if (start == null || end == null) continue;
    const text = lines
      .slice(ti + 1)
      .map(cleanLine)
      .filter(Boolean);
    if (!text.length) continue;
    const fresh = text.filter((l) => !prev.includes(l));
    prev = text;
    if (!fresh.length) continue;
    // 10ms "transition" cues in auto-captions carry no new words.
    if (end - start < 0.05 && cues.length) continue;
    const joined = fresh.join(' ');
    const last = cues[cues.length - 1];
    if (last && last.text === joined) {
      last.end = Math.max(last.end, end);
      continue;
    }
    cues.push({ start, end: Math.max(end, start), text: joined });
  }
  return cues;
}

/** SRT produced by whisper etc. is still SRT; one entry point for both. */
export const parseSrt = parseCaptions;

/** "1:05" / "1:02:03" */
export function clock(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${r}` : `${m}:${r}`;
}

function srtTime(sec: number): string {
  const ms = Math.max(0, Math.round(sec * 1000));
  const h = Math.floor(ms / 3600000);
  const m = Math.floor((ms % 3600000) / 60000);
  const s = Math.floor((ms % 60000) / 1000);
  const r = ms % 1000;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')},${String(r).padStart(3, '0')}`;
}

export function toSrt(cues: Cue[]): string {
  return cues.map((c, i) => `${i + 1}\n${srtTime(c.start)} --> ${srtTime(c.end)}\n${c.text}\n`).join('\n');
}

export function toTimestampedText(cues: Cue[]): string {
  return cues.map((c) => `[${clock(c.start)}] ${c.text}`).join('\n');
}

/** Paragraphs of ~30s each: easier to read than one line per cue. */
export function toParagraphs(cues: Cue[], every = 30): { start: number; text: string }[] {
  const out: { start: number; text: string }[] = [];
  for (const c of cues) {
    const last = out[out.length - 1];
    if (!last || c.start - last.start >= every) out.push({ start: c.start, text: c.text });
    else last.text += ` ${c.text}`;
  }
  return out;
}

export interface DigestSource {
  title: string;
  url?: string;
  platform?: string;
  uploader?: string;
  duration?: number;
  description?: string;
  cues: Cue[];
}

export function toMarkdown(r: DigestSource): string {
  const meta = [
    r.url && `- **Source:** ${r.url}${r.platform ? ` (${r.platform})` : ''}`,
    r.uploader && `- **Creator:** ${r.uploader}`,
    r.duration && `- **Duration:** ${clock(r.duration)}`,
  ].filter(Boolean);
  const body = toParagraphs(r.cues)
    .map((p) => `**[${clock(p.start)}]** ${p.text}`)
    .join('\n\n');
  return `# ${r.title}\n\n${meta.join('\n')}${meta.length ? '\n\n' : ''}## Transcript\n\n${body || '_No transcript yet._'}\n`;
}

/**
 * A structured prompt for Gemini / Claude: instructions first, then every
 * reel's metadata and timestamped transcript.
 */
export function buildDigest(reels: DigestSource[]): string {
  const n = reels.length;
  const head = [
    `I'm sharing ${n === 1 ? 'the transcript of one video' : `transcripts of ${n} short videos / reels`} (with metadata). Please:`,
    `1. Summarize ${n === 1 ? 'the video' : 'each video separately'} in 3-5 bullet points.`,
    '2. List the key takeaways, facts, steps or tips, citing [mm:ss] timestamps.',
    '3. Pull out notable quotes, numbers and any links or tools mentioned.',
    n > 1 ? '4. Finish with a combined summary: common themes, disagreements and what to do next.' : '4. Finish with a one-paragraph TL;DR and suggested follow-up questions.',
    '',
    'Transcripts are auto-generated, so fix obvious recognition errors silently.',
  ].join('\n');
  const parts = reels.map((r, i) => {
    const meta = [
      `Title: ${r.title}`,
      r.platform && `Platform: ${r.platform}`,
      r.url && `URL: ${r.url}`,
      r.uploader && `Creator: ${r.uploader}`,
      r.duration && `Duration: ${clock(r.duration)}`,
      r.description && `Description: ${r.description.replace(/\s+/g, ' ').slice(0, 600)}`,
    ].filter(Boolean);
    const transcript = r.cues.length ? toTimestampedText(r.cues) : '(no transcript available)';
    return `=== VIDEO ${i + 1} of ${n} ===\n${meta.join('\n')}\n\nTranscript:\n${transcript}`;
  });
  return `${head}\n\n${parts.join('\n\n')}\n`;
}

/** Index of the cue playing at `t` (binary search), or -1. */
export function cueAt(cues: Cue[], t: number): number {
  let lo = 0;
  let hi = cues.length - 1;
  let hit = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (cues[mid].start <= t) {
      hit = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return hit;
}
