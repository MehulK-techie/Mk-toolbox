import { useEffect, useState } from 'react';
import { invoke } from './tauri';

/** Thumbnails already fetched, by their web address. */
const cache = new Map<string, string>();

/**
 * A video thumbnail as a data: URL. Rust fetches it, so the page itself never
 * contacts the site. `failed` is true when there is nothing to show.
 */
export function useThumbnail(src: string | null | undefined): { url: string | null; failed: boolean } {
  const [got, setGot] = useState<{ src: string; url: string | null } | null>(null);
  useEffect(() => {
    if (!src || cache.has(src)) return;
    let live = true;
    invoke<string>('fetch_thumbnail', { url: src }).then(
      (url) => {
        if (cache.size > 200) cache.clear();
        cache.set(src, url);
        if (live) setGot({ src, url });
      },
      () => live && setGot({ src, url: null }),
    );
    return () => void (live = false);
  }, [src]);
  if (!src) return { url: null, failed: true };
  const url = cache.get(src) ?? null;
  return { url, failed: !url && got?.src === src };
}
