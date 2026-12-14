import { isValidElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { attemptOneShotChunkReload } from '../src/lib/chunkRecovery';
import { MarketProfileProvider } from '../src/lib/marketProfile';
import { routeSpecs } from '../src/main';
import { DEFAULT_PROFILE } from '../src/nav';
import {
  AppNotFoundView,
  AppRouteErrorView,
  AppStatusRouteView,
  buildStatusQuickLinks,
  RouteLoadingFallback,
} from '../src/views/SystemStatusViews';

describe('@shac/web-spa status pages (401/403/404/500/503/offline)', () => {
  it('registers explicit /401, /403, /404, /500, /503, and /offline routes in routeSpecs', () => {
    for (const path of ['/401', '/403', '/404', '/500', '/503', '/offline']) {
      const entry = routeSpecs.find(([p]) => p === path);
      expect(entry, `Missing route ${path}`).toBeDefined();
      expect(isValidElement(entry![1]())).toBe(true);
    }
  });

  it('computes contextual quickLinks strictly filtered by activeModules and editionPreset', () => {
    const techLinks = buildStatusQuickLinks({
      ...DEFAULT_PROFILE,
      editionPreset: 'tech-service',
      activeModules: ['core', 'iam', 'customers', 'catalog', 'pos', 'wms', 'services', 'portal'],
    }, 'es');
    expect(techLinks.length).toBeGreaterThanOrEqual(3);
    expect(techLinks.some((l) => l.href === '/pos')).toBe(true);
    expect(techLinks.some((l) => l.href === '/finance')).toBe(false);
  });

  it('renders AppNotFoundView, AppRouteErrorView, AppStatusRouteView, and RouteLoadingFallback with semantic tokens', () => {
    const wrap = (node: ReturnType<typeof AppNotFoundView>) =>
      renderToStaticMarkup(<MarketProfileProvider profile={DEFAULT_PROFILE}>{node}</MarketProfileProvider>);

    const html404 = wrap(<AppNotFoundView pathname="/sales" onNavigate={() => {}} />);
    expect(html404).toContain('data-slot="status-page"');
    expect(html404).toContain('HTTP 404');
    expect(html404).toContain('/sales');
    expect(html404).toContain('Dashboard');

    const html403 = wrap(<AppRouteErrorView error={new Error('MODULE_NOT_ENABLED')} onNavigate={() => {}} />);
    expect(html403).toContain('HTTP 403');
    expect(html403).toContain('App Store');

    const html500 = wrap(<AppRouteErrorView error={new Error('Database failure')} onNavigate={() => {}} />);
    expect(html500).toContain('HTTP 500');
    expect(html500).toContain('Database failure');

    const htmlOffline = wrap(<AppStatusRouteView code="offline" onNavigate={() => {}} />);
    expect(htmlOffline).toContain('OFFLINE');

    const htmlLoading = wrap(<RouteLoadingFallback />);
    expect(htmlLoading).toContain('data-slot="route-loading-fallback"');

    const htmlStaleChunk = wrap(
      <AppRouteErrorView
        error={new Error('Failed to fetch dynamically imported module: https://crm.pc911itglobal.com/assets/PosView-DFA0Rp-L.js')}
        pathname="/pos"
        onNavigate={() => {}}
      />,
    );
    expect(htmlStaleChunk).toContain('HTTP 503');
    expect(htmlStaleChunk).toContain('Nueva versión disponible');
    expect(htmlStaleChunk).not.toContain('OFFLINE');
    expect(htmlStaleChunk).not.toContain('You are offline');
  });

  it('triggers one-shot chunk reload once within cooldown window and skips when offline', () => {
    const store = new Map<string, string>();
    const storage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => { store.set(k, v); },
    };
    let reloads = 0;
    const reload = () => { reloads += 1; };

    expect(attemptOneShotChunkReload({ nowMs: 1_000, online: false, storage, reload })).toBe(false);
    expect(attemptOneShotChunkReload({ nowMs: 1_000, online: true, storage, reload })).toBe(true);
    expect(attemptOneShotChunkReload({ nowMs: 5_000, online: true, storage, reload })).toBe(false);
    expect(attemptOneShotChunkReload({ nowMs: 20_000, online: true, storage, reload })).toBe(true);
    expect(reloads).toBe(2);
  });
});
