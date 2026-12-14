import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { FileCheck2, Landmark } from 'lucide-react';
import { DataTable, KpiCard, StatusBadge } from '@shac/ui';
import { formatMinorUnits, INPUT_CLS, parseMajorToMinor, readApiError, type Phase2ViewProps } from './phase2-format';

interface LegalBillingFinanceProps {
  rpc: Phase2ViewProps['rpc'];
  parties: Array<{ id: string; displayName: string }>;
  trustLedgers: Array<{ id: string; party_id?: string; matter_or_lease_id: string; currency: string; balance_minor: number }>;
  onFeedback: (msg: string) => void;
  onError: (msg: string) => void;
}

/** Fee Invoices / LEDES AR converter from approved legal time entries + Trust IOLTA retainer draw. */
export function LegalBillingFinancePanel({ rpc, parties, trustLedgers, onFeedback, onError }: LegalBillingFinanceProps) {
  const qc = useQueryClient();
  const [selectedMatter, setSelectedMatter] = useState('');
  const [applyRetainer, setApplyRetainer] = useState(true);
  const [customInvoiceMajor, setCustomInvoiceMajor] = useState('');

  const legalQuery = useQuery({
    queryKey: ['legal', 'overview', 'finance-billing'],
    queryFn: async () => {
      const res = await rpc.api.legal.overview.$get();
      if (!res.ok) throw await readApiError(res);
      return res.json();
    },
  });

  const timeEntries = (legalQuery.data?.timeEntries ?? []) as Array<{ id: string; matter_id: string; duration_minutes: number; amount_minor: number; is_billable?: number; description: string; status: string }>;
  const billableEntries = timeEntries.filter((t) => t.is_billable !== 0 && (!selectedMatter || t.matter_id === selectedMatter));
  const billableTotalMinor = billableEntries.reduce((a, t) => a + (t.amount_minor || 0), 0);
  const invoiceMinor = customInvoiceMajor.trim() ? parseMajorToMinor(customInvoiceMajor) : billableTotalMinor;
  const matterKey = selectedMatter || billableEntries[0]?.matter_id || 'EXP-LEGAL';
  const matchedTrust = trustLedgers.find((l) => l.matter_or_lease_id === matterKey);

  const issueInvoiceMutation = useMutation({
    mutationFn: async () => {
      if (invoiceMinor <= 0) throw new Error('Sin horas facturables o monto positivo para emitir minuta.');
      const retainerUsed = applyRetainer && matchedTrust ? Math.min(matchedTrust.balance_minor, invoiceMinor) : 0;
      const res = await rpc.api.finance['ar-invoices'].$post({
        json: { invoiceNo: `LEDES-${matterKey}-${Date.now().toString().slice(-4)}`, partyId: matchedTrust?.party_id || parties[0]?.id, totalMinor: invoiceMinor, paidMinor: retainerUsed, category: 'LEGAL_FEES_LEDES' },
      });
      if (!res.ok) throw await readApiError(res);
      if (retainerUsed > 0 && matchedTrust) {
        await rpc.api.finance.trust.transact.$post({
          json: {
            clientMutationId: crypto.randomUUID(), ledgerId: matchedTrust.id, ledgerKind: 'legal_iolta_trust',
            partyId: matchedTrust.party_id || parties[0]?.id || 'pty_legal', matterOrLeaseId: matterKey,
            bankAccountId: 'acc_trust_iolta', currency: 'USD', txKind: 'DISBURSEMENT', amountMinor: retainerUsed,
            description: `Aplicación retainer a Minuta AR ${matterKey}`,
          },
        });
      }
      return { invoiceMinor, retainerUsed };
    },
    onSuccess: (d) => {
      void qc.invalidateQueries({ queryKey: ['finance', 'overview'] });
      void qc.invalidateQueries({ queryKey: ['legal', 'overview'] });
      onFeedback(`Minuta AR/LEDES emitida por ${formatMinorUnits(d.invoiceMinor, 'USD')} (Retainer IOLTA aplicado: ${formatMinorUnits(d.retainerUsed, 'USD')}).`);
    },
    onError: (err: Error) => onError(err.message),
  });

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    issueInvoiceMutation.mutate();
  }

  return (
    <div className="space-y-4" data-slot="legal-billing-finance-panel">
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
        <KpiCard title="Horas Facturables Pendientes" value={formatMinorUnits(billableTotalMinor, 'USD')} />
        <KpiCard title="Saldo Retainer IOLTA" value={formatMinorUnits(matchedTrust?.balance_minor ?? 0, 'USD')} />
        <KpiCard title="Registros Aprobados" value={billableEntries.length} />
      </div>

      <form onSubmit={handleSubmit} className="grid grid-cols-1 items-end gap-3 rounded-xl border border-border bg-card p-4 shadow-xs sm:grid-cols-4">
        <label className="space-y-1 text-xs"><span className="font-medium text-muted-foreground">Expediente</span>
          <select value={selectedMatter} onChange={(e) => setSelectedMatter(e.target.value)} className={`${INPUT_CLS} w-full`}>
            <option value="">Todos los expedientes</option>
            {Array.from(new Set(timeEntries.map((t) => t.matter_id))).map((m) => <option key={m} value={m}>{m}</option>)}
          </select>
        </label>
        <label className="space-y-1 text-xs"><span className="font-medium text-muted-foreground">Monto Minuta AR / LEDES ($)</span><input placeholder={(billableTotalMinor / 100).toFixed(2)} value={customInvoiceMajor} onChange={(e) => setCustomInvoiceMajor(e.target.value)} className={`${INPUT_CLS} w-full font-mono`} /></label>
        <label className="inline-flex items-center gap-2 text-xs pb-2"><input type="checkbox" checked={applyRetainer} onChange={(e) => setApplyRetainer(e.target.checked)} /><Landmark className="size-3.5 text-primary" /><span>Aplicar Retainer IOLTA</span></label>
        <button type="submit" disabled={issueInvoiceMutation.isPending} className="inline-flex h-9 items-center justify-center gap-1.5 rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground"><FileCheck2 className="size-3.5" /><span>Emitir Minuta AR / LEDES</span></button>
      </form>

      <DataTable columns={[
        { id: 'mat', header: 'Expediente', cell: (r) => <span className="font-mono text-xs">{r.matter_id}</span> },
        { id: 'desc', header: 'Narrativa', cell: (r) => r.description },
        { id: 'min', header: 'Duración', align: 'right', cell: (r) => <span className="font-mono tabular-nums">{r.duration_minutes}m</span> },
        { id: 'amt', header: 'Facturable', align: 'right', cell: (r) => <span className="font-mono font-semibold tabular-nums">{formatMinorUnits(r.amount_minor, 'USD')}</span> },
        { id: 'st', header: 'Estado', cell: (r) => <StatusBadge label={r.status} tone="success" /> },
      ]} data={billableEntries} getRowId={(r) => r.id} emptyTitle="Sin horas facturables para minutas" />
    </div>
  );
}
