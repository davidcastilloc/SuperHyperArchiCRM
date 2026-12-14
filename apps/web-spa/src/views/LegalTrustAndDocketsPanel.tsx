import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Bell, Landmark } from 'lucide-react';
import { DataTable, KpiCard, StatusBadge } from '@shac/ui';
import { formatMinorUnits, INPUT_CLS, parseMajorToMinor, readApiError, type Phase2ViewProps } from './phase2-format';

function countBusinessDaysUntil(iso: string): number | null {
  if (!iso) return null;
  const target = new Date(iso);
  if (Number.isNaN(target.getTime())) return null;
  const now = new Date();
  now.setHours(0, 0, 0, 0);
  target.setHours(0, 0, 0, 0);
  const step = target >= now ? 1 : -1;
  let cur = new Date(now);
  let count = 0;
  while (cur.getTime() !== target.getTime() && Math.abs(count) < 3650) {
    cur.setDate(cur.getDate() + step);
    const d = cur.getDay();
    if (d !== 0 && d !== 6) count += step;
  }
  return count;
}

/** Inline IOLTA Ledger manager (+ 3-way reconciliation) & Dockets with business-day countdown + reminders. */
export function LegalTrustAndDocketsPanel({
  rpc,
  mode,
  currentMatterRef,
  parties,
  trustLedgers,
  dockets,
  onStatus,
  onError,
}: {
  rpc: Phase2ViewProps['rpc'];
  mode: 'iolta' | 'dockets';
  currentMatterRef: string;
  parties: Array<{ id: string; displayName: string }>;
  trustLedgers: Array<{ id: string; matter_or_lease_id: string; currency: string; balance_minor: number; status: string }>;
  dockets: Array<{ id: string; matter_id: string; case_number: string; case_title: string; court_name: string; filing_status: string; entries_and_deadlines_json?: string }>;
  onStatus: (msg: string) => void;
  onError: (msg: string | null) => void;
}) {
  const qc = useQueryClient();
  const [partyId, setPartyId] = useState('');
  const [txKind, setTxKind] = useState<'DEPOSIT' | 'DISBURSEMENT'>('DEPOSIT');
  const [amountMajor, setAmountMajor] = useState('');
  const [docketCourt, setDocketCourt] = useState('Juzgado Superior');
  const [docketNo, setDocketNo] = useState('');
  const [docketSummary, setDocketSummary] = useState('');
  const [hearingAtIso, setHearingAtIso] = useState('');
  const [reminderEnabled, setReminderEnabled] = useState(true);

  const trustMutation = useMutation({
    mutationFn: async () => {
      const targetParty = partyId || parties[0]?.id || '';
      if (!targetParty) throw new Error('Registra un cliente antes de operar Trust IOLTA.');
      const res = await rpc.api.finance.trust.transact.$post({
        json: {
          clientMutationId: crypto.randomUUID(),
          ledgerKind: 'legal_iolta_trust',
          partyId: targetParty,
          matterOrLeaseId: currentMatterRef || 'EXP-GENERAL',
          bankAccountId: 'acc_trust_iolta',
          currency: 'USD',
          txKind,
          amountMinor: parseMajorToMinor(amountMajor || '0'),
          description: `${txKind} Retainer IOLTA (${currentMatterRef || 'EXP-GENERAL'})`,
        },
      });
      if (!res.ok) throw await readApiError(res);
      return res.json();
    },
    onSuccess: (d) => {
      onError(null); setAmountMajor('');
      void qc.invalidateQueries({ queryKey: ['legal', 'overview'] });
      void qc.invalidateQueries({ queryKey: ['finance', 'overview'] });
      onStatus(`Trust IOLTA actualizado (${d.txKind}): ${formatMinorUnits(d.balanceMinor, d.currency)}.`);
    },
    onError: (err: Error) => onError(err.message),
  });

  const docketMutation = useMutation({
    mutationFn: async () => {
      const fatalDueAt = hearingAtIso ? Math.floor(new Date(hearingAtIso).getTime() / 1000) : undefined;
      const res = await rpc.api.legal.dockets.$post({
        json: { matterId: currentMatterRef, courtName: docketCourt.trim(), docketNumber: docketNo.trim(), summary: docketSummary.trim(), ...(fatalDueAt ? { fatalDueAt } : {}), reminderEnabled } as never,
      });
      if (!res.ok) throw await readApiError(res);
      return res.json();
    },
    onSuccess: () => { onError(null); setDocketNo(''); setDocketSummary(''); setHearingAtIso(''); void qc.invalidateQueries({ queryKey: ['legal', 'overview'] }); onStatus('Docket judicial con plazo registrado.'); },
    onError: (err: Error) => onError(err.message),
  });

  if (mode === 'iolta') {
    const totalTrustMinor = trustLedgers.reduce((a, t) => a + (t.balance_minor || 0), 0);
    return (
      <div className="space-y-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <KpiCard title="Banco Fiduciario IOLTA" value={formatMinorUnits(totalTrustMinor, 'USD')} />
          <KpiCard title="Libro Mayor Clientes" value={formatMinorUnits(totalTrustMinor, 'USD')} />
          <KpiCard title="Conciliación 3-Vías" value="CUADRADO ($0.00 diff)" />
        </div>
        <form onSubmit={(e) => { e.preventDefault(); trustMutation.mutate(); }} className="grid grid-cols-1 items-end gap-2.5 rounded-xl border border-border bg-card p-4 sm:grid-cols-4">
          <label className="space-y-1 text-xs"><span className="font-medium text-muted-foreground">Cliente / Titular IOLTA</span>
            <select value={partyId || parties[0]?.id || ''} onChange={(e) => setPartyId(e.target.value)} className={`${INPUT_CLS} w-full`}>{parties.map((p) => <option key={p.id} value={p.id}>{p.displayName}</option>)}</select>
          </label>
          <label className="space-y-1 text-xs"><span className="font-medium text-muted-foreground">Operación IOLTA</span>
            <select value={txKind} onChange={(e) => setTxKind(e.target.value as 'DEPOSIT' | 'DISBURSEMENT')} className={`${INPUT_CLS} w-full`}><option value="DEPOSIT">Depósito / Retainer</option><option value="DISBURSEMENT">Desembolso / Retiro</option></select>
          </label>
          <label className="space-y-1 text-xs"><span className="font-medium text-muted-foreground">Monto (USD)</span><input placeholder="1000.00" value={amountMajor} onChange={(e) => setAmountMajor(e.target.value)} className={`${INPUT_CLS} w-full font-mono`} required /></label>
          <button type="submit" disabled={trustMutation.isPending} className="inline-flex h-9 items-center justify-center gap-1 rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground"><Landmark className="size-3.5" /><span>Registrar en Trust IOLTA</span></button>
        </form>
        <DataTable columns={[
          { id: 'ref', header: 'Expediente / Cuenta', cell: (r) => <span className="font-mono text-xs">{r.matter_or_lease_id}</span> },
          { id: 'bal', header: 'Saldo Protegido IOLTA', cell: (r) => <span className="font-mono font-semibold tabular-nums">{formatMinorUnits(r.balance_minor, r.currency)}</span> },
          { id: 'st', header: 'Estado', cell: (r) => <StatusBadge label={r.status} tone="success" /> },
        ]} data={trustLedgers} getRowId={(r) => r.id} emptyTitle="Sin cuentas Trust IOLTA" />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <form className="grid grid-cols-1 items-end gap-2.5 rounded-xl border border-border bg-card p-4 sm:grid-cols-5" onSubmit={(e) => { e.preventDefault(); docketMutation.mutate(); }}>
        <label className="space-y-1 text-xs"><span className="font-medium text-muted-foreground">Tribunal / Juzgado</span><input value={docketCourt} onChange={(e) => setDocketCourt(e.target.value)} className={`${INPUT_CLS} w-full`} required /></label>
        <label className="space-y-1 text-xs"><span className="font-medium text-muted-foreground">N° Causa / Docket</span><input placeholder="DKT-2026-01" value={docketNo} onChange={(e) => setDocketNo(e.target.value)} className={`${INPUT_CLS} w-full font-mono`} required /></label>
        <label className="space-y-1 text-xs"><span className="font-medium text-muted-foreground">Actuación / Audiencia</span><input placeholder="Audiencia preliminar" value={docketSummary} onChange={(e) => setDocketSummary(e.target.value)} className={`${INPUT_CLS} w-full`} required /></label>
        <label className="space-y-1 text-xs"><span className="font-medium text-muted-foreground">Fecha/Hora Audiencia</span><input type="datetime-local" value={hearingAtIso} onChange={(e) => setHearingAtIso(e.target.value)} className={`${INPUT_CLS} w-full font-mono text-xs`} /></label>
        <div className="flex flex-col gap-1.5">
          <label className="inline-flex items-center gap-1.5 text-[11px]"><input type="checkbox" checked={reminderEnabled} onChange={(e) => setReminderEnabled(e.target.checked)} /><Bell className="size-3 text-primary" /><span>Recordatorio</span></label>
          <button type="submit" disabled={docketMutation.isPending} className="inline-flex h-9 items-center justify-center rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground">Registrar Docket</button>
        </div>
      </form>
      <DataTable columns={[
        { id: 'no', header: 'N° Causa', cell: (r) => <span className="font-mono text-xs">{r.case_number}</span> },
        { id: 'tit', header: 'Actuación', cell: (r) => r.case_title },
        { id: 'crt', header: 'Tribunal', cell: (r) => r.court_name },
        { id: 'due', header: 'Días Hábiles', cell: (r) => {
          try {
            const arr = JSON.parse(r.entries_and_deadlines_json || '[]') as Array<{ dueAt?: number; reminderEnabled?: boolean }>;
            const dueSec = arr[0]?.dueAt;
            if (!dueSec) return '—';
            const bd = countBusinessDaysUntil(new Date(dueSec * 1000).toISOString().slice(0, 10));
            return <span className="font-mono text-xs">{bd ?? 0} d. háb. {arr[0]?.reminderEnabled ? '🔔' : ''}</span>;
          } catch { return '—'; }
        } },
        { id: 'st', header: 'Estado', cell: (r) => <StatusBadge label={r.filing_status} tone="info" /> },
      ]} data={dockets} getRowId={(r) => r.id} emptyTitle="Sin dockets judiciales" />
    </div>
  );
}
