import { createContext, useContext } from 'react';
import {
  Braces,
  Download,
  FileStack,
  House,
  Image as ImageIcon,
  NotebookPen,
  PenTool,
  ScanText,
  Send,
  type LucideIcon,
} from 'lucide-react';

export type ModuleId = 'home' | 'pdf' | 'media' | 'image' | 'ocr' | 'scratch' | 'whiteboard' | 'api' | 'dev';
export type ModuleGroup = 'home' | 'core' | 'devdesign';

export interface ModuleDef {
  id: ModuleId;
  label: string;
  short: string;
  blurb: string;
  icon: LucideIcon;
  key: string; // Ctrl+<key>
  group: ModuleGroup;
  tools: { id: string; label: string }[];
}

export const MODULES: ModuleDef[] = [
  { id: 'home', label: 'Home', short: 'Home', blurb: 'Drop anything to start', icon: House, key: '0', group: 'home', tools: [{ id: 'hub', label: 'Home' }] },
  {
    id: 'pdf',
    label: 'PDF Studio',
    short: 'PDF',
    blurb: 'Convert, organize, split, compress, protect, sign',
    icon: FileStack,
    key: '1',
    group: 'core',
    tools: [
      { id: 'convert', label: 'Convert' },
      { id: 'merge', label: 'Organize & Merge' },
      { id: 'split', label: 'Split' },
      { id: 'compress', label: 'Compress' },
      { id: 'protect', label: 'Protect & Unlock' },
      { id: 'sign', label: 'Watermark, Sign & Redact' },
      { id: 'markdown', label: 'MD/HTML → PDF' },
    ],
  },
  {
    id: 'media',
    label: 'Media Downloader',
    short: 'Media',
    blurb: 'Video, MP3, Opus and subtitles from a link',
    icon: Download,
    key: '2',
    group: 'core',
    tools: [{ id: 'download', label: 'Downloader' }],
  },
  {
    id: 'image',
    label: 'Image, Video & QR',
    short: 'Image',
    blurb: 'WebP/AVIF, trim & compress video, QR codes',
    icon: ImageIcon,
    key: '3',
    group: 'core',
    tools: [
      { id: 'optimize', label: 'Batch Image Optimizer' },
      { id: 'trim', label: 'Video / Audio Trimmer' },
      { id: 'qr', label: 'QR Code Studio' },
    ],
  },
  {
    id: 'ocr',
    label: 'OCR & Smart Reader',
    short: 'OCR',
    blurb: 'Text from screenshots and scanned PDFs',
    icon: ScanText,
    key: '4',
    group: 'core',
    tools: [{ id: 'ocr', label: 'Text Extractor' }],
  },
  {
    id: 'scratch',
    label: 'Scratchpad & Pins',
    short: 'Notes',
    blurb: 'Markdown + math notes, LaTeX studio, clipboard pins',
    icon: NotebookPen,
    key: '5',
    group: 'core',
    tools: [
      { id: 'notes', label: 'Scratchpad' },
      { id: 'math', label: 'Math Studio' },
      { id: 'pins', label: 'Clipboard Pins' },
    ],
  },
  {
    id: 'whiteboard',
    label: 'Whiteboard',
    short: 'Board',
    blurb: 'Sketch diagrams, autosaved locally',
    icon: PenTool,
    key: '6',
    group: 'devdesign',
    tools: [{ id: 'canvas', label: 'Whiteboard' }],
  },
  {
    id: 'api',
    label: 'API Lab',
    short: 'API',
    blurb: 'CORS-free HTTP client with history',
    icon: Send,
    key: '7',
    group: 'devdesign',
    tools: [{ id: 'lab', label: 'API Lab' }],
  },
  {
    id: 'dev',
    label: 'Dev Knife',
    short: 'Dev',
    blurb: 'JSON/YAML/CSV, JWT, regex, diff, bits & bases, generators',
    icon: Braces,
    key: '8',
    group: 'devdesign',
    tools: [
      { id: 'json', label: 'JSON Formatter & Diff' },
      { id: 'convert', label: 'JSON / YAML / CSV' },
      { id: 'jwt', label: 'JWT & Tokens' },
      { id: 'regex', label: 'Regex & Encoding' },
      { id: 'diff', label: 'Text Diff' },
      { id: 'bits', label: 'Bits & Bases' },
      { id: 'gen', label: 'Hash, UUID & Passwords' },
      { id: 'card', label: 'Code Card' },
    ],
  },
];

export const moduleById = (id: ModuleId) => MODULES.find((m) => m.id === id)!;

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

export const COMMANDS: PaletteCommand[] = [
  t('home', 'hub', 'Home', 'start dashboard drop hub'),
  t('pdf', 'merge', 'Merge PDF', 'combine join reorder pages delete rotate'),
  t('pdf', 'merge', 'Organize PDF pages', 'reorder rotate duplicate delete blank pages thumbnails'),
  t('pdf', 'split', 'Split PDF', 'extract pages ranges separate'),
  t('pdf', 'split', 'Extract PDF pages', 'range 1-3'),
  t('pdf', 'compress', 'Compress PDF', 'reduce size shrink optimize'),
  t('pdf', 'compress', 'Grayscale PDF', 'black white mono', { grayscale: '1' }),
  t('pdf', 'protect', 'Protect PDF with password', 'encrypt lock secure', { mode: 'protect' }),
  t('pdf', 'protect', 'Unlock PDF', 'decrypt remove password', { mode: 'unlock' }),
  t('pdf', 'sign', 'Watermark PDF', 'stamp text diagonal', { mode: 'watermark' }),
  t('pdf', 'sign', 'Sign PDF', 'e-sign signature draw', { mode: 'sign' }),
  t('pdf', 'sign', 'Add page numbers', 'page 1 of n header footer lab file report', { mode: 'numbers' }),
  t('pdf', 'sign', 'Redact PDF', 'blackout hide sensitive black box censor', { mode: 'redact' }),
  t('pdf', 'convert', 'Images to PDF', 'png jpg webp convert', { mode: 'img2pdf' }),
  t('pdf', 'convert', 'PDF to PNG / JPG / WebP', 'export images render dpi', { mode: 'pdf2img' }),
  t('pdf', 'convert', 'PDF to text / Markdown', 'extract copy text md ocr', { mode: 'text' }),
  t('pdf', 'convert', 'PDF metadata cleaner', 'privacy author title strip', { mode: 'meta' }),
  t('pdf', 'markdown', 'Markdown to PDF', 'md document export print'),
  t('pdf', 'markdown', 'HTML to PDF', 'web page document export', { format: 'html' }),
  t('media', 'download', 'YouTube Downloader', 'video mp4 yt-dlp 4k'),
  t('media', 'download', 'YouTube to MP3', 'audio music 320', { preset: 'mp3' }),
  t('media', 'download', 'YouTube to Opus', 'audio', { preset: 'opus' }),
  t('media', 'download', 'Download 720p video', 'small mp4', { preset: '720' }),
  t('media', 'download', 'Download subtitles / transcript', 'srt txt captions', { preset: 'subs' }),
  t('media', 'download', 'Download playlist', 'yt-dlp batch', { playlist: '1' }),
  t('image', 'optimize', 'WebP Compressor', 'image convert optimize', { format: 'webp' }),
  t('image', 'optimize', 'AVIF Converter', 'image compress', { format: 'avif' }),
  t('image', 'optimize', 'Resize images', 'batch width percent'),
  t('image', 'optimize', 'Strip EXIF metadata', 'gps privacy image'),
  t('image', 'trim', 'Trim video', 'cut clip ffmpeg', { mode: 'trim' }),
  t('image', 'trim', 'Trim audio', 'cut mp3 ffmpeg', { mode: 'trim' }),
  t('image', 'trim', 'Compress video', 'screen recording h264 crf ffmpeg', { mode: 'compress' }),
  t('image', 'qr', 'QR code generator', 'link url barcode', { mode: 'link' }),
  t('image', 'qr', 'Wi-Fi QR code', 'wireless password share', { mode: 'wifi' }),
  t('image', 'qr', 'UPI payment QR', 'india pay vpa', { mode: 'upi' }),
  t('image', 'qr', 'Scan QR code', 'read decode clipboard image', { mode: 'scan' }),
  t('ocr', 'ocr', 'OCR image to text', 'screenshot tesseract hindi devanagari'),
  t('ocr', 'ocr', 'OCR scanned PDF', 'pdf scan text recognize'),
  t('scratch', 'notes', 'Scratchpad', 'notes markdown katex math templates lab cheat sheet todo'),
  t('scratch', 'math', 'Math Studio', 'latex katex equation formula png svg integral matrix'),
  t('scratch', 'pins', 'Clipboard Pins', 'snippets saved copy paste'),
  t('whiteboard', 'canvas', 'Whiteboard', 'excalidraw draw sketch diagram'),
  t('api', 'lab', 'API Lab', 'http rest request curl postman get post'),
  t('dev', 'json', 'JSON Formatter', 'pretty print beautify minify validate'),
  t('dev', 'json', 'JSON Diff', 'compare', { mode: 'diff' }),
  t('dev', 'convert', 'JSON ⇄ YAML', 'convert config'),
  t('dev', 'convert', 'CSV to JSON', 'convert table spreadsheet', { from: 'csv' }),
  t('dev', 'jwt', 'JWT Decoder', 'token inspect'),
  t('dev', 'regex', 'Regex Tester', 'regular expression match'),
  t('dev', 'regex', 'Base64 encode / decode', 'encoding', { op: 'b64' }),
  t('dev', 'regex', 'URL encode / decode', 'percent encoding', { op: 'url' }),
  t('dev', 'diff', 'Text Diff', 'compare files changes'),
  t('dev', 'bits', 'Number base converter', 'binary octal decimal hex radix'),
  t('dev', 'bits', 'Bitwise calculator', 'and or xor shift twos complement bits', { view: 'ops' }),
  t('dev', 'bits', 'ASCII / Unicode table', 'char code point utf-8', { view: 'ascii' }),
  t('dev', 'bits', 'Unix timestamp converter', 'epoch date time iso', { view: 'time' }),
  t('dev', 'gen', 'SHA-256 hash', 'checksum digest md5 sha1 sha512'),
  t('dev', 'gen', 'UUID Generator', 'guid random v4 v7'),
  t('dev', 'gen', 'Password Generator', 'secure random passphrase'),
  t('dev', 'card', 'Code screenshot card', 'snippet image png share'),
];

export interface NavApi {
  module: ModuleId;
  tools: Record<ModuleId, string>;
  intent: { seq: number; module: ModuleId; data: Intent } | null;
  go: (module: ModuleId, tool?: string, intent?: Intent) => void;
}

export const NavCtx = createContext<NavApi>(null as unknown as NavApi);
export const useNav = () => useContext(NavCtx);

/**
 * Subscribe a module to intents addressed to it. `seq` changes on every
 * navigation, so effects can depend on it to re-apply the same intent.
 */
export function useIntent(module: ModuleId): { seq: number; data: Intent } | null {
  const { intent } = useNav();
  return intent && intent.module === module ? intent : null;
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
