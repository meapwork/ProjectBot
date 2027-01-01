/**
 * Named route module loaders so navigation links and idle warmup can preload page chunks ahead
 * of a click, avoiding blank Suspense flashes when switching between top-level pages.
 */
export const loadProjectsPage = () => import('./pages/ProjectsPage');
export const loadProjectPage = () => import('./pages/ProjectPage');
export const loadBoardPage = () => import('./pages/BoardPage');
export const loadBotsPage = () => import('./pages/BotsPage');
export const loadWorkspacePage = () => import('./pages/WorkspacePage');
export const loadPreviewPage = () => import('./pages/PreviewPage');
export const loadMarketplacePage = () => import('./pages/MarketplacePage');
export const loadSettingsPage = () => import('./pages/SettingsPage');

export function prefetchRoute(loader: () => Promise<unknown>): void {
  void loader().catch(() => undefined);
}

const PRIMARY_ROUTES = [
  loadBotsPage,
  loadProjectsPage,
  loadBoardPage,
  loadPreviewPage,
  loadMarketplacePage,
  loadSettingsPage,
] as const;

/** Warm the main navigation chunks once the current page settles. */
export function preloadPrimaryRoutes(): () => void {
  if (import.meta.env.MODE === 'test') return () => undefined;
  const run = () => {
    for (const loader of PRIMARY_ROUTES) prefetchRoute(loader);
  };
  if (typeof window.requestIdleCallback === 'function') {
    const id = window.requestIdleCallback(run, { timeout: 2500 });
    return () => window.cancelIdleCallback(id);
  }
  const timer = window.setTimeout(run, 800);
  return () => window.clearTimeout(timer);
}
