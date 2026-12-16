// Platform badge for a media URL (shown on the downloader's preview card and
// in the Reel Visualizer). Anything else still works through yt-dlp's
// 1,800+ extractors and its generic .mp4 / .m3u8 handling.
export interface Site {
  id: string;
  label: string;
  /** Tailwind classes for the badge dot. */
  tone: string;
}

const SITES: { re: RegExp; site: Site }[] = [
  { re: /(^|\.)(youtube\.com|youtu\.be)$/, site: { id: 'youtube', label: 'YouTube', tone: 'bg-[#ff0033]' } },
  { re: /(^|\.)instagram\.com$/, site: { id: 'instagram', label: 'Instagram', tone: 'bg-[#e1306c]' } },
  { re: /(^|\.)(x\.com|twitter\.com)$/, site: { id: 'x', label: 'X / Twitter', tone: 'bg-fg' } },
  { re: /(^|\.)(reddit\.com|redd\.it)$/, site: { id: 'reddit', label: 'Reddit', tone: 'bg-[#ff4500]' } },
  { re: /(^|\.)linkedin\.com$/, site: { id: 'linkedin', label: 'LinkedIn', tone: 'bg-[#0a66c2]' } },
  { re: /(^|\.)vimeo\.com$/, site: { id: 'vimeo', label: 'Vimeo', tone: 'bg-[#1ab7ea]' } },
  { re: /(^|\.)twitch\.tv$/, site: { id: 'twitch', label: 'Twitch', tone: 'bg-[#9146ff]' } },
  { re: /(^|\.)(facebook\.com|fb\.watch)$/, site: { id: 'facebook', label: 'Facebook', tone: 'bg-[#1877f2]' } },
  { re: /(^|\.)tiktok\.com$/, site: { id: 'tiktok', label: 'TikTok', tone: 'bg-[#25f4ee]' } },
  { re: /(^|\.)(pinterest\.[a-z.]+|pin\.it)$/, site: { id: 'pinterest', label: 'Pinterest', tone: 'bg-[#e60023]' } },
  { re: /(^|\.)(coursera\.org|udemy\.com|khanacademy\.org|nptel\.ac\.in|edx\.org)$/, site: { id: 'edu', label: 'Course', tone: 'bg-ok' } },
];

export function siteOf(url: string): Site {
  try {
    const u = new URL(url.trim());
    const host = u.hostname.replace(/^www\.|^m\./, '');
    const hit = SITES.find((s) => s.re.test(host));
    if (hit) return hit.site;
    if (/\.(mp4|m4v|webm|mov|m3u8|mpd)$/i.test(u.pathname)) return { id: 'direct', label: u.pathname.toLowerCase().endsWith('.m3u8') ? 'HLS stream' : 'Direct file', tone: 'bg-accent' };
    return { id: 'web', label: host, tone: 'bg-subtle' };
  } catch {
    return { id: 'web', label: 'Link', tone: 'bg-subtle' };
  }
}

/** Split pasted text into unique http(s) URLs (one per line, or space separated). */
export function extractUrls(text: string): string[] {
  const out = new Set<string>();
  for (const m of text.matchAll(/https?:\/\/[^\s<>"']+/gi)) out.add(m[0].replace(/[),.;]+$/, ''));
  return [...out];
}
