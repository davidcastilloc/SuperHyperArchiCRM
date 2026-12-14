import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { getDefaultRegionalCommerceConfig, type EditionPresetId } from '@shac/kernel';
import { describe, expect, it, vi } from 'vitest';
import { LocaleContext, MarketProfileProvider, type ActiveMarketProfile } from '../src/lib/marketProfile';
import { createRpcClient } from '../src/lib/rpc';
import { ClaimsAndServicesView } from '../src/views/ClaimsAndServicesView';
import { ClaimsVerticalForm } from '../src/views/ClaimsVerticalForm';
import { FleetDispatchPanel } from '../src/views/FleetDispatchPanel';
import { LabelsAndFleetView } from '../src/views/LabelsAndFleetView';
import { MultiLineDocumentBuilder } from '../src/views/MultiLineDocumentBuilder';
import { PosCashClosingModal } from '../src/views/PosCashClosingModal';
import { PosTenderModal } from '../src/views/PosTenderModal';
import { PosView } from '../src/views/PosView';
import { ProjectsBoardView } from '../src/views/ProjectsBoardView';
import { WmsLocationsView } from '../src/views/WmsLocationsView';
import { WmsPickingWorkbench } from '../src/views/WmsPickingWorkbench';
import { WmsView } from '../src/views/WmsView';

function makeProfile(preset: EditionPresetId): ActiveMarketProfile {
  return {
    tenantId: 'ten_b1',
    editionPreset: preset,
    activeModules: ['core', 'iam', 'customers', 'catalog', 'pos', 'wms', 'services', 'finance'],
    vocabulary: {
      partySingular: 'Cliente', partyPlural: 'Clientes', orderSingular: 'Orden',
      branchSingular: 'Sucursal', spaceSingular: 'Zona', caseSingular: 'Garantía RMA',
    },
    regionPack: 'global',
    currency: { baseCurrency: 'USD', operatingCurrencies: ['USD', 'EUR'], rateSource: 'manual', enforceAccountCurrencyMatch: false },
    commerce: getDefaultRegionalCommerceConfig('us'),
  };
}

const mockRpc = createRpcClient('https://edge.shac.local', {
  fetchImpl: vi.fn(async () => new Response(JSON.stringify({ items: [], claims: [], workOrders: [], lots: [], cycleCounts: [], fleetTrips: [] }), { status: 200 })),
});

function renderB1(preset: EditionPresetId, node: ReactNode, seed?: (qc: QueryClient) => void) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  seed?.(qc);
  return renderToStaticMarkup(
    createElement(QueryClientProvider, {
      client: qc,
      children: createElement(MarketProfileProvider, {
        profile: makeProfile(preset),
        children: createElement(LocaleContext.Provider, { value: ['es', () => {}], children: node }),
      }),
    }),
  );
}

describe('Wave B1 remediation (Retail POS, Distro WMS/ASN/Fleet, Tech Service)', () => {
  it('B1 Retail POS: Z-Close exposes card/transfer & petty cash, Tender exposes Ref/Batch, POS loads WO/Quotes', () => {
    const zHtml = renderB1('retail-pos', createElement(PosCashClosingModal, {
      open: true, onClose: () => {}, registerId: 'CAJA-01', cashierName: 'Ana', onConfirmClose: () => {}, submitting: false,
    }));
    expect(zHtml).toContain('Tarjeta');
    expect(zHtml).toContain('Transferencia');
    expect(zHtml).toContain('Entradas Efectivo');

    const tenderHtml = renderB1('retail-pos', createElement(PosTenderModal, {
      open: true, onClose: () => {}, totalUsdMinor: 1000, rateMicros: 1_000_000, usdInput: '0.00', vesInput: '0.00',
      onUsdChange: () => {}, onVesChange: () => {}, onFillRestante: () => {}, onConfirmCheckout: () => {}, submitting: false,
      methods: [{ key: 'CARD_EMV', label: 'Tarjeta', currency: 'USD', enabled: true, amountInput: '10.00' }],
    }));
    expect(tenderHtml).toContain('Ref / Lote');

    const posHtml = renderB1('tech-service', createElement(PosView, { vocabulary: makeProfile('tech-service').vocabulary, rpc: mockRpc }));
    expect(posHtml).toContain('WO / Cotiz.');

    const wmsRetail = renderB1('retail-pos', createElement(WmsView, { vocabulary: makeProfile('retail-pos').vocabulary, rpc: mockRpc }));
    expect(wmsRetail).toContain('Stock Bajo / Agotados');
    expect(wmsRetail).not.toContain('GS1-128');
  });

  it('B2 Distro & WMS: ASNs tab, Picking Packing Slip, Multi-Order Manifest, Cycle Variance & Credit Limit', () => {
    const builderHtml = renderB1('distro-wms', createElement(MultiLineDocumentBuilder, {
      locale: 'es', parties: [{ id: 'p1', displayName: 'Distro Norte', creditLimitMinor: 50000 }], products: [],
      partyLabel: 'Cliente', submitLabel: 'Crear Orden B2B', showPaymentTerms: true, pending: false, onSubmitDocument: () => {},
    }));
    expect(builderHtml).toContain('Disp:');
    expect(builderHtml).toContain('Net 30');

    const pickHtml = renderB1('distro-wms', createElement(WmsPickingWorkbench, {
      rpc: mockRpc, products: [], locations: [], pickings: [], pickingsLoading: false, lines: [], onLinesChange: () => {}, onStatus: () => {},
    }));
    expect(pickHtml).toContain('Imprimir Picking List / Packing Slip');

    const locHtml = renderB1('distro-wms', createElement(WmsLocationsView, { vocabulary: makeProfile('distro-wms').vocabulary, rpc: mockRpc }));
    expect(locHtml).toContain('ASNs (Avisos Embarque)');

    const lblHtml = renderB1('distro-wms', createElement(LabelsAndFleetView, { vocabulary: makeProfile('distro-wms').vocabulary, rpc: mockRpc, initialTab: 'cycle' }));
    expect(lblHtml).toContain('Esperado Sistema');
    expect(lblHtml).toContain('Varianza');

    const fleetHtml = renderB1('distro-wms', createElement(FleetDispatchPanel, {
      rpc: mockRpc, vehicles: [], orders: [{ id: 'o1', orderNumber: 'ORD-101' }], ops: [], opsLoading: false, onStatus: () => {}, onError: () => {},
    }));
    expect(fleetHtml).toContain('Manifiesto Multi-Orden');
  });

  it('B3 Tech Service: Workshop intake fields, Reception Ticket, RMA->WO conversion, clean Projects placeholders', () => {
    const woForm = renderB1('tech-service', createElement(ClaimsVerticalForm, {
      preset: 'tech-service', tab: 'workorders', locale: 'es', parties: [{ id: 'p1', displayName: 'Cliente 1' }],
      products: [{ id: 'pr1', sku: 'RAM-16', name: 'Memoria 16GB', basePriceMinor: 4500 }], activePartyId: 'p1',
      onSelectParty: () => {}, sku: '', onChangeSku: () => {}, serialNumber: '', onChangeSerialNumber: () => {},
      reason: '', onChangeReason: () => {}, woDiag: '', onChangeWoDiag: () => {}, woLaborMajor: '25.00', onChangeWoLaborMajor: () => {},
      woSerial: '', onChangeWoSerial: () => {}, pending: false, onSubmitClaim: () => {}, onSubmitWo: () => {},
    }));
    expect(woForm).toContain('Accesorios recibidos');
    expect(woForm).toContain('PIN / Contraseña acceso');
    expect(woForm).toContain('Repuestos del catálogo');
    expect(woForm).not.toContain('EQP-ESP-2G');

    const claimsHtml = renderB1('tech-service', createElement(ClaimsAndServicesView, { vocabulary: makeProfile('tech-service').vocabulary, rpc: mockRpc }));
    expect(claimsHtml).not.toContain('WTY-000002');

    const projHtml = renderB1(
      'tech-service',
      createElement(ProjectsBoardView, { vocabulary: makeProfile('tech-service').vocabulary, rpc: mockRpc }),
      (qc) => qc.setQueryData(['staff', 'projects'], {
        items: [{ id: 'prj_1', code: 'PRJ-01', name: 'Red Oficina', budgetKind: 'hours', budgetValue: 20, hourlyRateMinor: 5000, loggedMinutes: 120, tasks: [], status: 'ACTIVE' }],
      }),
    );
    expect(projHtml).toContain('Horas / Presupuesto');
    expect(projHtml).toContain('Hitos / Tareas');
    expect(projHtml).not.toContain('Auditoría Fiscal Q4');
  });
});
