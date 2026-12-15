import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { SURFACE_PRESETS } from '../src/a2ui-lab/catalog-and-presets';
import { installCryptoRandomUuidPolyfill } from '../src/lib/cryptoPolyfill';
import { nextZoneStatus } from '../src/a2ui-lab/custom-fields';
import {
  createBlankRouteSpec, DEFAULT_INSTANCE_ROUTE_SURFACES, resetInstanceStudio,
  setInstanceTheme, setInstanceVocabulary, upsertRouteSurface,
} from '../src/a2ui-lab/instance-studio-store';
import { InstanceRouteSlot } from '../src/a2ui-lab/InstanceRouteSlot';
import {
  applyStudioPrompt, insertComponentIntoSpec, listTreeOutline,
  moveElementOrder, removeElementFromSpec, THEME_SWATCHES, updateElementProps,
} from '../src/a2ui-lab/studio-ops';
import { SurfaceLabView } from '../src/a2ui-lab/SurfaceLabView';
import { isDarkColor, themeSpecToCssVars } from '../src/a2ui-lab/theme-engine';

describe('A2UI v2 Live Playground, Surface Studio IDE & CRM Instance Editor', () => {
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
    expect(opticalVars['--primary']).toBe('#0D6E6E');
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

  it('supports immutable Studio tree ops: insert, update, reorder, remove and prompt patch', () => {
    const base = SURFACE_PRESETS['optical-lab'];
    const outlineBefore = listTreeOutline(base.spec);
    expect(outlineBefore[0]?.key).toBe('opt-root');
    expect(outlineBefore[0]?.isRoot).toBe(true);

    const inserted = insertComponentIntoSpec(base.spec, base.spec.root, 'metric');
    expect(inserted.spec.elements[inserted.insertedKey]?.type).toBe('Metric');
    expect(inserted.spec.elements[base.spec.root]?.children).toContain(inserted.insertedKey);

    const updated = updateElementProps(inserted.spec, inserted.insertedKey, { value: '$9,990' });
    expect(updated.elements[inserted.insertedKey]?.props?.value).toBe('$9,990');

    const moved = moveElementOrder(updated, inserted.insertedKey, 'up');
    const rootChildren = moved.elements[moved.root]?.children ?? [];
    expect(rootChildren.indexOf(inserted.insertedKey)).toBe(rootChildren.length - 2);

    const guardRoot = removeElementFromSpec(moved, moved.root);
    expect(guardRoot.root in guardRoot.elements).toBe(true);

    const removed = removeElementFromSpec(moved, inserted.insertedKey);
    expect(removed.elements[inserted.insertedKey]).toBeUndefined();
    expect(removed.elements[removed.root]?.children).not.toContain(inserted.insertedKey);

    const patched = applyStudioPrompt(base.spec, base.theme, 'Modo oscuro táctil color ámbar y agrega KPI');
    expect(patched.theme.accent).toBe('#EA8C2E');
    expect(patched.theme.density).toBe('touch');
    expect(isDarkColor(patched.theme.bg)).toBe(true);
    expect(patched.insertedKey).toBeTruthy();
  });

  it('manages live CRM instance studio store and renders InstanceRouteSlot SSR', () => {
    resetInstanceStudio();
    expect(DEFAULT_INSTANCE_ROUTE_SURFACES['/']?.root).toBe('dash-slot');
    expect(DEFAULT_INSTANCE_ROUTE_SURFACES['/claims']?.root).toBe('cl-slot');
    expect(createBlankRouteSpec('/parties').root).toBe('slot-root');

    setInstanceTheme(THEME_SWATCHES[1]?.theme ?? null);
    setInstanceVocabulary({ partySingular: 'Paciente', partyPlural: 'Pacientes' });
    upsertRouteSurface('/claims', { enabled: true, spec: DEFAULT_INSTANCE_ROUTE_SURFACES['/claims']! });

    const claimsSlotHtml = renderToStaticMarkup(
      createElement(InstanceRouteSlot, {
        pathname: '/claims',
        spec: DEFAULT_INSTANCE_ROUTE_SURFACES['/claims']!,
        theme: THEME_SWATCHES[0]?.theme ?? null,
        onActionRecorded: () => {},
      }),
    );
    expect(claimsSlotHtml).toContain('data-slot="instance-a2ui-route-slot"');
    expect(claimsSlotHtml).toContain('data-asset-id="optical-frame-v1"');
    expect(claimsSlotHtml).toContain('tallar_lente_optico');

    const physicalSlotHtml = renderToStaticMarkup(
      createElement(InstanceRouteSlot, {
        pathname: '/physical',
        spec: DEFAULT_INSTANCE_ROUTE_SURFACES['/physical']!,
        theme: null,
        onActionRecorded: () => {},
      }),
    );
    expect(physicalSlotHtml).toContain('data-asset-id="vehicle-top-4zones-v1"');
    expect(physicalSlotHtml).toContain('registrar_inspeccion');
    resetInstanceStudio();
  });

  it('renders all 3 vertical presets inside the 3-pane Surface Studio IDE without errors', () => {
    const opticalHtml = renderToStaticMarkup(createElement(SurfaceLabView, { initialPresetId: 'optical-lab' }));
    expect(opticalHtml).toContain('data-slot="surface-lab-view"');
    expect(opticalHtml).toContain('data-slot="studio-left-rail"');
    expect(opticalHtml).toContain('data-slot="studio-inspector-panel"');
    expect(opticalHtml).toContain('Capas');
    expect(opticalHtml).toContain('Diseño');
    expect(opticalHtml).toContain('Propiedades');
    expect(opticalHtml).toContain('DevTools');
    expect(opticalHtml).toContain('Modo Dev');

    const gastroHtml = renderToStaticMarkup(createElement(SurfaceLabView, { initialPresetId: 'restaurant-gastro' }));
    expect(gastroHtml).toContain('data-preset="restaurant-gastro"');
    expect(gastroHtml).toContain('comanda_rapida');

    const autoHtml = renderToStaticMarkup(createElement(SurfaceLabView, { initialPresetId: 'auto-care-lube' }));
    expect(autoHtml).toContain('data-preset="auto-care-lube"');
    expect(autoHtml).toContain('registrar_inspeccion');
  });
});
