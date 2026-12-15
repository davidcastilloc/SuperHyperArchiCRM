import { describe, expect, it } from 'vitest';
import { buildVerticalScreenSpec } from '../src/a2ui-lab/vertical-pov-blueprints';
import { SUPPORTED_A2UI_ROUTES, VERTICAL_POV_ORDER, type VerticalPovId } from '../src/a2ui-lab/vertical-pov-themes';

describe('P2-3 + P3-3 + P3-4 vertical vocabulary isolation & CAD state parity', () => {
  it('removes clinic patient/insurer wording from tech-service and all non-clinic specialized verticals', () => {
    const techHome = JSON.stringify(buildVerticalScreenSpec('tech-service', '/'));
    const techParties = JSON.stringify(buildVerticalScreenSpec('tech-service', '/parties'));

    expect(techHome).toContain('Clientes & Propietarios de Equipos');
    expect(techHome).toContain('Cliente / Contacto');
    expect(techHome).not.toMatch(/paciente|aseguradoras/i);
    expect(techParties).not.toMatch(/paciente|aseguradoras/i);

    const noClinicTermPovs: VerticalPovId[] = ['retail-pos', 'distro-wms', 'tech-service', 'property-condo', 'industrial-gate'];
    for (const povId of noClinicTermPovs) {
      for (const route of SUPPORTED_A2UI_ROUTES) {
        const serialized = JSON.stringify(buildVerticalScreenSpec(povId, route));
        expect(serialized, `${povId} ${route} leaked clinical vocabulary`).not.toMatch(/paciente|aseguradora/i);
      }
    }
  });

  it('forbids optical lenses outside optics and repuestos in clinic-practice (with clinical catalog subtitle)', () => {
    for (const povId of VERTICAL_POV_ORDER) {
      for (const route of SUPPORTED_A2UI_ROUTES) {
        const serialized = JSON.stringify(buildVerticalScreenSpec(povId, route));
        expect(serialized, `${povId} ${route} leaked optical terms`).not.toMatch(/lente|óptica/i);
      }
    }

    const clinicHome = JSON.stringify(buildVerticalScreenSpec('clinic-practice', '/'));
    const clinicCatalog = JSON.stringify(buildVerticalScreenSpec('clinic-practice', '/catalog'));
    expect(clinicHome).not.toMatch(/repuestos/i);
    expect(clinicCatalog).not.toMatch(/repuestos/i);
    expect(clinicHome).toContain('Arancel de procedimientos, medicamentos y servicios');
    expect(clinicCatalog).toContain('Arancel de procedimientos, medicamentos y servicios');
  });

  it('keeps industrial-gate CAD 360 initial zone state consistent between / and /physical', () => {
    const homeSpec = buildVerticalScreenSpec('industrial-gate', '/');
    const physicalSpec = buildVerticalScreenSpec('industrial-gate', '/physical');
    expect(homeSpec?.state?.vehicleZones).toEqual(physicalSpec?.state?.vehicleZones);
  });
});
