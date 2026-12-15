import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { getDefaultRegionalCommerceConfig, type EditionPresetId } from '@shac/kernel';
import { describe, expect, it, vi } from 'vitest';
import { filterEdiscoveryHolds } from '../src/lib/ediscoveryExtract';
import { LocaleContext, MarketProfileProvider, type ActiveMarketProfile } from '../src/lib/marketProfile';
import { createRpcClient } from '../src/lib/rpc';
import { ClaimsAndServicesView } from '../src/views/ClaimsAndServicesView';
import { ClinicMedicalScheduleGrid } from '../src/views/ClinicMedicalScheduleGrid';
import { ClinicalOdontogramPanel } from '../src/views/ClinicalOdontogramPanel';
import { CondoAmenitiesCalendarPanel } from '../src/views/CondoAmenitiesCalendarPanel';
import { CondoResidentHubView } from '../src/views/CondoResidentHubView';
import { filterApSupplierParties, FinanceApAndReconPanel } from '../src/views/FinanceApAndReconPanel';
import { calcExitPreview, HeliosExitPreviewCard } from '../src/views/HeliosExitPreviewCard';
import { HospitalityHousekeepingPanel } from '../src/views/HospitalityHousekeepingPanel';
import { LegalEdiscoveryAndEthicsPanel } from '../src/views/LegalEdiscoveryAndEthicsPanel';
import { PartyUpsertForm } from '../src/views/PartyUpsertForm';
import { ProjectDetailPanel } from '../src/views/ProjectDetailPanel';
import { WmsPickingWorkbench } from '../src/views/WmsPickingWorkbench';

function makeProfile(preset: EditionPresetId): ActiveMarketProfile {
  return {
    tenantId: 'ten_wc',
    editionPreset: preset,
    activeModules: ['core', 'iam', 'customers', 'catalog', 'wms', 'pos', 'cases', 'spaces', 'leases', 'physical', 'finance'],
    vocabulary: {
      partySingular: preset === 'clinic-practice' ? 'Paciente' : 'Cliente',
      partyPlural: preset === 'clinic-practice' ? 'Pacientes' : 'Clientes',
      orderSingular: 'Orden', branchSingular: 'Sede', spaceSingular: 'Unidad', caseSingular: 'Caso',
    },
    regionPack: 'global',
    currency: { baseCurrency: 'USD', operatingCurrencies: ['USD', 'EUR'], rateSource: 'manual', enforceAccountCurrencyMatch: false },
    commerce: getDefaultRegionalCommerceConfig('us'),
  };
}

const mockRpc = createRpcClient('https://edge.shac.local', {
  fetchImpl: vi.fn(async () => new Response(JSON.stringify({ items: [], claims: [], workOrders: [], ediscoveryHolds: [], briefs: [], ethicsAndCitations: [], units: [], leases: [], hubItems: [] }), { status: 200 })),
});

function renderWc(preset: EditionPresetId, node: ReactNode) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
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

describe('Wave C Closure: 11 Multi-Vertical P2 & P3 TDD checks', () => {
  it('1 & 2: warns on duplicate email in PartyUpsertForm and filters AP suppliers strictly (excluding customers)', () => {
    const dupHtml = renderWc('retail-pos', createElement(PartyUpsertForm, {
      rpc: mockRpc, vocabularyPartySingular: 'Cliente', isPending: false, onSubmitPayload: () => {},
      existingEmails: [{ id: 'p1', email: 'juan.perez@example.com', displayName: 'Juan Perez' }],
      initialValues: { displayName: 'Juan Nuevo', role: 'customer', taxIdNumber: '', primaryEmail: 'JUAN.PEREZ@example.com', creditLimitMajor: '0.00', customFields: {} },
    }));
    expect(dupHtml).toContain('Ya existe un contacto registrado con este correo (Juan Perez)');

    const sampleParties = [
      { id: 'c1', displayName: 'David Castillo', rolesMask: ['customer'] },
      { id: 'c2', displayName: 'Juan Perez', rolesMask: ['customer'] },
    ];
    expect(filterApSupplierParties(sampleParties)).toEqual([]);
    expect(filterApSupplierParties([...sampleParties, { id: 'v1', displayName: 'Distribuidora Alfa', rolesMask: ['vendor'] }]).map((p) => p.displayName)).toEqual(['Distribuidora Alfa']);

    const apHtml = renderWc('distro-wms', createElement(FinanceApAndReconPanel, {
      rpc: mockRpc, tab: 'ap', accounts: [], journalEntries: [], apBills: [], reconciliations: [],
      parties: sampleParties, finAccounts: [], onFeedback: () => {}, onError: () => {},
    }));
    expect(apHtml).not.toContain('David Castillo');
    expect(apHtml).not.toContain('Juan Perez');
    expect(apHtml).toContain('Sin proveedores (General)');
    expect(apHtml).toContain('+ Crear proveedor');
  });

  it('3 & 4: renders B2B order selector in WMS Picking and + Nueva Tarea de Housekeeping when empty', () => {
    const pickingHtml = renderWc('distro-wms', createElement(WmsPickingWorkbench, {
      rpc: mockRpc, products: [], locations: [], pickings: [], pickingsLoading: false, lines: [], onLinesChange: () => {}, onStatus: () => {},
    }));
    expect(pickingHtml).toContain('Orden B2B vinculada');
    expect(pickingHtml).toContain('Imprimir Picking List / Packing Slip');

    const hkHtml = renderWc('hospitality-pms', createElement(HospitalityHousekeepingPanel, {
      units: [], housekeeping: [], pending: false, onCreateOrUpdate: () => {},
    }));
    expect(hkHtml).toContain('+ Nueva Tarea de Housekeeping');
    expect(hkHtml).toContain('Limpieza');
    expect(hkHtml).toContain('Inspección');
    expect(hkHtml).toContain('Mantenimiento');
  });

  it('5: blocks /claims RMA in clinic-practice and renders 32-tooth FDI Odontogram', () => {
    const claimsClinicHtml = renderWc('clinic-practice', createElement(ClaimsAndServicesView, {
      rpc: mockRpc, vocabulary: makeProfile('clinic-practice').vocabulary,
    }));
    expect(claimsClinicHtml).toContain('data-slot="claims-clinic-redirect"');
    expect(claimsClinicHtml).not.toContain('Serial / IMEI');
    expect(claimsClinicHtml).toContain('/clinical-ehr');

    const odoHtml = renderWc('clinic-practice', createElement(ClinicalOdontogramPanel, {
      activePatientId: 'pat_1',
      items: [{ id: 't1', patient_party_id: 'pat_1', item_kind: 'odontogram_tooth', title: 'FDI 18 · Endodoncia', severity: 'Endodoncia' }],
      pending: false, onSaveTooth: () => {},
    }));
    expect(odoHtml).toContain('Odontograma Adulto FDI (32 piezas)');
    expect(odoHtml).toContain('18');
    expect(odoHtml).toContain('48');
    expect(odoHtml).toContain('Endodoncia');
  });

  it('6 & 7: renders Entry/Exit paired dwell+fee preview card and + Registrar Horas in Projects', () => {
    const preview = calcExitPreview({ id: 'p1', holderName: 'Camión 4', licensePlate: 'IND-100', entryAtSec: 1_700_000_000 }, 1_700_000_000 + 90 * 60, 200, 15);
    expect(preview.dwellFormatted).toBe('01:30');
    expect(preview.parkingFeeMinor).toBe(400);
    const exitHtml = renderWc('industrial-gate', createElement(HeliosExitPreviewCard, { preview, pending: false, onConfirm: () => {}, onCancel: () => {} }));
    expect(exitHtml).toContain('01:30');
    expect(exitHtml).toContain('USD 4.00');
    expect(exitHtml).toContain('Confirmar Salida y Cerrar Pase');

    const projHtml = renderWc('tech-service', createElement(ProjectDetailPanel, {
      rpc: mockRpc, onUpdated: () => {}, onError: () => {},
      project: { id: 'pr1', code: 'PRJ-1', name: 'Mantenimiento', budgetKind: 'hours', budgetValue: 20, hourlyRateMinor: 5000, loggedMinutes: 120, status: 'ACTIVE', tasks: [] },
    }));
    expect(projHtml).toContain('+ Registrar Horas');
  });

  it('8 & 9: renders Condo Amenity Calendar + Garita QR sync badge and Clinic 08:00-19:00 Schedule Grid', () => {
    const calHtml = renderWc('property-condo', createElement(CondoAmenitiesCalendarPanel, { amenities: [], onPickFreeSlot: () => {} }));
    expect(calHtml).toContain('Calendario de Disponibilidad');
    expect(calHtml).toContain('08:00 - 12:00');
    const hubHtml = renderWc('property-condo', createElement(CondoResidentHubView, { rpc: mockRpc, vocabulary: makeProfile('property-condo').vocabulary }));
    expect(hubHtml).toContain('Sincronizado con Garita (/physical)');
    expect(hubHtml).toContain('Validar QR/PIN en Garita');

    const dayGrid = renderWc('clinic-practice', createElement(ClinicMedicalScheduleGrid, { span: 'day', items: [], onComplete: () => {}, onEdit: () => {}, onSelectSlot: () => {} }));
    expect(dayGrid).toContain('08:00');
    expect(dayGrid).toContain('19:00');
    expect(dayGrid).toContain('Agendar');
    const weekGrid = renderWc('clinic-practice', createElement(ClinicMedicalScheduleGrid, { span: 'week', items: [], onComplete: () => {}, onEdit: () => {}, onSelectSlot: () => {} }));
    expect(weekGrid).toContain('data-slot="clinic-schedule-grid"');
  });

  it('10 & 11: hides CLE fields in Jurisprudence and supports full-text e-Discovery OCR search', () => {
    const citHtml = renderWc('legal-psa', createElement(LegalEdiscoveryAndEthicsPanel, {
      rpc: mockRpc, tab: 'ethics', activeMatterId: 'EXP-1', initialEthKind: 'legal_citation', onStatus: () => {}, onError: () => {},
    }));
    expect(citHtml).not.toContain('Horas CLE');
    expect(citHtml).not.toContain('Vencimiento');
    expect(citHtml).toContain('Tribunal / Corte');
    expect(citHtml).toContain('Fecha Sentencia');

    const cleHtml = renderWc('legal-psa', createElement(LegalEdiscoveryAndEthicsPanel, {
      rpc: mockRpc, tab: 'ethics', activeMatterId: 'EXP-1', initialEthKind: 'ethics_license', onStatus: () => {}, onError: () => {},
    }));
    expect(cleHtml).toContain('Horas CLE');
    expect(cleHtml).toContain('Vencimiento');

    const ediscHtml = renderWc('legal-psa', createElement(LegalEdiscoveryAndEthicsPanel, {
      rpc: mockRpc, tab: 'ediscovery', activeMatterId: 'EXP-1', onStatus: () => {}, onError: () => {},
    }));
    expect(ediscHtml).toContain('Extraer texto / OCR');

    const holds = [
      { id: '1', title: 'Acta 1', content: 'Cláusula confidencial de indemnización laboral', meta: { batesNumber: 'B-001', custodian: 'Ana' } },
      { id: '2', title: 'Factura 2', content: 'Pago proveedor logística', meta: { batesNumber: 'B-002', custodian: 'Luis' } },
    ];
    expect(filterEdiscoveryHolds(holds, 'indemnización').map((h) => h.id)).toEqual(['1']);
  });
});
