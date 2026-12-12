import { lazy, Suspense, useCallback, useEffect, useMemo, useState, type ComponentType } from 'react';
import { Sidebar } from './components/Sidebar';
import { CommandPalette } from './components/CommandPalette';
import { Spinner, ToastProvider } from './components/ui';
import { MODULES, NavCtx, type Intent, type ModuleId, type NavApi } from './lib/nav';
import { SystemProvider } from './lib/system';

// Each module is its own chunk; once opened it stays mounted (hidden) so that
// queues, half-finished work and inputs survive switching between modules.
const views: Record<ModuleId, ComponentType> = {
  home: lazy(() => import('./modules/home/Home')),
  pdf: lazy(() => import('./modules/pdf/PdfStudio')),
  media: lazy(() => import('./modules/media/MediaDownloader')),
  image: lazy(() => import('./modules/image/ImageMedia')),
  ocr: lazy(() => import('./modules/ocr/OcrTool')),
  dev: lazy(() => import('./modules/dev/DevKnife')),
  scratch: lazy(() => import('./modules/scratch/ScratchModule')),
  whiteboard: lazy(() => import('./modules/whiteboard/Whiteboard')),
  api: lazy(() => import('./modules/api/ApiLab')),
};

const defaultTools = Object.fromEntries(MODULES.map((m) => [m.id, m.tools[0].id])) as Record<ModuleId, string>;

export default function App() {
  const [module, setModule] = useState<ModuleId>(() => {
    // A #module/tool hash (e.g. #pdf/merge) opens that tool directly.
    const fromHash = location.hash.slice(1).split('/')[0] as ModuleId;
    if (MODULES.some((m) => m.id === fromHash)) return fromHash;
    const saved = localStorage.getItem('mk.module') as ModuleId | null;
    return saved && MODULES.some((m) => m.id === saved) ? saved : 'home';
  });
  const [tools, setTools] = useState<Record<ModuleId, string>>(() => {
    try {
      const t = { ...defaultTools, ...JSON.parse(localStorage.getItem('mk.tools') || '{}') };
      const [m, tool] = location.hash.slice(1).split('/') as [ModuleId, string | undefined];
      if (tool && MODULES.find((x) => x.id === m)?.tools.some((x) => x.id === tool)) t[m] = tool;
      return t;
    } catch {
      return defaultTools;
    }
  });
  const [intent, setIntent] = useState<NavApi['intent']>(null);
  const [mounted, setMounted] = useState<Set<ModuleId>>(() => new Set([module]));
  // Phones and narrow windows start with the icon-only sidebar.
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem('mk.sidebar') === '1' || window.innerWidth < 760);
  const [palette, setPalette] = useState(false);

  const go = useCallback((m: ModuleId, tool?: string, data?: Intent) => {
    setModule(m);
    setMounted((s) => (s.has(m) ? s : new Set(s).add(m)));
    if (tool) setTools((t) => ({ ...t, [m]: tool }));
    if (data || tool) setIntent((prev) => ({ seq: (prev?.seq ?? 0) + 1, module: m, data: data ?? {} }));
  }, []);

  useEffect(() => localStorage.setItem('mk.module', module), [module]);
  useEffect(() => localStorage.setItem('mk.tools', JSON.stringify(tools)), [tools]);
  useEffect(() => localStorage.setItem('mk.sidebar', collapsed ? '1' : '0'), [collapsed]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      if (!mod || e.altKey) return;
      const k = e.key.toLowerCase();
      if (k === 'k') {
        e.preventDefault();
        setPalette((p) => !p);
      } else if (k === 'b' && !e.shiftKey) {
        e.preventDefault();
        setCollapsed((c) => !c);
      } else if (/^[0-8]$/.test(k)) {
        e.preventDefault();
        const m = MODULES.find((x) => x.key === k);
        if (m) {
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

  const navApi = useMemo<NavApi>(
    () => ({ module, tools, intent, go: (m, t, d) => go(m, t, d) }),
    [module, tools, intent, go],
  );

  return (
    <ToastProvider>
      <SystemProvider>
        <NavCtx.Provider value={navApi}>
          <div className="flex h-full w-full overflow-hidden bg-bg">
            <Sidebar collapsed={collapsed} onToggle={() => setCollapsed((c) => !c)} onOpenPalette={() => setPalette(true)} />
            <main className="relative min-w-0 flex-1 overflow-hidden">
              {MODULES.filter((m) => mounted.has(m.id)).map((m) => {
                const View = views[m.id];
                return (
                  // display:none → block restarts the entrance animation on every switch.
                  <div key={m.id} className="animate-view-in absolute inset-0 flex flex-col" hidden={module !== m.id}>
                    <Suspense
                      fallback={
                        <div className="flex h-full items-center justify-center">
                          <Spinner />
                        </div>
                      }
                    >
                      <View />
                    </Suspense>
                  </div>
                );
              })}
            </main>
          </div>
          <CommandPalette open={palette} onClose={() => setPalette(false)} />
        </NavCtx.Provider>
      </SystemProvider>
    </ToastProvider>
  );
}
