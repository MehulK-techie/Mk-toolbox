import { Suspense, useState, type ComponentType, type LazyExoticComponent } from 'react';
import { Spinner } from './ui';

/**
 * Renders the active tab's component, loading each tab's code on first visit.
 * Visited tabs stay mounted (hidden) so files and half-finished work survive
 * switching tabs.
 */
export function LazyPanes<T extends string>({ active, panes }: { active: T; panes: { value: T; Component: LazyExoticComponent<ComponentType> }[] }) {
  const [seen, setSeen] = useState<Set<T>>(() => new Set([active]));
  if (!seen.has(active)) setSeen(new Set(seen).add(active));
  return (
    <>
      {panes
        .filter((p) => seen.has(p.value))
        .map(({ value, Component }) => (
          <div key={value} className="flex min-h-0 flex-1 flex-col" hidden={active !== value}>
            <Suspense
              fallback={
                <div className="flex flex-1 items-center justify-center">
                  <Spinner />
                </div>
              }
            >
              <Component />
            </Suspense>
          </div>
        ))}
    </>
  );
}
