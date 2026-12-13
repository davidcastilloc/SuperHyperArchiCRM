import type { EditionPresetId } from '@shac/kernel';
import { EDITION_PRESETS } from '../../../editions/presets/src/presets-catalog';
import { describe, expect, it } from 'vitest';
import { resolveRouteDensity } from '../src/lib/marketProfile';
import { buildNavItems } from '../src/nav';
import { getPresetPrimaryAction } from '../src/views/DashboardView';

function visibleItemsForPreset(presetId: EditionPresetId) {
  const def = EDITION_PRESETS[presetId];
  const items = buildNavItems({
    editionPreset: def.id,
    activeModules: [...def.activeModules],
    vocabulary: def.vocabulary,
  });
  return items.filter(
    (item) =>
      (!item.moduleId || def.activeModules.includes(item.moduleId as never)) &&
      (!item.allowedPresets || item.allowedPresets.includes(def.id)),
  );
}

describe('@shac/web-spa MarketProfile, 5 Workstations & Route Density', () => {
  it('filters every specialized vertical preset down to 6–13 relevant items including App Store & Región', () => {
    const specialized: EditionPresetId[] = [
      'retail-pos',
      'distro-wms',
      'tech-service',
      'hospitality-pms',
      'property-condo',
      'clinic-practice',
      'legal-psa',
      'industrial-gate',
    ];
    for (const presetId of specialized) {
      const visible = visibleItemsForPreset(presetId);
      expect(visible.length, `${presetId} count=${visible.length}`).toBeGreaterThanOrEqual(6);
      expect(visible.length, `${presetId} count=${visible.length}`).toBeLessThanOrEqual(13);
    }
    for (const presetId of [...specialized, 'omni-enterprise'] as EditionPresetId[]) {
      expect(visibleItemsForPreset(presetId).some((i) => i.href === '/iam-admin'), `${presetId} missing /iam-admin`).toBe(true);
    }
    expect(visibleItemsForPreset('tech-service').some((i) => i.href === '/orders')).toBe(true);
    const retail = visibleItemsForPreset('retail-pos');
    expect(retail.some((i) => i.href === '/app-store')).toBe(true);
  });

  it('isolates clinic-practice, legal-psa, property-condo, and distro-wms routes and chameleon labels', () => {
    const clinic = visibleItemsForPreset('clinic-practice').map((i) => ({ href: i.href, label: i.label }));
    expect(clinic.some((i) => i.href === '/clinical-ehr')).toBe(true);
    expect(clinic.find((i) => i.href === '/parties')?.label).toBe('Pacientes');
    expect(clinic.some((i) => ['/legal-hub', '/spaces', '/leases', '/pos', '/eudr'].includes(i.href))).toBe(false);

    const legal = visibleItemsForPreset('legal-psa').map((i) => ({ href: i.href, label: i.label }));
    expect(legal.some((i) => i.href === '/legal-hub')).toBe(true);
    expect(legal.find((i) => i.href === '/parties')?.label).toBe('Representados');
    expect(legal.some((i) => ['/clinical-ehr', '/spaces', '/pos', '/eudr'].includes(i.href))).toBe(false);

    const condo = visibleItemsForPreset('property-condo').map((i) => ({ href: i.href, label: i.label }));
    expect(condo.some((i) => i.href === '/leases')).toBe(true);
    expect(condo.find((i) => i.href === '/parties')?.label).toBe('Residentes-Inquilinos');
    expect(condo.some((i) => ['/spaces', '/pos', '/eudr'].includes(i.href))).toBe(false);

    const distro = visibleItemsForPreset('distro-wms').map((i) => ({ href: i.href, label: i.label }));
    expect(distro.find((i) => i.href === '/orders')?.label).toBe('Orden de Despacho');
    expect(distro.some((i) => i.href === '/quotes')).toBe(true);
    expect(distro.find((i) => i.href === '/claims')?.label).toBe('RMA');
  });

  it('resolves touch density on POS, Kiosk, Gatehouse, and Auth routes', () => {
    expect(resolveRouteDensity('/pos')).toBe('touch');
    expect(resolveRouteDensity('/physical')).toBe('touch');
    expect(resolveRouteDensity('/kiosk/price-check')).toBe('touch');
    expect(resolveRouteDensity('/auth')).toBe('touch');
    expect(resolveRouteDensity('/finance')).toBe('compact');
  });

  it('computes preset-aware Dashboard primary CTA without pointing to disabled modules', () => {
    const cases: Array<[EditionPresetId, string, string]> = [
      ['retail-pos', 'Abrir POS (F2)', '/pos'],
      ['distro-wms', 'Órdenes de Despacho', '/orders'],
      ['clinic-practice', 'Nueva Consulta EHR', '/clinical-ehr'],
      ['legal-psa', 'Suite Legal & Expedientes', '/legal-hub'],
      ['hospitality-pms', 'Rack PMS & Reservas', '/spaces'],
      ['property-condo', 'Condominio & Leases', '/leases'],
      ['industrial-gate', 'Consola Garita Helios', '/physical'],
    ];
    for (const [presetId, expectedLabel, expectedHref] of cases) {
      const def = EDITION_PRESETS[presetId];
      expect(
        getPresetPrimaryAction({
          editionPreset: def.id,
          activeModules: [...def.activeModules],
          vocabulary: def.vocabulary,
        }),
      ).toEqual({ label: expectedLabel, href: expectedHref });
    }
    const enNav = buildNavItems(
      { editionPreset: 'omni-enterprise', activeModules: [...EDITION_PRESETS['omni-enterprise'].activeModules], vocabulary: EDITION_PRESETS['omni-enterprise'].vocabulary },
      'en',
    );
    expect(enNav.find((i) => i.href === '/catalog')?.label).toBe('Products & Rates');
    expect(enNav.find((i) => i.href === '/app-store')?.group).toBe('PLATFORM');
    expect(getPresetPrimaryAction({ editionPreset: 'retail-pos', activeModules: ['pos'], vocabulary: EDITION_PRESETS['retail-pos'].vocabulary }, 'en')).toEqual({ label: 'Open POS (F2)', href: '/pos' });
  });
});
