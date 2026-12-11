import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { getDefaultRegionalCommerceConfig } from '@shac/kernel';
import { describe, expect, it, vi } from 'vitest';
import {
  BatchImportPreviewTable,
  extractBatchPreviewRows,
} from '../src/components/ai/BatchImportPreviewTable';
import {
  buildProposalDiffRows,
  ProposalActionCard,
  submitProposalDecision,
  type StaffProposalItem,
} from '../src/components/ai/ProposalActionCard';
import { MarketProfileProvider, type ActiveMarketProfile } from '../src/lib/marketProfile';
import { createRpcClient } from '../src/lib/rpc';
import { DEFAULT_BRANCHES, DEFAULT_PROFILE } from '../src/nav';
import {
  AiAssistantDrawer,
  sanitizeDrawerNavigationPath,
  submitStaffChatTurn,
  type StaffQuotaStatus,
} from '../src/views/AiAssistantDrawer';

const veProfile: ActiveMarketProfile = {
  ...DEFAULT_PROFILE,
  tenantId: 'ten_ai_test',
  regionPack: 've',
  currency: { baseCurrency: 'USD', operatingCurrencies: ['USD', 'VES'], rateSource: 'bcv', enforceAccountCurrencyMatch: true },
  commerce: getDefaultRegionalCommerceConfig('ve'),
  orgId: 'org_1',
  activeOrgId: 'org_1',
  branches: DEFAULT_BRANCHES,
};

const usProfile: ActiveMarketProfile = {
  ...veProfile,
  tenantId: 'ten_ai_us',
  regionPack: 'us',
  commerce: getDefaultRegionalCommerceConfig('us'),
};

function renderWithProviders(profile: ActiveMarketProfile, element: ReactNode): string {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return renderToStaticMarkup(
    createElement(QueryClientProvider, {
      client: qc,
      children: createElement(MarketProfileProvider, { profile, children: element }),
    }),
  );
}

const dummyRpc = createRpcClient('https://edge.shac.local', {
  fetchImpl: vi.fn(async () => new Response(JSON.stringify({ ok: true }), { status: 200 })),
});

const yellowProposal: StaffProposalItem = {
  proposalId: 'prop_yellow_1',
  targetCommandId: 'customers.parties.upsert',
  targetRecordId: 'pty_1',
  riskLevel: 'YELLOW',
  requiresDiffPreview: true,
  disposition: 'PENDING',
  proposedDiff: { name: 'Acme', taxRateBps: 1600 },
};

const redDiffProposal: StaffProposalItem = {
  proposalId: 'prop_red_1',
  targetCommandId: 'catalog.products.upsert',
  targetRecordId: 'prod_1',
  riskLevel: 'RED',
  requiresDiffPreview: true,
  disposition: 'PENDING',
  proposedDiff: { before: { priceMinor: 1000 }, after: { priceMinor: 1500 } },
};

const batchProposal: StaffProposalItem = {
  proposalId: 'prop_batch_1',
  targetCommandId: 'catalog.products.upsert',
  targetRecordId: null,
  riskLevel: 'RED',
  requiresDiffPreview: true,
  disposition: 'PENDING',
  proposedDiff: {
    items: [
      { sku: 'SKU-01', name: 'Monitor 24"', basePriceMinor: 14500, quantity: 3, primaryCurrency: 'USD' },
      { sku: 'SKU-02', name: 'Teclado Mecánico', basePriceMinor: 3850, quantity: 5, primaryCurrency: 'USD' },
    ],
  },
};

describe('T-AI-07: AiAssistantDrawer, ProposalActionCard & BatchImportPreviewTable', () => {
  it('buildProposalDiffRows formats Before/After and flat minor/bps payloads without floats', () => {
    const beforeAfter = buildProposalDiffRows({ before: { priceMinor: 1000 }, after: { priceMinor: 1500 } });
    expect(beforeAfter).toEqual([
      { key: 'priceMinor', label: 'Price', before: 'USD 10.00', after: 'USD 15.00' },
    ]);

    const flat = buildProposalDiffRows({ name: 'Acme', taxRateBps: 1600 });
    expect(flat).toEqual([
      { key: 'name', label: 'Name', before: null, after: 'Acme' },
      { key: 'taxRateBps', label: 'Tax Rate', before: null, after: '16%' },
    ]);
  });

  it('ProposalActionCard renders YELLOW 1-click, RED disabled gate, and EXECUTED/FAILED badges', () => {
    const yellowHtml = renderToStaticMarkup(createElement(ProposalActionCard, { proposal: yellowProposal, locale: 'es' }));
    expect(yellowHtml).toContain('Confirmar');
    expect(yellowHtml).toContain('Rechazar');
    expect(yellowHtml).not.toContain('type="checkbox"');

    const redHtml = renderToStaticMarkup(createElement(ProposalActionCard, { proposal: redDiffProposal, locale: 'es' }));
    expect(redHtml).toContain('USD 10.00');
    expect(redHtml).toContain('USD 15.00');
    expect(redHtml).toContain('type="checkbox"');
    expect(redHtml).toMatch(/disabled=""[^>]*>.*Confirmar ejecución/);

    const redEnHtml = renderToStaticMarkup(createElement(ProposalActionCard, { proposal: redDiffProposal, locale: 'en' }));
    expect(redEnHtml).toContain('Confirm execution');
    expect(redEnHtml).toContain('High Risk (RED)');

    const execHtml = renderToStaticMarkup(createElement(ProposalActionCard, {
      proposal: redDiffProposal,
      outcome: { id: 'prop_red_1', disposition: 'APPROVED', executionStatus: 'EXECUTED' },
    }));
    expect(execHtml).toContain('EXECUTED');

    const failHtml = renderToStaticMarkup(createElement(ProposalActionCard, {
      proposal: redDiffProposal,
      outcome: { id: 'prop_red_1', disposition: 'FAILED', executionStatus: 'FAILED', executionError: 'SKU duplicate' },
    }));
    expect(failHtml).toContain('FAILED');
    expect(failHtml).toContain('SKU duplicate');
  });

  it('BatchImportPreviewTable extracts rows and renders SKU, Nombre, integer prices, RED gate & batchSummary', () => {
    const rows = extractBatchPreviewRows(batchProposal.proposedDiff);
    expect(rows).toEqual([
      { sku: 'SKU-01', name: 'Monitor 24"', basePriceMinor: 14500, quantity: 3, primaryCurrency: 'USD' },
      { sku: 'SKU-02', name: 'Teclado Mecánico', basePriceMinor: 3850, quantity: 5, primaryCurrency: 'USD' },
    ]);

    const pendingHtml = renderToStaticMarkup(createElement(BatchImportPreviewTable, { proposal: batchProposal, locale: 'es' }));
    expect(pendingHtml).toContain('SKU');
    expect(pendingHtml).toContain('Nombre');
    expect(pendingHtml).toContain('SKU-01');
    expect(pendingHtml).toContain('USD 145.00');
    expect(pendingHtml).toContain('USD 38.50');
    expect(pendingHtml).toContain('type="checkbox"');
    expect(pendingHtml).toContain('Confirmar lote');
    expect(pendingHtml).toContain('Rechazar');

    const okSummaryHtml = renderToStaticMarkup(createElement(BatchImportPreviewTable, {
      proposal: batchProposal,
      outcome: { id: 'prop_batch_1', disposition: 'APPROVED', executionStatus: 'EXECUTED', batchSummary: { total: 3, succeeded: 3, failed: 0, errors: [] } },
    }));
    expect(okSummaryHtml).toContain('3/3');

    const partialHtml = renderToStaticMarkup(createElement(BatchImportPreviewTable, {
      proposal: batchProposal,
      outcome: { id: 'prop_batch_1', disposition: 'APPROVED', executionStatus: 'PARTIAL', batchSummary: { total: 3, succeeded: 2, failed: 1, errors: ['#2: Bad SKU'] } },
    }));
    expect(partialHtml).toContain('PARTIAL');
    expect(partialHtml).toContain('2/3');
    expect(partialHtml).toContain('#2: Bad SKU');

    const yellowBatchHtml = renderToStaticMarkup(createElement(BatchImportPreviewTable, {
      proposal: { ...batchProposal, riskLevel: 'YELLOW' },
      locale: 'en',
    }));
    expect(yellowBatchHtml).not.toContain('type="checkbox"');
    expect(yellowBatchHtml).toContain('Confirm batch');
  });

  it('sanitizeDrawerNavigationPath accepts safe SPA routes and rejects unsafe targets', () => {
    expect(sanitizeDrawerNavigationPath('/pos')).toBe('/pos');
    expect(sanitizeDrawerNavigationPath('/catalog')).toBe('/catalog');
    expect(sanitizeDrawerNavigationPath('/forms?tab=active')).toBe('/forms?tab=active');
    expect(sanitizeDrawerNavigationPath('https://evil.com')).toBeNull();
    expect(sanitizeDrawerNavigationPath('//evil.com')).toBeNull();
    expect(sanitizeDrawerNavigationPath('javascript:alert(1)')).toBeNull();
    expect(sanitizeDrawerNavigationPath('/pos/../admin')).toBeNull();
    expect(sanitizeDrawerNavigationPath('/pos%2e%2e/admin')).toBeNull();
  });

  it('AiAssistantDrawer renders route/org pill, bilingual labels, quota banners, inline cards, and safe ui.navigate', () => {
    const quota80: StaffQuotaStatus = {
      turnsUsed: 240, turnsLimit: 300, usagePct: 80, warning80Pct: true,
      fallbackDeterministic: false, bypassedManagedQuota: false, providerMode: 'managed', exhausted: false,
    };
    const quota100: StaffQuotaStatus = {
      ...quota80, turnsUsed: 300, usagePct: 100, fallbackDeterministic: true, exhausted: true,
    };

    const esHtml = renderWithProviders(veProfile, createElement(AiAssistantDrawer, {
      open: true,
      onClose: () => {},
      rpc: dummyRpc,
      pathname: '/pos',
      activeOrgId: 'org_1',
      initialQuota: quota80,
      initialMessages: [
        { id: 'm1', role: 'assistant', text: 'Propuestas listas.', proposals: [yellowProposal, batchProposal], navigationPath: '/catalog' },
      ],
    }));
    expect(esHtml).toContain('/pos · org_1');
    expect(esHtml).toContain('80%');
    expect(esHtml).toContain('Confirmar');
    expect(esHtml).toContain('Confirmar lote');
    expect(esHtml).toContain('/catalog');

    const enHtml = renderWithProviders(usProfile, createElement(AiAssistantDrawer, {
      open: true,
      onClose: () => {},
      rpc: dummyRpc,
      pathname: '/pos',
      activeOrgId: 'org_1',
      initialQuota: quota100,
      initialMessages: [{ id: 'm2', role: 'assistant', text: 'Unsafe nav check', navigationPath: 'https://evil.com' }],
    }));
    expect(enHtml).toContain('AI Assistant');
    expect(enHtml).toContain('100%');
    expect(enHtml).toContain('Deterministic');
    expect(enHtml).not.toContain('https://evil.com');
    expect(enHtml).not.toContain('Go to');

    const closedHtml = renderWithProviders(veProfile, createElement(AiAssistantDrawer, { open: false, onClose: () => {}, rpc: dummyRpc }));
    expect(closedHtml).toBe('');
  });

  it('submitStaffChatTurn and submitProposalDecision post expected RPC payloads and propagate readApiError', async () => {
    const requests: Array<{ url: string; body: unknown }> = [];
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      requests.push({ url, body: init?.body ? JSON.parse(String(init.body)) : null });
      if (url.endsWith('/api/ai/staff/chat')) {
        return new Response(JSON.stringify({
          ok: true, conversationId: 'conv_1', reply: 'Listo', engine: 'workers-ai',
          proposals: [], navigationAction: { path: '/catalog' },
          quota: { turnsUsed: 1, turnsLimit: 300, usagePct: 0, warning80Pct: false, fallbackDeterministic: false, bypassedManagedQuota: false, providerMode: 'managed', exhausted: false },
        }), { status: 200 });
      }
      return new Response(JSON.stringify({ id: 'prop_1', disposition: 'APPROVED', executionStatus: 'EXECUTED' }), { status: 200 });
    });

    const rpc = createRpcClient('https://edge.shac.local', { fetchImpl });
    const chatRes = await submitStaffChatTurn(rpc, {
      prompt: 'Ir a catálogo', conversationId: 'conv_1',
      routeContext: { pathname: '/pos', activeOrgId: 'org_1', editionPreset: 'omni-enterprise' },
    });
    expect(chatRes.navigationAction).toEqual({ path: '/catalog' });
    expect(requests[0]?.url).toBe('https://edge.shac.local/api/ai/staff/chat');
    expect(requests[0]?.body).toEqual({
      prompt: 'Ir a catálogo', conversationId: 'conv_1',
      routeContext: { pathname: '/pos', activeOrgId: 'org_1', editionPreset: 'omni-enterprise' },
    });

    const decideRes = await submitProposalDecision(rpc, { proposalId: 'prop_1', decision: 'APPROVED', humanConfirmed: true });
    expect(decideRes.executionStatus).toBe('EXECUTED');
    expect(requests[1]?.url).toBe('https://edge.shac.local/api/automation/proposals/decide');
    const decideBody = requests[1]?.body as Record<string, unknown>;
    expect(typeof decideBody.clientMutationId).toBe('string');
    expect(String(decideBody.clientMutationId).length).toBeGreaterThan(10);
    expect(decideBody.proposalId).toBe('prop_1');
    expect(decideBody.decision).toBe('APPROVED');
    expect(decideBody.humanConfirmed).toBe(true);

    for (const [status, code] of [[403, 'HUMAN_APPROVAL_REQUIRED'], [422, 'VALIDATION_ERROR'], [429, 'RATE_LIMITED']] as const) {
      const errRpc = createRpcClient('https://edge.shac.local', {
        fetchImpl: vi.fn(async () => new Response(JSON.stringify({ error: { code, message: `Err ${status}` } }), { status })),
      });
      await expect(submitProposalDecision(errRpc, { proposalId: 'prop_1', decision: 'APPROVED', humanConfirmed: true }))
        .rejects.toMatchObject({ status, code, message: `Err ${status}` });
    }
  });
});
