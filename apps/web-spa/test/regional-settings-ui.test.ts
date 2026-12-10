import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { describe, expect, it, vi } from 'vitest';
import {
  HeaderLocaleSwitch,
  MarketProfileProvider,
  type ActiveMarketProfile,
} from '../src/lib/marketProfile';
import { updateDraftPinLength, updateDraftTipping } from '../src/lib/regionalCommerceDraft';
import { AppStoreView, submitAppStoreToggle } from '../src/views/AppStoreView';
import {
  applyRegionPresetToDraft,
  buildRegionalSavePayload,
  createRegionalDraft,
  RegionalCommerceSettingsPanel,
  switchDraftScope,
  toggleIgtfOnDraft,
} from '../src/views/RegionalCommerceSettingsPanel';
import { SetupOnboardingCard } from '../src/views/SetupOnboardingCard';

const BASE_PROFILE: ActiveMarketProfile = {
  tenantId: 'ten-demo',
  editionPreset: 'retail-pos',
  regionPack: 've',
  activeModules: ['core', 'iam', 'customers', 'catalog', 'pos', 'wms', 'services'],
  vocabulary: {
    partySingular: 'Cliente',
    partyPlural: 'Clientes',
    orderSingular: 'Ticket',
    branchSingular: 'Sucursal',
    spaceSingular: 'Caja',
    caseSingular: 'Reclamo',
  },
  branches: [
    { id: 'org-caracas', name: 'Caracas HQ', orgPath: '/hq' },
    { id: 'org-miami', name: 'Miami HQ (US)', orgPath: '/miami' },
  ],
};

function createMockRpc() {
  const togglePost = vi.fn(async () => ({
    ok: true,
    json: async () => ({
      ok: true,
      previousRevision: '2026-01-01T00:00:00Z',
      profile: {
        ...BASE_PROFILE,
        deploymentId: 'dep-1',
        entitlements: {
          maxBranches: 10,
          maxPosRegisters: 20,
          maxSpacesOrUnits: 0,
          aiCopilotEnabled: true,
          customEntitiesLimit: 10,
        },
        federation: {
          enabled: false,
          nodeDid: 'did:shac:node:dep-1',
          publishPublicCatalog: false,
          acceptPeerB2BOrders: false,
          consolidateLowStockHours: 24,
          allowedSupplierDids: [],
        },
        updatedAt: '2026-12-04T00:00:00Z',
      },
    }),
  }));

  const rpc = {
    api: {
      system: {
        profile: {
          $get: vi.fn(async () => ({
            ok: true,
            json: async () => ({
              profile: BASE_PROFILE,
              catalog: { presets: [], familyPacks: [], protectedModules: ['core', 'iam'] },
            }),
          })),
        },
        'app-store': {
          toggle: { $post: togglePost },
        },
      },
    },
  };

  return { rpc, togglePost };
}

describe('Regional Commerce Settings Panel (Stitch 6A), Header ES|EN Switch & Onboarding', () => {
  it('renders AppStoreView with SegmentedTabs and all 4 Regional Commerce cards in regional tab', () => {
    const qc = new QueryClient();
    const { rpc } = createMockRpc();

    const modulesHtml = renderToStaticMarkup(
      createElement(
        QueryClientProvider,
        { client: qc },
        createElement(MarketProfileProvider, {
          profile: BASE_PROFILE,
          children: createElement(AppStoreView, {
            fallbackProfile: BASE_PROFILE,
            rpc: rpc as never,
          }),
        }),
      ),
    );
    expect(modulesHtml).toContain('Módulos &amp; Verticales');
    expect(modulesHtml).toContain('Comercio Regional y Pagos');
    expect(modulesHtml).toContain('Hot-Switch 0 ms');

    const regionalHtml = renderToStaticMarkup(
      createElement(
        QueryClientProvider,
        { client: qc },
        createElement(MarketProfileProvider, {
          profile: BASE_PROFILE,
          children: createElement(AppStoreView, {
            fallbackProfile: BASE_PROFILE,
            rpc: rpc as never,
            initialTab: 'regional',
          }),
        }),
      ),
    );
    expect(regionalHtml).toContain('Venezuela (VE · USD/VES BCV)');
    expect(regionalHtml).toContain('United States (US · USD)');
    expect(regionalHtml).toContain('Global (Neutral)');
    expect(regionalHtml).toContain('Colombia (CO)');
    expect(regionalHtml).toContain('México (MX)');
    expect(regionalHtml).toContain('Alcance: Toda la Empresa');
    expect(regionalHtml).toContain('Override Sucursal');
    expect(regionalHtml).toContain('1. Monedas y Precios');
    expect(regionalHtml).toContain('2. Clases de Impuesto Editables');
    expect(regionalHtml).toContain('3. Métodos de Pago en Caja (POS)');
    expect(regionalHtml).toContain('4. Propinas Globales (Opcional) &amp; Localización');
    expect(regionalHtml).toContain('Save to CONFIG_KV (0 ms Hot-Switch)');
    expect(regionalHtml).toContain('tabular-nums');
  });

  it('applies US preset + enables Propinas Globales and posts exact CONFIG_KV tenant payload', async () => {
    const { rpc, togglePost } = createMockRpc();

    let draft = createRegionalDraft(BASE_PROFILE);
    draft = applyRegionPresetToDraft(draft, 'us');
    draft = updateDraftTipping(draft, { enabled: true });
    draft = updateDraftPinLength(draft, 6);

    const payload = buildRegionalSavePayload(draft);
    expect(payload.regionPack).toBe('us');
    expect(payload.resetCommerceToRegionPreset).toBe(true);
    expect(payload.commerceOverride?.tipping?.enabled).toBe(true);
    expect(payload.commerceOverride?.pinLength).toBe(6);
    expect(payload.currencyOverride?.operatingCurrencies).toEqual(['USD']);

    await submitAppStoreToggle(rpc as never, payload);
    expect(togglePost).toHaveBeenCalledTimes(1);
    expect(togglePost).toHaveBeenCalledWith({
      json: expect.objectContaining({
        regionPack: 'us',
        resetCommerceToRegionPreset: true,
        currencyOverride: expect.objectContaining({
          baseCurrency: 'USD',
          operatingCurrencies: ['USD'],
        }),
        commerceOverride: expect.objectContaining({
          tipping: expect.objectContaining({ enabled: true }),
        }),
      }),
    });
  });

  it('switches to Override Sucursal and posts explicit branchOverride payload', async () => {
    const { rpc, togglePost } = createMockRpc();

    let draft = createRegionalDraft(BASE_PROFILE);
    draft = switchDraftScope(draft, 'branch', BASE_PROFILE, 'org-miami');
    draft = applyRegionPresetToDraft(draft, 'us');

    const payload = buildRegionalSavePayload(draft);
    expect(payload).toEqual({
      branchOverride: {
        orgId: 'org-miami',
        override: {
          regionPack: 'us',
          currency: expect.objectContaining({ baseCurrency: 'USD', operatingCurrencies: ['USD'] }),
          commerce: expect.objectContaining({
            taxRates: expect.any(Array),
            paymentMethods: expect.any(Array),
            tipping: expect.any(Object),
            localization: expect.any(Object),
          }),
        },
      },
    });

    await submitAppStoreToggle(rpc as never, payload);
    expect(togglePost).toHaveBeenCalledWith({ json: payload });
  });

  it('toggles IGTF 3% helper in VE preset on foreign-currency methods only while keeping PAGO_MOVIL at 0', () => {
    const veDraft = applyRegionPresetToDraft(createRegionalDraft(BASE_PROFILE), 've');
    const withIgtf = toggleIgtfOnDraft(veDraft);

    const usdCash = withIgtf.commerce.paymentMethods.find((m) => m.key === 'USD_CASH');
    const zelle = withIgtf.commerce.paymentMethods.find((m) => m.key === 'ZELLE');
    const pagoMovil = withIgtf.commerce.paymentMethods.find((m) => m.key === 'PAGO_MOVIL');

    expect(usdCash?.tenderTaxBps).toBe(300);
    expect(usdCash?.tenderTaxLabel).toBe('IGTF (3%)');
    expect(zelle?.tenderTaxBps).toBe(300);
    expect(pagoMovil?.tenderTaxBps).toBe(0);

    const cleared = toggleIgtfOnDraft(withIgtf);
    expect(cleared.commerce.paymentMethods.find((m) => m.key === 'USD_CASH')?.tenderTaxBps).toBe(0);
    expect(cleared.commerce.paymentMethods.find((m) => m.key === 'ZELLE')?.tenderTaxBps).toBe(0);
  });

  it('renders HeaderLocaleSwitch and SetupOnboardingCard with US/Global vs VE BCV visibility', () => {
    const headerHtml = renderToStaticMarkup(
      createElement(MarketProfileProvider, {
        profile: BASE_PROFILE,
        children: createElement(HeaderLocaleSwitch),
      }),
    );
    expect(headerHtml).toContain('ES');
    expect(headerHtml).toContain('EN');
    expect(headerHtml).toContain('data-slot="header-locale-switch"');

    const panelHtml = renderToStaticMarkup(
      createElement(RegionalCommerceSettingsPanel, {
        profile: BASE_PROFILE,
        branches: BASE_PROFILE.branches ?? [],
        saving: false,
        onSave: () => {},
      }),
    );
    expect(panelHtml).toContain('IGTF 3% (VE)');
    expect(panelHtml).toContain('data-slot="pin-length-selector"');
    expect(panelHtml).toContain('4 dígitos');
    expect(panelHtml).toContain('6 dígitos');

    const { rpc } = createMockRpc();
    const usSetupHtml = renderToStaticMarkup(
      createElement(MarketProfileProvider, {
        profile: { ...BASE_PROFILE, regionPack: 'us' },
        children: createElement(SetupOnboardingCard, {
          rpc: rpc as never,
          initialRegionPack: 'us',
          onInitialized: () => {},
        }),
      }),
    );
    expect(usSetupHtml).not.toContain('Tasa Inicial BCV');
    expect(usSetupHtml).toContain('My Store');
    expect(usSetupHtml).toContain('Miami');

    const veSetupHtml = renderToStaticMarkup(
      createElement(MarketProfileProvider, {
        profile: BASE_PROFILE,
        children: createElement(SetupOnboardingCard, {
          rpc: rpc as never,
          initialRegionPack: 've',
          onInitialized: () => {},
        }),
      }),
    );
    expect(veSetupHtml).toContain('Tasa Inicial BCV');

    const qc = new QueryClient();
    const hydratedUsProfile: ActiveMarketProfile = {
      ...BASE_PROFILE,
      regionPack: 'us',
      currency: {
        baseCurrency: 'USD',
        operatingCurrencies: ['USD'],
        rateSource: 'manual',
        enforceAccountCurrencyMatch: false,
      },
    };
    const hydratedHtml = renderToStaticMarkup(
      createElement(
        QueryClientProvider,
        { client: qc },
        createElement(MarketProfileProvider, {
          profile: hydratedUsProfile,
          children: createElement(AppStoreView, {
            fallbackProfile: { ...BASE_PROFILE, regionPack: 've' },
            rpc: rpc as never,
            initialTab: 'regional',
          }),
        }),
      ),
    );
    expect(hydratedHtml).toContain('Region: US');
    expect(hydratedHtml).toContain('None (Single)');
    expect(hydratedHtml).not.toContain('None (Single Currency)');
    expect(hydratedHtml).not.toContain('text-[10px]');
  });
});
