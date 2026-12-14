import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { getDefaultRegionalCommerceConfig } from '@shac/kernel';
import { describe, expect, it, vi } from 'vitest';
import { MarketProfileProvider, type ActiveMarketProfile } from '../src/lib/marketProfile';
import { createRpcClient } from '../src/lib/rpc';
import { DEFAULT_BRANCHES, DEFAULT_PROFILE } from '../src/nav';
import { ConciergeHandoffsPanel } from '../src/views/ConciergeHandoffsPanel';
import { FinanceView } from '../src/views/FinanceView';
import { FormsBuilderView } from '../src/views/FormsBuilderView';
import { PartiesView } from '../src/views/PartiesView';
import { PartyUpsertForm } from '../src/views/PartyUpsertForm';
import { QuoteInspectorCard } from '../src/views/QuoteInspectorCard';
import { SmartCheckKioskView } from '../src/views/SmartCheckKioskView';

const testProfile: ActiveMarketProfile = {
  ...DEFAULT_PROFILE,
  tenantId: 'ten_adr118',
  editionPreset: 'omni-enterprise',
  activeModules: ['core', 'iam', 'customers', 'catalog', 'pos', 'wms', 'finance', 'portal', 'automation'],
  regionPack: 've',
  currency: {
    baseCurrency: 'USD',
    operatingCurrencies: ['USD', 'EUR'],
    rateSource: 'manual',
    enforceAccountCurrencyMatch: false,
  },
  commerce: getDefaultRegionalCommerceConfig('ve'),
  orgId: 'org_1',
  activeOrgId: 'org_1',
  branches: DEFAULT_BRANCHES,
};

const mockRpc = createRpcClient('https://edge.shac.local', {
  fetchImpl: vi.fn(async () => new Response(JSON.stringify({ ok: true, items: [] }), { status: 200 })),
});

function renderWithQc(qc: QueryClient, node: ReactNode): string {
  return renderToStaticMarkup(
    createElement(
      QueryClientProvider,
      { client: qc },
      createElement(MarketProfileProvider, { profile: testProfile, children: node }),
    ),
  );
}

describe('ADR-118 SPA Hotfix Tests (Forms, Handoffs, Parties Email, SmartCheck, Quotes, Finance)', () => {
  it('1. configures FormsBuilderView query with staleTime: 0 and refetchOnMount: always even when IndexedDB default is 5m', () => {
    const qc = new QueryClient({
      defaultOptions: { queries: { staleTime: 300_000, retry: false } },
    });
    qc.setQueryData(['portal', 'forms'], {
      items: [
        {
          id: 'sub_1',
          recordKind: 'form_submission',
          formSlug: 'qa-e2e-intake',
          schemaJson: '{}',
          answersJson: '{"nombre_completo":"[QA-E2E] Cliente Prueba"}',
          status: 'SUBMITTED',
          createdAt: 1_760_000_100,
        },
      ],
    });
    const html = renderWithQc(qc, createElement(FormsBuilderView, { vocabulary: testProfile.vocabulary, rpc: mockRpc }));
    expect(html).toContain('Respuestas Capturadas');
    expect(html).toContain('/f/qa-e2e-intake');
    expect(html).toContain('[QA-E2E] Cliente Prueba');

    const queryEntry = qc.getQueryCache().find({ queryKey: ['portal', 'forms'] });
    const opts = queryEntry?.options as { staleTime?: number; refetchOnMount?: unknown } | undefined;
    expect(opts?.staleTime).toBe(0);
    expect(opts?.refetchOnMount).toBe('always');
  });

  it('2. renders escalated concierge handoffs in ConciergeHandoffsPanel', () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    qc.setQueryData(['ai', 'staff', 'handoffs'], {
      ok: true,
      items: [
        {
          id: 'qa-e2e-concierge-002',
          orgId: 'org_1',
          channel: 'widget',
          visitorOrUserId: 'qa-e2e-concierge-002',
          status: 'handed_off',
          handoffSummary: '1. Visitante/Cliente: qa-e2e-concierge-002\n2. Solicitud: asesor humano',
          lastMessageAt: 1_760_000_200,
        },
      ],
    });
    const html = renderWithQc(qc, createElement(ConciergeHandoffsPanel, { rpc: mockRpc }));
    expect(html).toContain('1 escaladas');
    expect(html).toContain('qa-e2e-concierge-002');
    expect(html).toContain('Resolver y Proponer FAQ');
  });

  it('3. exposes optional primaryEmail in PartyUpsertForm and displays it in PartiesView', () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const formHtml = renderWithQc(
      qc,
      createElement(PartyUpsertForm, {
        rpc: mockRpc,
        vocabularyPartySingular: 'Cliente',
        initialValues: {
          displayName: '',
          role: 'customer',
          taxIdNumber: '',
          primaryEmail: '',
          creditLimitMajor: '0.00',
          customFields: {},
        },
        isPending: false,
        onSubmitPayload: () => {},
      }),
    );
    expect(formHtml).toContain('Correo electrónico');
    expect(formHtml).toContain('type="email"');

    qc.setQueryData(['customers', 'parties', '', 'all'], {
      total: 1,
      items: [
        {
          id: 'pty_1',
          rolesMask: ['customer'],
          displayName: 'Empresa QA',
          taxIdNumber: 'J-12345678-9',
          primaryEmail: 'qa-e2e-party@example.com',
          creditLimitMinor: 10_000,
          preferredCurrency: 'USD',
          customFields: {},
        },
      ],
    });
    const partiesHtml = renderWithQc(qc, createElement(PartiesView, { vocabulary: testProfile.vocabulary, rpc: mockRpc }));
    expect(partiesHtml).toContain('qa-e2e-party@example.com');
  });

  it('4. renders clickable public /quote/:orderNumber anchor, non-overlapping Finance grid, and SmartCheck shell', () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const quoteHtml = renderWithQc(
      qc,
      createElement(QuoteInspectorCard, {
        rpc: mockRpc,
        locale: 'es',
        quote: {
          id: 'qt_1',
          orderNumber: 'QT-565604',
          partyName: 'Cliente QA',
          currency: 'USD',
          grandTotalMinor: 1000,
          status: 'open',
        },
        branchName: 'Casa Matriz',
        isDualCurrency: true,
        secondaryCurrency: 'EUR',
        rateMicros: 920_000,
        copiedOrder: null,
        onCopyLink: () => {},
        onConverted: () => {},
        onError: () => {},
      }),
    );
    expect(quoteHtml).toContain('href="/quote/QT-565604"');
    expect(quoteHtml).toContain('target="_blank"');

    const finHtml = renderWithQc(qc, createElement(FinanceView, { vocabulary: testProfile.vocabulary, rpc: mockRpc }));
    expect(finHtml).toContain('lg:grid-cols-12');
    expect(finHtml).toContain('lg:col-span-12');
    expect(finHtml).toContain('Registrar en Custodia &amp; Escrow');

    const kioskHtml = renderWithQc(qc, createElement(SmartCheckKioskView, { vocabulary: testProfile.vocabulary, rpc: mockRpc }));
    expect(kioskHtml).toContain('data-slot="smartcheck-kiosk-view"');
    expect(kioskHtml).toContain('Salir Kiosco (PIN)');
  });
});
