// Transcript queue for the Transcript Maker. Module-level so the Downloader can
// enqueue a finished download ("Auto-transcribe after download") even when the
// Transcript Maker has never been opened. Files are transcribed one at a time
// by the local Whisper engine (see transcribe_media in the Rust backend).
import { useSyncExternalStore } from 'react';
import { parseCaptions, type Cue } from './captions';
import { baseName, fileToTempPath, invoke } from './tauri';
import { errMsg, uid } from './format';

export type Quality = 'fast' | 'accurate';
export type Language = 'auto' | 'en' | 'hi';
export type JobStatus = 'queued' | 'processing' | 'done' | 'error';

export interface TranscriptJob {
  id: string;
  name: string;
  /** Real path (desktop); set lazily for dropped File objects. */
  path?: string;
  file?: File;
  duration: number | null;
  status: JobStatus;
  /** Wall-clock start of processing, for the elapsed / estimated progress. */
  startedAt?: number;
  quality: Quality;
  language: Language;
  engine?: string;
  cues: Cue[];
  error?: string;
}

export const MEDIA_EXT = /\.(mp4|mov|mkv|webm|m4v|mp3|m4a|aac|wav|flac|ogg|opus)$/i;

const PREF_KEY = 'mk.transcript.prefs';
export interface Prefs {
  quality: Quality;
  language: Language;
}
function loadPrefs(): Prefs {
  try {
    const p = JSON.parse(localStorage.getItem(PREF_KEY) || '{}');
    return { quality: p.quality === 'accurate' ? 'accurate' : 'fast', language: p.language === 'en' || p.language === 'hi' ? p.language : 'auto' };
  } catch {
    return { quality: 'fast', language: 'auto' };
  }
}

let jobs: TranscriptJob[] = [];
let prefs: Prefs = typeof localStorage !== 'undefined' ? loadPrefs() : { quality: 'fast', language: 'auto' };
let running = false;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
const subscribe = (cb: () => void) => (listeners.add(cb), () => listeners.delete(cb));

export const useJobs = () => useSyncExternalStore(subscribe, () => jobs);
export const usePrefs = () => useSyncExternalStore(subscribe, () => prefs);
export const getPrefs = () => prefs;

export function setPrefs(p: Partial<Prefs>) {
  prefs = { ...prefs, ...p };
  localStorage.setItem(PREF_KEY, JSON.stringify(prefs));
  emit();
}

function patch(id: string, p: Partial<TranscriptJob>) {
  jobs = jobs.map((j) => (j.id === id ? { ...j, ...p } : j));
  emit();
}

async function probe(id: string, path: string) {
  try {
    const r = await invoke<{ duration: number | null }>('probe_media', { path });
    patch(id, { duration: r.duration });
  } catch {
    /* duration is cosmetic */
  }
}

/** Add files or paths to the queue and start working through it. */
export function enqueue(items: ({ file: File } | { path: string })[]) {
  const made: TranscriptJob[] = items.map((it) => ({
    id: uid('tr'),
    name: 'file' in it ? it.file.name : baseName(it.path),
    path: 'path' in it ? it.path : undefined,
    file: 'file' in it ? it.file : undefined,
    duration: null,
    status: 'queued',
    quality: prefs.quality,
    language: prefs.language,
    cues: [],
  }));
  jobs = [...jobs, ...made];
  emit();
  for (const j of made) if (j.path) void probe(j.id, j.path);
  void pump();
}

export function removeJob(id: string) {
  jobs = jobs.filter((j) => j.id !== id);
  emit();
}
export function clearFinished() {
  jobs = jobs.filter((j) => j.status === 'queued' || j.status === 'processing');
  emit();
}
export function retryJob(id: string) {
  patch(id, { status: 'queued', error: undefined, quality: prefs.quality, language: prefs.language });
  void pump();
}
export function cancelJob(id: string) {
  void invoke('cancel_job', { id: `${id}-stt` });
}

async function pump() {
  if (running) return;
  running = true;
  try {
    for (let next = jobs.find((j) => j.status === 'queued'); next; next = jobs.find((j) => j.status === 'queued')) {
      const j = next;
      patch(j.id, { status: 'processing', startedAt: Date.now() });
      try {
        let path = j.path;
        if (!path && j.file) {
          path = await fileToTempPath(j.file);
          patch(j.id, { path });
          void probe(j.id, path);
        }
        if (!path) throw new Error('No file to transcribe');
        const res = await invoke<{ engine: string; srt: string }>('transcribe_media', {
          req: { id: `${j.id}-stt`, path, model: null, quality: j.quality, language: j.language === 'auto' ? null : j.language },
        });
        const cues = parseCaptions(res.srt);
        if (!cues.length) throw new Error('No speech was found in this file');
        patch(j.id, { status: 'done', cues, engine: res.engine, file: undefined });
      } catch (e) {
        const m = errMsg(e);
        patch(j.id, { status: 'error', error: m === 'Cancelled' ? 'Cancelled' : m });
      }
    }
  } finally {
    running = false;
  }
}

// ------------------------------------------------------------------ export

export const stem = (name: string) => name.replace(/\.[^.]+$/, '');

export function plainText(cues: Cue[], timestamps: boolean, clock: (s: number) => string): string {
  return cues.map((c) => (timestamps ? `[${clock(c.start)}] ${c.text}` : c.text)).join('\n');
}

// ------------------------------------------- Downloader: auto-transcribe

const AUTO_KEY = 'mk.transcript.auto';
export const getAutoTranscribe = () => localStorage.getItem(AUTO_KEY) === '1';
export const setAutoTranscribe = (on: boolean) => localStorage.setItem(AUTO_KEY, on ? '1' : '0');

const autoIds = new Set<string>();
/** Mark a download so that its finished media files are queued for transcription. */
export const transcribeWhenDone = (downloadId: string) => autoIds.add(downloadId);
export function onDownloadDone(downloadId: string, files: string[]): number {
  if (!autoIds.delete(downloadId)) return 0;
  const media = files.filter((f) => MEDIA_EXT.test(f));
  if (media.length) enqueue(media.map((path) => ({ path })));
  return media.length;
}
