import { Suspense, useContext, useState, type ComponentType, type LazyExoticComponent } from 'react';
import { ErrorBoundary } from './ErrorBoundary';
import { PaneCtx, Skeleton } from './ui';
import { toolInfo, ViewCtx } from '../lib/nav';

/**
 * Renders the active tool, loading its code on first visit. Visited tools stay
 * mounted (hidden) so files and half-finished work survive switching. Each has
 * its own error boundary.
 */
export function LazyPanes<T extends string>({ active, panes }: { active: T; panes: { value: T; Component: LazyExoticComponent<ComponentType> }[] }) {
  const [seen, setSeen] = useState<Set<T>>(() => new Set([active]));
  const view = useContext(ViewCtx);
  const visible = useContext(PaneCtx);
  if (!seen.has(active)) setSeen(new Set(seen).add(active));
  return (
    <>
      {panes
        .filter((p) => seen.has(p.value))
        .map(({ value, Component }) => (
          <div key={value} className="flex min-h-0 flex-1 flex-col" hidden={active !== value}>
            <PaneCtx.Provider value={visible && active === value}>
              <ErrorBoundary name={(view && toolInfo(view, value)?.label) || value}>
                <Suspense fallback={<Skeleton />}>
                  <Component />
                </Suspense>
              </ErrorBoundary>
            </PaneCtx.Provider>
          </div>
        ))}
    </>
  );
}
