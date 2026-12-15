import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { SURFACE_PRESETS } from '../src/a2ui-lab/catalog-and-presets';
import { nextZoneStatus } from '../src/a2ui-lab/custom-fields';
import { SurfaceLabView } from '../src/a2ui-lab/SurfaceLabView';
import { isDarkColor, themeSpecToCssVars } from '../src/a2ui-lab/theme-engine';

describe('A2UI v2 Live Playground (@json-render) /surface-lab', () => {
  it('generates CSS custom properties and dark/light flags from ThemeSpec', () => {
    const opticalVars = themeSpecToCssVars(SURFACE_PRESETS['optical-lab'].theme) as Record<string, string>;
    expect(opticalVars['--shac-a2ui-accent']).toBe('#0F766E');
    expect(opticalVars['--shac-a2ui-control-h']).toBe('34px');
    expect(opticalVars['--primary']).toBe('#0F766E');
    expect(isDarkColor(SURFACE_PRESETS['optical-lab'].theme.bg)).toBe(false);

    const gastroVars = themeSpecToCssVars(SURFACE_PRESETS['restaurant-gastro'].theme) as Record<string, string>;
    expect(gastroVars['--shac-a2ui-accent']).toBe('#F59E0B');
    expect(gastroVars['--shac-a2ui-control-h']).toBe('48px');
    expect(isDarkColor(SURFACE_PRESETS['restaurant-gastro'].theme.bg)).toBe(true);
  });

  it('cycles SVG zone inspection states ok -> observacion -> critico -> ok', () => {
    expect(nextZoneStatus(undefined)).toBe('ok');
    expect(nextZoneStatus('ok')).toBe('observacion');
    expect(nextZoneStatus('observacion')).toBe('critico');
    expect(nextZoneStatus('critico')).toBe('ok');
  });

  it('renders all 3 distinct vertical presets via @json-render/react without errors', () => {
    const opticalHtml = renderToStaticMarkup(createElement(SurfaceLabView, { initialPresetId: 'optical-lab' }));
    expect(opticalHtml).toContain('data-slot="surface-lab-view"');
    expect(opticalHtml).toContain('data-preset="optical-lab"');
    expect(opticalHtml).toContain('Esfera');
    expect(opticalHtml).toContain('data-asset-id="optical-frame-v1"');
    expect(opticalHtml).toContain('tallar_lente_optico');
    expect(opticalHtml).toContain('#0F766E');

    const gastroHtml = renderToStaticMarkup(createElement(SurfaceLabView, { initialPresetId: 'restaurant-gastro' }));
    expect(gastroHtml).toContain('data-preset="restaurant-gastro"');
    expect(gastroHtml).toContain('data-density="touch"');
    expect(gastroHtml).toContain('Mesas Activas');
    expect(gastroHtml).toContain('comanda_rapida');
    expect(gastroHtml).toContain('#F59E0B');

    const autoHtml = renderToStaticMarkup(createElement(SurfaceLabView, { initialPresetId: 'auto-care-lube' }));
    expect(autoHtml).toContain('data-preset="auto-care-lube"');
    expect(autoHtml).toContain('data-asset-id="vehicle-top-4zones-v1"');
    expect(autoHtml).toContain('Bahía 02');
    expect(autoHtml).toContain('registrar_inspeccion');
    expect(autoHtml).toContain('#2563EB');
  });
});
