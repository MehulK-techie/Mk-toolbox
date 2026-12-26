import DOMPurify from 'dompurify';

/**
 * Untrusted HTML as inert DOM nodes: no scripts, styles, frames, forms or event
 * handlers, and nothing that loads from the network.
 */
export function safeFragment(html: string): DocumentFragment {
  const f = DOMPurify.sanitize(html, {
    RETURN_DOM_FRAGMENT: true,
    FORBID_TAGS: ['style', 'script', 'iframe', 'object', 'embed', 'form', 'input', 'link', 'meta', 'base', 'svg', 'math'],
    FORBID_ATTR: ['style', 'srcset', 'id', 'name'],
  });
  if (!f) return document.createDocumentFragment();
  f.querySelectorAll('img, video, audio, source').forEach((el) => {
    if (!/^data:image\/(png|jpeg|webp|gif);/i.test(el.getAttribute('src') ?? '')) el.removeAttribute('src');
    el.removeAttribute('poster');
  });
  return f;
}
