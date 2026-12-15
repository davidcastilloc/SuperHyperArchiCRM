import { describe, expect, it } from 'vitest';
import { applyStudioPrompt } from '../src/a2ui-lab/studio-ops';
import { VERTICAL_POV_META } from '../src/a2ui-lab/vertical-pov-themes';
import { buildVerticalScreenSpec } from '../src/a2ui-lab/vertical-pov-blueprints';

describe('P2-4 Studio Agente / Prompt KPI intent resolution', () => {
  it('binds "Agrega KPI ventas reales" to pos.orders / revenueMajor / /orders instead of crm.parties', () => {
    const baseSpec = buildVerticalScreenSpec('omni-enterprise', '/')!;
    const res = applyStudioPrompt(baseSpec, VERTICAL_POV_META['omni-enterprise'].theme, 'Agrega KPI ventas reales');

    expect(res.insertedKey).toBeDefined();
    const el = res.spec.elements[res.insertedKey!];
    expect(el?.type).toBe('LiveKpi');
    expect(el?.props?.dataSource).toBe('pos.orders');
    expect(el?.props?.metricKey).toBe('revenueMajor');
    expect(el?.props?.navigateTo).toBe('/orders');
    expect(String(el?.props?.label ?? '').toLowerCase()).toContain('ventas');
  });

  it('resolves stock, tickets, and clientes KPI intents cleanly', () => {
    const baseSpec = buildVerticalScreenSpec('omni-enterprise', '/')!;
    const theme = VERTICAL_POV_META['omni-enterprise'].theme;

    const stockRes = applyStudioPrompt(baseSpec, theme, 'Agrega KPI stock disponible');
    expect(stockRes.spec.elements[stockRes.insertedKey!]?.props?.dataSource).toBe('wms.balances');
    expect(stockRes.spec.elements[stockRes.insertedKey!]?.props?.navigateTo).toBe('/wms');

    const claimsRes = applyStudioPrompt(baseSpec, theme, 'Agrega KPI tickets abiertos');
    expect(claimsRes.spec.elements[claimsRes.insertedKey!]?.props?.dataSource).toBe('services.claims');
    expect(claimsRes.spec.elements[claimsRes.insertedKey!]?.props?.navigateTo).toBe('/claims');

    const clientsRes = applyStudioPrompt(baseSpec, theme, 'Agrega KPI clientes activos');
    expect(clientsRes.spec.elements[clientsRes.insertedKey!]?.props?.dataSource).toBe('crm.parties');
    expect(clientsRes.spec.elements[clientsRes.insertedKey!]?.props?.navigateTo).toBe('/parties');
  });
});
