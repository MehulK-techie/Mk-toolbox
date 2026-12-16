import { lazy, Suspense, useCallback, useEffect, useMemo, useState, type ComponentType } from 'react';
import { BottomNav, MoreSheet, rememberModule, Sidebar, TopBar } from './components/Shell';
import { CommandPalette } from './components/CommandPalette';
import { ClipboardDrawer, useClipboardWatcher } from './components/Clipboard';
import { Spinner, ToastProvider } from './components/ui';
import { hasModule, isDevModule, MODULES, NavCtx, ViewCtx, type Intent, type ModuleId, type NavApi } from './lib/nav';
import { getDevTools } from './lib/devmode';
import { setActiveView } from './lib/recent';
import { SystemProvider } from './lib/system';
import { UpdatesProvider } from './lib/updates';
import { useThemeSync } from './lib/theme';
import { useBackHandler } from './lib/back';
import { useIsMobile } from './lib/useMobile';

// Each module is its own chunk; once opened it stays mounted (hidden) so that
// queues, half-finished work and inputs survive switching between modules.
const views: Record<ModuleId, ComponentType> = {
  home: lazy(() => import('./modules/home/Home')),
  pdf: lazy(() => import('./modules/pdf/PdfStudio')),
  qr: lazy(() => import('./modules/qr/QrStudio')),
  image: lazy(() => import('./modules/image/ImageStudio')),
  ocr: lazy(() => import('./modules/ocr/OcrTool')),
  media: lazy(() => import('./modules/media/MediaStudio')),
  reel: lazy(() => import('./modules/reel/ReelVisualizer')),
  transcript: lazy(() => import('./modules/transcript/TranscriptMaker')),
  dev: lazy(() => import('./modules/dev/DevKnife')),
  clipboard: lazy(() => import('./modules/clipboard/ClipboardModule')),
  whiteboard: lazy(() => import('./modules/whiteboard/Whiteboard')),
  api: lazy(() => import('./modules/api/ApiLab')),
  settings: lazy(() => import('./modules/settings/Settings')),
};

const defaultTools = Object.fromEntries(MODULES.map((m) => [m.id, m.tools[0].id])) as Record<ModuleId, string>;

function initialModule(): ModuleId {
  // A #module/tool hash (e.g. #pdf/merge) opens that tool directly.
  const fromHash = location.hash.slice(1).split('/')[0];
  if (hasModule(fromHash)) return fromHash;
  const saved = localStorage.getItem('mk.module') ?? '';
  return hasModule(saved) && (getDevTools() || !isDevModule(saved)) ? saved : 'home';
}

function initialTools(): Record<ModuleId, string> {
  try {
    const saved = JSON.parse(localStorage.getItem('mk.tools') || '{}') as Record<string, string>;
    const t = { ...defaultTools };
    for (const m of MODULES) if (m.tools.some((x) => x.id === saved[m.id])) t[m.id] = saved[m.id];
    const [m, tool] = location.hash.slice(1).split('/');
    if (tool && hasModule(m) && MODULES.find((x) => x.id === m)?.tools.some((x) => x.id === tool)) t[m] = tool;
    return t;
  } catch {
    return defaultTools;
  }
}

export default function App() {
  useThemeSync();
  useClipboardWatcher();
  const mobile = useIsMobile();
  const [module, setModule] = useState<ModuleId>(initialModule);
  const [tools, setTools] = useState<Record<ModuleId, string>>(initialTools);
  const [intent, setIntent] = useState<NavApi['intent']>(null);
  const [mounted, setMounted] = useState<Set<ModuleId>>(() => new Set([module]));
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem('mk.sidebar') === '1');
  const [palette, setPalette] = useState(false);
  const [clipOpen, setClipOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);

  const go = useCallback((m: ModuleId, tool?: string, data?: Intent) => {
    if (!hasModule(m)) return;
    rememberModule(m);
    setModule(m);
    setMounted((s) => (s.has(m) ? s : new Set(s).add(m)));
    setMoreOpen(false);
    if (tool) setTools((t) => ({ ...t, [m]: tool }));
    if (data || tool) setIntent((prev) => ({ seq: (prev?.seq ?? 0) + 1, module: m, tool, data: data ?? {} }));
  }, []);

  useEffect(() => localStorage.setItem('mk.module', module), [module]);
  useEffect(() => setActiveView(module, tools[module]), [module, tools]);
  useEffect(() => localStorage.setItem('mk.tools', JSON.stringify(tools)), [tools]);
  useEffect(() => localStorage.setItem('mk.sidebar', collapsed ? '1' : '0'), [collapsed]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      if (!mod || e.altKey) return;
      const k = e.key.toLowerCase();
      if (k === 'k' && !e.shiftKey) {
        e.preventDefault();
        setPalette((p) => !p);
      } else if (k === 'b' && !e.shiftKey) {
        e.preventDefault();
        setCollapsed((c) => !c);
      } else if (k === 'v' && e.shiftKey) {
        e.preventDefault();
        setClipOpen((o) => !o);
      } else if (!e.shiftKey && (/^[0-9]$/.test(k) || k === ',')) {
        const m = MODULES.find((x) => x.key === k);
        if (m && (getDevTools() || !isDevModule(m.id))) {
          e.preventDefault();
          setPalette(false);
          go(m.id);
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [go]);

  // Block the webview's default "navigate to dropped file" behaviour outside dropzones.
  useEffect(() => {
    const stop = (e: DragEvent) => e.preventDefault();
    window.addEventListener('dragover', stop);
    window.addEventListener('drop', stop);
    return () => {
      window.removeEventListener('dragover', stop);
      window.removeEventListener('drop', stop);
    };
  }, []);

  // Android Back: overlays first (they register their own handlers), then a
  // tool returns to Home, and only Home lets Back leave the app.
  useBackHandler(module !== 'home', () => go('home'));
  useBackHandler(palette, () => setPalette(false));
  useBackHandler(clipOpen, () => setClipOpen(false));
  useBackHandler(moreOpen, () => setMoreOpen(false));

  const navApi = useMemo<NavApi>(() => ({ module, tools, intent, go }), [module, tools, intent, go]);
  const openPalette = useCallback(() => setPalette(true), []);
  const openClipboard = useCallback(() => setClipOpen(true), []);

  const views_ = (
    <main className="relative min-h-0 min-w-0 flex-1 overflow-hidden">
      {MODULES.filter((m) => mounted.has(m.id)).map((m) => {
        const View = views[m.id];
        return (
          // display:none → block restarts the entrance animation on every switch.
          <div key={m.id} data-module={m.id} className="animate-view-in absolute inset-0 flex flex-col" hidden={module !== m.id}>
            <ViewCtx.Provider value={m.id}>
            <Suspense
              fallback={
                <div className="flex h-full items-center justify-center">
                  <Spinner />
                </div>
              }
            >
              <View />
            </Suspense>
            </ViewCtx.Provider>
          </div>
        );
      })}
    </main>
  );

  return (
    <ToastProvider>
      <SystemProvider>
        <UpdatesProvider>
          <NavCtx.Provider value={navApi}>
            {mobile ? (
              <div className="mobile-touch flex h-full w-full flex-col overflow-hidden bg-bg" data-shell="mobile">
                <TopBar onOpenPalette={openPalette} onOpenClipboard={openClipboard} />
                {views_}
                <BottomNav moreOpen={moreOpen} onMore={() => setMoreOpen((o) => !o)} />
                <MoreSheet open={moreOpen} onClose={() => setMoreOpen(false)} />
              </div>
            ) : (
              <div className="flex h-full w-full overflow-hidden bg-bg" data-shell="desktop">
                <Sidebar collapsed={collapsed} onToggle={() => setCollapsed((c) => !c)} onOpenPalette={openPalette} onOpenClipboard={openClipboard} />
                {views_}
              </div>
            )}
            <ClipboardDrawer open={clipOpen} onClose={() => setClipOpen(false)} mobile={mobile} />
            <CommandPalette open={palette} onClose={() => setPalette(false)} onOpenClipboard={openClipboard} />
          </NavCtx.Provider>
        </UpdatesProvider>
      </SystemProvider>
    </ToastProvider>
  );
}
