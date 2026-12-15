import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { SURFACE_PRESETS } from '../src/a2ui-lab/catalog-and-presets';
import { nextZoneStatus } from '../src/a2ui-lab/custom-fields';
import {
  applyStudioPrompt, insertComponentIntoSpec, listTreeOutline,
  moveElementOrder, removeElementFromSpec, updateElementProps,
} from '../src/a2ui-lab/studio-ops';
import { SurfaceLabView } from '../src/a2ui-lab/SurfaceLabView';
import { isDarkColor, themeSpecToCssVars } from '../src/a2ui-lab/theme-engine';

describe('A2UI v2 Live Playground & Surface Studio IDE (/surface-lab)', () => {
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
    expect(opticalHtml).toContain('Desktop');
    expect(opticalHtml).toContain('Tablet');
    expect(opticalHtml).toContain('Mobile');
    expect(opticalHtml).toContain('data-preset="optical-lab"');
    expect(opticalHtml).toContain('data-asset-id="optical-frame-v1"');
    expect(opticalHtml).toContain('tallar_lente_optico');
    expect(opticalHtml).toContain('#0D6E6E');

    const gastroHtml = renderToStaticMarkup(createElement(SurfaceLabView, { initialPresetId: 'restaurant-gastro' }));
    expect(gastroHtml).toContain('data-preset="restaurant-gastro"');
    expect(gastroHtml).toContain('data-density="touch"');
    expect(gastroHtml).toContain('Mesas Activas');
    expect(gastroHtml).toContain('comanda_rapida');
    expect(gastroHtml).toContain('#EA8C2E');

    const autoHtml = renderToStaticMarkup(createElement(SurfaceLabView, { initialPresetId: 'auto-care-lube' }));
    expect(autoHtml).toContain('data-preset="auto-care-lube"');
    expect(autoHtml).toContain('data-asset-id="vehicle-top-4zones-v1"');
    expect(autoHtml).toContain('Bahía 02');
    expect(autoHtml).toContain('registrar_inspeccion');
    expect(autoHtml).toContain('#1D4ED8');
  });
});
