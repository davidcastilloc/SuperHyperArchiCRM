import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bot, KeyRound, Save, ShieldCheck, Sparkles, Trash2 } from 'lucide-react';
import type { MarketVocabulary } from '@shac/kernel';
import { PageHeader, SegmentedTabs, StatusBadge } from '@shac/ui';
import { KnowledgeBaseUploader, type KbDocItem } from '../components/ai/KnowledgeBaseUploader';
import { WhiteLabelWidgetCard, type WhiteLabelConfigState } from '../components/ai/WhiteLabelWidgetCard';
import { useLocale, useMarketProfile } from '../lib/marketProfile';
import type { createRpcClient } from '../lib/rpc';
import { ConciergeHandoffsPanel } from './ConciergeHandoffsPanel';
import { INPUT_CLS, readApiError, SELECT_CLS } from './phase2-format';

type AiAgentKind = 'staff_copilot' | 'customer_concierge';
type AiProviderMode = 'managed' | 'byok';
type AiProviderId = 'workers-ai' | 'openai' | 'google-ai-studio' | 'anthropic';

export interface AgentQuotaSummary {
  readonly periodYm: string; readonly turnsUsed: number; readonly turnsLimit: number;
  readonly usagePct: number; readonly warning80Pct: boolean; readonly exhausted: boolean;
  readonly allowByok: boolean; readonly bypassedManagedQuota: boolean;
}

export interface AiAgentProfileItem {
  readonly id: string; readonly tenantId: string; readonly orgId: string; readonly agentKind: AiAgentKind;
  readonly displayName: string; readonly personaPrompt: string; readonly tone: string;
  readonly providerMode: AiProviderMode; readonly providerId: AiProviderId; readonly modelId: string;
  readonly hasApiKey: boolean; readonly maskedApiKey: string | null; readonly allowedOrigins: string[];
  readonly isEnabled: boolean; readonly config: Record<string, unknown>;
  readonly version: number; readonly createdAt: number; readonly updatedAt: number; readonly quota?: AgentQuotaSummary;
}

export interface AiProfilesResponse {
  readonly ok: true; readonly periodYm: string; readonly planTier: string; readonly allowByok: boolean;
  readonly items: readonly AiAgentProfileItem[];
  readonly quotas: { readonly staff_copilot: AgentQuotaSummary; readonly customer_concierge: AgentQuotaSummary };
}

interface AgentDraftState {
  displayName: string; personaPrompt: string; tone: string;
  providerMode: AiProviderMode; providerId: AiProviderId; modelId: string;
  rawApiKeyInput: string; isEnabled: boolean;
}

const DEFAULT_MODEL = '@cf/meta/llama-3.3-70b-instruct-fp8-fast';
const DEFAULT_CUSTOMER_MODEL = '@cf/meta/llama-3.3-70b-instruct-fp8-fast';
const defaultManagedModel = (kind: AiAgentKind): string => (kind === 'customer_concierge' ? DEFAULT_CUSTOMER_MODEL : DEFAULT_MODEL);
const PROVIDER_DEFAULT_MODELS: Record<AiProviderId, string> = {
  'workers-ai': DEFAULT_MODEL, openai: 'gpt-4o-mini', 'google-ai-studio': 'gemini-2.5-flash', anthropic: 'claude-3-5-sonnet-latest',
};
const TONE_BAR_CLS = { emerald: 'bg-emerald-500', amber: 'bg-amber-500', destructive: 'bg-destructive' } as const;

const COPY = {
  es: {
    title: 'Consola Dual IA & White-Label', desc: 'Configura Clippy Operativo, Customer Concierge, cuotas, claves BYOK y Base de Conocimiento.',
    staffTitle: 'Clippy Operativo', conciergeTitle: 'Customer Concierge', active: 'Activo', paused: 'Pausado',
    byokBadge: 'BYOK ilimitado', managedBadge: 'Managed Workers AI', displayName: 'Nombre visible', tone: 'Tono',
    mode: 'Modo de proveedor', provider: 'Proveedor LLM', model: 'Model ID', prompt: 'System Prompt / Persona',
    byokLabel: 'Clave API BYOK (solo escritura — nunca se re-expone en texto plano)',
    byokKeepPh: '•••••••• (dejar vacío para conservar clave cifrada)', byokNewPh: 'sk-... o AIza...',
    clearKey: 'Borrar clave', enabledToggle: 'Agente habilitado', saveAgent: 'Guardar perfil del agente',
    byokLocked: 'Tu plan actual requiere Managed Workers AI (actualiza a Growth/Pro para BYOK).',
  },
  en: {
    title: 'Dual AI & White-Label Console', desc: 'Configure Staff Copilot, Customer Concierge, quotas, BYOK keys, and Knowledge Base.',
    staffTitle: 'Clippy Operativo', conciergeTitle: 'Customer Concierge', active: 'Active', paused: 'Paused',
    byokBadge: 'BYOK unlimited', managedBadge: 'Managed Workers AI', displayName: 'Display name', tone: 'Tone',
    mode: 'Provider mode', provider: 'LLM provider', model: 'Model ID', prompt: 'System Prompt / Persona',
    byokLabel: 'BYOK API Key (write-only — never exposed back in plaintext)',
    byokKeepPh: '•••••••• (leave blank to keep encrypted key)', byokNewPh: 'sk-... or AIza...',
    clearKey: 'Clear key', enabledToggle: 'Agent enabled', saveAgent: 'Save agent profile',
    byokLocked: 'Current plan uses Managed Workers AI (upgrade to Growth/Pro to unlock BYOK).',
  },
} as const;

/** Resolves progressbar tone: emerald (<80% or BYOK bypass), amber (>=80%), destructive (100% exhausted). */
export function resolveQuotaTone(usagePct: number, exhausted: boolean, bypassedManagedQuota: boolean): 'emerald' | 'amber' | 'destructive' {
  if (bypassedManagedQuota) return 'emerald';
  if (exhausted || usagePct >= 100) return 'destructive';
  if (usagePct >= 80) return 'amber';
  return 'emerald';
}

/** Upserts an AI agent profile, omitting rawApiKey when blank and reverting to managed workers-ai on clearApiKey. */
export async function submitAgentProfileSave(
  rpc: ReturnType<typeof createRpcClient>,
  input: {
    agentKind: AiAgentKind; orgId?: string; displayName: string; personaPrompt: string; tone: string;
    providerMode: AiProviderMode; providerId: AiProviderId; modelId: string; rawApiKey?: string;
    clearApiKey?: boolean; allowedOrigins: string[]; isEnabled: boolean; config: Record<string, unknown>;
  },
): Promise<{ ok: true; profile: AiAgentProfileItem }> {
  const isClearing = input.clearApiKey === true;
  const providerMode: AiProviderMode = isClearing ? 'managed' : input.providerMode;
  const providerId: AiProviderId = isClearing ? 'workers-ai' : input.providerId;
  const modelId = isClearing ? defaultManagedModel(input.agentKind) : (input.modelId.trim() || defaultManagedModel(input.agentKind));
  const trimmedKey = isClearing ? '' : (input.rawApiKey?.trim() ?? '');
  const payload: Record<string, unknown> = {
    agentKind: input.agentKind, displayName: input.displayName.trim(), personaPrompt: input.personaPrompt,
    tone: input.tone.trim() || 'professional', providerMode, providerId, modelId,
    allowedOrigins: input.allowedOrigins, isEnabled: input.isEnabled, config: input.config,
    ...(input.orgId?.trim() ? { orgId: input.orgId.trim() } : {}),
    ...(providerMode === 'byok' && trimmedKey ? { rawApiKey: trimmedKey } : {}),
    ...(isClearing ? { clearApiKey: true } : {}),
  };
  const res = await rpc.api.ai.kb.profiles.$post({ json: payload } as never);
  if (!res.ok) throw await readApiError(res);
  return res.json() as Promise<{ ok: true; profile: AiAgentProfileItem }>;
}

const parseOrigins = (raw: string): string[] => raw.split(/[\n,]+/).map((s) => s.trim()).filter(Boolean);
const pickProfileForOrg = (items: readonly AiAgentProfileItem[] | undefined, kind: AiAgentKind, orgId?: string) =>
  (orgId ? items?.find((i) => i.agentKind === kind && i.orgId === orgId) : undefined) ?? items?.find((i) => i.agentKind === kind);

/** Syncs local form draft only when server profile id/version changes, preventing background refetches from wiping edits. */
export function syncDraftOnVersionChange<T>(synced: Record<string, string>, slot: string, row: AiAgentProfileItem | undefined, prev: T, build: (r?: AiAgentProfileItem) => T): T {
  const token = `${row?.id ?? 'none'}:${row?.version ?? 0}`;
  if (synced[slot] === token) return prev;
  synced[slot] = token;
  return build(row);
}
const draftFromProfile = (kind: AiAgentKind, item?: AiAgentProfileItem): AgentDraftState => ({
  displayName: item?.displayName ?? (kind === 'staff_copilot' ? 'Clippy Operativo' : 'Customer Concierge'),
  personaPrompt: item?.personaPrompt ?? '', tone: item?.tone ?? (kind === 'staff_copilot' ? 'professional' : 'friendly'),
  providerMode: item?.providerMode ?? 'managed', providerId: item?.providerId ?? 'workers-ai',
  modelId: item?.modelId ?? defaultManagedModel(kind), rawApiKeyInput: '', isEnabled: item?.isEnabled ?? true,
});
const whiteLabelFromProfile = (item?: AiAgentProfileItem): WhiteLabelConfigState => {
  const cfg = item?.config ?? {};
  return {
    brandColor: typeof cfg.brandColor === 'string' ? cfg.brandColor : '#0f172a',
    welcomeMessage: typeof cfg.welcomeMessage === 'string' ? cfg.welcomeMessage : '¡Hola! ¿En qué podemos ayudarte hoy?',
    brandLogoUrl: typeof cfg.brandLogoUrl === 'string' ? cfg.brandLogoUrl : '',
    requirePreChatForm: Boolean(cfg.requirePreChatForm), exposeExactStock: cfg.exposeExactStock === true,
    allowedOriginsText: (item?.allowedOrigins ?? []).join('\n'),
  };
};

/** Dual AI Agent settings console (Staff Copilot + Customer Concierge, quotas, BYOK, White-Label, KB). */
export function AiAgentSettingsView({
  rpc, initialData, initialDocs,
}: { rpc: ReturnType<typeof createRpcClient>; vocabulary?: MarketVocabulary; initialData?: AiProfilesResponse; initialDocs?: KbDocItem[] }) {
  const profile = useMarketProfile();
  const [locale] = useLocale();
  const t = COPY[locale];
  const qc = useQueryClient();
  const orgId = profile.activeOrgId ?? profile.orgId;

  const profilesQuery = useQuery({
    queryKey: ['ai', 'kb', 'profiles'], initialData,
    queryFn: async () => { const r = await rpc.api.ai.kb.profiles.$get(); if (!r.ok) throw await readApiError(r); return r.json() as Promise<AiProfilesResponse>; },
  });

  const data = profilesQuery.data;
  const staffRow = pickProfileForOrg(data?.items, 'staff_copilot', orgId);
  const custRow = pickProfileForOrg(data?.items, 'customer_concierge', orgId);
  const [activeKind, setActiveKind] = useState<AiAgentKind>('staff_copilot');
  const [drafts, setDrafts] = useState<Record<AiAgentKind, AgentDraftState>>(() => ({
    staff_copilot: draftFromProfile('staff_copilot', staffRow), customer_concierge: draftFromProfile('customer_concierge', custRow),
  }));
  const [whiteLabel, setWhiteLabel] = useState<WhiteLabelConfigState>(() => whiteLabelFromProfile(custRow));
  const [feedback, setFeedback] = useState<{ tone: 'info' | 'error'; text: string } | null>(null);
  const syncedRef = useRef<Record<string, string>>({});

  useEffect(() => {
    if (!data) return;
    setDrafts((p) => ({
      staff_copilot: syncDraftOnVersionChange(syncedRef.current, 'staff', staffRow, p.staff_copilot, (r) => draftFromProfile('staff_copilot', r)),
      customer_concierge: syncDraftOnVersionChange(syncedRef.current, 'cust', custRow, p.customer_concierge, (r) => draftFromProfile('customer_concierge', r)),
    }));
    setWhiteLabel((p) => syncDraftOnVersionChange(syncedRef.current, 'wl', custRow, p, whiteLabelFromProfile));
  }, [data, staffRow, custRow]);

  const saveMutation = useMutation({
    mutationFn: (vars: { kind: AiAgentKind; clearApiKey?: boolean }) => {
      const d = drafts[vars.kind]; const existing = vars.kind === 'staff_copilot' ? staffRow : custRow; const isCust = vars.kind === 'customer_concierge';
      const config = isCust ? { ...existing?.config, brandColor: whiteLabel.brandColor.trim() || '#0f172a', welcomeMessage: whiteLabel.welcomeMessage.trim(), brandLogoUrl: whiteLabel.brandLogoUrl.trim() || null, requirePreChatForm: whiteLabel.requirePreChatForm, exposeExactStock: whiteLabel.exposeExactStock } : (existing?.config ?? {});
      return submitAgentProfileSave(rpc, { agentKind: vars.kind, orgId, displayName: d.displayName, personaPrompt: d.personaPrompt, tone: d.tone, providerMode: d.providerMode, providerId: d.providerId, modelId: d.modelId, rawApiKey: d.rawApiKeyInput, clearApiKey: vars.clearApiKey, allowedOrigins: isCust ? parseOrigins(whiteLabel.allowedOriginsText) : (existing?.allowedOrigins ?? []), isEnabled: d.isEnabled, config });
    },
    onSuccess: (res, vars) => {
      const nextProf: AiAgentProfileItem = vars.clearApiKey ? { ...res.profile, providerMode: 'managed', providerId: 'workers-ai', modelId: defaultManagedModel(vars.kind), hasApiKey: false, maskedApiKey: null } : res.profile;
      syncedRef.current[vars.kind === 'staff_copilot' ? 'staff' : 'cust'] = `${nextProf.id}:${nextProf.version}`;
      if (vars.kind === 'customer_concierge') { syncedRef.current.wl = `${nextProf.id}:${nextProf.version}`; setWhiteLabel(whiteLabelFromProfile(nextProf)); }
      setDrafts((prev) => ({ ...prev, [vars.kind]: draftFromProfile(vars.kind, nextProf) }));
      qc.setQueryData<AiProfilesResponse>(['ai', 'kb', 'profiles'], (old) => {
        if (!old) return old;
        const match = (i: AiAgentProfileItem) => i.id === nextProf.id || (i.agentKind === vars.kind && i.orgId === nextProf.orgId);
        return { ...old, items: old.items.some(match) ? old.items.map((i) => (match(i) ? nextProf : i)) : [...old.items, nextProf] };
      });
      setFeedback({ tone: 'info', text: `${nextProf.displayName} (v${nextProf.version})` });
      void qc.invalidateQueries({ queryKey: ['ai', 'kb', 'profiles'] });
    },
    onError: (err) => setFeedback({ tone: 'error', text: (err as Error).message }),
  });

  const allowByok = data?.allowByok ?? false;
  const activeDraft = drafts[activeKind];
  const activeRow = activeKind === 'staff_copilot' ? staffRow : custRow;
  const patchDraft = (patch: Partial<AgentDraftState>) => setDrafts((p) => ({ ...p, [activeKind]: { ...p[activeKind], ...patch } }));

  return (
    <div data-slot="ai-agent-settings-view" className="space-y-4">
      <PageHeader title={t.title} description={t.desc} actions={<StatusBadge label={`Plan ${(data?.planTier ?? 'starter').toUpperCase()}`} tone="info" />} />
      {feedback ? <p role={feedback.tone === 'error' ? 'alert' : 'status'} className={`rounded-md border px-3 py-2 text-xs font-medium ${feedback.tone === 'error' ? 'border-destructive/40 bg-destructive/10 text-destructive' : 'border-status-success-border bg-status-success-bg text-status-success-text'}`}>{feedback.text}</p> : null}
      <div className="grid gap-3 md:grid-cols-2">
        {([['staff_copilot', t.staffTitle, staffRow, data?.quotas.staff_copilot], ['customer_concierge', t.conciergeTitle, custRow, data?.quotas.customer_concierge]] as const).map(([kind, fallbackName, row, quota]) => {
          const pct = quota?.usagePct ?? 0; const tone = resolveQuotaTone(pct, Boolean(quota?.exhausted), Boolean(quota?.bypassedManagedQuota));
          return (
            <div key={kind} className="space-y-2.5 rounded-xl border border-border bg-card p-4 shadow-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="flex items-center gap-2 text-sm font-semibold text-foreground">{kind === 'staff_copilot' ? <Sparkles className="size-4 text-primary" /> : <Bot className="size-4 text-primary" />}{row?.displayName ?? fallbackName}</span>
                <div className="flex flex-wrap items-center gap-1.5">{row?.maskedApiKey ? <StatusBadge label={row.maskedApiKey} tone="info" className="font-mono" icon={<KeyRound className="size-3" />} /> : null}<StatusBadge label={row?.isEnabled === false ? t.paused : t.active} tone={row?.isEnabled === false ? 'neutral' : 'success'} /></div>
              </div>
              <div className="space-y-1">
                <div className="flex items-center justify-between text-[11px] text-muted-foreground"><span>{quota?.bypassedManagedQuota ? t.byokBadge : t.managedBadge}</span><span className="font-mono">{quota ? `${quota.turnsUsed}/${quota.turnsLimit} (${pct}%)` : '0/0 (0%)'}</span></div>
                <div role="progressbar" aria-label={row?.displayName ?? fallbackName} aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} className="h-2 w-full overflow-hidden rounded-full bg-muted"><div className={`h-full transition-all ${TONE_BAR_CLS[tone]}`} style={{ width: `${Math.min(100, Math.max(0, pct))}%` }} /></div>
              </div>
            </div>
          );
        })}
      </div>
      <section className="space-y-3 rounded-xl border border-border bg-card p-4 shadow-xs">
        <SegmentedTabs activeId={activeKind} onSelect={(id) => setActiveKind(id as AiAgentKind)} tabs={[{ id: 'staff_copilot', label: t.staffTitle }, { id: 'customer_concierge', label: t.conciergeTitle }]} />
        <form onSubmit={(e: FormEvent) => { e.preventDefault(); saveMutation.mutate({ kind: activeKind }); }} className="grid gap-3 sm:grid-cols-2">
          <label className="space-y-1 text-xs font-medium text-foreground"><span>{t.displayName}</span><input type="text" value={activeDraft.displayName} onChange={(e) => patchDraft({ displayName: e.target.value })} className={`${INPUT_CLS} w-full`} /></label>
          <label className="space-y-1 text-xs font-medium text-foreground"><span>{t.tone}</span><select value={activeDraft.tone} onChange={(e) => patchDraft({ tone: e.target.value })} className={`${SELECT_CLS} w-full`}>{(['professional', 'friendly', 'concise', 'formal'] as const).map((v) => <option key={v} value={v}>{locale === 'en' ? v : ({ professional: 'Profesional', friendly: 'Amigable', concise: 'Conciso', formal: 'Formal' })[v]}</option>)}</select></label>
          <label className="space-y-1 text-xs font-medium text-foreground"><span>{t.mode}</span><select value={activeDraft.providerMode} onChange={(e) => { const m = e.target.value as AiProviderMode; patchDraft(m === 'managed' ? { providerMode: m, providerId: 'workers-ai', modelId: defaultManagedModel(activeKind) } : { providerMode: m }); }} className={`${SELECT_CLS} w-full`}><option value="managed">{t.managedBadge}</option><option value="byok" disabled={!allowByok}>BYOK</option></select></label>
          <label className="space-y-1 text-xs font-medium text-foreground"><span>{t.provider}</span><select value={activeDraft.providerId} onChange={(e) => { const p = e.target.value as AiProviderId; patchDraft({ providerId: p, modelId: p === 'workers-ai' ? defaultManagedModel(activeKind) : PROVIDER_DEFAULT_MODELS[p] }); }} className={`${SELECT_CLS} w-full`}>{(['workers-ai', 'openai', 'google-ai-studio', 'anthropic'] as const).map((p) => <option key={p} value={p}>{({ 'workers-ai': locale === 'en' ? 'Workers AI (Included)' : 'Workers AI (Incluido)', openai: 'OpenAI', 'google-ai-studio': 'Google AI Studio', anthropic: 'Anthropic' })[p]}</option>)}</select></label>
          <label className="sm:col-span-2 space-y-1 text-xs font-medium text-foreground"><span>{t.model}</span><input type="text" value={activeDraft.modelId} onChange={(e) => patchDraft({ modelId: e.target.value })} className={`${INPUT_CLS} w-full font-mono text-xs`} /></label>
          <div className="sm:col-span-2 space-y-1.5 rounded-lg border border-border bg-muted/25 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 text-xs font-medium text-foreground"><ShieldCheck className="size-3.5 text-primary" />{t.byokLabel}</span>
              {activeRow?.maskedApiKey ? <StatusBadge label={activeRow.maskedApiKey} tone="info" className="font-mono" /> : null}
            </div>
            {!allowByok ? <p className="text-[11px] text-muted-foreground">{t.byokLocked}</p> : null}
            <div className="flex items-center gap-2">
              <input type="password" autoComplete="new-password" disabled={!allowByok || activeDraft.providerMode !== 'byok'} value={activeDraft.rawApiKeyInput} onChange={(e) => patchDraft({ rawApiKeyInput: e.target.value })} placeholder={activeRow?.hasApiKey ? t.byokKeepPh : t.byokNewPh} className={`${INPUT_CLS} flex-1 font-mono text-xs`} />
              {activeRow?.hasApiKey ? <button type="button" onClick={() => saveMutation.mutate({ kind: activeKind, clearApiKey: true })} className="inline-flex h-9 items-center gap-1 rounded-md border border-border bg-background px-2.5 text-xs text-destructive hover:bg-muted"><Trash2 className="size-3.5" />{t.clearKey}</button> : null}
            </div>
          </div>
          <label className="sm:col-span-2 space-y-1 text-xs font-medium text-foreground"><span>{t.prompt}</span><textarea rows={3} value={activeDraft.personaPrompt} onChange={(e) => patchDraft({ personaPrompt: e.target.value })} className="w-full rounded-md border border-input bg-background p-2.5 text-xs text-foreground" /></label>
          <label className="sm:col-span-2 flex items-center gap-2 text-xs text-foreground"><input type="checkbox" checked={activeDraft.isEnabled} onChange={(e) => patchDraft({ isEnabled: e.target.checked })} />{t.enabledToggle}</label>
          <button type="submit" disabled={saveMutation.isPending} className="sm:col-span-2 inline-flex h-9 items-center justify-center gap-1.5 rounded-md bg-primary px-3 text-xs font-semibold text-primary-foreground disabled:opacity-50"><Save className="size-3.5" />{t.saveAgent}</button>
        </form>
      </section>
      <WhiteLabelWidgetCard tenantId={profile.tenantId} orgId={orgId} displayName={drafts.customer_concierge.displayName} value={whiteLabel} onChange={setWhiteLabel} onSave={() => saveMutation.mutate({ kind: 'customer_concierge' })} saving={saveMutation.isPending} />
      <ConciergeHandoffsPanel rpc={rpc} />
      <KnowledgeBaseUploader rpc={rpc} tenantId={profile.tenantId} orgId={orgId} initialDocs={initialDocs} />
    </div>
  );
}
