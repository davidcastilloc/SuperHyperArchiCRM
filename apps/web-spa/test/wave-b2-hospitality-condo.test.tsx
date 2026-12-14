import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { getDefaultRegionalCommerceConfig, type EditionPresetId } from '@shac/kernel';
import { describe, expect, it, vi } from 'vitest';
import { LocaleContext, MarketProfileProvider, type ActiveMarketProfile } from '../src/lib/marketProfile';
import { createRpcClient } from '../src/lib/rpc';
import { CondoHoaFinancePanel } from '../src/views/CondoHoaFinancePanel';
import { CondoPollsPanel, CondoUnitsTable } from '../src/views/CondoPollsAndUnitsPanel';
import { CondoResidentHubView } from '../src/views/CondoResidentHubView';
import { FinanceView } from '../src/views/FinanceView';
import { HospitalityNightAuditPanel } from '../src/views/HospitalityNightAuditPanel';
import { HospitalityPmsView } from '../src/views/HospitalityPmsView';
import { HospitalityTapeChart } from '../src/views/HospitalityTapeChart';
import { PartyUpsertForm } from '../src/views/PartyUpsertForm';
import { PosTenderModal } from '../src/views/PosTenderModal';
import { SpaceBookingAndFolioModal } from '../src/views/SpaceBookingAndFolioModal';
import { SplitRentLeaseModal } from '../src/views/SplitRentLeaseModal';

function makeProfile(preset: EditionPresetId): ActiveMarketProfile {
  return {
    tenantId: 'ten_b2',
    editionPreset: preset,
    activeModules: ['core', 'iam', 'customers', 'catalog', 'pos', 'spaces', 'leases', 'finance'],
    vocabulary: {
      partySingular: preset === 'hospitality-pms' ? 'Huésped' : 'Residente',
      partyPlural: preset === 'hospitality-pms' ? 'Huéspedes' : 'Residentes',
      orderSingular: 'Reserva',
      branchSingular: 'Sede',
      spaceSingular: preset === 'hospitality-pms' ? 'Habitación' : 'Unidad',
      caseSingular: 'Ticket',
    },
    regionPack: 'global',
    currency: { baseCurrency: 'USD', operatingCurrencies: ['USD', 'EUR'], rateSource: 'manual', enforceAccountCurrencyMatch: false },
    commerce: getDefaultRegionalCommerceConfig('us'),
  };
}

const mockRpc = createRpcClient('https://edge.shac.local', {
  fetchImpl: vi.fn(async () => new Response(JSON.stringify({ items: [], units: [], leases: [], hubItems: [], bookings: [], folios: [] }), { status: 200 })),
});

function renderB2(preset: EditionPresetId, node: ReactNode, seed?: (qc: QueryClient) => void) {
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

describe('Wave B2: Hospitality PMS (#4) & Property Condo (#5)', () => {
  it('Hospitality PMS renders Tape Chart, room capacity, OTA booking fields, Night Audit & Room Folio tender', () => {
    const tapeHtml = renderB2('hospitality-pms', createElement(HospitalityTapeChart, {
      units: [{ id: 'u1', unit_number: '101-A', current_status: 'CLEAN' }],
      bookings: [{ id: 'b1', confirmation_code: 'BK-1', guestName: 'Ana', unit_id: 'u1', source_channel: 'Booking', scheduled_start: Math.floor(Date.now() / 1000), status: 'CHECKED_IN' }],
      onQuickReserve: () => {},
    }));
    expect(tapeHtml).toContain('Tape Chart');
    expect(tapeHtml).toContain('101-A');
    expect(tapeHtml).toContain('Ana');

    const pmsHtml = renderB2('hospitality-pms', createElement(HospitalityPmsView, {
      rpc: mockRpc,
      vocabulary: makeProfile('hospitality-pms').vocabulary,
    }));
    expect(pmsHtml).toContain('Nueva Habitación');
    expect(pmsHtml).toContain('Quick Check-In');

    const modalHtml = renderB2('hospitality-pms', createElement(SpaceBookingAndFolioModal, {
      rpc: mockRpc, mode: 'booking', onClose: () => {}, units: [], parties: [], activeFolio: null, onSuccess: () => {},
    }));
    expect(modalHtml).toContain('Fecha Check-In');
    expect(modalHtml).toContain('Fecha Check-Out');
    expect(modalHtml).toContain('Canal / OTA');

    const auditHtml = renderB2('hospitality-pms', createElement(HospitalityNightAuditPanel, {
      rpc: mockRpc, onFeedback: () => {}, onError: () => {},
    }));
    expect(auditHtml).toContain('Auditoría Nocturna');
    expect(auditHtml).toContain('City Ledger');

    const finHtml = renderB2('hospitality-pms', createElement(FinanceView, {
      rpc: mockRpc, vocabulary: makeProfile('hospitality-pms').vocabulary,
    }));
    expect(finHtml).toContain('Auditoría Nocturna');

    const tenderHtml = renderB2('hospitality-pms', createElement(PosTenderModal, {
      open: true, onClose: () => {}, totalUsdMinor: 2500, rateMicros: 920000, usdInput: '0', vesInput: '0',
      onUsdChange: () => {}, onVesChange: () => {}, onFillRestante: () => {}, usdMethod: 'USD_CASH', onChangeUsdMethod: () => {},
      methods: [{ key: 'ROOM_CHARGE', label: 'Cargo a Habitación / Folio', currency: 'USD', enabled: true, amountInput: '25.00', reference: '101-A' }],
      submitting: false, onConfirmCheckout: () => {},
    }));
    expect(tenderHtml).toContain('Cargo a Habitación / Folio');

    const guestHtml = renderB2('hospitality-pms', createElement(PartyUpsertForm, {
      rpc: mockRpc, vocabularyPartySingular: 'Huésped', isPending: false, onSubmitPayload: () => {},
      initialValues: { displayName: '', role: 'guest', taxIdNumber: '', primaryEmail: '', creditLimitMajor: '0.00', customFields: {} },
    }));
    expect(guestHtml).toContain('Pasaporte / ID');
    expect(guestHtml).toContain('Nacionalidad');
  });

  it('Property Condo fixes blank Votaciones tab, Units/Lease/HOA billing & Resident unit binding', () => {
    const pollHtml = renderB2('property-condo', createElement(CondoPollsPanel, {
      rpc: mockRpc, polls: [], onStatus: () => {}, onError: () => {},
    }));
    expect(pollHtml).toContain('Tema de Votación');
    expect(pollHtml).toContain('quórum por alícuota');

    const unitsHtml = renderB2('property-condo', createElement(CondoUnitsTable, {
      units: [{ id: 'cu1', unit_number: 'TORRE-A-4B', floor_label: '4', current_status: 'OCCUPIED', monthly_rent_minor: 80000, meta: { aliquotPct: 3.5, areaSqm: 98, unitType: 'Apartamento' } }],
      onCreateUnit: () => {},
    }));
    expect(unitsHtml).toContain('TORRE-A-4B');
    expect(unitsHtml).toContain('3.50%');

    const leaseHtml = renderB2('property-condo', createElement(SplitRentLeaseModal, {
      rpc: mockRpc, mode: 'lease', onClose: () => {}, units: [{ id: 'cu1', unit_number: 'A-1' }], parties: [], onSuccess: () => {},
    }));
    expect(leaseHtml).toContain('Cuota HOA');
    expect(leaseHtml).toContain('Fecha Fin');
    expect(leaseHtml).toContain('Mora');

    const hubHtml = renderB2('property-condo', createElement(CondoResidentHubView, {
      rpc: mockRpc, vocabulary: makeProfile('property-condo').vocabulary,
    }));
    expect(hubHtml).toContain('data-slot="condo-resident-hub-view"');
    expect(hubHtml).toContain('Activar Lease + Split Rent');

    const hoaHtml = renderB2('property-condo', createElement(CondoHoaFinancePanel, {
      rpc: mockRpc, arInvoices: [], onFeedback: () => {}, onError: () => {},
    }));
    expect(hoaHtml).toContain('Cuota HOA por Alícuota');
    expect(hoaHtml).toContain('Fondo de Reserva');

    const finHtml = renderB2('property-condo', createElement(FinanceView, {
      rpc: mockRpc, vocabulary: makeProfile('property-condo').vocabulary,
    }));
    expect(finHtml).toContain('Cuotas HOA &amp; Morosidad');

    const resHtml = renderB2('property-condo', createElement(PartyUpsertForm, {
      rpc: mockRpc, vocabularyPartySingular: 'Residente', isPending: false, onSubmitPayload: () => {},
      initialValues: { displayName: '', role: 'tenant_resident', taxIdNumber: '', primaryEmail: '', creditLimitMajor: '0.00', customFields: {} },
    }));
    expect(resHtml).toContain('Unidad Vinculada');
  });
});
