import { createContext, useContext } from 'react';
import {
  Braces,
  ClipboardList,
  Clapperboard,
  Film,
  FileStack,
  House,
  Image as ImageIcon,
  PenTool,
  QrCode,
  ScanText,
  Send,
  Settings,
  type LucideIcon,
} from 'lucide-react';
import { isAndroid } from './platform';

export type ModuleId = 'home' | 'pdf' | 'qr' | 'image' | 'ocr' | 'media' | 'reel' | 'dev' | 'clipboard' | 'whiteboard' | 'api' | 'settings';
export type ModuleGroup = 'home' | 'core' | 'dev' | 'system';

export interface ModuleDef {
  id: ModuleId;
  label: string;
  short: string;
  blurb: string;
  icon: LucideIcon;
  /** Ctrl/⌘ + key ('' = no shortcut, reachable from the palette) */
  key: string;
  group: ModuleGroup;
  tools: { id: string; label: string }[];
  /** Needs desktop binaries (yt-dlp, ffmpeg): hidden on Android. */
  desktopOnly?: boolean;
}

const ALL_MODULES: ModuleDef[] = [
  { id: 'home', label: 'Home', short: 'Home', blurb: 'Drop, paste or search anything', icon: House, key: '0', group: 'home', tools: [{ id: 'hub', label: 'Home' }] },
  {
    id: 'pdf',
    label: 'PDF Studio',
    short: 'PDF',
    blurb: 'Pages, merge, split, compress, sign, convert',
    icon: FileStack,
    key: '1',
    group: 'core',
    tools: [
      { id: 'merge', label: 'Pages & Merge' },
      { id: 'convert', label: 'Convert' },
      { id: 'split', label: 'Split' },
      { id: 'compress', label: 'Compress' },
      { id: 'sign', label: 'Stamp & Sign' },
      { id: 'protect', label: 'Protect' },
      { id: 'markdown', label: 'MD/HTML → PDF' },
    ],
  },
  {
    id: 'qr',
    label: 'QR Studio',
    short: 'QR',
    blurb: 'Styled QR codes with logos, frames and gradients',
    icon: QrCode,
    key: '2',
    group: 'core',
    tools: [
      { id: 'make', label: 'Design' },
      { id: 'scan', label: 'Scan' },
    ],
  },
  {
    id: 'image',
    label: 'Image Studio',
    short: 'Images',
    blurb: 'Compress to KB, convert, crop, strip EXIF',
    icon: ImageIcon,
    key: '3',
    group: 'core',
    tools: [
      { id: 'compress', label: 'Compress to Size' },
      { id: 'optimize', label: 'Convert & Resize' },
      { id: 'crop', label: 'Crop & Passport' },
    ],
  },
  {
    id: 'ocr',
    label: 'OCR & Scan',
    short: 'OCR',
    blurb: 'Text from screenshots, photos and scanned PDFs',
    icon: ScanText,
    key: '4',
    group: 'core',
    tools: [{ id: 'ocr', label: 'Text Extractor' }],
  },
  {
    id: 'media',
    label: 'Media Studio',
    short: 'Media',
    blurb: 'Download from any site, trim, MP3 or GIF',
    icon: Clapperboard,
    key: '5',
    group: 'core',
    desktopOnly: true,
    tools: [
      { id: 'download', label: 'Download' },
      { id: 'trim', label: 'Trim & Convert' },
    ],
  },
  {
    id: 'reel',
    label: 'Reel Visualizer',
    short: 'Reels',
    blurb: 'Player, storyboard, synced transcript, AI digest',
    icon: Film,
    key: '6',
    group: 'core',
    tools: [{ id: 'visualize', label: 'Visualizer' }],
  },
  {
    id: 'dev',
    label: 'Dev Knife',
    short: 'Dev',
    blurb: 'JSON, JWT, diff, regex, encoders, cron, generators',
    icon: Braces,
    key: '7',
    group: 'dev',
    tools: [
      { id: 'auto', label: 'Auto-detect' },
      { id: 'json', label: 'JSON' },
      { id: 'convert', label: 'JSON/YAML/CSV' },
      { id: 'jwt', label: 'JWT' },
      { id: 'diff', label: 'Diff' },
      { id: 'regex', label: 'Regex & Encode' },
      { id: 'gen', label: 'Hash & Generate' },
      { id: 'bits', label: 'Time & Bases' },
      { id: 'cron', label: 'Cron' },
      { id: 'color', label: 'Color' },
      { id: 'card', label: 'Code Card' },
    ],
  },
  {
    id: 'clipboard',
    label: 'Clipboard',
    short: 'Clipboard',
    blurb: 'Local clipboard history with pins and smart actions',
    icon: ClipboardList,
    key: '8',
    group: 'dev',
    tools: [{ id: 'history', label: 'History' }],
  },
  { id: 'whiteboard', label: 'Whiteboard', short: 'Board', blurb: 'Sketch diagrams, autosaved locally', icon: PenTool, key: '9', group: 'dev', tools: [{ id: 'canvas', label: 'Whiteboard' }] },
  { id: 'api', label: 'API Lab', short: 'API', blurb: 'CORS-free HTTP client with history', icon: Send, key: '', group: 'dev', tools: [{ id: 'lab', label: 'API Lab' }] },
  { id: 'settings', label: 'Settings', short: 'Settings', blurb: 'Theme, updates, clipboard privacy', icon: Settings, key: ',', group: 'system', tools: [{ id: 'general', label: 'Settings' }] },
];

/** Modules available on this platform (Media Studio needs desktop binaries). */
export const MODULES: ModuleDef[] = ALL_MODULES.filter((m) => !(isAndroid && m.desktopOnly));

export const moduleById = (id: ModuleId) => MODULES.find((m) => m.id === id) ?? MODULES[0];
export const hasModule = (id: string): id is ModuleId => MODULES.some((m) => m.id === id);

/** Optional extra instruction carried by a navigation (e.g. preset = mp3). */
export interface Intent {
  [k: string]: string;
}

export interface PaletteCommand {
  id: string;
  label: string;
  module: ModuleId;
  tool?: string;
  intent?: Intent;
  keywords?: string;
}

const t = (module: ModuleId, tool: string, label: string, keywords = '', intent?: Intent): PaletteCommand => ({
  id: `${module}:${tool}:${label}`,
  label,
  module,
  tool,
  keywords,
  intent,
});

const ALL_COMMANDS: PaletteCommand[] = [
  t('home', 'hub', 'Home', 'start dashboard drop hub'),
  t('pdf', 'merge', 'Merge PDFs', 'combine join'),
  t('pdf', 'merge', 'Organize PDF pages', 'reorder rotate duplicate delete thumbnails grid extract'),
  t('pdf', 'merge', 'Extract selected pages', 'pull out pages new pdf'),
  t('pdf', 'split', 'Split PDF', 'page ranges separate'),
  t('pdf', 'split', 'Split PDF every N pages', 'chunks', { mode: 'chunks' }),
  t('pdf', 'compress', 'Compress PDF', 'reduce size shrink optimize low medium high'),
  t('pdf', 'compress', 'Grayscale PDF', 'black white mono', { grayscale: '1' }),
  t('pdf', 'convert', 'Images to PDF', 'png jpg webp a4 letter margins', { mode: 'img2pdf' }),
  t('pdf', 'convert', 'PDF to images', 'png jpg webp export render dpi', { mode: 'pdf2img' }),
  t('pdf', 'convert', 'PDF to text / Markdown', 'extract copy text md', { mode: 'text' }),
  t('pdf', 'convert', 'Strip PDF metadata', 'privacy author title clean', { mode: 'meta' }),
  t('pdf', 'sign', 'Add page numbers', 'page 1 of n header footer', { mode: 'numbers' }),
  t('pdf', 'sign', 'Watermark PDF', 'stamp text image logo diagonal', { mode: 'watermark' }),
  t('pdf', 'sign', 'Sign PDF', 'e-sign signature draw upload place', { mode: 'sign' }),
  t('pdf', 'sign', 'Redact PDF', 'blackout hide sensitive', { mode: 'redact' }),
  t('pdf', 'protect', 'Protect PDF with password', 'encrypt lock', { mode: 'protect' }),
  t('pdf', 'protect', 'Unlock PDF', 'decrypt remove password', { mode: 'unlock' }),
  t('pdf', 'markdown', 'Markdown to PDF', 'md document export'),
  t('pdf', 'markdown', 'HTML to PDF', 'web page document', { format: 'html' }),
  t('qr', 'make', 'QR code generator', 'link url barcode', { mode: 'url' }),
  t('qr', 'make', 'QR with Logo', 'center image brand custom', { mode: 'url', logo: '1' }),
  t('qr', 'make', 'Wi-Fi QR code', 'wireless password share auto connect', { mode: 'wifi' }),
  t('qr', 'make', 'vCard contact QR', 'business card phone email', { mode: 'vcard' }),
  t('qr', 'make', 'UPI payment QR', 'india pay vpa gpay phonepe', { mode: 'upi' }),
  t('qr', 'scan', 'Scan QR code', 'read decode image clipboard'),
  t('image', 'compress', 'Compress under 100KB', 'portal form exam college size kb', { kb: '100' }),
  t('image', 'compress', 'Compress under 50KB', 'portal signature photo kb', { kb: '50' }),
  t('image', 'compress', 'Compress under 200KB', 'portal kb', { kb: '200' }),
  t('image', 'optimize', 'Convert to WebP', 'image format optimize', { format: 'webp' }),
  t('image', 'optimize', 'Convert to JPG / PNG', 'image format', { format: 'jpeg' }),
  t('image', 'optimize', 'Make ICO favicon', 'icon windows favicon', { format: 'ico' }),
  t('image', 'optimize', 'Batch resize images', 'width percent scale'),
  t('image', 'optimize', 'Remove EXIF / GPS', 'metadata privacy location strip'),
  t('image', 'crop', 'Passport size photo', 'crop 35x45 2x2 visa id', { preset: 'passport' }),
  t('image', 'crop', 'Crop image', 'aspect ratio square 16:9'),
  t('ocr', 'ocr', 'Extract text from image (OCR)', 'screenshot tesseract hindi'),
  t('ocr', 'ocr', 'OCR scanned PDF', 'pdf scan text recognize searchable'),
  t('media', 'download', 'Download video', 'youtube mp4 yt-dlp 4k best'),
  t('media', 'download', 'Download 1080p', 'full hd mp4', { preset: '1080' }),
  t('media', 'download', 'Download 720p', 'small mp4 data saver', { preset: '720' }),
  t('media', 'download', 'Download as MP3 320k', 'audio music', { preset: 'mp3' }),
  t('media', 'download', 'Download as M4A / WAV', 'audio aac lossless', { preset: 'm4a' }),
  t('media', 'download', 'Download Instagram Reel', 'insta reels post cookies login'),
  t('media', 'download', 'Download as GIF', 'animated clip', { preset: 'gif' }),
  t('media', 'download', 'Download subtitles', 'srt captions transcript', { preset: 'subs' }),
  t('reel', 'visualize', 'Reel Visualizer', 'reels video player transcript storyboard frames'),
  t('reel', 'visualize', 'Transcribe video (offline)', 'whisper speech to text captions srt'),
  t('reel', 'visualize', 'AI summary digest of reels', 'gemini claude prompt summarize transcript'),
  t('media', 'trim', 'Trim video or audio', 'cut clip ffmpeg', { mode: 'trim' }),
  t('media', 'trim', 'Compress video', 'smaller h264', { mode: 'compress' }),
  t('media', 'trim', 'Video to GIF', 'animated', { mode: 'gif' }),
  t('media', 'trim', 'Extract MP3 from video', 'audio', { mode: 'mp3' }),
  t('dev', 'auto', 'Auto-detect & decode', 'paste anything smart'),
  t('dev', 'json', 'Format JSON', 'pretty print beautify minify validate'),
  t('dev', 'json', 'JSON Diff', 'compare', { mode: 'diff' }),
  t('dev', 'convert', 'JSON ⇄ YAML', 'convert config'),
  t('dev', 'convert', 'CSV to JSON', 'table spreadsheet', { from: 'csv' }),
  t('dev', 'jwt', 'Decode JWT', 'token inspect claims'),
  t('dev', 'diff', 'Text Diff', 'compare side by side'),
  t('dev', 'regex', 'Regex Tester', 'regular expression match'),
  t('dev', 'regex', 'Base64 encode / decode', 'encoding', { op: 'b64' }),
  t('dev', 'regex', 'URL encode / decode', 'percent encoding', { op: 'url' }),
  t('dev', 'gen', 'SHA-256 hash', 'checksum md5 sha1 sha512'),
  t('dev', 'gen', 'UUID Generator', 'guid v4 v7'),
  t('dev', 'gen', 'Password Generator', 'secure random passphrase'),
  t('dev', 'bits', 'Unix timestamp converter', 'epoch date time iso', { view: 'time' }),
  t('dev', 'bits', 'Number base converter', 'binary hex octal'),
  t('dev', 'cron', 'Cron expression explainer', 'schedule crontab next runs'),
  t('dev', 'color', 'Color converter', 'hex rgb hsl contrast'),
  t('dev', 'card', 'Code screenshot card', 'snippet image share'),
  t('clipboard', 'history', 'Clipboard history', 'copy paste pins recent'),
  t('whiteboard', 'canvas', 'Whiteboard', 'excalidraw draw sketch'),
  t('api', 'lab', 'API Lab', 'http rest request curl get post'),
  t('settings', 'general', 'Settings', 'preferences'),
  t('settings', 'general', 'Toggle theme', 'dark light system appearance', { section: 'theme' }),
  t('settings', 'general', 'Check for Updates', 'version upgrade', { section: 'updates' }),
];

export const COMMANDS: PaletteCommand[] = ALL_COMMANDS.filter((c) => hasModule(c.module));

export interface NavApi {
  module: ModuleId;
  tools: Record<ModuleId, string>;
  intent: { seq: number; module: ModuleId; tool?: string; data: Intent } | null;
  go: (module: ModuleId, tool?: string, intent?: Intent) => void;
}

export const NavCtx = createContext<NavApi>(null as unknown as NavApi);
export const useNav = () => useContext(NavCtx);

/**
 * Subscribe a module to intents addressed to it. `seq` changes on every
 * navigation, so effects can depend on it to re-apply the same intent.
 */
export function useIntent(module: ModuleId, tool?: string): { seq: number; data: Intent } | null {
  const { intent } = useNav();
  return intent && intent.module === module && (!tool || intent.tool === tool) ? intent : null;
}

export function fuzzyScore(query: string, text: string): number {
  const q = query.toLowerCase().trim();
  const s = text.toLowerCase();
  if (!q) return 1;
  if (s.startsWith(q)) return 100 - s.length * 0.01;
  const idx = s.indexOf(q);
  if (idx >= 0) return 80 - idx;
  // every query word appears somewhere
  const words = q.split(/\s+/);
  if (words.every((w) => s.includes(w))) return 60;
  // subsequence
  let qi = 0;
  let gaps = 0;
  for (let i = 0; i < s.length && qi < q.length; i++) {
    if (s[i] === q[qi]) qi++;
    else if (qi > 0) gaps++;
  }
  return qi === q.length ? 30 - gaps * 0.5 : -1;
}
