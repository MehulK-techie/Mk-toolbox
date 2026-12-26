import { useCallback, useEffect, useRef, useState } from 'react';
import { Excalidraw, exportToBlob, exportToSvg, MainMenu, serializeAsJSON } from '@excalidraw/excalidraw';
import type { AppState, BinaryFiles, ExcalidrawImperativeAPI, ExcalidrawInitialDataState } from '@excalidraw/excalidraw/types';
import '@excalidraw/excalidraw/index.css';
import { CheckCircle2, FileImage, FileCode2, FolderOpen, Loader2 } from 'lucide-react';
import { Button, IconButton, Notice, Spinner, ToolHeader, useToast } from '../../components/ui';
import { useNav } from '../../lib/nav';
import { useResolvedTheme } from '../../lib/theme';
import { api, isTauri, revealPath, saveBytes } from '../../lib/tauri';
import { errMsg } from '../../lib/format';
import { loadText } from '../../lib/store';
import { z } from '../../lib/schema';

// Excalidraw listens for `unload`, which Chromium now blocks by permissions
// policy (logging a console error each time). `pagehide` fires in the same
// situations, so route those listeners there instead.
const fromUnload = (type: string) => (type === 'unload' ? 'pagehide' : type);
const addListener = window.addEventListener.bind(window);
const removeListener = window.removeEventListener.bind(window);
window.addEventListener = ((type: string, ...rest: [EventListenerOrEventListenerObject, (boolean | AddEventListenerOptions)?]) =>
  addListener(fromUnload(type), ...rest)) as typeof window.addEventListener;
window.removeEventListener = ((type: string, ...rest: [EventListenerOrEventListenerObject, (boolean | EventListenerOptions)?]) =>
  removeListener(fromUnload(type), ...rest)) as typeof window.removeEventListener;

const FILE = 'canvas.excalidraw';
const LOCAL_KEY = 'mk.canvas';

type Elements = Parameters<typeof serializeAsJSON>[0];

const sceneShape = z.object({ elements: z.array(z.looseObject({ id: z.string(), type: z.string() })) });
function parseScene(raw: string): ExcalidrawInitialDataState | null {
  try {
    const data: unknown = JSON.parse(raw);
    return z.safeParse(sceneShape, data).success ? (data as ExcalidrawInitialDataState) : null;
  } catch {
    return null;
  }
}

/** The saved drawing. Throws if it can't be read, in which case nothing may be saved over it. */
async function loadScene(): Promise<{ scene: ExcalidrawInitialDataState; damaged?: string }> {
  // The dark theme renders the canvas through an invert filter: white shows as near-black.
  const blank = { appState: { viewBackgroundColor: '#ffffff' } };
  if (!isTauri) {
    const raw = localStorage.getItem(LOCAL_KEY);
    const data = raw ? parseScene(raw) : null;
    return { scene: data ? { ...data, scrollToContent: true } : blank };
  }
  const { raw, damaged } = await loadText(FILE, (t) => parseScene(t) !== null);
  const data = raw ? parseScene(raw) : null;
  return { scene: data ? { ...data, scrollToContent: true } : blank, damaged };
}

export default function Whiteboard() {
  const theme = useResolvedTheme();
  const nav = useNav();
  const toast = useToast();
  const [excal, setExcal] = useState<ExcalidrawImperativeAPI | null>(null);
  const [status, setStatus] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [path, setPath] = useState('~/.mk-toolbox/canvas.excalidraw');
  const [initial, setInitial] = useState<ExcalidrawInitialDataState | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    setLoadError(null);
    loadScene().then(
      ({ scene, damaged }) => {
        if (!live) return;
        setInitial(scene);
        if (damaged) toast.info(`The saved drawing was damaged, so the board starts empty. The old file is kept at ${damaged}`);
      },
      (e) => live && setLoadError(errMsg(e)),
    );
    return () => void (live = false);
  }, [attempt, toast]);
  const timer = useRef<number | undefined>(undefined);
  const lastSaved = useRef<string>('');
  const pending = useRef<{ elements: Elements; appState: AppState; files: BinaryFiles } | null>(null);

  useEffect(() => {
    if (isTauri)
      void api
        .storePath(FILE)
        .then(setPath)
        .catch(() => {});
  }, []);

  const flush = useCallback(async () => {
    const p = pending.current;
    if (!p) return;
    pending.current = null;
    const json = serializeAsJSON(p.elements, p.appState, p.files, 'local');
    if (json === lastSaved.current) return;
    setStatus('saving');
    try {
      if (isTauri) await api.storeWrite(FILE, json);
      else localStorage.setItem(LOCAL_KEY, json);
      lastSaved.current = json;
      setStatus('saved');
    } catch (e) {
      setStatus('error');
      toast.error(`Whiteboard autosave failed: ${errMsg(e)}`);
    }
  }, [toast]);

  useEffect(() => {
    const onBlur = () => void flush();
    window.addEventListener('blur', onBlur);
    window.addEventListener('beforeunload', onBlur);
    return () => {
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('beforeunload', onBlur);
    };
  }, [flush]);

  // Keep the canvas sized to its container (it may first measure while hidden).
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = box.current;
    if (!el || !excal) return;
    const ro = new ResizeObserver(() => excal.refresh());
    ro.observe(el);
    return () => ro.disconnect();
  }, [excal]);

  // The canvas was measured while hidden: re-measure whenever it is shown.
  useEffect(() => {
    if (nav.module === 'whiteboard') excal?.refresh();
    else void flush();
  }, [nav.module, excal, flush]);

  const exportAs = async (kind: 'png' | 'svg') => {
    if (!excal) return;
    const elements = excal.getSceneElements();
    if (!elements.length) return toast.info('The board is empty. Draw something first.');
    const appState = { ...excal.getAppState(), exportBackground: true, exportWithDarkMode: true, exportScale: 2 };
    const files = excal.getFiles();
    const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
    try {
      let saved: string | null;
      if (kind === 'png') {
        const blob = await exportToBlob({ elements, appState, files, mimeType: 'image/png', exportPadding: 24 });
        saved = await saveBytes(`whiteboard-${stamp}.png`, new Uint8Array(await blob.arrayBuffer()), [{ name: 'PNG', extensions: ['png'] }]);
      } else {
        const svg = await exportToSvg({ elements, appState, files, exportPadding: 24 });
        saved = await saveBytes(`whiteboard-${stamp}.svg`, svg.outerHTML, [{ name: 'SVG', extensions: ['svg'] }]);
      }
      if (saved) toast.ok(`Exported ${kind.toUpperCase()}`, { label: 'Show', run: () => void revealPath(saved!) });
    } catch (e) {
      toast.error(`Export failed: ${errMsg(e)}`);
    }
  };

  return (
    <>
      <ToolHeader
        title="Whiteboard"
        description={
          <span className="font-mono text-small">
            {path}
            {isTauri && (
              <IconButton label="Show file" className="ml-1 inline-flex size-5 align-middle" onClick={() => void revealPath(path)}>
                <FolderOpen className="size-3" />
              </IconButton>
            )}
          </span>
        }
        actions={
          <>
            <span className="flex items-center gap-1.5 text-small text-subtle">
              {status === 'saving' && <Loader2 className="size-3 animate-spin" />}
              {status === 'saved' && <CheckCircle2 className="size-3 text-ok" />}
              {status === 'saving' ? 'Saving…' : status === 'error' ? <span className="text-err">Not saved</span> : status === 'saved' ? 'Saved' : 'Autosaves as you draw'}
            </span>
            <Button size="sm" icon={<FileImage className="size-3.5" />} onClick={() => void exportAs('png')} disabled={!excal}>
              PNG
            </Button>
            <Button size="sm" icon={<FileCode2 className="size-3.5" />} onClick={() => void exportAs('svg')} disabled={!excal}>
              SVG
            </Button>
          </>
        }
      />
      <div ref={box} className="relative min-h-0 flex-1 [&_.excalidraw]:[--color-surface-primary-container:var(--color-control)] [&_.excalidraw]:[--color-on-primary-container:var(--color-fg)] [&_.excalidraw.theme--dark]:[--color-surface-primary-container:var(--color-control)] [&_.excalidraw.theme--dark]:[--color-on-primary-container:var(--color-fg)] [&_.excalidraw]:[--color-primary:var(--color-accent)] [&_.excalidraw.theme--dark]:[--color-primary:var(--color-accent)]">
        {loadError && (
          <div className="p-6">
            <Notice
              title="Your drawing could not be opened"
              actions={
                <Button size="sm" onClick={() => setAttempt((n) => n + 1)}>
                  Try again
                </Button>
              }
            >
              {loadError}. The board stays closed so the saved file is not overwritten.
            </Notice>
          </div>
        )}
        {!excal && !loadError && (
          <div className="absolute inset-0 z-10 flex items-center justify-center">
            <Spinner />
          </div>
        )}
        {initial && (
          <Excalidraw
            excalidrawAPI={setExcal}
            initialData={initial}
            theme={theme}
            name="MK Toolbox whiteboard"
            UIOptions={{ canvasActions: { toggleTheme: false, loadScene: true, saveToActiveFile: false, export: { saveFileToDisk: true } } }}
            onChange={(elements, appState, files) => {
              pending.current = { elements, appState, files };
              window.clearTimeout(timer.current);
              timer.current = window.setTimeout(() => void flush(), 900);
            }}
          >
            <MainMenu>
              <MainMenu.DefaultItems.LoadScene />
              <MainMenu.DefaultItems.SaveAsImage />
              <MainMenu.DefaultItems.Export />
              <MainMenu.DefaultItems.ClearCanvas />
              <MainMenu.Separator />
              <MainMenu.DefaultItems.ChangeCanvasBackground />
              <MainMenu.DefaultItems.Help />
            </MainMenu>
          </Excalidraw>
        )}
      </div>
    </>
  );
}
