// Transcript queue for the Transcript Maker. Module-level so the Downloader can
// enqueue a finished download ("Auto-transcribe after download" or its
// Transcribe button) even when the Transcript Maker has never been opened.
// Files are transcribed one at a time by the built-in whisper.cpp engine
// (transcribe_media in the Rust backend), which streams real progress and
// segments while it works.
import { useSyncExternalStore } from 'react';
import { parseCaptions, type Cue } from './captions';
import { beginTask, endTask, updateTask } from './activity';
import { readLocal, z } from './schema';
import { baseName, fileToTempPath, invoke, onEvent, releaseTemp } from './tauri';
import { errMsg, uid } from './format';
import { getEnginePrefs, refreshWhisper } from './whisper';

export type Quality = 'fast' | 'accurate';
export type Language = 'auto' | 'en' | 'hi';
export type JobStatus = 'queued' | 'processing' | 'done' | 'error';
/** What a processing job is doing right now (from `transcribe-progress`). */
export type Stage = 'starting' | 'audio' | 'model' | 'loading' | 'transcribing';

export interface TranscriptJob {
  id: string;
  name: string;
  /** Real path (desktop); set lazily for dropped File objects. */
  path?: string;
  file?: File;
  duration: number | null;
  status: JobStatus;
  /** Wall-clock start of processing, for the elapsed time. */
  startedAt?: number;
  quality: Quality;
  language: Language;
  engine?: string;
  /** "Metal GPU", "CPU" … */
  device?: string;
  /** Detected (or chosen) language code of the finished transcript. */
  detected?: string;
  stage?: Stage;
  /** 0–100 for the current stage, when known. */
  percent?: number | null;
  /** Model download on first use. */
  model?: string;
  downloaded?: number;
  total?: number | null;
  /** Finished (or, while processing, live) segments. */
  cues: Cue[];
  /** Seconds of processing (finished jobs). */
  took?: number;
  error?: string;
}

export const MEDIA_EXT = /\.(mp4|mov|mkv|webm|m4v|mp3|m4a|aac|wav|flac|ogg|opus)$/i;

const PREF_KEY = 'mk.transcript.prefs';
export interface Prefs {
  quality: Quality;
  language: Language;
}
const prefShape = z.object({ quality: z.catch(z.enum(['fast', 'accurate']), 'fast'), language: z.catch(z.enum(['auto', 'en', 'hi']), 'auto') });
const loadPrefs = (): Prefs => readLocal(PREF_KEY, prefShape, { quality: 'fast', language: 'auto' });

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
  patch(id, { status: 'queued', error: undefined, cues: [], quality: prefs.quality, language: prefs.language });
  void pump();
}
export function cancelJob(id: string) {
  const j = jobs.find((x) => x.id === id);
  if (j?.status === 'queued') return patch(id, { status: 'error', error: 'Cancelled' });
  void invoke('cancel_job', { id: `${id}-stt` });
}

// ------------------------------------------- live progress from Rust

interface ProgressEv {
  id: string;
  stage: Stage;
  percent: number | null;
  downloaded: number | null;
  total: number | null;
  model: string | null;
  device: string | null;
}
interface SegmentEv {
  id: string;
  startMs: number;
  endMs: number;
  text: string;
}

const jobOf = (rustId: string) => rustId.replace(/-stt$/, '');
let listening = false;
function listen() {
  if (listening) return;
  listening = true;
  void onEvent<ProgressEv>('transcribe-progress', (e) => {
    const id = jobOf(e.id);
    const j = jobs.find((x) => x.id === id);
    if (!j || j.status !== 'processing') return;
    patch(id, {
      stage: e.stage,
      percent: e.percent,
      ...(e.stage === 'model' ? { model: e.model ?? undefined, downloaded: e.downloaded ?? 0, total: e.total } : {}),
      ...(e.device ? { device: e.device } : {}),
    });
  });
  void onEvent<ProgressEv>('transcribe-progress', (e) => {
    updateTask(e.id, { percent: e.percent, detail: { starting: 'Starting', audio: 'Preparing audio', model: 'Downloading the speech model', loading: 'Loading the speech model', transcribing: 'Transcribing' }[e.stage] });
  });
  void onEvent<SegmentEv>('transcribe-segment', (e) => {
    const id = jobOf(e.id);
    const j = jobs.find((x) => x.id === id);
    if (!j || j.status !== 'processing') return;
    patch(id, { cues: [...j.cues, { start: e.startMs / 1000, end: e.endMs / 1000, text: e.text }] });
  });
}

interface TranscriptResult {
  engine: string;
  device: string | null;
  model: string | null;
  language: string | null;
  srt: string;
  segments: { startMs: number; endMs: number; text: string }[];
  elapsedMs: number;
}

/** Run one transcription through the Rust engine (Transcript Maker and Reel Visualizer). */
export async function transcribe(rustId: string, path: string, quality: Quality, language: Language) {
  listen();
  const id = beginTask({ id: rustId, title: `Transcribe ${baseName(path)}`, module: 'transcript', cancel: () => void invoke('cancel_job', { id: rustId }) });
  try {
    const r = await runEngine(rustId, path, quality, language);
    endTask(id, { status: 'done', message: r.cues.length ? undefined : 'No speech was found', copy: r.cues.map((c) => c.text).join('\n') || undefined });
    return r;
  } catch (e) {
    const m = errMsg(e);
    endTask(id, m === 'Cancelled' ? { status: 'cancelled' } : { status: 'error', message: m });
    throw e;
  }
}

async function runEngine(rustId: string, path: string, quality: Quality, language: Language) {
  const prefs = getEnginePrefs();
  const res = await invoke<TranscriptResult>('transcribe_media', {
    req: { id: rustId, path, model: null, quality, language: language === 'auto' ? null : language, engine: prefs.engine, gpu: prefs.gpu },
  });
  const cues: Cue[] = res.segments.length ? res.segments.map((s) => ({ start: s.startMs / 1000, end: Math.max(s.endMs, s.startMs) / 1000, text: s.text })) : parseCaptions(res.srt);
  return { ...res, cues };
}

async function pump() {
  if (running) return;
  running = true;
  try {
    for (let next = jobs.find((j) => j.status === 'queued'); next; next = jobs.find((j) => j.status === 'queued')) {
      const j = next;
      let stagedPath: string | undefined;
      patch(j.id, { status: 'processing', startedAt: Date.now(), stage: 'starting', percent: null, cues: [], device: undefined, model: undefined });
      try {
        let path = j.path;
        if (!path && j.file) {
          path = stagedPath = await fileToTempPath(j.file);
          void probe(j.id, path);
        }
        if (!path) throw new Error('No file to transcribe');
        const res = await transcribe(`${j.id}-stt`, path, j.quality, j.language);
        if (!res.cues.length) throw new Error('No speech was found in this file');
        patch(j.id, { status: 'done', cues: res.cues, engine: res.engine, device: res.device ?? undefined, detected: res.language ?? undefined, took: res.elapsedMs / 1000, file: undefined, stage: undefined });
      } catch (e) {
        const m = errMsg(e);
        patch(j.id, { status: 'error', error: m, stage: undefined });
      } finally {
        // The scratch copy of a dropped file is no longer needed (Retry makes a new one).
        releaseTemp(stagedPath);
      }
    }
  } finally {
    running = false;
    // A model may have been downloaded on first use: refresh the manager.
    void refreshWhisper();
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
  return transcribeFiles(files);
}

/** Queue downloaded media files (Downloader's Transcribe button / auto-transcribe). */
export function transcribeFiles(files: string[]): number {
  const media = [...new Set(files)].filter((f) => MEDIA_EXT.test(f));
  if (media.length) enqueue(media.map((path) => ({ path })));
  return media.length;
}
