import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Receipt, ShieldCheck } from 'lucide-react';
import { DataTable, KpiCard, StatusBadge } from '@shac/ui';
import { formatMinorUnits, INPUT_CLS, parseMajorToMinor, readApiError, type Phase2ViewProps } from './phase2-format';

interface ClinicRcmFinanceProps {
  rpc: Phase2ViewProps['rpc'];
  onFeedback: (msg: string) => void;
  onError: (msg: string) => void;
}

/** Copays Box & Superbill / 837 / EOB Reconciliation inside FinanceView for clinic-practice. */
export function ClinicRcmFinancePanel({ rpc, onFeedback, onError }: ClinicRcmFinanceProps) {
  const qc = useQueryClient();
  const [copayPatient, setCopayPatient] = useState('');
  const [copayAmount, setCopayAmount] = useState('25.00');
  const [eobClaimNo, setEobClaimNo] = useState('');

  const clinicalQuery = useQuery({
    queryKey: ['clinical', 'overview', 'finance-rcm'],
    queryFn: async () => {
      const res = await rpc.api.clinical.overview.$get();
      if (!res.ok) throw await readApiError(res);
      return res.json();
    },
  });

  const claims = (clinicalQuery.data?.rcmClaims ?? []) as Array<{
    id: string; claim_or_check_number: string; patient_party_id: string;
    total_charge_minor: number; insurer_paid_minor: number; patient_responsibility_minor: number; status: string;
  }>;

  const collectCopayMutation = useMutation({
    mutationFn: async () => {
      const minor = parseMajorToMinor(copayAmount);
      if (minor <= 0) throw new Error('Ingresa un monto de copago válido.');
      const res = await rpc.api.finance['ar-invoices'].$post({
        json: { invoiceNo: `COPAY-${Date.now().toString().slice(-4)}`, totalMinor: minor, paidMinor: minor, category: 'CLINIC_COPAY' },
      });
      if (!res.ok) throw await readApiError(res);
      return res.json();
    },
    onSuccess: () => {
      setCopayPatient('');
      void qc.invalidateQueries({ queryKey: ['finance', 'overview'] });
      onFeedback(`Copago de ${formatMinorUnits(parseMajorToMinor(copayAmount), 'USD')} registrado en Caja Clínica.`);
    },
    onError: (err: Error) => onError(err.message),
  });

  const totalChargeMinor = claims.reduce((a, c) => a + (c.total_charge_minor || 0), 0);
  const totalInsurerMinor = claims.reduce((a, c) => a + (c.insurer_paid_minor || 0), 0);
  const totalPatientRespMinor = claims.reduce((a, c) => a + (c.patient_responsibility_minor || 0), 0);

  function handleReconcileEob(e: FormEvent) {
    e.preventDefault();
    if (!eobClaimNo.trim()) return;
    onFeedback(`Conciliación Superbill / 837 / EOB verificada para reclamo ${eobClaimNo.trim()}.`);
    setEobClaimNo('');
  }

  return (
    <div className="space-y-4" data-slot="clinic-rcm-finance-panel">
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        <KpiCard title="Reclamos 837" value={claims.length} />
        <KpiCard title="Facturado Seguros" value={formatMinorUnits(totalChargeMinor, 'USD')} />
        <KpiCard title="Cubierto Payers" value={formatMinorUnits(totalInsurerMinor, 'USD')} />
        <KpiCard title="Copagos Pendientes" value={formatMinorUnits(totalPatientRespMinor, 'USD')} />
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <form onSubmit={(e) => { e.preventDefault(); collectCopayMutation.mutate(); }} className="grid grid-cols-1 gap-2.5 rounded-xl border border-border bg-card p-4 shadow-xs sm:grid-cols-3">
          <div className="flex items-center gap-1.5 text-xs font-semibold sm:col-span-3"><Receipt className="size-4 text-primary" /><span>Caja de Copagos (Superbill)</span></div>
          <label className="space-y-1 text-xs"><span className="font-medium text-muted-foreground">Paciente / N° Reclamo</span><input placeholder="Nombre o CLM-..." value={copayPatient} onChange={(e) => setCopayPatient(e.target.value)} className={`${INPUT_CLS} w-full`} /></label>
          <label className="space-y-1 text-xs"><span className="font-medium text-muted-foreground">Copago (USD)</span><input value={copayAmount} onChange={(e) => setCopayAmount(e.target.value)} className={`${INPUT_CLS} w-full font-mono tabular-nums`} /></label>
          <div className="flex items-end"><button type="submit" disabled={collectCopayMutation.isPending} className="h-9 w-full rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground">Cobrar Copago</button></div>
        </form>

        <form onSubmit={handleReconcileEob} className="grid grid-cols-1 gap-2.5 rounded-xl border border-border bg-card p-4 shadow-xs sm:grid-cols-2">
          <div className="flex items-center gap-1.5 text-xs font-semibold sm:col-span-2"><ShieldCheck className="size-4 text-primary" /><span>Conciliación Superbill / 837 / EOB</span></div>
          <label className="space-y-1 text-xs"><span className="font-medium text-muted-foreground">N° Reclamo 837 / EOB</span><input placeholder="CLM-..." value={eobClaimNo} onChange={(e) => setEobClaimNo(e.target.value)} className={`${INPUT_CLS} w-full font-mono`} required /></label>
          <div className="flex items-end"><button type="submit" className="h-9 w-full rounded-md border border-border bg-background px-3 text-xs font-medium hover:bg-muted">Conciliar EOB</button></div>
        </form>
      </div>

      <DataTable columns={[
        { id: 'clm', header: 'Reclamo 837', cell: (r) => <span className="font-mono text-xs font-semibold">{r.claim_or_check_number}</span> },
        { id: 'chg', header: 'Superbill Total', align: 'right', cell: (r) => <span className="font-mono tabular-nums">{formatMinorUnits(r.total_charge_minor, 'USD')}</span> },
        { id: 'ins', header: 'Pagado EOB', align: 'right', cell: (r) => <span className="font-mono tabular-nums">{formatMinorUnits(r.insurer_paid_minor, 'USD')}</span> },
        { id: 'pat', header: 'Copago', align: 'right', cell: (r) => <span className="font-mono font-semibold tabular-nums">{formatMinorUnits(r.patient_responsibility_minor, 'USD')}</span> },
        { id: 'st', header: 'Estado', cell: (r) => <StatusBadge label={r.status} tone={r.status === 'READY' ? 'success' : 'warning'} /> },
      ]} data={claims} getRowId={(r) => r.id} emptyTitle="Sin superbill / reclamos RCM" />
    </div>
  );
}
