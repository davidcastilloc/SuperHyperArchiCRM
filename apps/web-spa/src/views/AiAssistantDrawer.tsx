import { useState, type FormEvent } from 'react';
import { useMutation } from '@tanstack/react-query';
import { AlertTriangle, ArrowUpRight, Bot, MapPin, Send, Sparkles, X } from 'lucide-react';
import { BatchImportPreviewTable, extractBatchPreviewRows } from '../components/ai/BatchImportPreviewTable';
import {
  ProposalActionCard,
  submitProposalDecision,
  type ProposalDecisionOutcome,
  type StaffProposalItem,
} from '../components/ai/ProposalActionCard';
import { useAuthSession } from '../lib/authSession';
import { useLocale, useMarketProfile } from '../lib/marketProfile';
import type { createRpcClient } from '../lib/rpc';
import { readApiError } from './phase2-format';

export interface StaffQuotaStatus {
  readonly turnsUsed: number;
  readonly turnsLimit: number;
  readonly usagePct: number;
  readonly warning80Pct: boolean;
  readonly fallbackDeterministic: boolean;
  readonly bypassedManagedQuota: boolean;
  readonly providerMode: 'managed' | 'byok';
  readonly exhausted: boolean;
}

export interface DrawerChatMessage {
  readonly id: string;
  readonly role: 'user' | 'assistant';
  readonly text: string;
  readonly proposals?: readonly StaffProposalItem[];
  readonly navigationPath?: string | null;
}

export interface StaffChatTurnResponse {
  readonly ok: true;
  readonly conversationId: string;
  readonly reply: string;
  readonly engine: string;
  readonly proposals: readonly StaffProposalItem[];
  readonly navigationAction: { readonly path: string } | null;
  readonly quota: StaffQuotaStatus;
}

export interface AiAssistantDrawerProps {
  open: boolean;
  onClose: () => void;
  rpc: ReturnType<typeof createRpcClient>;
  pathname?: string;
  activeOrgId?: string;
  onNavigate?: (path: string) => void;
  initialMessages?: DrawerChatMessage[];
  initialQuota?: StaffQuotaStatus | null;
}

const SAFE_SPA_PATH_RE = /^\/(?!\/)[a-zA-Z0-9/_-]*(\?[a-zA-Z0-9_=&%-]*)?$/;

const LABELS = {
  es: {
    title: 'Asistente IA · Staff Copilot', close: 'Cerrar asistente AI',
    greeting: 'Hola, soy el asistente operativo de SHAC. Pregúntame por ventas, catálogo o navegación.',
    placeholder: 'Pregunta sobre tus datos o acciones...', send: 'Enviar mensaje',
    navigatePrefix: 'Ir a', quotaExhausted: 'Cuota agotada (100%). Modo Determinista D1 activo.',
    quotaWarn: 'Uso de cuota IA al',
  },
  en: {
    title: 'AI Assistant · Staff Copilot', close: 'Close AI assistant',
    greeting: 'Hello, I am the SHAC operational copilot. Ask me about sales, catalog, or navigation.',
    placeholder: 'Ask about your data or actions...', send: 'Send message',
    navigatePrefix: 'Go to', quotaExhausted: 'Quota exhausted (100%). Deterministic D1 mode active.',
    quotaWarn: 'AI quota usage at',
  },
} as const;

/** Restricts drawer navigation targets strictly to safe relative internal SPA routes. */
export function sanitizeDrawerNavigationPath(rawPath: string | null | undefined): string | null {
  if (typeof rawPath !== 'string') return null;
  const trimmed = rawPath.trim();
  if (!trimmed || trimmed.includes('..') || /%2e/i.test(trimmed) || /[\r\n\\]/.test(trimmed)) return null;
  return SAFE_SPA_PATH_RE.test(trimmed) ? trimmed : null;
}

/** Sends a Staff Copilot turn with active routeContext to POST /api/ai/staff/chat. */
export async function submitStaffChatTurn(
  rpc: ReturnType<typeof createRpcClient>,
  input: { prompt: string; conversationId?: string; routeContext?: { pathname?: string; activeOrgId?: string; editionPreset?: string } },
): Promise<StaffChatTurnResponse> {
  const res = await rpc.api.ai.staff.chat.$post({
    json: {
      prompt: input.prompt,
      ...(input.conversationId ? { conversationId: input.conversationId } : {}),
      ...(input.routeContext ? { routeContext: input.routeContext } : {}),
    },
  });
  if (!res.ok) throw await readApiError(res);
  return res.json();
}

function QuotaBanner({ quota, locale }: { quota: StaffQuotaStatus | null; locale: 'es' | 'en' }) {
  if (!quota || quota.bypassedManagedQuota) return null;
  const t = LABELS[locale];
  const text = quota.exhausted || quota.fallbackDeterministic
    ? `${t.quotaExhausted} (${quota.turnsUsed}/${quota.turnsLimit})`
    : quota.warning80Pct || quota.usagePct >= 80
      ? `${t.quotaWarn} ${quota.usagePct}% (${quota.turnsUsed}/${quota.turnsLimit})`
      : null;
  if (!text) return null;
  return (
    <div role="status" className="flex items-center gap-2 border-b border-status-warning-border bg-status-warning-bg px-3 py-1.5 text-[11px] font-medium text-status-warning-text">
      <AlertTriangle className="size-3.5 shrink-0" />
      <span>{text}</span>
    </div>
  );
}

/** Contextual Staff Copilot side-drawer with traffic-light proposal cards and batch preview. */
export function AiAssistantDrawer({
  open, onClose, rpc, pathname, activeOrgId, onNavigate, initialMessages, initialQuota = null,
}: AiAssistantDrawerProps) {
  const profile = useMarketProfile();
  const [locale] = useLocale();
  const session = useAuthSession();
  const t = LABELS[locale];

  const [prompt, setPrompt] = useState('');
  const [conversationId, setConversationId] = useState<string | undefined>(undefined);
  const [quota, setQuota] = useState<StaffQuotaStatus | null>(initialQuota);
  const [messages, setMessages] = useState<DrawerChatMessage[]>(() => initialMessages ?? []);
  const [outcomes, setOutcomes] = useState<Record<string, ProposalDecisionOutcome>>({});
  const [pendingProposals, setPendingProposals] = useState<Record<string, boolean>>({});
  const [proposalErrors, setProposalErrors] = useState<Record<string, string>>({});

  const effectivePath = sanitizeDrawerNavigationPath(pathname ?? (typeof window !== 'undefined' ? window.location.pathname : '/')) ?? '/';
  const effectiveOrgId = (activeOrgId ?? profile.activeOrgId ?? profile.orgId ?? session?.actor.orgId)?.trim() || undefined;
  const effectiveCurrency = profile.currency?.baseCurrency ?? 'USD';

  const chatMutation = useMutation({
    mutationFn: (text: string) =>
      submitStaffChatTurn(rpc, {
        prompt: text, conversationId,
        routeContext: { pathname: effectivePath, ...(effectiveOrgId ? { activeOrgId: effectiveOrgId } : {}), editionPreset: profile.editionPreset },
      }),
    onSuccess: (data) => {
      setConversationId(data.conversationId);
      setQuota(data.quota);
      const navPath = sanitizeDrawerNavigationPath(data.navigationAction?.path);
      setMessages((prev) => [...prev, { id: `ast_${crypto.randomUUID()}`, role: 'assistant', text: data.reply, proposals: data.proposals, navigationPath: navPath }]);
    },
    onError: (err) => setMessages((prev) => [...prev, { id: `err_${crypto.randomUUID()}`, role: 'assistant', text: err.message }]),
  });

  const decideMutation = useMutation({
    mutationFn: (vars: { proposalId: string; decision: 'APPROVED' | 'REJECTED'; humanConfirmed: boolean }) => submitProposalDecision(rpc, vars),
    onMutate: (vars) => setPendingProposals((prev) => ({ ...prev, [vars.proposalId]: true })),
    onSuccess: (outcome, vars) => {
      setOutcomes((prev) => ({ ...prev, [vars.proposalId]: outcome }));
      setProposalErrors((prev) => { const next = { ...prev }; delete next[vars.proposalId]; return next; });
    },
    onError: (err, vars) => setProposalErrors((prev) => ({ ...prev, [vars.proposalId]: err.message })),
    onSettled: (_data, _err, vars) => setPendingProposals((prev) => { const next = { ...prev }; delete next[vars.proposalId]; return next; }),
  });

  if (!open) return null;

  function handleSend(e: FormEvent) {
    e.preventDefault();
    const clean = prompt.trim();
    if (!clean || chatMutation.isPending) return;
    setMessages((prev) => [...prev, { id: `usr_${crypto.randomUUID()}`, role: 'user', text: clean }]);
    setPrompt('');
    chatMutation.mutate(clean);
  }

  function handleSafeNavigate(rawPath: string) {
    const safe = sanitizeDrawerNavigationPath(rawPath);
    if (!safe) return;
    if (onNavigate) onNavigate(safe);
    else if (typeof window !== 'undefined') {
      window.history.pushState({}, '', safe);
      window.dispatchEvent(new PopStateEvent('popstate'));
    }
  }

  const displayedMessages = messages.length > 0 ? messages : [{ id: 'welcome', role: 'assistant' as const, text: t.greeting }];

  return (
    <aside data-slot="ai-assistant-drawer" className="fixed bottom-4 right-4 z-40 flex h-[34rem] w-full max-w-[calc(100vw-2rem)] sm:max-w-md flex-col overflow-hidden rounded-xl border border-border bg-card shadow-lg">
      <div className="flex items-center justify-between gap-2 border-b border-border px-4 py-2.5">
        <div className="min-w-0 space-y-0.5">
          <div className="flex items-center gap-1.5">
            <Sparkles className="size-4 shrink-0 text-primary" />
            <p className="truncate text-xs font-semibold text-foreground">{t.title}</p>
          </div>
          <span className="inline-flex max-w-full items-center gap-1 truncate rounded border border-border bg-muted/50 px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
            <MapPin className="size-2.5 shrink-0" />
            <span className="truncate">{effectiveOrgId ? `${effectivePath} · ${effectiveOrgId}` : effectivePath}</span>
          </span>
        </div>
        <button type="button" aria-label={t.close} onClick={onClose} className="rounded p-1 text-muted-foreground hover:bg-muted">
          <X className="size-4" />
        </button>
      </div>
      <QuotaBanner quota={quota} locale={locale} />
      <div className="flex-1 space-y-3 overflow-y-auto p-3.5 text-xs">
        {displayedMessages.map((m) => {
          const safeNav = sanitizeDrawerNavigationPath(m.navigationPath);
          return (
            <div key={m.id} className="space-y-2">
              <div className={`flex gap-2 ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}>
                {m.role === 'assistant' ? <Bot className="mt-0.5 size-4 shrink-0 text-muted-foreground" /> : null}
                <p className={`whitespace-pre-line rounded-lg px-3 py-2 ${m.role === 'user' ? 'bg-primary text-primary-foreground' : 'border border-border bg-muted/40 text-foreground'}`}>
                  {m.text}
                </p>
              </div>
              {m.proposals?.map((p) => {
                const isPendingCard = Boolean(pendingProposals[p.proposalId]);
                const onDecide = (decision: 'APPROVED' | 'REJECTED', humanConfirmed: boolean) =>
                  decideMutation.mutate({ proposalId: p.proposalId, decision, humanConfirmed });
                return extractBatchPreviewRows(p.proposedDiff).length > 0 ? (
                  <BatchImportPreviewTable key={p.proposalId} proposal={p} locale={locale} outcome={outcomes[p.proposalId]} pending={isPendingCard} errorMessage={proposalErrors[p.proposalId]} onDecide={onDecide} />
                ) : (
                  <ProposalActionCard key={p.proposalId} proposal={p} currency={effectiveCurrency} locale={locale} outcome={outcomes[p.proposalId]} pending={isPendingCard} errorMessage={proposalErrors[p.proposalId]} onDecide={onDecide} />
                );
              })}
              {safeNav ? (
                <button type="button" onClick={() => handleSafeNavigate(safeNav)} className="inline-flex min-h-9 items-center gap-1 rounded-md border border-border bg-background px-3 text-[11px] font-medium text-foreground shadow-xs hover:bg-muted">
                  <span>{t.navigatePrefix} {safeNav}</span>
                  <ArrowUpRight className="size-3.5 text-primary" />
                </button>
              ) : null}
            </div>
          );
        })}
      </div>
      <form onSubmit={handleSend} className="flex items-center gap-2 border-t border-border p-2.5">
        <input value={prompt} onChange={(e) => setPrompt(e.target.value)} placeholder={t.placeholder} className="h-9 flex-1 rounded-md border border-input bg-background px-3 text-xs focus:outline-none focus:ring-2 focus:ring-ring/50" />
        <button type="submit" aria-label={t.send} disabled={chatMutation.isPending || !prompt.trim()} className="inline-flex size-9 items-center justify-center rounded-md bg-primary text-primary-foreground disabled:opacity-45">
          <Send className="size-3.5" />
        </button>
      </form>
    </aside>
  );
}
