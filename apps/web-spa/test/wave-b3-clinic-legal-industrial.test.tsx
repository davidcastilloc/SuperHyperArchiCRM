import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { getDefaultRegionalCommerceConfig, type EditionPresetId } from '@shac/kernel';
import { describe, expect, it, vi } from 'vitest';
import { LocaleContext, MarketProfileProvider, type ActiveMarketProfile } from '../src/lib/marketProfile';
import { createRpcClient } from '../src/lib/rpc';
import { AutomationView } from '../src/views/AutomationView';
import { ClinicalAiScribeModal } from '../src/views/ClinicalAiScribeModal';
import { ClinicalEhrView } from '../src/views/ClinicalEhrView';
import { ClinicalLabsRcmPanel } from '../src/views/ClinicalLabsRcmPanel';
import { CustomerTasksView } from '../src/views/CustomerTasksView';
import { FinanceView } from '../src/views/FinanceView';
import { HeliosLprAndLockersPanel } from '../src/views/HeliosLprAndLockersPanel';
import { HeliosSecurityView } from '../src/views/HeliosSecurityView';
import { LegalEdiscoveryAndEthicsPanel } from '../src/views/LegalEdiscoveryAndEthicsPanel';
import { LegalPracticeView } from '../src/views/LegalPracticeView';
import { PartyUpsertForm } from '../src/views/PartyUpsertForm';
import { StaffHubView } from '../src/views/StaffHubView';

function makeProfile(preset: EditionPresetId): ActiveMarketProfile {
  return {
    tenantId: 'ten_b3',
    editionPreset: preset,
    activeModules: ['core', 'iam', 'customers', 'cases', 'physical', 'finance', 'automation'],
    vocabulary: {
      partySingular: preset === 'clinic-practice' ? 'Paciente' : preset === 'legal-psa' ? 'Cliente Legal' : 'Chofer',
      partyPlural: preset === 'clinic-practice' ? 'Pacientes' : 'Clientes',
      orderSingular: 'Orden', branchSingular: 'Sede', spaceSingular: 'Zona', caseSingular: 'Expediente',
    },
    regionPack: 'global',
    currency: { baseCurrency: 'USD', operatingCurrencies: ['USD', 'EUR'], rateSource: 'manual', enforceAccountCurrencyMatch: false },
    commerce: getDefaultRegionalCommerceConfig('us'),
  };
}

const mockRpc = createRpcClient('https://edge.shac.local', {
  fetchImpl: vi.fn(async () => new Response(JSON.stringify({ items: [], encounters: [], notes: [], prescriptions: [], labs: [], rcmClaims: [], matters: [], dockets: [], timeEntries: [], trustLedgers: [], devices: [], passes: [], lprEvents: [], lockers: [], clips: [], tamperAlerts: [], condoPasses: [], condoPackages: [] }), { status: 200 })),
});

function renderB3(preset: EditionPresetId, node: ReactNode) {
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

describe('Wave B3: Clinic (#6), Legal PSA (#7) & Industrial Gate (#8)', () => {
  it('B6 Clinic leaves vital signs & RCM empty (no hardcoded 120/80/99213), adds BMI/Voice/PDF & Medical Agenda', () => {
    const scribeHtml = renderB3('clinic-practice', createElement(ClinicalAiScribeModal, {
      open: true, onClose: () => {}, rpc: mockRpc, patients: [{ id: 'p1', displayName: 'Ana' }], selectedPatientId: 'p1', onCreated: () => {},
    }));
    expect(scribeHtml).not.toContain('value="120"');
    expect(scribeHtml).not.toContain('value="98"');
    expect(scribeHtml).toContain('IMC Calculado');
    expect(scribeHtml).toContain('Dictar por Voz');

    const ehrHtml = renderB3('clinic-practice', createElement(ClinicalEhrView, {
      rpc: mockRpc, vocabulary: makeProfile('clinic-practice').vocabulary,
    }));
    expect(ehrHtml).toContain('Nueva Consulta + AI Scribe');
    expect(ehrHtml).toContain('Historia Basal');

    const rcmHtml = renderB3('clinic-practice', createElement(ClinicalLabsRcmPanel, {
      rpc: mockRpc, mode: 'rcm', activePatientId: 'p1', labs: [], rcmClaims: [], onStatus: () => {}, onError: () => {},
    }));
    expect(rcmHtml).not.toContain('value="99213"');
    expect(rcmHtml).toContain('Aseguradora');
    expect(rcmHtml).toContain('Copago');

    const tasksHtml = renderB3('clinic-practice', createElement(CustomerTasksView, {
      rpc: mockRpc, vocabulary: makeProfile('clinic-practice').vocabulary,
    }));
    expect(tasksHtml).toContain('Nueva Cita Médica');

    const finHtml = renderB3('clinic-practice', createElement(FinanceView, {
      rpc: mockRpc, vocabulary: makeProfile('clinic-practice').vocabulary,
    }));
    expect(finHtml).toContain('Copagos &amp; Superbill');

    const patHtml = renderB3('clinic-practice', createElement(PartyUpsertForm, {
      rpc: mockRpc, vocabularyPartySingular: 'Paciente', isPending: false, onSubmitPayload: () => {},
      initialValues: { displayName: '', role: 'patient', taxIdNumber: '', primaryEmail: '', creditLimitMajor: '0.00', customFields: {} },
    }));
    expect(patHtml).toContain('Alergias');
  });

  it('B7 Legal strips regional VEN hardcodes when global, adds UTBMS, Opposing Party, IOLTA Billing & CLE labels', () => {
    const legalHtml = renderB3('legal-psa', createElement(LegalPracticeView, {
      rpc: mockRpc, vocabulary: makeProfile('legal-psa').vocabulary,
    }));
    expect(legalHtml).toContain('data-slot="legal-practice-view"');
    expect(legalHtml).toContain('Contraparte (Conflictos)');
    expect(legalHtml).toContain('Trust IOLTA');

    const ethicsHtml = renderB3('legal-psa', createElement(LegalEdiscoveryAndEthicsPanel, {
      rpc: mockRpc, tab: 'ethics', activeMatterId: 'EXP-1', onStatus: () => {}, onError: () => {},
    }));
    expect(ethicsHtml).not.toContain('Inpreabogado');
    expect(ethicsHtml).not.toContain('value="24"');
    expect(ethicsHtml).toContain('Licencias / CLE');
    expect(ethicsHtml).toContain('Jurisprudencia');

    const finHtml = renderB3('legal-psa', createElement(FinanceView, {
      rpc: mockRpc, vocabulary: makeProfile('legal-psa').vocabulary,
    }));
    expect(finHtml).toContain('Minutas AR / LEDES');

    const staffHtml = renderB3('legal-psa', createElement(StaffHubView, {
      rpc: mockRpc, vocabulary: makeProfile('legal-psa').vocabulary,
    }));
    expect(staffHtml).toContain('Expedientes Legales');
  });

  it('B8 Industrial Gate preserves FROZEN v1 Lockdown & min-h-11 while adding Entry/Exit, Cargo, LPR Lists & Triggers', () => {
    const heliosHtml = renderB3('industrial-gate', createElement(HeliosSecurityView, {
      rpc: mockRpc, vocabulary: makeProfile('industrial-gate').vocabulary,
    }));
    expect(heliosHtml).toContain('Lockdown Perimetral');
    expect(heliosHtml).toContain('min-h-11');
    expect(heliosHtml).toContain('Precinto Contenedor');
    expect(heliosHtml).toContain('Entrada');

    const lprHtml = renderB3('industrial-gate', createElement(HeliosLprAndLockersPanel, {
      rpc: mockRpc, mode: 'lpr', lprScanPlate: '', onChangeLprScanPlate: () => {}, onScanLpr: () => {},
      lprPending: false, lprEvents: [], lprGates: [], lockers: [], lockerReservations: [], condoPackages: [], tamperAlerts: [], onStatus: () => {}, onError: () => {},
    }));
    expect(lprHtml).toContain('Lista Blanca');
    expect(lprHtml).toContain('Lista Negra');

    const drvHtml = renderB3('industrial-gate', createElement(PartyUpsertForm, {
      rpc: mockRpc, vocabularyPartySingular: 'Chofer', isPending: false, onSubmitPayload: () => {},
      initialValues: { displayName: '', role: 'carrier', taxIdNumber: '', primaryEmail: '', creditLimitMajor: '0.00', customFields: {} },
    }));
    expect(drvHtml).toContain('Licencia de Conducir');

    const autoHtml = renderB3('industrial-gate', createElement(AutomationView, {
      rpc: mockRpc, vocabulary: makeProfile('industrial-gate').vocabulary,
    }));
    expect(autoHtml).toContain('on_lpr_denied');
    expect(autoHtml).toContain('on_tamper');
    expect(autoHtml).toContain('on_pass_expired');
  });
});
