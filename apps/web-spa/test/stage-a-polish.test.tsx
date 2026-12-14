import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { getDefaultRegionalCommerceConfig } from '@shac/kernel';
import { ShacAppShell, TimeSeriesChart } from '@shac/ui';
import { describe, expect, it, vi } from 'vitest';
import { formatApiKeyPermission, formatClaimStatus, formatInteractionKind, localizeVocabulary, parseApiKeyPermissions } from '../src/lib/humanLabels';
import { LocaleContext, MarketProfileProvider, type ActiveMarketProfile } from '../src/lib/marketProfile';
import type { UiLocale } from '../src/lib/posLocale';
import { createRpcClient } from '../src/lib/rpc';
import { buildNavItems } from '../src/nav';
import { CatalogStructureView } from '../src/views/CatalogStructureView';
import { ClaimsAndServicesView } from '../src/views/ClaimsAndServicesView';
import { CustomerTasksView, sortAgendaTasks } from '../src/views/CustomerTasksView';
import { DashboardView } from '../src/views/DashboardView';
import { DealsKanbanView } from '../src/views/DealsKanbanView';
import { IamKeysTable, IamOrgsTable } from '../src/views/IamAdminPanels';
import { IamAdminView } from '../src/views/IamAdminView';
import { LabelsAndFleetView } from '../src/views/LabelsAndFleetView';
import { PromotionsView } from '../src/views/PromotionsView';
import { WmsLocationsView } from '../src/views/WmsLocationsView';

const techEnProfile: ActiveMarketProfile = {
  tenantId: 'ten_stage_a',
  editionPreset: 'tech-service',
  activeModules: ['core', 'iam', 'customers', 'catalog', 'pos', 'wms', 'services', 'portal'],
  vocabulary: {
    partySingular: 'Cuenta',
    partyPlural: 'Cuentas',
    orderSingular: 'Orden de Servicio',
    branchSingular: 'Sede Técnica',
    spaceSingular: 'Estación',
    caseSingular: 'Garantía RMA',
  },
  regionPack: 'global',
  currency: { baseCurrency: 'USD', operatingCurrencies: ['USD', 'EUR'], rateSource: 'manual', enforceAccountCurrencyMatch: false },
  commerce: getDefaultRegionalCommerceConfig('us'),
};

const mockRpc = createRpcClient('https://edge.shac.local', {
  fetchImpl: vi.fn(async () => new Response(JSON.stringify({ items: [], claims: [], workOrders: [] }), { status: 200 })),
});

function renderWithLocale(locale: UiLocale, node: ReactNode, seed?: (qc: QueryClient) => void) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  seed?.(qc);
  return renderToStaticMarkup(
    createElement(QueryClientProvider, {
      client: qc,
      children: createElement(MarketProfileProvider, {
        profile: techEnProfile,
        children: createElement(LocaleContext.Provider, { value: [locale, () => {}], children: node }),
      }),
    }),
  );
}

describe('Stage A Commercial Polish (Lifecycle, Zero Demo Data, ES/EN Consistency)', () => {
  it('humanizes API key permissions, interaction kinds, statuses & English vocabulary', () => {
    expect(parseApiKeyPermissions('["*","mcp.proposal_only"]')).toEqual(['*', 'mcp.proposal_only']);
    expect(formatApiKeyPermission('*', 'es')).toBe('Acceso Total');
    expect(formatApiKeyPermission('mcp.proposal_only', 'en')).toBe('MCP Proposal-Only');
    expect(formatInteractionKind('customers:note', 'es')).toBe('Nota');
    expect(formatInteractionKind('customers:task', 'en')).toBe('Task');
    expect(formatClaimStatus('REQUESTED', 'es')).toBe('Solicitado');
    expect(localizeVocabulary(techEnProfile.vocabulary, 'en').partyPlural).toBe('Accounts');
  });

  it('renders IAM Admin lifecycle actions and readable permission badges', () => {
    const html = renderWithLocale(
      'es',
      createElement(IamAdminView, { vocabulary: techEnProfile.vocabulary, rpc: mockRpc }),
      (qc) => {
        qc.setQueryData(['iam', 'users'], {
          items: [{ id: 'u1', defaultOrgId: 'org_1', realm: 'admin', email: 'a@test.com', fullName: 'Admin', perms: ['*'], isActive: true, lastLoginAt: null, createdAt: 1 }],
        });
        qc.setQueryData(['iam', 'orgs'], { items: [{ id: 'org_1', name: 'Casa Matriz', treePath: '/org_1', orgKind: 'company' }] });
        qc.setQueryData(['iam', 'api-keys'], { items: [{ id: 'k1', orgId: 'org_1', name: 'MCP', keyPrefix: 'mk_live_', permissionsJson: '["*","mcp.proposal_only"]', createdBy: 'u1', lastUsedAt: null, createdAt: 1 }] });
      },
    );
    expect(html).toContain('Editar rol');
    expect(html).toContain('Resetear PIN');
    expect(html).toContain('Desactivar');

    const orgsHtml = renderToStaticMarkup(
      createElement(IamOrgsTable, {
        locale: 'es',
        orgs: [{ id: 'org_1', name: 'Casa Matriz', treePath: '/org_1', orgKind: 'company', parentId: null }],
        loading: false,
        editingOrgId: null,
        editOrgName: '',
        onStartEdit: () => {},
        onEditNameChange: () => {},
        onSaveEdit: () => {},
        onCancelEdit: () => {},
        onDeleteOrg: () => {},
        busy: false,
      }),
    );
    expect(orgsHtml).toContain('Editar nombre');
    expect(orgsHtml).toContain('Protegida');

    const keysHtml = renderToStaticMarkup(
      createElement(IamKeysTable, {
        locale: 'es',
        keys: [{ id: 'k1', orgId: 'org_1', name: 'MCP', keyPrefix: 'mk_live_', permissionsJson: '["*","mcp.proposal_only"]', createdBy: 'u1', lastUsedAt: null, createdAt: 1 }],
        loading: false,
        confirmRevokeId: null,
        onRequestRevoke: () => {},
        onConfirmRevoke: () => {},
        onCancelRevoke: () => {},
        busy: false,
      }),
    );
    expect(keysHtml).toContain('Acceso Total');
    expect(keysHtml).toContain('MCP Solo Propuestas');
    expect(keysHtml).toContain('Revocar');
    expect(keysHtml).not.toContain('mcp.proposal_only');
  });

  it('sorts CustomerTasks agenda chronologically and eliminates raw customers:task strings', () => {
    const sorted = sortAgendaTasks([
      { id: '2', dueAt: 2000, createdAt: 100 },
      { id: '1', dueAt: 1000, createdAt: 200 },
    ]);
    expect(sorted.map((t) => t.id)).toEqual(['1', '2']);

    const listHtml = renderWithLocale(
      'es',
      createElement(CustomerTasksView, { vocabulary: techEnProfile.vocabulary, rpc: mockRpc }),
      (qc) => {
        qc.setQueryData(['customers', 'interactions', 'all'], {
          items: [{ id: 't1', partyId: null, partyName: null, kind: 'note', priority: 'high', title: 'Seguimiento', body: null, status: 'open', dueAt: 1765000000, scheduledStart: 1765000000, createdAt: 1 }],
          summary: { totalCount: 1, openCount: 1, completedCount: 0 },
        });
      },
    );
    expect(listHtml).toContain('Nota');
    expect(listHtml).toContain('Alta');
    expect(listHtml).toContain('Editar');
    expect(listHtml).toContain('Eliminar');
    expect(listHtml).not.toContain('customers:note');
  });

  it('renders Claims detail with Reject/Cancel, Edit Notes, SKU/Serial & localized statuses', () => {
    const html = renderWithLocale(
      'es',
      createElement(ClaimsAndServicesView, { vocabulary: techEnProfile.vocabulary, rpc: mockRpc }),
      (qc) => {
        qc.setQueryData(['services', 'claims-and-wo'], {
          claims: [{
            id: 'clm_1', claimNumber: 'WTY-1', partyId: 'p1', partyName: 'ACME', priority: 'HIGH',
            advanceReplacement: true, vendorRecoveryStatus: 'PENDING', vendorRecoveredMinor: 0,
            linesJson: JSON.stringify([{ sku: 'SKU-55', serialNumber: 'SN-88', reason: 'Falla', notes: 'Prueba lab' }]),
            status: 'REQUESTED', createdAt: 1,
          }],
          workOrders: [],
        });
      },
    );
    expect(html).toContain('SKU-55');
    expect(html).toContain('SN-88');
    expect(html).toContain('Prueba lab');
    expect(html).toContain('Solicitado');
    expect(html).toContain('Alta');
    expect(html).toContain('Rechazar');
    expect(html).toContain('Cancelar');
    expect(html).toContain('Editar notas / diagnóstico');
    expect(html).not.toContain('>HIGH<');
    expect(html).not.toContain('>REQUESTED<');
  });

  it('opens CatalogStructureView on Categories tab, avoids duplicate coupon CTA, and drops PROMOTION_CHANNEL', () => {
    const catHtml = renderWithLocale('en', createElement(CatalogStructureView, { vocabulary: techEnProfile.vocabulary, rpc: mockRpc }));
    expect(catHtml).toContain('New Category');
    expect(catHtml).not.toContain('Motor 5-Capas');

    const promoHtml = renderWithLocale('en', createElement(PromotionsView, { vocabulary: techEnProfile.vocabulary, rpc: mockRpc }));
    expect(promoHtml).not.toContain('PROMOTION_CHANNEL');
    expect(promoHtml).not.toContain('Layer 3');
    expect(promoHtml).not.toContain('Motor 5-Capas');
    expect(promoHtml.match(/Create Coupon/g)?.length ?? 0).toBe(1);
  });

  it('renders Dashboard bar numbers, Modules label, and EN shell/deals/nav without Spanglish', () => {
    const chartHtml = renderToStaticMarkup(
      createElement(TimeSeriesChart, { title: 'Activity', series: [{ label: 'Accounts', value: 12 }] }),
    );
    expect(chartHtml).toContain('>12<');

    const dashEn = renderWithLocale(
      'en',
      createElement(DashboardView, { vocabulary: techEnProfile.vocabulary, rpc: mockRpc, onNavigate: () => {} }),
      (qc) => {
        qc.setQueryData(['dashboard', 'tasks'], { items: [{ id: 't1', partyName: 'ACME', title: 'Call', kind: 'note', createdAt: 1 }], summary: { openCount: 1 } });
        qc.setQueryData(['dashboard', 'parties'], { items: [{ id: 'p1', displayName: 'ACME', rolesMask: ['customer'], createdAt: 1 }], total: 1 });
      },
    );
    expect(dashEn).toContain('Modules');
    expect(dashEn).toContain('Accounts Total');
    expect(dashEn).toContain('New Accounts');
    expect(dashEn).toContain('Note');
    expect(dashEn).not.toContain('Cuentas Total');
    expect(dashEn).not.toContain('New Cuentas');
    expect(dashEn).not.toContain('customers:note');

    const dealsEn = renderWithLocale('en', createElement(DealsKanbanView, { vocabulary: techEnProfile.vocabulary, rpc: mockRpc }));
    expect(dealsEn).toContain('No deals in qualification');
    expect(dealsEn).not.toContain('Sin deals en');

    const navEn = buildNavItems(techEnProfile, 'en');
    expect(navEn.find((i) => i.href === '/parties')?.label).toBe('Accounts');
    expect(navEn.find((i) => i.href === '/claims')?.label).toBe('Warranty RMA');

    const shellEn = renderToStaticMarkup(
      createElement(ShacAppShell, {
        profile: { ...techEnProfile, vocabulary: localizeVocabulary(techEnProfile.vocabulary, 'en') },
        branchName: 'HQ',
        navItems: navEn,
        locale: 'en',
        syncState: { status: 'online', pendingMutations: 0 },
        children: createElement('div', null, 'ok'),
      }),
    );
    expect(shellEn).toContain('Online · Real-time');
    expect(shellEn).toContain('Search menu...');
    expect(shellEn).not.toContain('En línea');
  });

  it('includes file upload input in LabelsAndFleetView CSV tab and Edit action on WmsLocationsView cards', () => {
    const csvHtml = renderWithLocale('en', createElement(LabelsAndFleetView, { vocabulary: techEnProfile.vocabulary, rpc: mockRpc, initialTab: 'csv' }));
    expect(csvHtml).toContain('type="file"');
    expect(csvHtml).toContain('accept=".csv,text/csv"');

    const locHtml = renderWithLocale(
      'es',
      createElement(WmsLocationsView, { vocabulary: techEnProfile.vocabulary, rpc: mockRpc }),
      (qc) => {
        qc.setQueryData(['wms', 'locations'], {
          items: [{ id: 'l1', code: 'BIN-01', name: 'Rack 1', locationKind: 'bin', isActive: true, isColdChain: true, targetTempC: 4, capacityUnits: 250 }],
        });
      },
    );
    expect(locHtml).toContain('Temp (°C)');
    expect(locHtml).toContain('Cap: 250');
    expect(locHtml).toContain('Editar');
  });
});
