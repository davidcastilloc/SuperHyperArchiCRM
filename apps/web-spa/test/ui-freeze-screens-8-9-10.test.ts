import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { getDefaultRegionalCommerceConfig } from '@shac/kernel';
import { describe, expect, it, vi } from 'vitest';
import { executeLiveScenarioStep } from '../src/lib/demoScenarios';
import {
  buildStableActiveProfile,
  MarketProfileProvider,
  resolveStableEffectiveCommerce,
  type ActiveMarketProfile,
} from '../src/lib/marketProfile';
import { createRpcClient } from '../src/lib/rpc';
import { DEFAULT_BRANCHES, DEFAULT_PROFILE } from '../src/nav';
import { ClaimsAndServicesView, mapClaimStatusToStep } from '../src/views/ClaimsAndServicesView';
import { ClinicalEhrView } from '../src/views/ClinicalEhrView';
import { CondoResidentHubView } from '../src/views/CondoResidentHubView';
import { HeliosSecurityView } from '../src/views/HeliosSecurityView';
import { HospitalityPmsView } from '../src/views/HospitalityPmsView';
import { LegalPracticeView } from '../src/views/LegalPracticeView';
import { SmartCheckKioskView } from '../src/views/SmartCheckKioskView';
import { computeUiSplitPreview } from '../src/views/SplitRentLeaseModal';

const EMPTY_PAYLOAD = {
  items: [],
  lots: [],
  units: [],
  housekeeping: [],
  bookings: [],
  folios: [],
  leases: [],
  hubItems: [],
  encounters: [],
  notes: [],
  prescriptions: [],
  labs: [],
  rcmClaims: [],
  matters: [],
  timeEntries: [],
  trustLedgers: [],
  dockets: [],
  claims: [],
  workOrders: [],
  devices: [],
  passes: [],
  lprEvents: [],
  lockers: [],
  clips: [],
  tamperAlerts: [],
};

const mockRpc = createRpcClient('https://edge.shac.local', {
  fetchImpl: vi.fn(async () => new Response(JSON.stringify(EMPTY_PAYLOAD), { status: 200 })),
});

const veProfile: ActiveMarketProfile = {
  ...DEFAULT_PROFILE,
  tenantId: 'ten_freeze_test',
  regionPack: 've',
  currency: {
    baseCurrency: 'USD',
    operatingCurrencies: ['USD', 'VES'],
    rateSource: 'bcv',
    enforceAccountCurrencyMatch: true,
  },
  commerce: getDefaultRegionalCommerceConfig('ve'),
  branchCommerceOverrides: {},
  orgId: 'org_1',
  activeOrgId: 'org_1',
  branches: DEFAULT_BRANCHES,
};

function renderWithProfile(profile: ActiveMarketProfile, element: ReactNode): string {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return renderToStaticMarkup(
    createElement(QueryClientProvider, {
      client: qc,
      children: createElement(MarketProfileProvider, { profile, children: element }),
    }),
  );
}

describe('UI freeze & regression contracts (Stitch Screens #8, #9, #10 + offline profile stability)', () => {
  it('preserves activeProfile & commerce references across shell re-renders so POS offline state is not wiped', () => {
    const bootstrapPayload = {
      tenantId: 'ten_1',
      editionPreset: 'omni-enterprise' as const,
      activeModules: DEFAULT_PROFILE.activeModules,
      vocabulary: DEFAULT_PROFILE.vocabulary,
      regionPack: 've' as const,
      currency: veProfile.currency,
      commerce: getDefaultRegionalCommerceConfig('ve'),
      branchCommerceOverrides: {},
      branches: DEFAULT_BRANCHES,
    };

    const first = buildStableActiveProfile(bootstrapPayload, 'org_1', DEFAULT_BRANCHES, DEFAULT_PROFILE);
    const second = buildStableActiveProfile(bootstrapPayload, 'org_1', DEFAULT_BRANCHES, DEFAULT_PROFILE);
    expect(second).toBe(first);

    const resolved1 = resolveStableEffectiveCommerce(first, 'org_1');
    const resolved2 = resolveStableEffectiveCommerce(second, 'org_1');
    expect(resolved2.commerce.paymentMethods).toBe(resolved1.commerce.paymentMethods);
    expect(resolved2.commerce.localization).toBe(resolved1.commerce.localization);

    const switchedBranch = buildStableActiveProfile(bootstrapPayload, 'org_2', DEFAULT_BRANCHES, DEFAULT_PROFILE);
    expect(switchedBranch).not.toBe(first);
    expect(switchedBranch.activeOrgId).toBe('org_2');
  });

  it('sends valid rows payload for DEMO_SCENARIOS CSV import step instead of legacy csvText', async () => {
    let capturedBody: unknown = null;
    const captureRpc = createRpcClient('https://edge.shac.local', {
      fetchImpl: vi.fn(async (_url, init) => {
        capturedBody = init?.body ? JSON.parse(String(init.body)) : null;
        return new Response(JSON.stringify({ ok: true, importedCount: 1 }), { status: 200 });
      }),
    });

    const line = await executeLiveScenarioStep(captureRpc, 'retail-pos-fefo', 0);
    expect(line).toContain('/api/wms/catalog-csv-import');
    expect(capturedBody).toEqual({
      rows: [{ sku: 'DEMO-001', name: 'Producto Demo', basePriceMinor: 1250, primaryCurrency: 'USD' }],
    });
  });

  it('locks #8 Hospitality PMS Rack & Condo Split-Rent 10000 bps contracts', () => {
    const invalidSplit = computeUiSplitPreview(100_000, [
      { partyId: 'pty_1', percentInput: '50' },
    ]);
    expect(invalidSplit.valid).toBe(false);
    expect(invalidSplit.totalBps).toBe(5_000);

    const validSplit = computeUiSplitPreview(100_000, [
      { partyId: 'pty_1', percentInput: '60' },
      { partyId: 'pty_2', percentInput: '40' },
    ]);
    expect(validSplit.valid).toBe(true);
    expect(validSplit.totalBps).toBe(10_000);
    expect(validSplit.allocations.map((a) => a.amountMinor)).toEqual([60_000, 40_000]);

    const pmsHtml = renderWithProfile(
      veProfile,
      createElement(HospitalityPmsView, { vocabulary: veProfile.vocabulary, rpc: mockRpc }),
    );
    expect(pmsHtml).toContain('data-slot="hospitality-pms-view"');
    expect(pmsHtml).toContain('Nueva Habitación');
    expect(pmsHtml).toContain('Quick Check-In');

    const condoHtml = renderWithProfile(
      veProfile,
      createElement(CondoResidentHubView, { vocabulary: veProfile.vocabulary, rpc: mockRpc }),
    );
    expect(condoHtml).toContain('data-slot="condo-resident-hub-view"');
    expect(condoHtml).toContain('Activar Lease + Split Rent');
  });

  it('locks #9 Clinical EHR, Legal Practice IOLTA, and Services RMA contracts', () => {
    expect(mapClaimStatusToStep('REQUESTED')).toBe(1);
    expect(mapClaimStatusToStep('APPROVED')).toBe(2);
    expect(mapClaimStatusToStep('COMPLETED')).toBe(4);

    const ehrHtml = renderWithProfile(
      veProfile,
      createElement(ClinicalEhrView, { vocabulary: veProfile.vocabulary, rpc: mockRpc }),
    );
    expect(ehrHtml).toContain('Nueva Consulta + AI Scribe');
    expect(ehrHtml).toContain('Signos &amp; Espera');

    const legalHtml = renderWithProfile(
      veProfile,
      createElement(LegalPracticeView, { vocabulary: veProfile.vocabulary, rpc: mockRpc }),
    );
    expect(legalHtml).toContain('data-slot="legal-practice-view"');
    expect(legalHtml).toContain('Trust IOLTA');

    const claimsHtml = renderWithProfile(
      veProfile,
      createElement(ClaimsAndServicesView, { vocabulary: veProfile.vocabulary, rpc: mockRpc }),
    );
    expect(claimsHtml).toContain('data-slot="claims-services-view"');
  });

  it('locks #10 Tactile Helios Gatehouse (56px touch) and SmartCheck Kiosk contracts', () => {
    const heliosHtml = renderWithProfile(
      veProfile,
      createElement(HeliosSecurityView, { vocabulary: veProfile.vocabulary, rpc: mockRpc }),
    );
    expect(heliosHtml).toContain('data-slot="helios-security-view"');
    expect(heliosHtml).toContain('Lockdown Perimetral');
    expect(heliosHtml).toContain('min-h-11');

    const kioskHtml = renderWithProfile(
      veProfile,
      createElement(SmartCheckKioskView, { vocabulary: veProfile.vocabulary, rpc: mockRpc }),
    );
    expect(kioskHtml).toContain('data-slot="smartcheck-kiosk-view"');
    expect(kioskHtml).toContain('Salir Kiosco (PIN)');
  });
});
