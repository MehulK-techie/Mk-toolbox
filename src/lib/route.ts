// Smart routing for the Home hub: decide what a dropped file is and which
// tools can take it.
import type { InboxTarget } from './inbox';
import type { Intent, ModuleId } from './nav';

export type Kind = 'pdf' | 'image' | 'video' | 'audio' | 'json' | 'data' | 'doc' | 'other';

const EXT: Record<Exclude<Kind, 'other'>, string[]> = {
  pdf: ['pdf'],
  image: ['png', 'jpg', 'jpeg', 'webp', 'avif', 'gif', 'bmp'],
  video: ['mp4', 'mkv', 'webm', 'mov', 'avi', 'm4v', 'ts', 'flv', 'wmv', '3gp'],
  audio: ['mp3', 'm4a', 'aac', 'wav', 'flac', 'ogg', 'opus', 'wma'],
  json: ['json', 'geojson', 'har'],
  data: ['yaml', 'yml', 'csv', 'tsv'],
  doc: ['md', 'markdown', 'html', 'htm', 'txt'],
};

export function kindOf(f: File): Kind {
  const ext = f.name.toLowerCase().split('.').pop() ?? '';
  for (const [k, list] of Object.entries(EXT)) if (list.includes(ext)) return k as Kind;
  if (f.type === 'application/pdf') return 'pdf';
  if (f.type.startsWith('image/')) return 'image';
  if (f.type.startsWith('video/')) return 'video';
  if (f.type.startsWith('audio/')) return 'audio';
  if (f.type === 'application/json') return 'json';
  return 'other';
}

export const KIND_LABEL: Record<Kind, string> = {
  pdf: 'PDF',
  image: 'Image',
  video: 'Video',
  audio: 'Audio',
  json: 'JSON',
  data: 'YAML / CSV',
  doc: 'Document',
  other: 'File',
};

export interface RouteAction {
  id: string;
  label: string;
  hint: string;
  module: ModuleId;
  tool: string;
  target: InboxTarget;
  intent?: Intent;
  /** Only the first file is used. */
  single?: boolean;
  /** Needs ffmpeg/yt-dlp: unavailable on Android. */
  desktopOnly?: boolean;
}

const a = (x: RouteAction) => x;

/** Actions for a group of same-kind files, best guess first. */
export function actionsFor(kind: Kind, count: number): RouteAction[] {
  switch (kind) {
    case 'pdf': {
      const single = [
        a({ id: 'compress', label: 'Compress', hint: 'Shrink file size', module: 'pdf', tool: 'compress', target: 'pdf:compress', single: true }),
        a({ id: 'split', label: 'Split pages', hint: 'Extract ranges', module: 'pdf', tool: 'split', target: 'pdf:split', single: true }),
        a({ id: 'protect', label: 'Protect / Unlock', hint: 'Passwords', module: 'pdf', tool: 'protect', target: 'pdf:protect', single: true }),
        a({ id: 'sign', label: 'Sign / Watermark', hint: 'Stamp or sign', module: 'pdf', tool: 'sign', target: 'pdf:sign', single: true }),
        a({ id: 'convert', label: 'To images / text', hint: 'Export pages', module: 'pdf', tool: 'convert', target: 'pdf:convert', intent: { mode: 'pdf2img' }, single: true }),
        a({ id: 'ocr', label: 'OCR scanned PDF', hint: 'Recognise text', module: 'ocr', tool: 'ocr', target: 'ocr', single: true }),
      ];
      const merge = a({ id: 'merge', label: count > 1 ? `Merge ${count} PDFs` : 'Edit pages', hint: 'Reorder, rotate, delete', module: 'pdf', tool: 'merge', target: 'pdf:merge' });
      return count > 1 ? [merge, ...single] : [single[0], merge, ...single.slice(1)];
    }
    case 'image':
      return [
        a({ id: 'compress', label: 'Compress to KB', hint: 'Fit portal size limits', module: 'image', tool: 'compress', target: 'image:compress', single: true }),
        a({ id: 'ocr', label: 'Extract text (OCR)', hint: 'English + Hindi', module: 'ocr', tool: 'ocr', target: 'ocr', single: true }),
        a({ id: 'optimize', label: count > 1 ? `Convert ${count} images` : 'Convert / resize', hint: 'WebP, JPG, PNG, ICO', module: 'image', tool: 'optimize', target: 'image:optimize' }),
        a({ id: 'pdf', label: count > 1 ? 'Combine into PDF' : 'Convert to PDF', hint: 'A4, Letter or fit', module: 'pdf', tool: 'convert', target: 'pdf:images', intent: { mode: 'img2pdf' } }),
        a({ id: 'crop', label: 'Crop / passport', hint: 'Aspect presets', module: 'image', tool: 'crop', target: 'image:crop', single: true }),
        a({ id: 'logo', label: 'Use as QR logo', hint: 'Center of a QR', module: 'qr', tool: 'make', target: 'qr:logo', single: true }),
        a({ id: 'qr', label: 'Scan QR code', hint: 'Decode offline', module: 'qr', tool: 'scan', target: 'qr:scan', single: true }),
      ];
    case 'video':
      return [
        a({ id: 'reel', label: count > 1 ? `Visualize ${count} videos` : 'Play & transcribe', hint: 'Storyboard, transcript, digest', module: 'reel', tool: 'visualize', target: 'reel' }),
        a({ id: 'transcript', label: count > 1 ? `Transcribe ${count} videos` : 'Transcribe to text', hint: 'Local Whisper, copy or download', module: 'transcript', tool: 'make', target: 'transcript', desktopOnly: true }),
        a({ id: 'trim', label: 'Trim', hint: 'Cut a clip', module: 'media', tool: 'trim', target: 'media:trim', intent: { mode: 'trim' }, single: true, desktopOnly: true }),
        a({ id: 'compress', label: 'Compress video', hint: 'H.264, smaller', module: 'media', tool: 'trim', target: 'media:trim', intent: { mode: 'compress' }, single: true, desktopOnly: true }),
        a({ id: 'gif', label: 'Make a GIF', hint: 'Short loop', module: 'media', tool: 'trim', target: 'media:trim', intent: { mode: 'gif' }, single: true, desktopOnly: true }),
        a({ id: 'mp3', label: 'Extract MP3', hint: 'Audio track', module: 'media', tool: 'trim', target: 'media:trim', intent: { mode: 'mp3' }, single: true, desktopOnly: true }),
      ];
    case 'audio':
      return [
        a({ id: 'transcript', label: count > 1 ? `Transcribe ${count} files` : 'Transcribe to text', hint: 'Local Whisper, copy or download', module: 'transcript', tool: 'make', target: 'transcript', desktopOnly: true }),
        a({ id: 'trim', label: 'Trim audio', hint: 'Cut a section', module: 'media', tool: 'trim', target: 'media:trim', intent: { mode: 'trim' }, single: true, desktopOnly: true }),
      ];
    case 'json':
      return [
        a({ id: 'json', label: 'Format & validate', hint: 'Pretty-print JSON', module: 'dev', tool: 'json', target: 'dev:json', single: true }),
        a({ id: 'convert', label: 'Convert to YAML / CSV', hint: 'Data converter', module: 'dev', tool: 'convert', target: 'dev:convert', single: true }),
      ];
    case 'data':
      return [a({ id: 'convert', label: 'Convert to JSON', hint: 'YAML / CSV ⇄ JSON', module: 'dev', tool: 'convert', target: 'dev:convert', single: true })];
    case 'doc':
      return [a({ id: 'md', label: 'Make a clean PDF', hint: 'Markdown / HTML → PDF', module: 'pdf', tool: 'markdown', target: 'pdf:markdown', single: true })];
    default:
      return [];
  }
}

export const isUrl = (t: string) => /^https?:\/\/\S+$/i.test(t.trim());
