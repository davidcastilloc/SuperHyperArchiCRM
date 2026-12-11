import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { getDefaultRegionalCommerceConfig } from '@shac/kernel';
import { describe, expect, it, vi } from 'vitest';
import {
  KnowledgeBaseUploader,
  MAX_KB_UPLOAD_BYTES,
  searchKbPreview,
  submitKbUpload,
  validateKbUploadInput,
  type KbDocItem,
  type KbSearchHitItem,
} from '../src/components/ai/KnowledgeBaseUploader';
import {
  buildEmbedWidgetSnippets,
  WhiteLabelWidgetCard,
  type WhiteLabelConfigState,
} from '../src/components/ai/WhiteLabelWidgetCard';
import { MarketProfileProvider, type ActiveMarketProfile } from '../src/lib/marketProfile';
import { createRpcClient } from '../src/lib/rpc';
import { DEFAULT_BRANCHES, DEFAULT_PROFILE } from '../src/nav';
import {
  AiAgentSettingsView,
  resolveQuotaTone,
  submitAgentProfileSave,
  syncDraftOnVersionChange,
  type AiProfilesResponse,
} from '../src/views/AiAgentSettingsView';

const testProfile: ActiveMarketProfile = {
  ...DEFAULT_PROFILE,
  tenantId: 'ten_ai_1',
  regionPack: 've',
  currency: {
    baseCurrency: 'USD',
    operatingCurrencies: ['USD', 'VES'],
    rateSource: 'bcv',
    enforceAccountCurrencyMatch: true,
  },
  commerce: getDefaultRegionalCommerceConfig('ve'),
  orgId: 'org_1',
  activeOrgId: 'org_1',
  branches: DEFAULT_BRANCHES,
};

function renderWithProviders(element: ReactNode): string {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return renderToStaticMarkup(
    createElement(QueryClientProvider, {
      client: qc,
      children: createElement(MarketProfileProvider, { profile: testProfile, children: element }),
    }),
  );
}

const dummyRpc = createRpcClient('https://edge.shac.local', {
  fetchImpl: vi.fn(async () => new Response(JSON.stringify({ ok: true, items: [] }), { status: 200 })),
});

const sampleDocs: KbDocItem[] = [
  {
    id: 'doc_1', tenantId: 'ten_ai_1', orgId: 'org_1', category: 'policies', title: 'Política de Devoluciones',
    contentText: 'Se aceptan devoluciones dentro de 15 días con factura.', keywords: ['devoluciones', 'garantía'],
    isPublic: true, priority: 10, isActive: true, version: 2,
  },
];

const sampleHits: KbSearchHitItem[] = [
  {
    id: 'doc_1', orgId: 'org_1', category: 'policies', title: 'Política de Devoluciones',
    contentText: 'Se aceptan devoluciones dentro de 15 días con factura.', isPublic: true,
    priority: 10, rrfScore: 0.032, lexicalRank: 1, vectorRank: 1,
  },
];

const sampleProfilesData: AiProfilesResponse = {
  ok: true,
  periodYm: '2026-12',
  planTier: 'pro',
  allowByok: true,
  items: [
    {
      id: 'prof_staff', tenantId: 'ten_ai_1', orgId: 'org_1', agentKind: 'staff_copilot',
      displayName: 'Clippy Operativo', personaPrompt: 'Asiste al equipo de piso y POS.',
      tone: 'professional', providerMode: 'byok', providerId: 'openai', modelId: 'gpt-4o-mini',
      hasApiKey: true, maskedApiKey: 'sk-...9876', allowedOrigins: [], isEnabled: true,
      config: {}, version: 3, createdAt: 1700000000, updatedAt: 1700000100,
    },
    {
      id: 'prof_cust', tenantId: 'ten_ai_1', orgId: 'org_1', agentKind: 'customer_concierge',
      displayName: 'Customer Concierge', personaPrompt: 'Atiende consultas públicas.',
      tone: 'friendly', providerMode: 'managed', providerId: 'workers-ai', modelId: '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
      hasApiKey: true, maskedApiKey: 'configured:****', allowedOrigins: ['https://shop.acme.com'], isEnabled: true,
      config: { welcomeMessage: '¡Hola! ¿En qué te ayudamos?', brandColor: '#2563eb', brandLogoUrl: '', requirePreChatForm: true, exposeExactStock: false },
      version: 2, createdAt: 1700000000, updatedAt: 1700000100,
    },
  ],
  quotas: {
    staff_copilot: {
      periodYm: '2026-12', turnsUsed: 4000, turnsLimit: 5000, usagePct: 80,
      warning80Pct: true, exhausted: false, allowByok: true, bypassedManagedQuota: false,
    },
    customer_concierge: {
      periodYm: '2026-12', turnsUsed: 5000, turnsLimit: 5000, usagePct: 100,
      warning80Pct: true, exhausted: true, allowByok: true, bypassedManagedQuota: false,
    },
  },
};

describe('T-AI-12a: Dual AI & White-Label Settings Console', () => {
  it('enforces MAX_KB_UPLOAD_BYTES = 10 MiB client guard and posts KB upload/search payloads', async () => {
    expect(MAX_KB_UPLOAD_BYTES).toBe(10 * 1024 * 1024);
    expect(validateKbUploadInput({
      title: 'Catálogo Pesado',
      file: { name: 'heavy.pdf', size: MAX_KB_UPLOAD_BYTES + 1, type: 'application/pdf' },
    })).toMatchObject({ valid: false });
    expect(validateKbUploadInput({
      title: 'Binario Inválido',
      file: { name: 'malware.exe', size: 1024, type: 'application/octet-stream' },
    })).toMatchObject({ valid: false });
    expect(validateKbUploadInput({
      title: 'Manual Operativo',
      file: { name: 'manual.md', size: 4096, type: 'text/markdown' },
    })).toMatchObject({ valid: true, mimeType: 'text/markdown', byteLength: 4096 });
    expect(validateKbUploadInput({
      title: 'Política PDF',
      file: { name: 'policy.pdf', size: MAX_KB_UPLOAD_BYTES, type: 'application/pdf' },
    })).toMatchObject({ valid: true, mimeType: 'application/pdf', byteLength: MAX_KB_UPLOAD_BYTES });

    const calls: Array<{ url: string; body: Record<string, unknown> }> = [];
    const rpc = createRpcClient('https://edge.shac.local', {
      fetchImpl: vi.fn(async (input, init) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        calls.push({ url, body: init?.body ? JSON.parse(String(init.body)) as Record<string, unknown> : {} });
        if (url.endsWith('/api/ai/kb/search')) {
          return new Response(JSON.stringify({ ok: true, mode: 'hybrid-rrf', results: sampleHits, contextTokensEstimate: 120 }), { status: 200 });
        }
        return new Response(JSON.stringify({ ok: true, docId: 'doc_2', orgId: 'org_1', prefix: 'kb/ten_ai_1/org_1/doc_2', version: 1, byteLength: 25, indexedInAiSearch: true }), { status: 201 });
      }),
    });

    const uploaded = await submitKbUpload(rpc, {
      title: 'Guía', category: 'faq', mimeType: 'text/markdown', contentText: '# Guía rápida', keywords: ['faq'], isPublic: true, orgId: 'org_1',
    });
    expect(uploaded.prefix).toBe('kb/ten_ai_1/org_1/doc_2');
    expect(calls[0]?.url).toBe('https://edge.shac.local/api/ai/kb/docs');

    const searched = await searchKbPreview(rpc, { query: 'devoluciones', audience: 'public', orgId: 'org_1' });
    expect(searched.mode).toBe('hybrid-rrf');
    expect(calls[1]?.url).toBe('https://edge.shac.local/api/ai/kb/search');
    expect(calls[1]?.body).toEqual({ query: 'devoluciones', audience: 'public', orgId: 'org_1' });
  });

  it('builds XSS-escaped <script> and <iframe> embed snippets and renders WhiteLabelWidgetCard SSR', () => {
    const clean = buildEmbedWidgetSnippets({
      baseUrl: 'https://crm.acme.com/', tenantId: 'ten_ai_1', orgId: 'org_1', brandColor: '#2563eb', displayName: 'Soporte Acme',
    });
    expect(clean.scriptSnippet).toContain('<script src="https://crm.acme.com/shac-widget.js"');
    expect(clean.scriptSnippet).toContain('data-tenant-id="ten_ai_1"');
    expect(clean.scriptSnippet).toContain('data-org-id="org_1"');
    expect(clean.scriptSnippet).toContain('data-brand-color="#2563eb"');
    expect(clean.iframeSnippet).toContain('<iframe src="https://crm.acme.com/chat?embed=1&tenantId=ten_ai_1&orgId=org_1"');

    const xss = buildEmbedWidgetSnippets({
      baseUrl: 'javascript:alert(1)',
      tenantId: 'ten_1" onload="alert(1)',
      orgId: 'org_1<script>',
      brandColor: 'red"><script>alert(1)</script>',
      displayName: 'Acme "X" <script>alert(1)</script>',
    });
    expect(xss.safeBrandColor).toBe('#0f172a');
    expect(xss.scriptSnippet).not.toContain('javascript:alert(1)');
    expect(xss.scriptSnippet).not.toContain('<script>alert(1)</script>');
    expect(xss.scriptSnippet).toContain('&quot;X&quot; &lt;script&gt;alert(1)&lt;/script&gt;');
    expect(xss.iframeSnippet).not.toContain('<script>alert(1)</script>');

    const wlValue: WhiteLabelConfigState = {
      brandColor: '#2563eb', welcomeMessage: '¡Hola! Bienvenido.', brandLogoUrl: '',
      requirePreChatForm: true, exposeExactStock: false, allowedOriginsText: 'https://shop.acme.com',
    };
    const cardHtml = renderWithProviders(createElement(WhiteLabelWidgetCard, {
      tenantId: 'ten_ai_1', orgId: 'org_1', displayName: 'Customer Concierge',
      baseUrl: 'https://crm.acme.com', value: wlValue, onChange: () => {},
    }));
    expect(cardHtml).toContain('type="color"');
    expect(cardHtml).toContain('¡Hola! Bienvenido.');
    expect(cardHtml).toContain('https://shop.acme.com');
    expect(cardHtml).toContain('requirePreChatForm');
    expect(cardHtml).toContain('exposeExactStock');
    expect(cardHtml).toContain('shac-widget.js');
    expect(cardHtml).toContain('embed=1&amp;tenantId=ten_ai_1');
  });

  it('resolves quota tones and submits profile save omitting blank rawApiKey', async () => {
    expect(resolveQuotaTone(45, false, false)).toBe('emerald');
    expect(resolveQuotaTone(80, false, false)).toBe('amber');
    expect(resolveQuotaTone(100, true, false)).toBe('destructive');
    expect(resolveQuotaTone(100, false, true)).toBe('emerald');

    const bodies: Array<Record<string, unknown>> = [];
    const rpc = createRpcClient('https://edge.shac.local', {
      fetchImpl: vi.fn(async (_url, init) => {
        bodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
        return new Response(JSON.stringify({ ok: true, profile: sampleProfilesData.items[0] }), { status: 200 });
      }),
    });

    const baseSave = {
      agentKind: 'staff_copilot' as const, orgId: 'org_1', displayName: 'Clippy Operativo',
      personaPrompt: 'Prompt', tone: 'professional', providerMode: 'byok' as const,
      providerId: 'openai' as const, modelId: 'gpt-4o-mini', allowedOrigins: [] as string[], isEnabled: true, config: {},
    };
    await submitAgentProfileSave(rpc, { ...baseSave, rawApiKey: '   ' });
    expect('rawApiKey' in bodies[0]!).toBe(false);

    await submitAgentProfileSave(rpc, { ...baseSave, rawApiKey: 'sk-live-secret-9876' });
    expect(bodies[1]?.rawApiKey).toBe('sk-live-secret-9876');

    await submitAgentProfileSave(rpc, { ...baseSave, rawApiKey: 'sk-should-omit', clearApiKey: true });
    expect('rawApiKey' in bodies[2]!).toBe(false);
    expect(bodies[2]).toMatchObject({ providerMode: 'managed', providerId: 'workers-ai', modelId: '@cf/meta/llama-3.3-70b-instruct-fp8-fast', clearApiKey: true });

    await submitAgentProfileSave(rpc, { ...baseSave, agentKind: 'customer_concierge', displayName: 'Customer Concierge', providerId: 'anthropic', modelId: 'claude-3-5-sonnet-latest', clearApiKey: true });
    expect(bodies[3]).toMatchObject({ providerMode: 'managed', providerId: 'workers-ai', modelId: '@cf/meta/llama-3.3-70b-instruct-fp8-fast', clearApiKey: true });

    const errRpc = createRpcClient('https://edge.shac.local', {
      fetchImpl: vi.fn(async () => new Response(JSON.stringify({
        error: { code: 'BYOK_NOT_ALLOWED', message: 'BYOK is not enabled in active AI plan tier' },
      }), { status: 403 })),
    });
    await expect(submitAgentProfileSave(errRpc, {
      agentKind: 'staff_copilot', displayName: 'Clippy', personaPrompt: '', tone: 'professional',
      providerMode: 'byok', providerId: 'openai', modelId: 'gpt-4o-mini', rawApiKey: 'sk-1',
      allowedOrigins: [], isEnabled: true, config: {},
    })).rejects.toMatchObject({ status: 403, code: 'BYOK_NOT_ALLOWED' });
  });

  it('renders AiAgentSettingsView SSR with dual agents, 80%/100% progressbars, masked BYOK, KB & Widget', () => {
    const kbHtml = renderWithProviders(createElement(KnowledgeBaseUploader, {
      rpc: dummyRpc, tenantId: 'ten_ai_1', orgId: 'org_1', initialDocs: sampleDocs,
      initialSearch: { mode: 'hybrid-rrf', results: sampleHits },
    }));
    expect(kbHtml).toContain('accept=".txt,.md,.markdown,.pdf"');
    expect(kbHtml).toContain('kb/ten_ai_1/org_1/doc_1');
    expect(kbHtml).toContain('Política de Devoluciones');
    expect(kbHtml).toContain('hybrid-rrf');

    const branchScopedData: AiProfilesResponse = {
      ...sampleProfilesData,
      items: [
        { ...sampleProfilesData.items[0]!, id: 'prof_other', orgId: 'org_other', displayName: 'Wrong Branch Copilot', maskedApiKey: 'sk-...0000' },
        ...sampleProfilesData.items,
      ],
    };
    const viewHtml = renderWithProviders(createElement(AiAgentSettingsView, {
      rpc: dummyRpc, vocabulary: testProfile.vocabulary, initialData: branchScopedData, initialDocs: sampleDocs,
    }));
    expect(viewHtml).toContain('Clippy Operativo');
    expect(viewHtml).not.toContain('Wrong Branch Copilot');
    expect(viewHtml).toContain('Customer Concierge');
    expect(viewHtml).toContain('role="progressbar"');
    expect(viewHtml).toContain('aria-valuenow="80"');
    expect(viewHtml).toContain('aria-valuenow="100"');
    expect(viewHtml).toContain('sk-...9876');
    expect(viewHtml).toContain('configured:****');
    expect(viewHtml).toContain('type="password"');
    expect(viewHtml).toContain('kb/ten_ai_1/org_1/doc_1');
    expect(viewHtml).toContain('shac-widget.js');

    const synced: Record<string, string> = {};
    const draftEdited = { displayName: 'Edited Unsaved Draft', providerMode: 'byok' };
    const firstHydrate = syncDraftOnVersionChange(synced, 'staff', sampleProfilesData.items[0], { displayName: 'Init' }, (r) => ({ displayName: r?.displayName ?? '' }));
    expect(firstHydrate.displayName).toBe('Clippy Operativo');
    const refetchSameVer = syncDraftOnVersionChange(synced, 'staff', { ...sampleProfilesData.items[0]! }, draftEdited, (r) => ({ displayName: r?.displayName ?? '' }));
    expect(refetchSameVer).toBe(draftEdited);
    const bumpedVer = syncDraftOnVersionChange(synced, 'staff', { ...sampleProfilesData.items[0]!, version: 99, displayName: 'Server v99' }, draftEdited, (r) => ({ displayName: r?.displayName ?? '' }));
    expect(bumpedVer.displayName).toBe('Server v99');
  });
});
