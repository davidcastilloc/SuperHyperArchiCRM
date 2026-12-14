import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { DataTable, StatusBadge } from '@shac/ui';
import { formatMinorUnits, INPUT_CLS, parseMajorToMinor, readApiError, type Phase2ViewProps } from './phase2-format';

interface ClinicalLabsRcmPanelProps {
  rpc: Phase2ViewProps['rpc'];
  mode: 'labs' | 'rcm';
  activePatientId: string;
  labs: Array<{ id: string; order_or_accession_no: string; modality_or_category: string; priority?: string; dicom_or_report_r2_key?: string | null; abnormal_flag: string; status: string }>;
  rcmClaims: Array<{ id: string; claim_or_check_number: string; total_charge_minor: number; patient_responsibility_minor: number; status: string }>;
  onStatus: (msg: string) => void;
  onError: (msg: string | null) => void;
}

/** Clinical Laboratory/Imaging (with priority + attachments) and RCM 837 claim scrubber (empty defaults). */
export function ClinicalLabsRcmPanel({ rpc, mode, activePatientId, labs, rcmClaims, onStatus, onError }: ClinicalLabsRcmPanelProps) {
  const queryClient = useQueryClient();
  const [labTitle, setLabTitle] = useState('');
  const [labPriority, setLabPriority] = useState<'ROUTINE' | 'URGENT' | 'STAT'>('ROUTINE');
  const [labAttachmentName, setLabAttachmentName] = useState('');
  const [rcmTitle, setRcmTitle] = useState('');
  const [rcmIcd10, setRcmIcd10] = useState('');
  const [insurerName, setInsurerName] = useState('');
  const [policyNumber, setPolicyNumber] = useState('');
  const [rcmCharge, setRcmCharge] = useState('');
  const [rcmPaid, setRcmPaid] = useState('');
  const [copayMajor, setCopayMajor] = useState('');
  const [deductibleMajor, setDeductibleMajor] = useState('');

  const labMutation = useMutation({
    mutationFn: async () => {
      if (!activePatientId) throw new Error('Selecciona un paciente activo.');
      const res = await rpc.api.clinical['labs-and-rcm'].$post({
        json: {
          clientMutationId: crypto.randomUUID(), kind: 'lab_order', patientPartyId: activePatientId,
          titleOrModality: labTitle.trim(), priority: labPriority,
          ...(labAttachmentName ? { attachmentName: labAttachmentName } : {}),
        },
      });
      if (!res.ok) throw await readApiError(res);
      return res.json();
    },
    onSuccess: (d) => {
      onError(null); setLabTitle(''); setLabAttachmentName('');
      void queryClient.invalidateQueries({ queryKey: ['clinical', 'overview'] });
      onStatus(`Orden de laboratorio/imagen ${(d as { accessionNo?: string }).accessionNo ?? ''} creada.`);
    },
    onError: (err: Error) => onError(err.message),
  });

  const rcmMutation = useMutation({
    mutationFn: async () => {
      if (!activePatientId) throw new Error('Selecciona un paciente activo.');
      const codes = rcmIcd10.split(',').map((s) => s.trim()).filter(Boolean);
      const res = await rpc.api.clinical['labs-and-rcm'].$post({
        json: {
          clientMutationId: crypto.randomUUID(), kind: 'rcm_claim', patientPartyId: activePatientId,
          titleOrModality: rcmTitle.trim(),
          totalChargeMinor: parseMajorToMinor(rcmCharge || '0'),
          insurerPaidMinor: parseMajorToMinor(rcmPaid || '0'),
          copayMinor: parseMajorToMinor(copayMajor || '0'),
          deductibleMinor: parseMajorToMinor(deductibleMajor || '0'),
          insurerName: insurerName.trim(),
          policyNumber: policyNumber.trim(),
          diagnosisCodes: codes,
        },
      });
      if (!res.ok) throw await readApiError(res);
      return res.json();
    },
    onSuccess: (d) => {
      onError(null); setRcmTitle(''); setRcmIcd10(''); setRcmCharge(''); setRcmPaid(''); setCopayMajor(''); setDeductibleMajor('');
      void queryClient.invalidateQueries({ queryKey: ['clinical', 'overview'] });
      onStatus(`Reclamo 837 ${(d as { claimNumber?: string }).claimNumber ?? ''} auditado.`);
    },
    onError: (err: Error) => onError(err.message),
  });

  if (mode === 'labs') {
    return (
      <div className="space-y-4">
        <form className="grid grid-cols-1 items-end gap-2.5 rounded-xl border border-border bg-card p-4 sm:grid-cols-4" onSubmit={(e) => { e.preventDefault(); if (labTitle.trim()) labMutation.mutate(); }}>
          <label className="space-y-1 text-xs">
            <span className="font-medium text-muted-foreground">Estudio / Modalidad</span>
            <input placeholder="Ej. Hematología Completa / RX Tórax" value={labTitle} onChange={(e) => setLabTitle(e.target.value)} className={`${INPUT_CLS} w-full`} required />
          </label>
          <label className="space-y-1 text-xs">
            <span className="font-medium text-muted-foreground">Prioridad</span>
            <select value={labPriority} onChange={(e) => setLabPriority(e.target.value as typeof labPriority)} className={`${INPUT_CLS} w-full`}>
              <option value="ROUTINE">Rutina</option><option value="URGENT">Urgente</option><option value="STAT">STAT</option>
            </select>
          </label>
          <label className="space-y-1 text-xs">
            <span className="font-medium text-muted-foreground">Adjunto (PDF / JPG / PNG)</span>
            <input type="file" accept=".pdf,.jpg,.jpeg,.png" onChange={(e) => setLabAttachmentName(e.target.files?.[0]?.name ?? '')} className="block w-full text-xs text-muted-foreground" />
          </label>
          <button type="submit" disabled={labMutation.isPending} className="inline-flex h-9 items-center justify-center rounded-md bg-primary px-4 text-xs font-medium text-primary-foreground">Solicitar Estudio</button>
        </form>
        <DataTable columns={[
          { id: 'acc', header: 'Orden', cell: (r) => <span className="font-mono text-xs">{r.order_or_accession_no}</span> },
          { id: 'mod', header: 'Estudio', cell: (r) => r.modality_or_category },
          { id: 'prio', header: 'Prioridad', cell: (r) => <StatusBadge label={r.priority ?? 'ROUTINE'} tone={r.priority === 'STAT' ? 'error' : r.priority === 'URGENT' ? 'warning' : 'info'} /> },
          { id: 'att', header: 'Adjunto', cell: (r) => <span className="font-mono text-[11px]">{r.dicom_or_report_r2_key ?? '—'}</span> },
          { id: 'st', header: 'Estado', cell: (r) => <StatusBadge label={r.status} tone="info" /> },
        ]} data={labs} getRowId={(r) => r.id} emptyTitle="Sin órdenes de laboratorio" />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <form className="grid grid-cols-1 items-end gap-2.5 rounded-xl border border-border bg-card p-4 sm:grid-cols-4" onSubmit={(e) => { e.preventDefault(); rcmMutation.mutate(); }}>
        <label className="space-y-1 text-xs"><span className="font-medium text-muted-foreground">Procedimiento / CPT</span><input placeholder="Ej. 99213 Consulta" value={rcmTitle} onChange={(e) => setRcmTitle(e.target.value)} className={`${INPUT_CLS} w-full`} required /></label>
        <label className="space-y-1 text-xs"><span className="font-medium text-muted-foreground">CIE-10 (coma)</span><input placeholder="Ej. R51.9" value={rcmIcd10} onChange={(e) => setRcmIcd10(e.target.value)} className={`${INPUT_CLS} w-full font-mono`} /></label>
        <label className="space-y-1 text-xs"><span className="font-medium text-muted-foreground">Aseguradora</span><input placeholder="Ej. Seguros / Payer" value={insurerName} onChange={(e) => setInsurerName(e.target.value)} className={`${INPUT_CLS} w-full`} /></label>
        <label className="space-y-1 text-xs"><span className="font-medium text-muted-foreground">N° Póliza</span><input placeholder="POL-0001" value={policyNumber} onChange={(e) => setPolicyNumber(e.target.value)} className={`${INPUT_CLS} w-full font-mono`} /></label>
        <label className="space-y-1 text-xs"><span className="font-medium text-muted-foreground">Cargo Total (USD)</span><input placeholder="120.00" value={rcmCharge} onChange={(e) => setRcmCharge(e.target.value)} className={`${INPUT_CLS} w-full font-mono tabular-nums`} required /></label>
        <label className="space-y-1 text-xs"><span className="font-medium text-muted-foreground">Cubierto Seguro (USD)</span><input placeholder="80.00" value={rcmPaid} onChange={(e) => setRcmPaid(e.target.value)} className={`${INPUT_CLS} w-full font-mono tabular-nums`} /></label>
        <div className="grid grid-cols-2 gap-1.5">
          <label className="space-y-1 text-xs"><span className="font-medium text-muted-foreground">Copago ($)</span><input placeholder="20.00" value={copayMajor} onChange={(e) => setCopayMajor(e.target.value)} className={`${INPUT_CLS} w-full font-mono`} /></label>
          <label className="space-y-1 text-xs"><span className="font-medium text-muted-foreground">Deducible ($)</span><input placeholder="20.00" value={deductibleMajor} onChange={(e) => setDeductibleMajor(e.target.value)} className={`${INPUT_CLS} w-full font-mono`} /></label>
        </div>
        <button type="submit" disabled={rcmMutation.isPending} className="inline-flex h-9 items-center justify-center rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground">Auditar 837</button>
      </form>
      <DataTable columns={[
        { id: 'no', header: 'Reclamo', cell: (r) => <span className="font-mono text-xs">{r.claim_or_check_number}</span> },
        { id: 'tot', header: 'Total', cell: (r) => <span className="font-mono tabular-nums">{formatMinorUnits(r.total_charge_minor, 'USD')}</span> },
        { id: 'pat', header: 'Copago Paciente', cell: (r) => <span className="font-mono tabular-nums">{formatMinorUnits(r.patient_responsibility_minor, 'USD')}</span> },
        { id: 'warn', header: 'Scrubber', cell: (r) => <StatusBadge label={r.status} tone={r.status === 'READY' ? 'success' : 'warning'} /> },
      ]} data={rcmClaims} getRowId={(r) => r.id} emptyTitle="Sin reclamos RCM" />
    </div>
  );
}
