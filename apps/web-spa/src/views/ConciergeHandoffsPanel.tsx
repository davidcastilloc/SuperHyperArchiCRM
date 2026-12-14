import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { MessageSquareWarning, Send } from 'lucide-react';
import { StatusBadge } from '@shac/ui';
import type { createRpcClient } from '../lib/rpc';
import { INPUT_CLS, readApiError } from './phase2-format';

interface HandoffItem {
  id: string;
  orgId: string;
  channel: string;
  visitorOrUserId: string;
  status: string;
  handoffSummary: string | null;
  lastMessageAt: number;
}

/** Ring 1 Human-in-the-Loop queue of escalated Customer Concierge handoffs + FAQ proposal generator. */
export function ConciergeHandoffsPanel({
  rpc,
  onProposalCreated,
}: {
  rpc: ReturnType<typeof createRpcClient>;
  onProposalCreated?: (proposalId: string, commandId: string) => void;
}) {
  const qc = useQueryClient();
  const [activeConvId, setActiveConvId] = useState<string | null>(null);
  const [faqTitle, setFaqTitle] = useState('');
  const [faqAnswer, setFaqAnswer] = useState('');
  const [feedback, setFeedback] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handoffsQuery = useQuery({
    queryKey: ['ai', 'staff', 'handoffs'],
    staleTime: 0,
    refetchOnMount: 'always',
    refetchOnWindowFocus: true,
    queryFn: async () => {
      const res = await rpc.api.ai.staff.handoffs.$get({ query: { status: 'handed_off' } });
      if (!res.ok) throw await readApiError(res);
      return (await res.json()) as { ok: boolean; items: HandoffItem[] };
    },
  });

  const resolveMutation = useMutation({
    mutationFn: async (conversationId: string) => {
      const res = await rpc.api.ai.staff.handoffs[':conversationId'].resolve.$post({
        param: { conversationId },
        json: {
          ...(faqTitle.trim() ? { resolutionTitle: faqTitle.trim() } : {}),
          resolutionAnswer: faqAnswer.trim(),
        },
      });
      if (!res.ok) throw await readApiError(res);
      return res.json();
    },
    onSuccess: async (data) => {
      setErrorMsg(null);
      setActiveConvId(null);
      setFaqTitle('');
      setFaqAnswer('');
      setFeedback(`Propuesta ${data.proposal.riskLevel} (${data.proposal.targetCommandId}) creada: ${data.proposal.proposalId.slice(0, 12)}`);
      await Promise.all([
        qc.invalidateQueries({ queryKey: ['ai', 'staff', 'handoffs'] }),
        qc.invalidateQueries({ queryKey: ['automation', 'proposals'] }),
      ]);
      onProposalCreated?.(data.proposal.proposalId, data.proposal.targetCommandId);
    },
    onError: (err: Error) => setErrorMsg(err.message),
  });

  const items = handoffsQuery.data?.items ?? [];

  function handleResolve(e: FormEvent, convId: string) {
    e.preventDefault();
    if (!faqAnswer.trim() || resolveMutation.isPending) return;
    resolveMutation.mutate(convId);
  }

  return (
    <div data-slot="concierge-handoffs-panel" className="space-y-3 rounded-xl border border-border bg-card p-5 shadow-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <MessageSquareWarning className="size-4 text-primary" />
          <h2 className="text-sm font-semibold">Conversaciones Escaladas (Handoff · Anillo 1)</h2>
        </div>
        <StatusBadge label={`${items.length} escaladas`} tone={items.length > 0 ? 'warning' : 'neutral'} appearance="dot" />
      </div>

      {errorMsg ? <p role="alert" className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">{errorMsg}</p> : null}
      {feedback ? <p role="status" className="rounded-md border border-status-info-border bg-status-info-bg px-3 py-2 text-xs font-medium text-status-info-text">{feedback}</p> : null}

      {items.length === 0 ? (
        <p className="rounded-lg border border-dashed border-border bg-muted/20 p-3 text-xs text-muted-foreground">
          No hay conversaciones escaladas pendientes de atención humana.
        </p>
      ) : (
        <div className="space-y-2.5">
          {items.map((h) => (
            <div key={h.id} className="space-y-2 rounded-lg border border-border bg-muted/25 p-3 text-xs">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0 space-y-0.5">
                  <p className="font-mono font-semibold text-foreground">{h.id}</p>
                  <p className="text-[11px] text-muted-foreground">Visitante: {h.visitorOrUserId} · Canal: {h.channel}</p>
                </div>
                <button
                  type="button"
                  onClick={() => setActiveConvId((prev) => (prev === h.id ? null : h.id))}
                  className="inline-flex h-8 shrink-0 items-center gap-1 rounded-md border border-border bg-background px-2.5 text-[11px] font-medium hover:bg-muted"
                >
                  <span>{activeConvId === h.id ? 'Cancelar' : 'Resolver y Proponer FAQ'}</span>
                </button>
              </div>
              {h.handoffSummary ? (
                <p className="whitespace-pre-line rounded border border-border/60 bg-background/60 p-2 text-[11px] text-muted-foreground">
                  {h.handoffSummary}
                </p>
              ) : null}
              {activeConvId === h.id ? (
                <form onSubmit={(e) => handleResolve(e, h.id)} className="space-y-2 border-t border-border pt-2">
                  <input
                    value={faqTitle}
                    onChange={(e) => setFaqTitle(e.target.value)}
                    placeholder="Título FAQ (opcional)"
                    className={`${INPUT_CLS} w-full`}
                  />
                  <textarea
                    rows={2}
                    required
                    value={faqAnswer}
                    onChange={(e) => setFaqAnswer(e.target.value)}
                    placeholder="Respuesta verificada para proponer en Base de Conocimiento..."
                    className="w-full rounded-md border border-input bg-background p-2 text-xs text-foreground"
                  />
                  <button
                    type="submit"
                    disabled={resolveMutation.isPending || !faqAnswer.trim()}
                    className="inline-flex h-8 items-center gap-1.5 rounded-md bg-primary px-3 text-[11px] font-medium text-primary-foreground disabled:opacity-50"
                  >
                    <Send className="size-3" />
                    <span>{resolveMutation.isPending ? 'Creando...' : 'Crear Propuesta YELLOW (ai.kb.upsert)'}</span>
                  </button>
                </form>
              ) : null}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
