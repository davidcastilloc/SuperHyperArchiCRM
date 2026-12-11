import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ExternalPortalShell } from '@shac/ui';
import { describe, expect, it, vi } from 'vitest';
import {
  PublicAiChatView,
  submitPublicConciergeChat,
  validatePreChatVisitor,
  type PublicAiChatConfig,
} from '../src/views/PublicAiChatView';
import { PublicQuoteView } from '../src/views/PublicQuoteView';

type FsLike = {
  statSync: (target: URL) => { size: number };
  readFileSync: (target: URL, encoding: 'utf8') => string;
};
type VmLike = { runInNewContext: (code: string, ctx: Record<string, unknown>) => unknown };

const WIDGET_URL = new URL('../public/shac-widget.js', import.meta.url);

async function loadWidgetSource(): Promise<{ size: number; src: string }> {
  const fsId = ['node', 'fs'].join(':');
  const fs = (await import(/* @vite-ignore */ fsId)) as FsLike;
  return { size: fs.statSync(WIDGET_URL).size, src: fs.readFileSync(WIDGET_URL, 'utf8') };
}

function renderInPortal(node: ReactNode, qc?: QueryClient): string {
  const client = qc ?? new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return renderToStaticMarkup(
    createElement(
      QueryClientProvider,
      { client },
      createElement(ExternalPortalShell, { title: 'Portal de Atención', children: node }),
    ),
  );
}

interface MockNode {
  tagName: string; className: string; type: string; value: string; placeholder: string; disabled: boolean;
  children: MockNode[]; style: Record<string, string>; shadowRoot: MockNode | null;
  setAttribute(k: string, v: string): void; getAttribute(k: string): string | null;
  appendChild(child: MockNode): MockNode; addEventListener(ev: string, fn: (e?: unknown) => void): void;
  dispatch(ev: string, payload?: unknown): void; attachShadow(opts: { mode: string }): MockNode;
  textContent: string; innerHTML: string;
}

function makeMockNode(tag: string): MockNode {
  const listeners: Record<string, Array<(ev?: unknown) => void>> = {};
  const attrs: Record<string, string> = {};
  const children: MockNode[] = [];
  let textVal = '';
  let htmlVal = '';
  const node: MockNode = {
    tagName: tag.toUpperCase(), className: '', type: '', value: '', placeholder: '', disabled: false,
    children, style: {}, shadowRoot: null,
    setAttribute(k: string, v: string) { attrs[k] = String(v); },
    getAttribute(k: string) { return attrs[k] ?? null; },
    appendChild(child: MockNode) { children.push(child); return child; },
    addEventListener(ev: string, fn: (e?: unknown) => void) { (listeners[ev] ??= []).push(fn); },
    dispatch(ev: string, payload?: unknown) { for (const fn of listeners[ev] ?? []) fn(payload); },
    attachShadow(opts: { mode: string }) {
      const root = makeMockNode(`#shadow-${opts.mode}`);
      node.shadowRoot = root;
      return root;
    },
    get textContent() { return textVal; },
    set textContent(v: string) { textVal = String(v); },
    get innerHTML() { return htmlVal; },
    set innerHTML(v: string) { htmlVal = String(v); },
  };
  return node;
}

function collectTexts(node: MockNode): string[] {
  const out = node.textContent ? [node.textContent] : [];
  for (const c of node.children) out.push(...collectTexts(c));
  return out;
}

function findNodes(node: MockNode, tag: string): MockNode[] {
  const out = node.tagName === tag.toUpperCase() ? [node] : [];
  for (const c of node.children) out.push(...findNodes(c, tag));
  return out;
}

describe('T-AI-11: Public /chat, < 8 KiB shac-widget.js, & contextual /quote assistant', () => {
  it('enforces shac-widget.js < 8 KiB, Shadow DOM, config/chat/embed support, hex guard & zero innerHTML XSS', async () => {
    const { size, src } = await loadWidgetSource();
    expect(size).toBeGreaterThan(200);
    expect(size).toBeLessThan(8192);
    for (const token of ['data-tenant-id', 'data-org-id', 'data-api-base', 'data-brand-color', 'data-title', 'attachShadow', '/api/public/ai/config', '/api/public/ai/chat', 'embed=1', 'textContent']) {
      expect(src).toContain(token);
    }
    expect(src).not.toMatch(/innerHTML|insertAdjacentHTML|document\.write|\beval\(/);

    const scriptAttrs: Record<string, string> = {
      'data-tenant-id': 'ten_w1',
      'data-org-id': 'org_w1',
      'data-api-base': 'https://concierge.example.com',
      'data-brand-color': 'red;}</style><script>alert(1)</script>',
      'data-title': '<img src=x onerror=alert(1)>',
    };
    const body = makeMockNode('body');
    const scriptNode = makeMockNode('script');
    Object.entries(scriptAttrs).forEach(([k, v]) => scriptNode.setAttribute(k, v));
    const fetchCalls: Array<{ url: string; method: string; body?: unknown }> = [];
    const mockFetch = vi.fn(async (url: string, init?: RequestInit) => {
      fetchCalls.push({ url, method: init?.method ?? 'GET', body: init?.body ? JSON.parse(String(init.body)) : undefined });
      if (url.includes('/api/public/ai/config')) {
        return new Response(JSON.stringify({
          ok: true, tenantId: 'ten_w1', orgId: 'org_w1', displayName: 'Concierge <b>XSS</b>',
          isEnabled: true, config: { welcomeMessage: '<script>xss()</script>Hola', brandColor: 'javascript:alert(1)', brandLogoUrl: null, requirePreChatForm: false },
        }), { status: 200 });
      }
      return new Response(JSON.stringify({ ok: true, mode: 'llm', sessionId: 's1', reply: '<svg onload=alert(1)>Stock disponible' }), { status: 200 });
    });

    const vmId = ['node', 'vm'].join(':');
    const vm = (await import(/* @vite-ignore */ vmId)) as VmLike;
    vm.runInNewContext(src, {
      URL, RegExp, Math, Date, JSON, Promise, encodeURIComponent,
      fetch: mockFetch,
      crypto: { randomUUID: () => 'uuid-widget-1' },
      window: { location: { origin: 'https://shop.example.com', pathname: '/productos', href: 'https://shop.example.com/productos' } },
      document: { currentScript: scriptNode, body, scripts: [scriptNode], createElement: (t: string) => makeMockNode(t), querySelector: () => scriptNode },
      sessionStorage: { getItem: () => null, setItem: () => {} },
    });

    await new Promise((r) => setTimeout(r, 15));
    const host = body.children[0]!;
    expect(host.shadowRoot).not.toBeNull();
    expect(fetchCalls[0]?.url).toBe('https://concierge.example.com/api/public/ai/config?tenantId=ten_w1&orgId=org_w1');
    const buttons = findNodes(host.shadowRoot!, 'button');
    expect(buttons[0]?.style.backgroundColor).toBe('#0f172a');
    expect(collectTexts(host.shadowRoot!).join(' ')).toContain('<script>xss()</script>Hola');

    const form = findNodes(host.shadowRoot!, 'form')[0]!;
    const input = findNodes(form, 'input')[0]!;
    input.value = 'Tienen stock?';
    form.dispatch('submit', { preventDefault: () => {} });
    await new Promise((r) => setTimeout(r, 15));
    expect(fetchCalls[1]?.url).toBe('https://concierge.example.com/api/public/ai/chat');
    expect(fetchCalls[1]?.body).toMatchObject({ tenantId: 'ten_w1', orgId: 'org_w1', channel: 'widget', prompt: 'Tienen stock?', routeContext: '/productos' });
    expect(collectTexts(host.shadowRoot!).join(' ')).toContain('<svg onload=alert(1)>Stock disponible');

    const iframeBody = makeMockNode('body');
    const iframeScript = makeMockNode('script');
    iframeScript.setAttribute('data-tenant-id', 'ten_w1');
    iframeScript.setAttribute('data-org-id', 'org_w1');
    iframeScript.setAttribute('data-api-base', 'https://concierge.example.com');
    iframeScript.setAttribute('data-embed', '1');
    vm.runInNewContext(src, {
      URL, RegExp, Math, Date, JSON, Promise, encodeURIComponent,
      fetch: mockFetch, crypto: { randomUUID: () => 'uuid-widget-2' },
      window: { location: { origin: 'https://shop.example.com', pathname: '/', href: 'https://shop.example.com/' } },
      document: { currentScript: iframeScript, body: iframeBody, scripts: [iframeScript], createElement: (t: string) => makeMockNode(t), querySelector: () => iframeScript },
      sessionStorage: { getItem: () => null, setItem: () => {} },
    });
    const iframes = findNodes(iframeBody.children[0]!.shadowRoot!, 'iframe');
    expect(iframes[0]?.getAttribute('src')).toBe('https://concierge.example.com/chat?embed=1&tenantId=ten_w1&orgId=org_w1');
  });

  it('validates Pre-Chat Form visitor gates and posts structured public chat requests & errors', async () => {
    expect(validatePreChatVisitor({ visitorName: '  ', visitorEmail: 'ana@acme.com' }, true).valid).toBe(false);
    expect(validatePreChatVisitor({ visitorName: 'Ana Pérez' }, true).valid).toBe(false);
    expect(validatePreChatVisitor({ visitorName: 'Ana Pérez', visitorEmail: 'invalido' }, true).valid).toBe(false);
    expect(validatePreChatVisitor({ visitorName: 'Ana Pérez', visitorPhone: '12' }, true).valid).toBe(false);
    expect(validatePreChatVisitor({ visitorName: 'Ana Pérez', visitorEmail: 'ana@acme.com' }, true)).toMatchObject({
      valid: true, visitorName: 'Ana Pérez', visitorEmail: 'ana@acme.com',
    });
    expect(validatePreChatVisitor({ visitorName: 'Luis Gil', visitorPhone: '+584141234567' }, true)).toMatchObject({
      valid: true, visitorName: 'Luis Gil', visitorPhone: '+584141234567',
    });
    expect(validatePreChatVisitor({}, false).valid).toBe(true);

    const sent: Array<{ url: string; body: Record<string, unknown> }> = [];
    const okRes = await submitPublicConciergeChat(
      {
        tenantId: 'ten_1', orgId: 'org_1', sessionId: 'sess_pub_1',
        visitorName: 'Ana Pérez', visitorEmail: 'ana@acme.com', visitorPhone: '   ',
        channel: 'web_app', routeContext: '/quote/QT-2026-009', orderNumber: 'QT-2026-009', prompt: '¿Incluye envío?',
      },
      {
        apiBase: 'https://edge.shac.local/',
        fetchImpl: vi.fn(async (url, init) => {
          sent.push({ url: String(url), body: JSON.parse(String(init?.body)) as Record<string, unknown> });
          return new Response(JSON.stringify({
            ok: true, mode: 'llm', sessionId: 'sess_pub_1', reply: 'Sí, incluye envío gratis.',
            quota: { turnsUsed: 1, turnsLimit: 200, usagePct: 0, warning80Pct: false, fallbackDeterministic: false, bypassedManagedQuota: false, providerMode: 'managed', exhausted: false },
          }), { status: 200 });
        }) as unknown as typeof fetch,
      },
    );
    expect(okRes.reply).toBe('Sí, incluye envío gratis.');
    expect(sent[0]?.url).toBe('https://edge.shac.local/api/public/ai/chat');
    expect(sent[0]?.body).toEqual({
      tenantId: 'ten_1', orgId: 'org_1', sessionId: 'sess_pub_1',
      visitorName: 'Ana Pérez', visitorEmail: 'ana@acme.com',
      channel: 'web_app', routeContext: '/quote/QT-2026-009', orderNumber: 'QT-2026-009', prompt: '¿Incluye envío?',
    });

    await expect(
      submitPublicConciergeChat(
        { sessionId: 'sess_pub_1', prompt: 'Hola' },
        {
          fetchImpl: vi.fn(async () => new Response(JSON.stringify({
            error: { code: 'RATE_LIMITED', message: 'Public AI rate limit exceeded' },
          }), { status: 429 })) as unknown as typeof fetch,
        },
      ),
    ).rejects.toMatchObject({ status: 429, code: 'RATE_LIMITED', message: 'Public AI rate limit exceeded' });
  });

  it('renders PublicAiChatView SSR inside ExternalPortalShell with Pre-Chat gate, chips & XSS escaping', () => {
    const initialConfig: PublicAiChatConfig = {
      tenantId: 'ten_1', orgId: 'org_1', displayName: 'Asistente Acme', tone: 'friendly', isEnabled: true,
      config: { welcomeMessage: '¡Hola! <script>alert(1)</script>', brandColor: '#2563eb', brandLogoUrl: null, requirePreChatForm: true },
    };
    const html = renderInPortal(createElement(PublicAiChatView, { initialConfig, requirePreChatForm: true }));
    expect(html).toContain('data-slot="external-portal-shell"');
    expect(html).toContain('data-slot="public-ai-chat-view"');
    expect(html).toContain('Asistente Acme');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).not.toContain('<script>alert(1)</script>');
    expect(html).toContain('data-slot="pre-chat-form"');
    expect(html).toContain('Consultar pedido');
    expect(html).toContain('Solicitar cotización');
    expect(html).toContain('Hablar con asesor');

    const enHtml = renderInPortal(createElement(PublicAiChatView, { locale: 'en', requirePreChatForm: false }));
    expect(enHtml).toContain('Check order');
    expect(enHtml).toContain('Request quote');
    expect(enHtml).toContain('Talk to advisor');
  });

  it('preserves PublicQuoteView approval/reject UI and renders contextual data-slot="public-quote-concierge"', () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    qc.setQueryData(['public', 'quote', 'QT-2026-009', 'default'], {
      orderNumber: 'QT-2026-009', currency: 'USD', grandTotalMinor: 15_000, status: 'confirmed',
    });
    const closedHtml = renderInPortal(createElement(PublicQuoteView, { orderNumber: 'QT-2026-009' }), qc);
    expect(closedHtml).toContain('Cotización QT-2026-009');
    expect(closedHtml).toContain('USD 150.00');
    expect(closedHtml).toContain('Aprobar Cotización');
    expect(closedHtml).toContain('Rechazar');
    expect(closedHtml).toContain('data-slot="public-quote-concierge"');
    expect(closedHtml).toContain('¿Dudas sobre esta cotización? Preguntar al Asistente');

    const openHtml = renderInPortal(createElement(PublicQuoteView, { orderNumber: 'QT-2026-009', defaultConciergeOpen: true }), qc);
    expect(openHtml).toContain('data-slot="public-ai-chat-view"');
    expect(openHtml).toContain('QT-2026-009');
  });
});
