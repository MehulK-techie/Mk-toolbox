// Hand files from the Home hub's smart dropzone to a tool. Tools are lazy and
// may not be mounted yet, so deliveries queue until the tool subscribes.
import { useEffect, useRef } from 'react';

export type InboxTarget =
  | 'pdf:merge'
  | 'pdf:split'
  | 'pdf:compress'
  | 'pdf:protect'
  | 'pdf:sign'
  | 'pdf:convert'
  | 'pdf:images'
  | 'pdf:markdown'
  | 'image:optimize'
  | 'image:compress'
  | 'image:crop'
  | 'media:trim'
  | 'reel'
  | 'transcript'
  | 'qr:logo'
  | 'qr:scan'
  | 'ocr'
  | 'dev:json'
  | 'dev:convert';

type Handler = (files: File[]) => void;
const handlers = new Map<InboxTarget, Handler>();
const queued = new Map<InboxTarget, File[][]>();

export function sendFiles(target: InboxTarget, files: File[]) {
  const h = handlers.get(target);
  if (h) h(files);
  else queued.set(target, [...(queued.get(target) ?? []), files]);
}

/** Receive files addressed to `target` (including any that arrived before mount). */
export function useInbox(target: InboxTarget, handler: Handler) {
  const ref = useRef(handler);
  useEffect(() => {
    ref.current = handler;
  });
  useEffect(() => {
    const h: Handler = (f) => ref.current(f);
    handlers.set(target, h);
    const pending = queued.get(target);
    if (pending) {
      queued.delete(target);
      pending.forEach(h);
    }
    return () => {
      if (handlers.get(target) === h) handlers.delete(target);
    };
  }, [target]);
}
