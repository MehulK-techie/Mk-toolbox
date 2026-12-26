import { createContext, useContext } from 'react';
import {
  Activity,
  AudioLines,
  Binary,
  Braces,
  CalendarClock,
  Code,
  Combine,
  Crop,
  Diff,
  Download,
  FileCode2,
  FileOutput,
  Hash,
  KeyRound,
  Lock,
  Minimize2,
  Palette,
  PenLine,
  RefreshCw,
  Regex,
  ScanLine,
  Scaling,
  Scissors,
  Table,
  Wand,
  Clapperboard,
  Film,
  FileStack,
  FileText,
  House,
  NotebookPen,
  Image as ImageIcon,
  PenTool,
  QrCode,
  ScanText,
  Send,
  Settings,
  type LucideIcon,
} from 'lucide-react';
import { isAndroid } from './platform';

export type ModuleId = 'home' | 'pdf' | 'qr' | 'image' | 'ocr' | 'media' | 'reel' | 'transcript' | 'dev' | 'clipboard' | 'whiteboard' | 'api' | 'activity' | 'settings';
export type ModuleGroup = 'home' | 'core' | 'dev' | 'system';

export type Category = 'pdf' | 'image' | 'text' | 'media' | 'dev';
export const CATEGORIES: { id: Category; label: string }[] = [
  { id: 'pdf', label: 'PDF' },
  { id: 'image', label: 'Images & QR' },
  { id: 'text', label: 'Text' },
  { id: 'media', label: 'Video & audio' },
  { id: 'dev', label: 'Developer' },
];

export interface ToolDef {
  id: string;
  label: string;
  /** Sidebar category and icon; screens without a category are not listed as tools. */
  cat?: Category;
  icon?: LucideIcon;
  desktopOnly?: boolean;
}

export interface ModuleDef {
  id: ModuleId;
  label: string;
  short: string;
  blurb: string;
  icon: LucideIcon;
  /** Ctrl/⌘ + key ('' = no shortcut, reachable from the palette) */
  key: string;
  group: ModuleGroup;
  tools: ToolDef[];
  /** Needs desktop binaries (yt-dlp, ffmpeg): hidden on Android. */
  desktopOnly?: boolean;
}

const ALL_MODULES: ModuleDef[] = [
  { id: 'home', label: 'Home', short: 'Home', blurb: 'Quick tasks and recent files', icon: House, key: '0', group: 'home', tools: [{ id: 'hub', label: 'Home' }] },
  {
    id: 'pdf',
    label: 'PDFs',
    short: 'PDFs',
    blurb: 'Merge, reorder, shrink, sign and convert PDFs',
    icon: FileStack,
    key: '1',
    group: 'core',
    tools: [
      { id: 'merge', label: 'Organize & merge', cat: 'pdf', icon: Combine },
      { id: 'convert', label: 'Convert PDF', cat: 'pdf', icon: FileOutput },
      { id: 'split', label: 'Split', cat: 'pdf', icon: Scissors },
      { id: 'compress', label: 'Compress PDF', cat: 'pdf', icon: Minimize2 },
      { id: 'sign', label: 'Sign & stamp', cat: 'pdf', icon: PenLine },
      { id: 'protect', label: 'Protect & unlock', cat: 'pdf', icon: Lock },
      { id: 'markdown', label: 'Document to PDF', cat: 'pdf', icon: FileCode2 },
    ],
  },
  {
    id: 'qr',
    label: 'QR Codes',
    short: 'QR',
    blurb: 'Make UPI, Wi-Fi and link QR codes, or scan one',
    icon: QrCode,
    key: '2',
    group: 'core',
    tools: [
      { id: 'make', label: 'QR designer', cat: 'image', icon: QrCode },
      { id: 'scan', label: 'Scan QR code', cat: 'image', icon: ScanLine },
    ],
  },
  {
    id: 'image',
    label: 'Images',
    short: 'Images',
    blurb: 'Shrink photos for forms, convert, crop, passport size',
    icon: ImageIcon,
    key: '3',
    group: 'core',
    tools: [
      { id: 'compress', label: 'Compress to size', cat: 'image', icon: Scaling },
      { id: 'optimize', label: 'Convert & resize', cat: 'image', icon: RefreshCw },
      { id: 'crop', label: 'Crop & passport', cat: 'image', icon: Crop },
    ],
  },
  {
    id: 'ocr',
    label: 'Photo & PDF Text Scanner',
    short: 'Scanner',
    blurb: 'Turn photos, notes and scanned PDFs into editable text',
    icon: ScanText,
    key: '4',
    group: 'core',
    tools: [{ id: 'ocr', label: 'Text scanner', cat: 'text', icon: ScanText }],
  },
  {
    id: 'media',
    label: 'Video Downloader',
    short: 'Downloader',
    blurb: 'Save Reels and videos, or just the clip you need',
    icon: Clapperboard,
    key: '5',
    group: 'core',
    tools: [
      { id: 'download', label: 'Video downloader', cat: 'media', icon: Download },
      { id: 'trim', label: 'Trim & convert', cat: 'media', icon: Scissors, desktopOnly: true },
    ],
  },
  {
    id: 'reel',
    label: 'Reel Visualizer',
    short: 'Reels',
    blurb: 'Watch, skim frames and read the transcript',
    icon: Film,
    key: '6',
    group: 'core',
    tools: [{ id: 'visualize', label: 'Reel visualizer', cat: 'media', icon: Film }],
  },
  {
    id: 'transcript',
    label: 'Transcript Maker',
    short: 'Transcripts',
    blurb: 'Turn videos and voice notes into text',
    icon: FileText,
    key: '',
    group: 'core',
    desktopOnly: true,
    tools: [{ id: 'make', label: 'Transcript maker', cat: 'media', icon: AudioLines, desktopOnly: true }],
  },
  {
    id: 'clipboard',
    label: 'Quick Notes',
    short: 'Notes',
    blurb: 'Jot things down; everything you copy lands here too',
    icon: NotebookPen,
    key: '8',
    group: 'core',
    tools: [{ id: 'history', label: 'Quick notes', cat: 'text', icon: NotebookPen }],
  },
  {
    id: 'dev',
    label: 'Developer Utilities',
    short: 'Dev',
    blurb: 'JSON, JWT, diff, regex, encoders, cron, generators',
    icon: Braces,
    key: '7',
    group: 'dev',
    tools: [
      { id: 'auto', label: 'Auto-detect', cat: 'dev', icon: Wand },
      { id: 'json', label: 'JSON', cat: 'dev', icon: Braces },
      { id: 'convert', label: 'JSON, YAML, CSV', cat: 'dev', icon: Table },
      { id: 'jwt', label: 'JWT decoder', cat: 'dev', icon: KeyRound },
      { id: 'diff', label: 'Text diff', cat: 'dev', icon: Diff },
      { id: 'regex', label: 'Regex & encode', cat: 'dev', icon: Regex },
      { id: 'gen', label: 'Hash & generate', cat: 'dev', icon: Hash },
      { id: 'bits', label: 'Time & bases', cat: 'dev', icon: Binary },
      { id: 'cron', label: 'Cron', cat: 'dev', icon: CalendarClock },
      { id: 'color', label: 'Color', cat: 'dev', icon: Palette },
      { id: 'card', label: 'Code card', cat: 'dev', icon: Code },
    ],
  },
  { id: 'api', label: 'API Tester', short: 'API', blurb: 'Send HTTP requests without CORS errors', icon: Send, key: '', group: 'dev', tools: [{ id: 'lab', label: 'API tester', cat: 'dev', icon: Send }] },
  { id: 'whiteboard', label: 'Whiteboard', short: 'Board', blurb: 'Sketch diagrams, saved as you go', icon: PenTool, key: '9', group: 'dev', tools: [{ id: 'canvas', label: 'Whiteboard', cat: 'dev', icon: PenTool }] },
  { id: 'activity', label: 'Activity', short: 'Activity', blurb: 'Running tasks, results and recent files', icon: Activity, key: '', group: 'system', tools: [{ id: 'log', label: 'Activity' }] },
  { id: 'settings', label: 'Settings', short: 'Settings', blurb: 'Theme, security, environment, updates', icon: Settings, key: ',', group: 'system', tools: [{ id: 'general', label: 'Settings' }] },
];

/** Modules available on this platform (Media Studio needs desktop binaries). */
export const MODULES: ModuleDef[] = ALL_MODULES.filter((m) => !(isAndroid && m.desktopOnly));

export const moduleById = (id: ModuleId) => MODULES.find((m) => m.id === id) ?? MODULES[0];
export const hasModule = (id: string): id is ModuleId => MODULES.some((m) => m.id === id);
/** One entry per tool, as listed in the sidebar and pinned by key. */
export interface ToolEntry extends ToolDef {
  key: string;
  module: ModuleId;
  cat: Category;
  icon: LucideIcon;
}
export const TOOLS: ToolEntry[] = MODULES.flatMap((m) =>
  m.tools.flatMap((t) => (t.cat && t.icon && !(isAndroid && t.desktopOnly) ? [{ ...t, cat: t.cat, icon: t.icon, key: `${m.id}/${t.id}`, module: m.id }] : [])),
);
export const toolInfo = (module: ModuleId, tool: string | undefined) => TOOLS.find((t) => t.module === module && t.id === tool);
/** Icon and name for a screen, whether it is a tool or a page like Settings. */
export function screenInfo(module: ModuleId, tool?: string): { label: string; icon: LucideIcon } {
  return (tool && toolInfo(module, tool)) || moduleById(module);
}

export const isDevModule = (id: ModuleId) => moduleById(id).group === 'dev';

/**
 * Everyday navigation: five places, some holding two related modules that
 * share a small switcher at the top (Video & Reels, Images & QR, …).
 */
export interface Section {
  id: string;
  label: string;
  short: string;
  icon: LucideIcon;
  modules: ModuleId[];
}

export const SECTIONS: Section[] = [
  { id: 'home', label: 'Home', short: 'Home', icon: House, modules: ['home'] },
  { id: 'pdf', label: 'PDFs', short: 'PDFs', icon: FileStack, modules: ['pdf'] },
  { id: 'video', label: 'Video & Reels', short: 'Video', icon: Clapperboard, modules: ['media', 'reel', 'transcript'] },
  { id: 'images', label: 'Images & QR', short: 'Images', icon: ImageIcon, modules: ['image', 'qr'] },
  { id: 'text', label: 'Text Scanner & Notes', short: 'Text', icon: ScanText, modules: ['ocr', 'clipboard'] },
].map((s) => ({ ...s, modules: s.modules.filter(hasModule) as ModuleId[] })).filter((s) => s.modules.length > 0);

export const sectionOf = (id: ModuleId): Section | undefined => SECTIONS.find((s) => s.modules.includes(id));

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
  t('pdf', 'compress', 'Shrink PDF under 2 MB', 'portal upload college government form small', { preset: 'portal' }),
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
  t('ocr', 'ocr', 'Scan photo or notes to text', 'ocr extract screenshot tesseract hindi image'),
  t('ocr', 'ocr', 'OCR scanned PDF', 'pdf scan text recognize searchable'),
  t('media', 'download', 'Download video', 'youtube mp4 yt-dlp 4k best'),
  t('media', 'download', 'Download 1080p', 'full hd mp4', { preset: '1080' }),
  t('media', 'download', 'Download 720p', 'small mp4 data saver', { preset: '720' }),
  t('media', 'download', 'Download as MP3 320k', 'audio music', { preset: 'mp3' }),
  t('media', 'download', 'Download as M4A / WAV', 'audio aac lossless', { preset: 'm4a' }),
  t('media', 'download', 'Save Instagram Reel or video clip', 'insta reel trim clip part section', { clip: '1' }),
  t('media', 'download', 'Download Instagram Reel', 'insta reels post cookies login'),
  t('media', 'download', 'Download as GIF', 'animated clip', { preset: 'gif' }),
  t('media', 'download', 'Download subtitles', 'srt captions transcript', { preset: 'subs' }),
  t('reel', 'visualize', 'Reel Visualizer', 'reels video player transcript storyboard frames'),
  t('transcript', 'make', 'Transcript Maker', 'transcribe video audio whisper speech to text captions srt batch'),
  t('reel', 'visualize', 'Transcribe video (offline)', 'whisper speech to text captions srt'),
  t('reel', 'visualize', 'AI summary digest of reels', 'gemini claude prompt summarize transcript'),
  t('media', 'trim', 'Trim video or audio', 'cut clip ffmpeg', { mode: 'trim' }),
  t('media', 'trim', 'Compress video', 'smaller h264', { mode: 'compress' }),
  t('media', 'trim', 'Video to GIF', 'animated', { mode: 'gif' }),
  t('media', 'trim', 'Extract MP3 from video', 'audio', { mode: 'mp3' }),
  t('dev', 'auto', 'Auto-detect & decode', 'paste anything smart'),
  t('dev', 'json', 'Format JSON', 'pretty print beautify minify validate'),
  t('dev', 'json', 'JSON Diff', 'compare', { mode: 'diff' }),
  t('dev', 'convert', 'JSON to YAML', 'convert config'),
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
  t('clipboard', 'history', 'Quick Notes', 'note jot write clipboard history copy paste pins recent'),
  t('whiteboard', 'canvas', 'Whiteboard', 'excalidraw draw sketch'),
  t('api', 'lab', 'API Tester', 'http rest request curl get post lab'),
  t('activity', 'log', 'Activity', 'history jobs tasks recent files results downloads'),
  t('settings', 'general', 'Settings', 'preferences'),
  t('settings', 'general', 'Environment check', 'yt-dlp ffmpeg tesseract whisper binaries install missing', { section: 'environment' }),
  t('settings', 'general', 'Security & privacy', 'folder access permissions clear clipboard', { section: 'security' }),
  t('settings', 'general', 'Open logs', 'diagnostics errors debug report', { section: 'diagnostics' }),
  t('settings', 'general', 'Toggle theme', 'dark light system appearance', { section: 'theme' }),
  t('settings', 'general', 'Developer Tools', 'dev mode advanced api json binaries', { section: 'devtools' }),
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
/** The module a view belongs to (lets shared chrome like ToolHeader know where it is). */
export const ViewCtx = createContext<ModuleId | null>(null);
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
