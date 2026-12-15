import { describe, expect, it } from 'vitest';
import { localizeBlueprintSpec } from '../src/a2ui-lab/blueprint-i18n';
import { buildVerticalScreenSpec, createEditableBlankSpec } from '../src/a2ui-lab/vertical-pov-blueprints';
import { SUPPORTED_A2UI_ROUTES, VERTICAL_POV_ORDER } from '../src/a2ui-lab/vertical-pov-themes';

const SPANISH_LEAKS = [
  'Torre Logística',
  'Operación Comercial',
  'Mesa de Servicio Técnico',
  'Recepción Hotelera',
  'Consola Asistencial',
  'Práctica Jurídica',
  'Administración Predial',
  'Centro de Garita Industrial',
  'Consola Ejecutiva Multi-Vertical',
  'Inventario & Lotes FEFO',
  'Catálogo & Tarifas',
  'Órdenes & Tickets',
  'Directorio Comercial',
  'Unidades Disponibles',
  'Facturación Total',
];

describe('ADR-122 Blueprint EN | ES i18n', () => {
  it('translates all 9 vertical dashboards and subroutes cleanly to English without Spanish blueprint headers', () => {
    for (const povId of VERTICAL_POV_ORDER) {
      for (const route of SUPPORTED_A2UI_ROUTES) {
        const esSpec = buildVerticalScreenSpec(povId, route);
        expect(esSpec).not.toBeNull();
        const enSpec = localizeBlueprintSpec(esSpec!, 'en');
        const serialized = JSON.stringify(enSpec);
        for (const leak of SPANISH_LEAKS) {
          expect(serialized, `${povId} ${route} leaked "${leak}"`).not.toContain(leak);
        }
      }
    }

    const techEn = localizeBlueprintSpec(buildVerticalScreenSpec('tech-service', '/')!, 'en');
    expect((techEn.elements['dash-h1']?.props as { text: string }).text).toBe('Tech Service Desk & RMA Lab');

    const wmsEn = localizeBlueprintSpec(buildVerticalScreenSpec('distro-wms', '/wms')!, 'en');
    expect((wmsEn.elements['wk-2']?.props as { label: string }).label).toBe('Available Units');

    const blankEn = localizeBlueprintSpec(createEditableBlankSpec('/deals', 'omni-enterprise'), 'en');
    expect((blankEn.elements['custom-h1']?.props as { text: string }).text).toContain('View /deals');
  });

  it('returns the exact Spanish spec reference untouched when locale is es', () => {
    const raw = buildVerticalScreenSpec('retail-pos', '/')!;
    expect(localizeBlueprintSpec(raw, 'es')).toBe(raw);
  });
});
