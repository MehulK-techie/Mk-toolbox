import { readImage } from '@tauri-apps/plugin-clipboard-manager';
import { isTauri } from './tauri';

export async function rgbaToPng(rgba: Uint8Array, width: number, height: number): Promise<Blob> {
  const c = document.createElement('canvas');
  c.width = width;
  c.height = height;
  c.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(rgba), width, height), 0, 0);
  return new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('PNG encode failed'))), 'image/png'));
}

/** The image currently on the system clipboard, as PNG. Throws when there is none. */
export async function readClipboardImage(): Promise<Blob> {
  if (isTauri) {
    const img = await readImage();
    const { width, height } = await img.size();
    return rgbaToPng(await img.rgba(), width, height);
  }
  for (const item of await navigator.clipboard.read()) {
    const type = item.types.find((t) => t.startsWith('image/'));
    if (type) return item.getType(type);
  }
  throw new Error('No image on the clipboard');
}
