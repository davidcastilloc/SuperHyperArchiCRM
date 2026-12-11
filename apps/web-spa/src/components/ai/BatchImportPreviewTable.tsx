import { useState } from 'react';
import { AlertTriangle, CheckCircle2, PackageCheck, ShieldAlert, XCircle } from 'lucide-react';
import { useLocale } from '../../lib/marketProfile';
import type { UiLocale } from '../../lib/posLocale';
import { formatMinorUnits } from '../../views/phase2-format';
import type { ProposalDecisionOutcome, StaffProposalItem } from './ProposalActionCard';

export interface BatchPreviewRow {
  sku: string;
  name: string;
  basePriceMinor: number;
  quantity: number;
  primaryCurrency: string;
}

interface BatchImportPreviewTableProps {
  proposal: StaffProposalItem;
  locale?: UiLocale;
  outcome?: ProposalDecisionOutcome | null;
  pending?: boolean;
  errorMessage?: string | null;
  onDecide?: (decision: 'APPROVED' | 'REJECTED', humanConfirmed: boolean) => void;
}

const LABELS = {
  es: {
    sku: 'SKU',
    name: 'Nombre',
    price: 'Precio',
    qty: 'Cant.',
    items: 'ítems',
    confirmCheck: 'Confirmo importar este lote al catálogo',
    confirmBatch: 'Confirmar lote',
    reject: 'Rechazar',
    batchResult: 'Resultado del lote',
  },
  en: {
    sku: 'SKU',
    name: 'Name',
    price: 'Price',
    qty: 'Qty',
    items: 'items',
    confirmCheck: 'I confirm importing this batch into the catalog',
    confirmBatch: 'Confirm batch',
    reject: 'Reject',
    batchResult: 'Batch result',
  },
} as const;

/** Extracts normalized catalog batch preview rows from proposal proposedDiff.items. */
export function extractBatchPreviewRows(proposedDiff: Record<string, unknown>): BatchPreviewRow[] {
  if (!Array.isArray(proposedDiff.items)) return [];
  const rows: BatchPreviewRow[] = [];
  for (const raw of proposedDiff.items) {
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) continue;
    const item = raw as Record<string, unknown>;
    const sku = typeof item.sku === 'string' && item.sku.trim() ? item.sku.trim() : '';
    const name = typeof item.name === 'string' && item.name.trim() ? item.name.trim() : '';
    const hasPrice = typeof item.basePriceMinor === 'number' && Number.isFinite(item.basePriceMinor);
    if (!sku && !name && !hasPrice) continue;
    rows.push({
      sku: sku || '—',
      name: name || '—',
      basePriceMinor: hasPrice ? Math.trunc(item.basePriceMinor as number) : 0,
      quantity: typeof item.quantity === 'number' && Number.isFinite(item.quantity) ? Math.trunc(item.quantity) : 1,
      primaryCurrency:
        typeof item.primaryCurrency === 'string' && item.primaryCurrency.trim()
          ? item.primaryCurrency.trim().toUpperCase()
          : 'USD',
    });
  }
  return rows;
}

function summaryBadgeTone(
  status: ProposalDecisionOutcome['executionStatus'] | StaffProposalItem['disposition'],
): string {
  if (status === 'EXECUTED' || status === 'APPROVED') return 'border-status-success-border bg-status-success-bg text-status-success-text';
  if (status === 'PARTIAL') return 'border-status-warning-border bg-status-warning-bg text-status-warning-text';
  if (status === 'FAILED') return 'border-destructive/40 bg-destructive/10 text-destructive';
  return 'border-border bg-muted text-muted-foreground';
}

/** Preview table for multi-item AI batch proposals with integer minor-unit pricing and RED gates. */
export function BatchImportPreviewTable({
  proposal, locale, outcome, pending = false, errorMessage, onDecide,
}: BatchImportPreviewTableProps) {
  const [ctxLocale] = useLocale();
  const [confirmed, setConfirmed] = useState(false);
  const t = LABELS[locale ?? ctxLocale];
  const rows = extractBatchPreviewRows(proposal.proposedDiff);
  const isPending = !outcome && proposal.disposition === 'PENDING';
  const summary = outcome?.batchSummary;

  return (
    <div data-slot="batch-import-preview" className="space-y-2 rounded-lg border border-border bg-card p-3 text-xs text-foreground shadow-xs">
      <div className="flex flex-wrap items-center justify-between gap-1.5">
        <div className="flex items-center gap-1.5">
          <PackageCheck className="size-3.5 text-primary" />
          <span className="font-mono text-[11px] font-semibold">{proposal.targetCommandId}</span>
        </div>
        <span className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10px] font-semibold ${proposal.riskLevel === 'RED' ? 'border-destructive/40 bg-destructive/10 text-destructive' : 'border-status-warning-border bg-status-warning-bg text-status-warning-text'}`}>
          {proposal.riskLevel === 'RED' ? <ShieldAlert className="size-3" /> : <AlertTriangle className="size-3" />}
          <span>{rows.length} {t.items} · {proposal.riskLevel}</span>
        </span>
      </div>

      <div className="overflow-x-auto rounded-md border border-border">
        <table className="w-full border-collapse text-left text-[11px]">
          <thead className="bg-muted/50 text-[10px] font-semibold uppercase text-muted-foreground">
            <tr>
              <th className="px-2 py-1.5">{t.sku}</th>
              <th className="px-2 py-1.5">{t.name}</th>
              <th className="px-2 py-1.5 text-right">{t.price}</th>
              <th className="px-2 py-1.5 text-right">{t.qty}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {rows.map((row, idx) => (
              <tr key={`${row.sku}-${idx}`}>
                <td className="whitespace-nowrap px-2 py-1.5 font-mono text-[10px]">{row.sku}</td>
                <td className="px-2 py-1.5">{row.name}</td>
                <td className="whitespace-nowrap px-2 py-1.5 text-right font-mono tabular-nums">
                  {formatMinorUnits(row.basePriceMinor, row.primaryCurrency)}
                </td>
                <td className="whitespace-nowrap px-2 py-1.5 text-right font-mono tabular-nums">{row.quantity}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {isPending ? (
        <div className="space-y-2 pt-0.5">
          {proposal.riskLevel === 'RED' ? (
            <label className="flex cursor-pointer items-start gap-2 rounded border border-destructive/30 bg-destructive/10 p-2 text-[11px]">
              <input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} className="mt-0.5 size-3.5 shrink-0" />
              <span>{t.confirmCheck}</span>
            </label>
          ) : null}
          <div className="flex flex-wrap gap-1.5">
            <button type="button" disabled={pending || (proposal.riskLevel === 'RED' && !confirmed)} onClick={() => onDecide?.('APPROVED', true)} className="inline-flex min-h-9 items-center gap-1 rounded-md bg-primary px-3 text-[11px] font-medium text-primary-foreground shadow-xs disabled:opacity-45">
              <CheckCircle2 className="size-3.5" /><span>{t.confirmBatch}</span>
            </button>
            <button type="button" disabled={pending} onClick={() => onDecide?.('REJECTED', false)} className="inline-flex min-h-9 items-center gap-1 rounded-md border border-border bg-background px-3 text-[11px] font-medium hover:bg-muted disabled:opacity-45">
              <XCircle className="size-3.5 text-muted-foreground" /><span>{t.reject}</span>
            </button>
          </div>
        </div>
      ) : (
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className={`inline-flex items-center rounded-md border px-2 py-0.5 font-mono text-[10px] font-semibold ${summaryBadgeTone(outcome?.executionStatus ?? proposal.disposition)}`}>
              {outcome?.executionStatus ?? proposal.disposition}
            </span>
            {summary ? (
              <span className="font-mono text-[11px] font-medium text-muted-foreground tabular-nums">
                {t.batchResult}: {summary.succeeded}/{summary.total}
              </span>
            ) : null}
          </div>
          {summary && summary.errors.length > 0 ? (
            <ul className="space-y-0.5 rounded border border-destructive/40 bg-destructive/10 px-2 py-1 text-[11px] text-destructive">
              {summary.errors.slice(0, 3).map((err, i) => <li key={i}>{err}</li>)}
            </ul>
          ) : outcome?.executionError ? (
            <p role="alert" className="rounded border border-destructive/40 bg-destructive/10 px-2 py-1 text-[11px] text-destructive">{outcome.executionError}</p>
          ) : null}
        </div>
      )}

      {errorMessage ? <p role="alert" className="rounded border border-destructive/40 bg-destructive/10 px-2 py-1 text-[11px] text-destructive">{errorMessage}</p> : null}
    </div>
  );
}
