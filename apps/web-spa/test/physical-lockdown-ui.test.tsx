import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { getDefaultRegionalCommerceConfig } from '@shac/kernel';
import { describe, expect, it, vi } from 'vitest';
import { LocaleContext, MarketProfileProvider, type ActiveMarketProfile } from '../src/lib/marketProfile';
import { createRpcClient } from '../src/lib/rpc';
import { HeliosSecurityView } from '../src/views/HeliosSecurityView';

const physProfile: ActiveMarketProfile = {
  tenantId: 'ten_phys',
  editionPreset: 'industrial-gate',
  activeModules: ['core', 'iam', 'physical'],
  vocabulary: {
    partySingular: 'Chofer',
    partyPlural: 'Choferes',
    orderSingular: 'Pase',
    branchSingular: 'Sede Industrial',
    spaceSingular: 'Portón',
    caseSingular: 'Alerta',
  },
  regionPack: 'global',
  currency: { baseCurrency: 'USD', operatingCurrencies: ['USD'], rateSource: 'manual', enforceAccountCurrencyMatch: false },
  commerce: getDefaultRegionalCommerceConfig('us'),
};

const mockRpc = createRpcClient('https://edge.shac.local', {
  fetchImpl: vi.fn(async () => new Response(JSON.stringify({ ok: true }), { status: 200 })),
});

function renderHelios(overviewData: Record<string, unknown>) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  qc.setQueryData(['physical', 'overview'], overviewData);
  return renderToStaticMarkup(
    createElement(QueryClientProvider, {
      client: qc,
      children: createElement(MarketProfileProvider, {
        profile: physProfile,
        children: createElement(LocaleContext.Provider, {
          value: ['es', () => {}],
          children: createElement(HeliosSecurityView, { vocabulary: physProfile.vocabulary, rpc: mockRpc }),
        }),
      }),
    }),
  );
}

describe('Physical Security Perimeter Lockdown UI Toggle', () => {
  it('renders Activar Lockdown Perimetral when inactive and persistent banner + Levantar Lockdown when active', () => {
    const inactiveHtml = renderHelios({
      devices: [], passes: [], lprEvents: [], lprGates: [], lockers: [], lockerReservations: [],
      clips: [], tamperAlerts: [], condoPasses: [], condoPackages: [],
      lockdownState: { isLockdownActive: false, lockdownActivatedAt: null, lockdownActivatedBy: null, lockdownReason: null },
    });
    expect(inactiveHtml).toContain('Activar Lockdown Perimetral');
    expect(inactiveHtml).not.toContain('Levantar Lockdown / Restaurar Normal');
    expect(inactiveHtml).not.toContain('LOCKDOWN PERIMETRAL ACTIVO');

    const activeHtml = renderHelios({
      devices: [], passes: [], lprEvents: [], lprGates: [], lockers: [], lockerReservations: [],
      clips: [], tamperAlerts: [{ id: 'a1', device_id: 'PERIMETER-SITE', alert_kind: 'PERIMETER_LOCKDOWN', severity: 'HIGH', description: 'Emergencia Garita' }],
      condoPasses: [], condoPackages: [],
      lockdownState: { isLockdownActive: true, lockdownActivatedAt: 1797300000, lockdownActivatedBy: 'Admin QA', lockdownReason: 'Emergencia Garita' },
    });
    expect(activeHtml).toContain('LOCKDOWN PERIMETRAL ACTIVO');
    expect(activeHtml).toContain('Emergencia Garita');
    expect(activeHtml).toContain('Levantar Lockdown / Restaurar Normal');
  });
});
