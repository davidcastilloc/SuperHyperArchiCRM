import { useMutation, useQuery } from '@tanstack/react-query';
import { Bot, Lock, MessageSquare, Send, Sparkles } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { useLocale } from '../lib/marketProfile';
import { readApiError } from './phase2-format';

export interface PublicAiChatConfig {
  tenantId?: string; orgId?: string; displayName: string; tone?: string; isEnabled: boolean;
  config: { welcomeMessage: string; brandColor: string; brandLogoUrl: string | null; requirePreChatForm: boolean };
}
export interface PreChatVisitorInput { visitorName?: string; visitorEmail?: string; visitorPhone?: string }
export interface PreChatValidationResult extends PreChatVisitorInput { valid: boolean; error?: string }
export interface SubmitPublicChatInput extends PreChatVisitorInput {
  tenantId?: string; orgId?: string; sessionId: string;
  channel?: 'web_app' | 'widget' | 'whatsapp' | 'api'; routeContext?: string; orderNumber?: string; prompt: string;
}
export interface PublicChatQuota {
  turnsUsed: number; turnsLimit: number; usagePct: number; warning80Pct: boolean;
  fallbackDeterministic: boolean; bypassedManagedQuota: boolean; providerMode: 'managed' | 'byok'; exhausted: boolean;
}
export interface SubmitPublicChatResponse {
  ok: true; mode: 'llm' | 'deterministic_fallback'; sessionId: string; reply: string;
  toolsExecuted?: string[]; suggestLeadCapture?: boolean; quota: PublicChatQuota;
}
export interface PublicAiChatViewProps {
  tenantId?: string; orgId?: string; orderNumber?: string; compact?: boolean; embed?: boolean;
  locale?: 'es' | 'en'; initialConfig?: PublicAiChatConfig; requirePreChatForm?: boolean;
  apiBase?: string; fetchImpl?: typeof fetch;
}
interface ChatEntry { id: string; role: 'user' | 'assistant'; text: string; suggestLeadCapture?: boolean }

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const SAFE_HEX_RE = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;
const VISITOR_STORAGE_KEY = 'shac.public_ai.visitor.v1';

const COPY = {
  es: {
    defaultTitle: 'Asistente de Atención', defaultWelcome: '¡Hola! ¿En qué podemos ayudarte hoy?',
    preChatTitle: 'Antes de iniciar, déjanos tus datos', nameLabel: 'Nombre completo', emailLabel: 'Correo electrónico',
    phoneLabel: 'Teléfono / WhatsApp', startChat: 'Iniciar chat', invalidVisitor: 'Ingresa tu nombre y un correo válido o teléfono (mín. 4 dígitos).',
    completePreChatHint: 'Completa el formulario de registro para enviar mensajes.', placeholder: 'Escribe tu consulta...',
    send: 'Enviar', disabledNotice: 'Este canal de atención no está activo en este momento.', leadHint: '¿Deseas que un asesor te contacte?',
    chips: [
      { label: 'Consultar pedido', prompt: 'Quiero consultar el estado de mi pedido' },
      { label: 'Solicitar cotización', prompt: 'Quiero solicitar una cotización' },
      { label: 'Hablar con asesor', prompt: 'Necesito hablar con un asesor humano' },
    ],
  },
  en: {
    defaultTitle: 'Customer Concierge', defaultWelcome: 'Hello! How can we help you today?',
    preChatTitle: 'Before we start, please share your details', nameLabel: 'Full name', emailLabel: 'Email address',
    phoneLabel: 'Phone / WhatsApp', startChat: 'Start chat', invalidVisitor: 'Enter your name and a valid email or phone number (min 4 chars).',
    completePreChatHint: 'Complete the pre-chat form above to send messages.', placeholder: 'Type your question...',
    send: 'Send', disabledNotice: 'Customer concierge is currently disabled.', leadHint: 'Would you like an advisor to follow up?',
    chips: [
      { label: 'Check order', prompt: 'I would like to check my order status' },
      { label: 'Request quote', prompt: 'I would like to request a quote' },
      { label: 'Talk to advisor', prompt: 'I would like to talk with a human advisor' },
    ],
  },
} as const;

/** Validates visitor contact gate before starting public AI concierge turns. */
export function validatePreChatVisitor(
  input: PreChatVisitorInput, requirePreChatForm: boolean, locale: 'es' | 'en' = 'es',
): PreChatValidationResult {
  const visitorName = input.visitorName?.trim() || undefined;
  const visitorEmail = input.visitorEmail?.trim() || undefined;
  const visitorPhone = input.visitorPhone?.trim() || undefined;
  if (!requirePreChatForm) return { valid: true, visitorName, visitorEmail, visitorPhone };
  const emailOk = Boolean(visitorEmail && EMAIL_RE.test(visitorEmail));
  const phoneOk = Boolean(visitorPhone && visitorPhone.length >= 4 && visitorPhone.length <= 40);
  if (!visitorName || (!emailOk && !phoneOk) || (visitorEmail && !emailOk && !phoneOk)) {
    return { valid: false, error: COPY[locale].invalidVisitor };
  }
  return { valid: true, visitorName, ...(emailOk ? { visitorEmail } : {}), ...(phoneOk ? { visitorPhone } : {}) };
}

const cleanBaseUrl = (apiBase?: string): string => (apiBase ? apiBase.trim().replace(/\/+$/, '') : '');

/** Sends a public concierge turn to POST /api/public/ai/chat with structured error propagation. */
export async function submitPublicConciergeChat(
  input: SubmitPublicChatInput, options?: { apiBase?: string; fetchImpl?: typeof fetch },
): Promise<SubmitPublicChatResponse> {
  const payload: Record<string, string> = { sessionId: input.sessionId.trim(), channel: input.channel ?? 'web_app', prompt: input.prompt.trim() };
  for (const key of ['tenantId', 'orgId', 'visitorName', 'visitorEmail', 'visitorPhone', 'routeContext', 'orderNumber'] as const) {
    const val = input[key]?.trim();
    if (val) payload[key] = val;
  }
  const res = await (options?.fetchImpl ?? fetch)(`${cleanBaseUrl(options?.apiBase)}/api/public/ai/chat`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload),
  });
  if (!res.ok) throw await readApiError(res);
  return res.json() as Promise<SubmitPublicChatResponse>;
}

function readBrowserContext(): { tenantId?: string; orgId?: string; embed: boolean; pathname: string } {
  if (typeof window === 'undefined') return { embed: false, pathname: '/chat' };
  const sp = new URLSearchParams(window.location.search);
  return {
    tenantId: sp.get('tenantId')?.trim() || undefined, orgId: sp.get('orgId')?.trim() || undefined,
    embed: sp.get('embed') === '1' || sp.get('embed') === 'true', pathname: window.location.pathname || '/chat',
  };
}

function readSessionValue<T>(key: string, fallback: () => T, parseJson = false): T {
  if (typeof window === 'undefined') return fallback();
  try {
    const raw = window.sessionStorage?.getItem(key);
    if (raw) return parseJson ? (JSON.parse(raw) as T) : (raw as unknown as T);
    const val = fallback();
    if (!parseJson && typeof val === 'string') window.sessionStorage?.setItem(key, val);
    return val;
  } catch { return fallback(); }
}

/** Public unauthenticated Customer Concierge surface for /chat, embed=1 iframes, and /quote/$orderNumber. */
export function PublicAiChatView({
  tenantId, orgId, orderNumber, compact = false, embed = false, locale: localeProp,
  initialConfig, requirePreChatForm: requirePreChatProp, apiBase, fetchImpl,
}: PublicAiChatViewProps) {
  const [ctxLocale] = useLocale();
  const [locale, setLocale] = useState<'es' | 'en'>(localeProp ?? ctxLocale ?? 'es');
  const t = COPY[locale];
  const urlCtx = readBrowserContext();
  const [effTenantId, effOrgId, isEmbed] = [tenantId ?? urlCtx.tenantId, orgId ?? urlCtx.orgId, embed || urlCtx.embed];
  const [sessionId] = useState(() =>
    readSessionValue(`shac.public_ai.session.v1:${effTenantId ?? 'default'}:${effOrgId ?? 'default'}:${orderNumber ?? 'chat'}`,
      () => (typeof window !== 'undefined' ? `pub_${crypto.randomUUID()}` : `pub_${orderNumber ?? 'chat'}`)));
  const [visitor, setVisitor] = useState<PreChatVisitorInput>(() => readSessionValue(VISITOR_STORAGE_KEY, () => ({}), true));
  const [preChatError, setPreChatError] = useState<string | null>(null);
  const [preChatUnlocked, setPreChatUnlocked] = useState(() => Boolean(visitor.visitorName && (visitor.visitorEmail || visitor.visitorPhone)));
  const [prompt, setPrompt] = useState('');
  const [messages, setMessages] = useState<ChatEntry[]>([]);

  const configQuery = useQuery({
    queryKey: ['public', 'ai', 'config', effTenantId ?? 'default', effOrgId ?? 'default'],
    initialData: initialConfig, enabled: !initialConfig,
    queryFn: async () => {
      const qs = new URLSearchParams({ ...(effTenantId ? { tenantId: effTenantId } : {}), ...(effOrgId ? { orgId: effOrgId } : {}) }).toString();
      const res = await (fetchImpl ?? fetch)(`${cleanBaseUrl(apiBase)}/api/public/ai/config${qs ? `?${qs}` : ''}`);
      if (!res.ok) throw await readApiError(res);
      return res.json() as Promise<PublicAiChatConfig>;
    },
  });

  const cfg = configQuery.data ?? initialConfig;
  const requirePreChat = requirePreChatProp ?? cfg?.config.requirePreChatForm ?? false;
  const isGated = requirePreChat && !preChatUnlocked;
  const isEnabled = cfg ? cfg.isEnabled : true;
  const brandColor = cfg?.config.brandColor && SAFE_HEX_RE.test(cfg.config.brandColor.trim()) ? cfg.config.brandColor.trim() : undefined;
  const welcomeText = cfg?.config.welcomeMessage?.trim() || t.defaultWelcome;
  const displayTitle = cfg?.displayName?.trim() || t.defaultTitle;

  const chatMutation = useMutation({
    mutationFn: (text: string) => submitPublicConciergeChat({
      tenantId: effTenantId, orgId: effOrgId, sessionId, ...visitor,
      channel: isEmbed ? 'widget' : 'web_app', routeContext: orderNumber ? `/quote/${orderNumber}` : urlCtx.pathname, orderNumber, prompt: text,
    }, { apiBase, fetchImpl }),
    onSuccess: (data) => setMessages((prev) => [...prev, { id: `ast_${crypto.randomUUID()}`, role: 'assistant', text: data.reply, suggestLeadCapture: data.suggestLeadCapture }]),
    onError: (err) => setMessages((prev) => [...prev, { id: `err_${crypto.randomUUID()}`, role: 'assistant', text: (err as Error).message }]),
  });

  function handlePreChatSubmit(e: FormEvent) {
    e.preventDefault();
    const check = validatePreChatVisitor(visitor, true, locale);
    if (!check.valid) { setPreChatError(check.error ?? t.invalidVisitor); return; }
    const saved = { visitorName: check.visitorName, visitorEmail: check.visitorEmail, visitorPhone: check.visitorPhone };
    setVisitor(saved); setPreChatError(null); setPreChatUnlocked(true);
    try { window.sessionStorage?.setItem(VISITOR_STORAGE_KEY, JSON.stringify(saved)); } catch { /* ignore */ }
  }

  function sendPrompt(rawText: string) {
    const clean = rawText.trim();
    if (!clean || chatMutation.isPending || !isEnabled) return;
    if (isGated) { setPreChatError(t.completePreChatHint); setPrompt(clean); return; }
    setMessages((prev) => [...prev, { id: `usr_${crypto.randomUUID()}`, role: 'user', text: clean }]);
    setPrompt(''); chatMutation.mutate(clean);
  }

  const displayed: ChatEntry[] = [{ id: 'welcome', role: 'assistant', text: welcomeText }, ...messages];
  return (
    <section data-slot="public-ai-chat-view" className={compact || isEmbed ? 'w-full' : 'mx-auto max-w-xl py-4'}>
      <div className="flex flex-col overflow-hidden rounded-lg border border-border bg-card shadow-xs">
        <div className="flex items-center justify-between gap-2 border-b border-border px-4 py-3" style={brandColor ? { borderTopWidth: '3px', borderTopColor: brandColor } : undefined}>
          <div className="flex min-w-0 items-center gap-2">
            <div className="flex size-8 shrink-0 items-center justify-center rounded-md bg-primary text-primary-foreground" style={brandColor ? { backgroundColor: brandColor } : undefined}><Sparkles className="size-4" /></div>
            <div className="min-w-0">
              <h2 className="truncate text-sm font-semibold text-foreground">{displayTitle}</h2>
              {orderNumber ? <p className="truncate font-mono text-[11px] text-muted-foreground">{orderNumber}</p> : null}
            </div>
          </div>
          <div className="inline-flex h-7 shrink-0 items-center rounded-md border border-border bg-background p-0.5">
            {(['es', 'en'] as const).map((code) => (
              <button key={code} type="button" onClick={() => setLocale(code)} className={`rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase ${locale === code ? 'bg-primary text-primary-foreground' : 'text-muted-foreground'}`}>{code}</button>
            ))}
          </div>
        </div>
        {!isEnabled ? <p className="p-4 text-xs text-muted-foreground">{t.disabledNotice}</p> : (
          <>
            {isGated ? (
              <form data-slot="pre-chat-form" onSubmit={handlePreChatSubmit} className="space-y-2 border-b border-border bg-muted/30 p-3">
                <p className="flex items-center gap-1.5 text-xs font-medium text-foreground"><Lock className="size-3.5 text-primary" />{t.preChatTitle}</p>
                <input type="text" aria-label={t.nameLabel} placeholder={t.nameLabel} value={visitor.visitorName ?? ''} onChange={(e) => setVisitor((v) => ({ ...v, visitorName: e.target.value }))} className="h-8 w-full rounded-md border border-input bg-background px-2.5 text-xs text-foreground" />
                <div className="grid gap-2 sm:grid-cols-2">
                  <input type="email" aria-label={t.emailLabel} placeholder={t.emailLabel} value={visitor.visitorEmail ?? ''} onChange={(e) => setVisitor((v) => ({ ...v, visitorEmail: e.target.value }))} className="h-8 w-full rounded-md border border-input bg-background px-2.5 text-xs text-foreground" />
                  <input type="tel" aria-label={t.phoneLabel} placeholder={t.phoneLabel} value={visitor.visitorPhone ?? ''} onChange={(e) => setVisitor((v) => ({ ...v, visitorPhone: e.target.value }))} className="h-8 w-full rounded-md border border-input bg-background px-2.5 text-xs text-foreground" />
                </div>
                {preChatError ? <p role="alert" className="text-[11px] text-destructive">{preChatError}</p> : null}
                <button type="submit" className="inline-flex h-8 w-full items-center justify-center rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground">{t.startChat}</button>
              </form>
            ) : null}
            <div className={`space-y-2.5 overflow-y-auto p-3.5 text-xs ${compact ? 'max-h-64 min-h-40' : 'max-h-96 min-h-60'}`}>
              {displayed.map((m) => (
                <div key={m.id} className={`flex gap-2 ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}>
                  {m.role === 'assistant' ? <Bot className="mt-0.5 size-4 shrink-0 text-muted-foreground" /> : null}
                  <div className={`max-w-[85%] rounded-lg px-3 py-2 whitespace-pre-line ${m.role === 'user' ? 'bg-primary text-primary-foreground' : 'border border-border bg-muted/40 text-foreground'}`}>
                    <p>{m.text}</p>
                    {m.suggestLeadCapture && !preChatUnlocked ? <p className="mt-1 text-[10px] text-muted-foreground">{t.leadHint}</p> : null}
                  </div>
                </div>
              ))}
            </div>
            <div className="flex flex-wrap gap-1.5 border-t border-border bg-muted/20 px-3 py-2">
              {t.chips.map((chip) => (
                <button key={chip.label} type="button" onClick={() => sendPrompt(orderNumber && (chip.prompt.includes('pedido') || chip.prompt.includes('order')) ? `${chip.prompt} (${orderNumber})` : chip.prompt)} className="inline-flex items-center gap-1 rounded-full border border-border bg-background px-2.5 py-1 text-[11px] font-medium text-foreground hover:bg-muted">
                  <MessageSquare className="size-3 text-primary" />{chip.label}
                </button>
              ))}
            </div>
            <form onSubmit={(e) => { e.preventDefault(); sendPrompt(prompt); }} className="flex items-center gap-2 border-t border-border p-2.5">
              <input value={prompt} onChange={(e) => setPrompt(e.target.value)} placeholder={t.placeholder} className="h-9 flex-1 rounded-md border border-input bg-background px-3 text-xs text-foreground" />
              <button type="submit" aria-label={t.send} disabled={chatMutation.isPending || !prompt.trim()} className="inline-flex size-9 items-center justify-center rounded-md bg-primary text-primary-foreground disabled:opacity-45"><Send className="size-3.5" /></button>
            </form>
          </>
        )}
      </div>
    </section>
  );
}
