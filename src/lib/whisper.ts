// Built-in Whisper engine: status, GGML model manager and engine preferences.
// The Rust side lives in src-tauri/src/commands/{transcribe,whisper_models}.rs.
import { useSyncExternalStore } from 'react';
import { invoke, isTauri, onEvent } from './tauri';
import { beginTask, endTask, updateTask } from './activity';
import { errMsg, formatBytes, uid } from './format';
import { readLocal, z } from './schema';

export interface ModelInfo {
  id: string;
  file: string;
  label: string;
  note: string;
  sizeBytes: number;
  installed: boolean;
  url: string;
}

export interface WhisperStatus {
  /** The embedded engine can run on this CPU. */
  builtin: boolean;
  builtinError: string | null;
  whisperCpp: string;
  gpuBackend: string | null;
  gpuDevice: string | null;
  cli: { engine: string; binary: string } | null;
  models: ModelInfo[];
  vadInstalled: boolean;
  selection: { fast: string; accurate: string };
  modelsDir: string;
  ffmpeg: boolean;
}

export type EnginePref = 'builtin' | 'cli';
export interface EnginePrefs {
  engine: EnginePref;
  gpu: boolean;
}

// ------------------------------------------------------------ store

interface State {
  status: WhisperStatus | null;
  loading: boolean;
  /** Manager downloads by model id. */
  downloads: Record<string, { jobId: string; downloaded: number; total: number | null; percent: number | null }>;
  prefs: EnginePrefs;
}

const PREF_KEY = 'mk.transcript.engine';
const prefShape = z.object({ engine: z.catch(z.enum(['builtin', 'cli']), 'builtin'), gpu: z.catch(z.boolean(), true) });
const loadPrefs = (): EnginePrefs => readLocal(PREF_KEY, prefShape, { engine: 'builtin', gpu: true });

let state: State = { status: null, loading: false, downloads: {}, prefs: typeof localStorage !== 'undefined' ? loadPrefs() : { engine: 'builtin', gpu: true } };
const listeners = new Set<() => void>();
const set = (p: Partial<State>) => {
  state = { ...state, ...p };
  listeners.forEach((l) => l());
};
const subscribe = (cb: () => void) => (listeners.add(cb), () => listeners.delete(cb));

export const useWhisper = () => useSyncExternalStore(subscribe, () => state);
export const getEnginePrefs = () => state.prefs;

export function setEnginePrefs(p: Partial<EnginePrefs>) {
  const prefs = { ...state.prefs, ...p };
  localStorage.setItem(PREF_KEY, JSON.stringify(prefs));
  set({ prefs });
}

let listening = false;
function listen() {
  if (listening || !isTauri) return;
  listening = true;
  void onEvent<{ id: string; model: string; downloaded: number; total: number | null; percent: number | null; done: boolean; error: string | null }>('whisper-model-progress', (e) => {
    const cur = state.downloads[e.model];
    if (!cur || cur.jobId !== e.id) return;
    updateTask(e.id, { percent: e.percent, detail: e.total ? `${formatBytes(e.downloaded)} of ${formatBytes(e.total)}` : formatBytes(e.downloaded) });
    if (e.done) {
      const { [e.model]: _, ...rest } = state.downloads;
      set({ downloads: rest });
      void refreshWhisper();
    } else set({ downloads: { ...state.downloads, [e.model]: { ...cur, downloaded: e.downloaded, total: e.total, percent: e.percent } } });
  });
}

export async function refreshWhisper(): Promise<WhisperStatus | null> {
  if (!isTauri) return null;
  listen();
  set({ loading: true });
  try {
    const status = await invoke<WhisperStatus>('whisper_status');
    set({ status, loading: false });
    return status;
  } catch {
    set({ status: null, loading: false });
    return null;
  }
}

/** Download a model from the manager (progress lands in `downloads`). */
export async function downloadModel(model: string): Promise<void> {
  listen();
  const jobId = uid('model');
  set({ downloads: { ...state.downloads, [model]: { jobId, downloaded: 0, total: null, percent: 0 } } });
  beginTask({ id: jobId, title: `Download speech model ${model}`, module: 'transcript', cancel: () => void invoke('cancel_job', { id: jobId }) });
  try {
    await invoke('whisper_download_model', { id: jobId, model });
    endTask(jobId, { status: 'done' });
  } catch (e) {
    const m = errMsg(e);
    endTask(jobId, m === 'Cancelled' ? { status: 'cancelled' } : { status: 'error', message: m });
    throw e;
  } finally {
    const { [model]: _, ...rest } = state.downloads;
    set({ downloads: rest });
    void refreshWhisper();
  }
}

export function cancelModelDownload(model: string) {
  const d = state.downloads[model];
  if (d) void invoke('cancel_job', { id: d.jobId });
}

export async function deleteModel(model: string) {
  await invoke('whisper_delete_model', { model });
  await refreshWhisper();
}

export async function selectModel(preset: 'fast' | 'accurate', model: string) {
  await invoke('whisper_select_model', { preset, model });
  await refreshWhisper();
}

/** The model a quality preset will use, from the current status. */
export function modelFor(status: WhisperStatus | null, quality: 'fast' | 'accurate'): ModelInfo | undefined {
  if (!status) return undefined;
  const id = quality === 'accurate' ? status.selection.accurate : status.selection.fast;
  return status.models.find((m) => m.id === id);
}

/** Short device label: "Metal GPU", "Vulkan · RTX 4060", "CPU". */
export function deviceLabel(s: WhisperStatus | null, prefs: EnginePrefs): string {
  if (!s) return '';
  if (prefs.engine === 'cli') return s.cli ? s.cli.engine : 'External CLI (not found)';
  if (!prefs.gpu || !s.gpuBackend || (s.gpuBackend === 'Vulkan' && !s.gpuDevice)) return 'CPU';
  return s.gpuDevice ?? `${s.gpuBackend} GPU`;
}
