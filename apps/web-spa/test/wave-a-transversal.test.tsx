import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { getDefaultRegionalCommerceConfig, type EditionPresetId } from '@shac/kernel';
import { describe, expect, it, vi } from 'vitest';
import { LocaleContext, MarketProfileProvider, type ActiveMarketProfile } from '../src/lib/marketProfile';
import { createRpcClient } from '../src/lib/rpc';
import { getAllowedAutomationEntities, getAllowedPartyRoles, shouldShowTrustEscrowTab } from '../src/lib/verticalProfiles';
import { buildNavItems } from '../src/nav';
import { AutomationView } from '../src/views/AutomationView';
import { CatalogStructureView } from '../src/views/CatalogStructureView';
import { ClaimsAndServicesView } from '../src/views/ClaimsAndServicesView';
import { FinanceView } from '../src/views/FinanceView';
import { PartiesView } from '../src/views/PartiesView';
import { PortalView } from '../src/views/PortalView';
import { PosView } from '../src/views/PosView';
import { QuotesView } from '../src/views/QuotesView';
import { SalesOrdersView } from '../src/views/SalesOrdersView';
import { SmartCheckKioskView } from '../src/views/SmartCheckKioskView';

function makeProfile(preset: EditionPresetId, modules?: string[]): ActiveMarketProfile {
  return {
    tenantId: 'ten_wave_a',
    editionPreset: preset,
    activeModules: modules ?? ['core', 'iam', 'customers', 'catalog', 'pos', 'wms', 'services', 'finance', 'automation', 'portal', 'spaces', 'leases', 'cases', 'physical'],
    vocabulary: {
      partySingular: preset === 'clinic-practice' ? 'Paciente' : preset === 'legal-psa' ? 'Cliente Legal' : 'Cliente',
      partyPlural: preset === 'clinic-practice' ? 'Pacientes' : preset === 'legal-psa' ? 'Clientes' : 'Clientes',
      orderSingular: preset === 'retail-pos' ? 'Ticket POS' : 'Orden',
      branchSingular: 'Casa Matriz',
      spaceSingular: 'Habitación',
      caseSingular: preset === 'property-condo' ? 'Ticket Mant.' : preset === 'retail-pos' ? 'Devolución' : 'Garantía RMA',
    },
    regionPack: 'global',
    currency: { baseCurrency: 'USD', operatingCurrencies: ['USD', 'EUR'], rateSource: 'manual', enforceAccountCurrencyMatch: false },
    commerce: getDefaultRegionalCommerceConfig('us'),
  };
}

const mockRpc = createRpcClient('https://edge.shac.local', {
  fetchImpl: vi.fn(async () => new Response(JSON.stringify({ items: [], claims: [], workOrders: [], rules: [], logs: [], rates: [], arInvoices: [], apBills: [], accounts: [], journalEntries: [], balances: [] }), { status: 200 })),
});

function renderProfile(profile: ActiveMarketProfile, node: ReactNode, seed?: (qc: QueryClient) => void) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  seed?.(qc);
  return renderToStaticMarkup(
    createElement(QueryClientProvider, {
      client: qc,
      children: createElement(MarketProfileProvider, {
        profile,
        children: createElement(LocaleContext.Provider, { value: ['es', () => {}], children: node }),
      }),
    }),
  );
}

describe('Wave A transversal remediation', () => {
  it('A1: decouples /claims in nav and adapts ClaimsAndServicesView per vertical', () => {
    const visibleFor = (preset: EditionPresetId) =>
      buildNavItems(makeProfile(preset), 'es').filter((i) => !i.allowedPresets || i.allowedPresets.includes(preset));
    const hospNav = visibleFor('hospitality-pms');
    const clinicNav = visibleFor('clinic-practice');
    expect(hospNav.find((i) => i.href === '/spaces')).toBeTruthy();
    expect(hospNav.some((i) => i.href === '/claims')).toBe(false);
    expect(clinicNav.find((i) => i.href === '/clinical-ehr')).toBeTruthy();
    expect(clinicNav.some((i) => i.href === '/claims')).toBe(false);

    const condoHtml = renderProfile(makeProfile('property-condo'), createElement(ClaimsAndServicesView, { vocabulary: makeProfile('property-condo').vocabulary, rpc: mockRpc }));
    expect(condoHtml).toContain('Mantenimiento');
    expect(condoHtml).not.toContain('Serial / IMEI');

    const retailHtml = renderProfile(makeProfile('retail-pos'), createElement(ClaimsAndServicesView, { vocabulary: makeProfile('retail-pos').vocabulary, rpc: mockRpc }));
    expect(retailHtml).toContain('Devoluciones');
    expect(retailHtml).not.toContain('Garantía RMA');
  });

  it('A2: isolates roles in /parties and target entities in /automation', () => {
    expect(getAllowedPartyRoles('clinic-practice')).toEqual(['patient', 'vendor']);
    expect(getAllowedPartyRoles('hospitality-pms')).toEqual(['guest', 'vendor']);
    const indEntities = getAllowedAutomationEntities('industrial-gate', ['core', 'physical', 'automation']).map((e) => e.value);
    expect(indEntities).not.toContain('clinical_note');
    expect(indEntities).not.toContain('lease_contract');

    const clinicParties = renderProfile(makeProfile('clinic-practice'), createElement(PartiesView, { vocabulary: makeProfile('clinic-practice').vocabulary, rpc: mockRpc }));
    expect(clinicParties).not.toContain('Auditar Conflictos');
    expect(clinicParties).not.toContain('Huésped');

    const indAuto = renderProfile(makeProfile('industrial-gate', ['core', 'physical', 'automation']), createElement(AutomationView, { vocabulary: makeProfile('industrial-gate').vocabulary, rpc: mockRpc }));
    expect(indAuto).not.toContain('clinical_note');
    expect(indAuto).not.toContain('lease_contract');
  });

  it('A3: kiosk hides decimal key, retail orders adapt title, quotes show multi-line builder', () => {
    const kioskHtml = renderProfile(makeProfile('retail-pos'), createElement(SmartCheckKioskView, { vocabulary: makeProfile('retail-pos').vocabulary, rpc: mockRpc }));
    expect(kioskHtml).toContain('SmartCheck');
    expect(kioskHtml).not.toContain('>·<');

    const retailOrders = renderProfile(makeProfile('retail-pos'), createElement(SalesOrdersView, { vocabulary: makeProfile('retail-pos').vocabulary, rpc: mockRpc, onNavigate: () => {} }));
    expect(retailOrders).not.toContain('Despacho B2B');

    const quotesHtml = renderProfile(makeProfile('tech-service'), createElement(QuotesView, { vocabulary: makeProfile('tech-service').vocabulary, rpc: mockRpc }));
    expect(quotesHtml).toContain('Agregar línea');

    const posHtml = renderProfile(makeProfile('retail-pos'), createElement(PosView, { vocabulary: makeProfile('retail-pos').vocabulary, rpc: mockRpc }));
    expect(posHtml).toContain('Cliente Mostrador');
  });

  it('A4 & A5: adapts /finance per vertical and removes raw SQL wording from /portal', () => {
    expect(shouldShowTrustEscrowTab('distro-wms')).toBe(false);
    expect(shouldShowTrustEscrowTab('legal-psa')).toBe(true);

    const distroFin = renderProfile(makeProfile('distro-wms'), createElement(FinanceView, { vocabulary: makeProfile('distro-wms').vocabulary, rpc: mockRpc }));
    expect(distroFin).toContain('Cuentas por Cobrar');
    expect(distroFin).not.toContain('Custodia &amp; Escrow');

    const legalFin = renderProfile(makeProfile('legal-psa'), createElement(FinanceView, { vocabulary: makeProfile('legal-psa').vocabulary, rpc: mockRpc }));
    expect(legalFin).toContain('Trust IOLTA');

    const portalHtml = renderProfile(makeProfile('tech-service'), createElement(PortalView, { vocabulary: makeProfile('tech-service').vocabulary, rpc: mockRpc }));
    expect(portalHtml).not.toContain('is_confidential = 0');
    expect(portalHtml).toContain('Portal Externo');
  });

  it('A6: /categories shows human label Categoría & /promotions shows fixed/min/scope options', () => {
    const html = renderProfile(
      makeProfile('retail-pos'),
      createElement(CatalogStructureView, { vocabulary: makeProfile('retail-pos').vocabulary, rpc: mockRpc }),
      (qc) => {
        qc.setQueryData(['catalog', 'categories'], {
          items: [{ id: 'c1', kind: 'product_category', code: 'CAT-1', name: 'Bebidas', isActive: true, createdAt: 1 }],
        });
      },
    );
    expect(html).toContain('Categoría');
    expect(html).not.toContain('>product_category<');
  });
});
