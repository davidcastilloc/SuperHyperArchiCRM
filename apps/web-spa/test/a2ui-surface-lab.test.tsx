import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { describe, expect, it, vi } from 'vitest';
import { SURFACE_PRESETS } from '../src/a2ui-lab/catalog-and-presets';
import { nextZoneStatus } from '../src/a2ui-lab/custom-fields';
import {
  installAgentPresentationBridge, resetInstanceStudio,
  setActivePovOverride, setClassicRouteMode, setInstanceTheme,
  setInstanceVocabulary, setNavItemOverride, upsertRouteSurface,
} from '../src/a2ui-lab/instance-studio-store';
import { InstanceLiveScreen } from '../src/a2ui-lab/InstanceLiveScreen';
import {
  applyStudioPrompt, insertComponentIntoSpec, listTreeOutline,
  moveElementOrder, removeElementFromSpec, THEME_SWATCHES, updateElementProps,
} from '../src/a2ui-lab/studio-ops';
import { SurfaceLabView } from '../src/a2ui-lab/SurfaceLabView';
import { isDarkColor, themeSpecToCssVars } from '../src/a2ui-lab/theme-engine';
import { buildVerticalScreenSpec, createEditableBlankSpec } from '../src/a2ui-lab/vertical-pov-blueprints';
import { SUPPORTED_A2UI_ROUTES, VERTICAL_POV_META, VERTICAL_POV_ORDER } from '../src/a2ui-lab/vertical-pov-themes';
import { installCryptoRandomUuidPolyfill } from '../src/lib/cryptoPolyfill';
import { createRpcClient } from '../src/lib/rpc';

const mockRpc = createRpcClient('https://edge.shac.local', {
  fetchImpl: vi.fn(async () => new Response(JSON.stringify({ items: [], lots: [], claims: [] }), { status: 200 })),
});

describe('A2UI v2 Live Playground, 9-Vertical POV Presentation Layer & Studio IDE', () => {
  it('polyfills crypto.randomUUID on non-secure HTTP contexts and preserves native implementation', () => {
    const fakeCrypto = {
      getRandomValues: (arr: Uint8Array) => {
        for (let i = 0; i < arr.length; i += 1) arr[i] = (i * 17 + 5) & 0xff;
        return arr;
      },
    } as unknown as Crypto;
    installCryptoRandomUuidPolyfill(fakeCrypto);
    expect(typeof fakeCrypto.randomUUID).toBe('function');
    expect(fakeCrypto.randomUUID()).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);

    const nativeFn = () => '00000000-0000-4000-8000-000000000000' as const;
    const nativeCrypto = { randomUUID: nativeFn, getRandomValues: fakeCrypto.getRandomValues } as unknown as Crypto;
    installCryptoRandomUuidPolyfill(nativeCrypto);
    expect(nativeCrypto.randomUUID).toBe(nativeFn);
  });

  it('generates CSS custom properties and dark/light flags from ThemeSpec', () => {
    const opticalVars = themeSpecToCssVars(SURFACE_PRESETS['optical-lab'].theme) as Record<string, string>;
    expect(opticalVars['--shac-a2ui-accent']).toBe('#0D6E6E');
    expect(opticalVars['--shac-a2ui-control-h']).toBe('34px');
    expect(isDarkColor(SURFACE_PRESETS['optical-lab'].theme.bg)).toBe(false);

    const gastroVars = themeSpecToCssVars(SURFACE_PRESETS['restaurant-gastro'].theme) as Record<string, string>;
    expect(gastroVars['--shac-a2ui-accent']).toBe('#EA8C2E');
    expect(gastroVars['--shac-a2ui-control-h']).toBe('48px');
    expect(isDarkColor(SURFACE_PRESETS['restaurant-gastro'].theme.bg)).toBe(true);
  });

  it('cycles SVG zone inspection states ok -> observacion -> critico -> ok', () => {
    expect(nextZoneStatus(undefined)).toBe('ok');
    expect(nextZoneStatus('ok')).toBe('observacion');
    expect(nextZoneStatus('observacion')).toBe('critico');
    expect(nextZoneStatus('critico')).toBe('ok');
  });

  it('supports immutable Studio tree ops, POV switches, and live component prompt insertion', () => {
    const base = SURFACE_PRESETS['optical-lab'];
    const outlineBefore = listTreeOutline(base.spec);
    expect(outlineBefore[0]?.key).toBe('opt-root');

    const inserted = insertComponentIntoSpec(base.spec, base.spec.root, 'live-table');
    expect(inserted.spec.elements[inserted.insertedKey]?.type).toBe('LiveDataTable');

    const updated = updateElementProps(inserted.spec, inserted.insertedKey, { title: 'SKUs Live' });
    expect(updated.elements[inserted.insertedKey]?.props?.title).toBe('SKUs Live');

    const moved = moveElementOrder(updated, inserted.insertedKey, 'up');
    const rootChildren = moved.elements[moved.root]?.children ?? [];
    expect(rootChildren.indexOf(inserted.insertedKey)).toBe(rootChildren.length - 2);

    const removed = removeElementFromSpec(moved, inserted.insertedKey);
    expect(removed.elements[inserted.insertedKey]).toBeUndefined();

    const povPatched = applyStudioPrompt(base.spec, base.theme, 'POV Retail táctil');
    expect(povPatched.povSwitch).toBe('retail-pos');

    const livePatched = applyStudioPrompt(base.spec, base.theme, 'Agrega KPI ventas reales');
    expect(livePatched.insertedKey).toBeTruthy();
    expect(livePatched.spec.elements[livePatched.insertedKey!]?.type).toBe('LiveKpi');
  });

  it('builds complete POV themes & live-data specs across all 9 verticals and 8 core routes', () => {
    expect(VERTICAL_POV_ORDER).toHaveLength(9);
    const accents = new Set(VERTICAL_POV_ORDER.map((id) => `${VERTICAL_POV_META[id].theme.bg}:${VERTICAL_POV_META[id].theme.accent}`));
    expect(accents.size).toBe(9);

    for (const povId of VERTICAL_POV_ORDER) {
      for (const route of SUPPORTED_A2UI_ROUTES) {
        const spec = buildVerticalScreenSpec(povId, route);
        expect(spec, `${povId} -> ${route}`).toBeTruthy();
        expect(spec!.root in spec!.elements).toBe(true);
      }
    }
    expect(createEditableBlankSpec('/pos', 'retail-pos').root).toBe('custom-root');
  });

  it('renders full-screen InstanceLiveScreen with live datasets, canvas selection & Agent Presentation Bridge', () => {
    resetInstanceStudio();
    setActivePovOverride('retail-pos');
    setInstanceTheme(THEME_SWATCHES[1]?.theme ?? null);
    setInstanceVocabulary({ partySingular: 'Comprador', partyPlural: 'Compradores' });
    setNavItemOverride('/parties', { label: 'VIP Buyers' });
    setClassicRouteMode('/pos', false);

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const dashHtml = renderToStaticMarkup(
      createElement(
        QueryClientProvider,
        { client: qc },
        createElement(InstanceLiveScreen, {
          pathname: '/',
          povId: 'retail-pos',
          theme: VERTICAL_POV_META['retail-pos'].theme,
          rpc: mockRpc,
          editorOpen: true,
          liveMutationsEnabled: false,
          selectedKey: 'kpi-1',
          onSelectKey: () => {},
          onNavigate: () => {},
          onActionRecorded: () => {},
        }),
      ),
    );
    expect(dashHtml).toContain('data-slot="instance-a2ui-live-screen"');
    expect(dashHtml).toContain('data-slot="a2ui-live-kpi"');
    expect(dashHtml).toContain('data-slot="a2ui-live-table"');
    expect(dashHtml).toContain('data-a2ui-selectable="true"');
    expect(dashHtml).toContain('data-a2ui-selected="true"');

    const cleanup = installAgentPresentationBridge(() => ({ pathname: '/', editionPreset: 'retail-pos', branchName: 'Casa Matriz' }));
    const win = globalThis as unknown as { __SHAC_STUDIO_AGENT__?: { exportJson: () => string; switchVerticalPov: (p: 'clinic-practice') => void } };
    expect(win.__SHAC_STUDIO_AGENT__).toBeDefined();
    win.__SHAC_STUDIO_AGENT__!.switchVerticalPov('clinic-practice');
    expect(win.__SHAC_STUDIO_AGENT__!.exportJson()).toContain('clinic-practice');
    cleanup();

    upsertRouteSurface('/parties', buildVerticalScreenSpec('clinic-practice', '/parties'));
    resetInstanceStudio();
  });

  it('renders all 3 vertical presets inside the 3-pane Surface Studio IDE without errors', () => {
    const opticalHtml = renderToStaticMarkup(createElement(SurfaceLabView, { initialPresetId: 'optical-lab' }));
    expect(opticalHtml).toContain('data-slot="surface-lab-view"');
    expect(opticalHtml).toContain('data-slot="studio-left-rail"');
    expect(opticalHtml).toContain('data-slot="studio-inspector-panel"');

    const gastroHtml = renderToStaticMarkup(createElement(SurfaceLabView, { initialPresetId: 'restaurant-gastro' }));
    expect(gastroHtml).toContain('comanda_rapida');

    const autoHtml = renderToStaticMarkup(createElement(SurfaceLabView, { initialPresetId: 'auto-care-lube' }));
    expect(autoHtml).toContain('registrar_inspeccion');
  });
});
