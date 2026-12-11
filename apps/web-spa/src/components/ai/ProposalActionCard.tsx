import { useState } from 'react';
import { AlertTriangle, CheckCircle2, ShieldAlert, XCircle } from 'lucide-react';
import { useLocale } from '../../lib/marketProfile';
import type { UiLocale } from '../../lib/posLocale';
import type { createRpcClient } from '../../lib/rpc';
import { formatBpsLabel, formatMinorUnits, readApiError } from '../../views/phase2-format';

export interface StaffProposalItem {
  readonly proposalId: string;
  readonly targetCommandId: string;
  readonly targetRecordId: string | null;
  readonly riskLevel: 'YELLOW' | 'RED';
  readonly requiresDiffPreview: boolean;
  readonly disposition: 'PENDING' | 'APPROVED' | 'REJECTED' | 'FAILED';
  readonly proposedDiff: Record<string, unknown>;
}

export interface ProposalDecisionOutcome {
  readonly id: string;
  readonly disposition: 'APPROVED' | 'REJECTED' | 'FAILED';
  readonly executionStatus: 'EXECUTED' | 'ABORTED' | 'FAILED' | 'PARTIAL';
  readonly executionError?: string | null;
  readonly batchSummary?: { readonly total: number; readonly succeeded: number; readonly failed: number; readonly errors: readonly string[] };
}

export interface ProposalDiffRow { readonly key: string; readonly label: string; readonly before: string | null; readonly after: string }

interface ProposalActionCardProps {
  proposal: StaffProposalItem;
  currency?: string;
  locale?: UiLocale;
  outcome?: ProposalDecisionOutcome | null;
  pending?: boolean;
  errorMessage?: string | null;
  onDecide?: (decision: 'APPROVED' | 'REJECTED', humanConfirmed: boolean) => void;
}

const LABELS = {
  es: {
    yellow: 'Cambio Seguro (YELLOW)', red: 'Riesgo Alto (RED)', beforeAfter: 'Vista previa Antes / Después', proposed: 'Cambios propuestos',
    confirmCheck: 'Confirmo revisar el impacto y ejecutar esta acción', confirmYellow: 'Confirmar', confirmRed: 'Confirmar ejecución', reject: 'Rechazar',
  },
  en: {
    yellow: 'Safe Write (YELLOW)', red: 'High Risk (RED)', beforeAfter: 'Before / After Preview', proposed: 'Proposed Changes',
    confirmCheck: 'I confirm reviewing the impact and executing this action', confirmYellow: 'Confirm', confirmRed: 'Confirm execution', reject: 'Reject',
  },
} as const;

const FIELD_LABELS: Record<string, string> = {
  priceMinor: 'Price', basePriceMinor: 'Base Price', costPriceMinor: 'Cost Price', valueMinor: 'Value',
  amountMinor: 'Amount', taxRateBps: 'Tax Rate', discountBps: 'Discount', name: 'Name', sku: 'SKU', quantity: 'Quantity',
};

const isPlainRecord = (val: unknown): val is Record<string, unknown> => typeof val === 'object' && val !== null && !Array.isArray(val);
const resolveCurrency = (obj: Record<string, unknown>, fallback: string): string =>
  typeof (obj.primaryCurrency ?? obj.currency) === 'string' && String(obj.primaryCurrency ?? obj.currency).trim()
    ? String(obj.primaryCurrency ?? obj.currency).trim().toUpperCase() : fallback;
const formatFieldLabel = (key: string): string =>
  FIELD_LABELS[key] ?? key.replace(/(Minor|Bps)$/, '').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/^./, (c) => c.toUpperCase());

function formatDiffValue(key: string, value: unknown, currency: string): string {
  if (value === null || value === undefined) return '—';
  if (typeof value === 'number' && Number.isFinite(value)) {
    if (/Minor$/i.test(key)) return formatMinorUnits(value, currency);
    if (/Bps$/i.test(key)) return `${formatBpsLabel(value)}%`;
    return String(value);
  }
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  return typeof value === 'string' ? value.trim() || '—' : JSON.stringify(value);
}

/** Converts Before/After or flat proposal diff payloads into integer-formatted rows. */
export function buildProposalDiffRows(proposedDiff: Record<string, unknown>, currency = 'USD'): ProposalDiffRow[] {
  if (isPlainRecord(proposedDiff.before) || isPlainRecord(proposedDiff.after)) {
    const beforeRec = isPlainRecord(proposedDiff.before) ? proposedDiff.before : {};
    const afterRec = isPlainRecord(proposedDiff.after) ? proposedDiff.after : {};
    const effCurr = resolveCurrency(afterRec, resolveCurrency(beforeRec, currency));
    return [...new Set([...Object.keys(beforeRec), ...Object.keys(afterRec)])].filter((k) => k !== 'clientMutationId').map((key) => ({
      key, label: formatFieldLabel(key),
      before: key in beforeRec && beforeRec[key] !== undefined ? formatDiffValue(key, beforeRec[key], effCurr) : null,
      after: formatDiffValue(key, afterRec[key], effCurr),
    }));
  }
  const effCurr = resolveCurrency(proposedDiff, currency);
  return Object.entries(proposedDiff).filter(([key]) => key !== 'clientMutationId').map(([key, val]) => ({
    key, label: formatFieldLabel(key), before: null,
    after: key === 'items' && Array.isArray(val) ? `${val.length}` : formatDiffValue(key, val, effCurr),
  }));
}

/** Submits an explicit human decision for an AI Proposal Card with a fresh idempotency UUID. */
export async function submitProposalDecision(
  rpc: ReturnType<typeof createRpcClient>,
  input: { proposalId: string; decision: 'APPROVED' | 'REJECTED'; humanConfirmed: boolean },
): Promise<ProposalDecisionOutcome> {
  const res = await rpc.api.automation.proposals.decide.$post({
    json: { clientMutationId: crypto.randomUUID(), proposalId: input.proposalId, decision: input.decision, humanConfirmed: input.humanConfirmed },
  });
  if (!res.ok) throw await readApiError(res);
  return res.json();
}

function outcomeTone(status: ProposalDecisionOutcome['executionStatus'] | StaffProposalItem['disposition']): string {
  if (status === 'EXECUTED' || status === 'APPROVED') return 'border-status-success-border bg-status-success-bg text-status-success-text';
  if (status === 'FAILED') return 'border-destructive/40 bg-destructive/10 text-destructive';
  if (status === 'PARTIAL') return 'border-status-warning-border bg-status-warning-bg text-status-warning-text';
  return 'border-border bg-muted text-muted-foreground';
}

/** Traffic-light Proposal Card supporting YELLOW 1-click and RED checked execution gates. */
export function ProposalActionCard({
  proposal, currency = 'USD', locale, outcome, pending = false, errorMessage, onDecide,
}: ProposalActionCardProps) {
  const [ctxLocale] = useLocale();
  const [confirmed, setConfirmed] = useState(false);
  const t = LABELS[locale ?? ctxLocale];
  const rows = buildProposalDiffRows(proposal.proposedDiff, currency);
  const hasBeforeAfter = rows.some((r) => r.before !== null);
  const isPending = !outcome && proposal.disposition === 'PENDING';
  const statusLabel = outcome?.executionStatus ?? proposal.disposition;
  const riskCls = proposal.riskLevel === 'RED'
    ? 'border-destructive/40 bg-destructive/10 text-destructive'
    : 'border-status-warning-border bg-status-warning-bg text-status-warning-text';

  return (
    <div data-slot="proposal-action-card" className="space-y-2 rounded-lg border border-border bg-card p-3 text-xs text-foreground shadow-xs">
      <div className="flex flex-wrap items-center justify-between gap-1.5">
        <div className="min-w-0">
          <p className="truncate font-mono text-[11px] font-semibold text-foreground">{proposal.targetCommandId}</p>
          {proposal.targetRecordId ? <p className="truncate font-mono text-[10px] text-muted-foreground">{proposal.targetRecordId}</p> : null}
        </div>
        <span className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10px] font-semibold ${riskCls}`}>
          {proposal.riskLevel === 'RED' ? <ShieldAlert className="size-3" /> : <AlertTriangle className="size-3" />}
          <span>{proposal.riskLevel === 'RED' ? t.red : t.yellow}</span>
        </span>
      </div>
      {rows.length > 0 ? (
        <div className="space-y-1 rounded-md border border-border bg-muted/35 p-2">
          <p className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">{hasBeforeAfter ? t.beforeAfter : t.proposed}</p>
          {rows.map((row) => (
            <div key={row.key} className="flex items-center justify-between gap-2 text-[11px]">
              <span className="text-muted-foreground">{row.label}</span>
              <span className="font-mono font-medium tabular-nums">
                {row.before !== null ? <><span className="text-muted-foreground line-through">{row.before}</span> → <span>{row.after}</span></> : row.after}
              </span>
            </div>
          ))}
        </div>
      ) : null}
      {isPending ? (
        <div className="space-y-2 pt-0.5">
          {proposal.riskLevel === 'RED' ? (
            <label className="flex cursor-pointer items-start gap-2 rounded border border-destructive/30 bg-destructive/10 p-2 text-[11px] text-foreground">
              <input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} className="mt-0.5 size-3.5 shrink-0" />
              <span>{t.confirmCheck}</span>
            </label>
          ) : null}
          <div className="flex flex-wrap gap-1.5">
            <button type="button" disabled={pending || (proposal.riskLevel === 'RED' && !confirmed)} onClick={() => onDecide?.('APPROVED', true)} className="inline-flex min-h-9 items-center gap-1 rounded-md bg-primary px-3 text-[11px] font-medium text-primary-foreground shadow-xs disabled:opacity-45">
              <CheckCircle2 className="size-3.5" /><span>{proposal.riskLevel === 'RED' ? t.confirmRed : t.confirmYellow}</span>
            </button>
            <button type="button" disabled={pending} onClick={() => onDecide?.('REJECTED', false)} className="inline-flex min-h-9 items-center gap-1 rounded-md border border-border bg-background px-3 text-[11px] font-medium text-foreground hover:bg-muted disabled:opacity-45">
              <XCircle className="size-3.5 text-muted-foreground" /><span>{t.reject}</span>
            </button>
          </div>
        </div>
      ) : (
        <div className="space-y-1.5">
          <span className={`inline-flex items-center rounded-md border px-2 py-0.5 font-mono text-[10px] font-semibold ${outcomeTone(statusLabel)}`}>{statusLabel}</span>
          {outcome?.executionError ? <p role="alert" className="rounded border border-destructive/40 bg-destructive/10 px-2 py-1 text-[11px] text-destructive">{outcome.executionError}</p> : null}
        </div>
      )}
      {errorMessage ? <p role="alert" className="rounded border border-destructive/40 bg-destructive/10 px-2 py-1 text-[11px] text-destructive">{errorMessage}</p> : null}
    </div>
  );
}
