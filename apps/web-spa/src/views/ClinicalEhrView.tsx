import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Activity, Check, FileText, FlaskConical, Pill, Printer, ShieldAlert, Stethoscope, UserPlus } from 'lucide-react';
import { useState } from 'react';
import { DataTable, PageHeader, SegmentedTabs, StatusBadge } from '@shac/ui';
import { ClinicalAiScribeModal } from './ClinicalAiScribeModal';
import { ClinicalLabsRcmPanel } from './ClinicalLabsRcmPanel';
import { ClinicalOdontogramPanel } from './ClinicalOdontogramPanel';
import { INPUT_CLS, readApiError, type Phase2ViewProps } from './phase2-format';

type TabId = 'vitals' | 'odontogram' | 'soap' | 'erx' | 'labs' | 'rcm';

function formatVitalsBadges(vitalsJson: string): string {
  try {
    const v = JSON.parse(vitalsJson || '{}') as Record<string, number | undefined>;
    return `PA ${v.bpSystolic ?? '—'}/${v.bpDiastolic ?? '—'} · FC ${v.heartRate ?? '—'} · FR ${v.respiratoryRate ?? '—'} · ${v.tempC ?? '—'}°C · SpO2 ${v.spo2Pct ?? '—'}%${v.bmi ? ` · IMC ${v.bmi}` : ''}`;
  } catch { return vitalsJson; }
}

/** Clinical EHR Workspace: Baseline Allergies/Meds, empty-default Vitals + BMI, SOAP editor, eRx PDF & Labs/RCM. */
export function ClinicalEhrView({ rpc, vocabulary }: Phase2ViewProps) {
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<TabId>('vitals');
  const [scribeOpen, setScribeOpen] = useState(false);
  const [selectedPatientId, setSelectedPatientId] = useState('');
  const [newPatientName, setNewPatientName] = useState('');
  const [showNewPatient, setShowNewPatient] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [chartKind, setChartKind] = useState<'allergy' | 'medical_history' | 'medication' | 'care_plan'>('allergy');
  const [chartTitle, setChartTitle] = useState('');
  const [soapSubj, setSoapSubj] = useState('');
  const [soapObj, setSoapObj] = useState('');
  const [soapAssess, setSoapAssess] = useState('');
  const [soapPlan, setSoapPlan] = useState('');
  const [rxName, setRxName] = useState('');
  const [rxDose, setRxDose] = useState('');
  const [rxSig, setRxSig] = useState('');

  const partiesQuery = useQuery({
    queryKey: ['customers', 'parties', 'clinical-patients'],
    queryFn: async () => { const res = await rpc.api.customers.parties.$get({ query: { limit: '100' } }); if (!res.ok) throw await readApiError(res); return res.json(); },
  });
  const overviewQuery = useQuery({
    queryKey: ['clinical', 'overview'],
    queryFn: async () => { const res = await rpc.api.clinical.overview.$get(); if (!res.ok) throw await readApiError(res); return res.json(); },
  });

  const allParties = partiesQuery.data?.items ?? [];
  const patients = allParties.filter((p) => p.rolesMask.includes('patient') || p.rolesMask.includes('customer'));
  const activePatientId = selectedPatientId || patients[0]?.id || '';
  const patientMap = new Map(allParties.map((p) => [p.id, p.displayName]));

  const createPatientMutation = useMutation({
    mutationFn: async () => {
      const res = await rpc.api.customers.parties.$post({ json: { clientMutationId: crypto.randomUUID(), displayName: newPatientName.trim(), partyKind: 'person', rolesMask: ['patient'] } });
      if (!res.ok) throw await readApiError(res);
      return res.json();
    },
    onSuccess: (p) => { setErrorMsg(null); setNewPatientName(''); setShowNewPatient(false); setSelectedPatientId(p.id); void queryClient.invalidateQueries({ queryKey: ['customers', 'parties'] }); setStatusMsg(`${vocabulary.partySingular} ${p.displayName} registrado.`); },
    onError: (err: Error) => setErrorMsg(err.message),
  });

  const chartMutation = useMutation({
    mutationFn: async (override?: { itemKind: 'allergy' | 'medical_history' | 'medication' | 'care_plan' | 'odontogram_tooth'; title: string; severity?: string }) => {
      if (!activePatientId) throw new Error('Selecciona un paciente activo.');
      const res = await rpc.api.clinical['chart-items'].$post({ json: { patientPartyId: activePatientId, itemKind: override?.itemKind ?? chartKind, title: (override?.title ?? chartTitle).trim(), ...(override?.severity ? { severity: override.severity } : {}) } as never });
      if (!res.ok) throw await readApiError(res);
      return res.json();
    },
    onSuccess: (_d, vars) => { setErrorMsg(null); if (!vars) setChartTitle(''); void queryClient.invalidateQueries({ queryKey: ['clinical', 'overview'] }); setStatusMsg(vars ? 'Registro odontológico guardado en historia clínica.' : 'Antecedente clínico guardado en historia basal.'); },
    onError: (err: Error) => setErrorMsg(err.message),
  });

  const createSoapMutation = useMutation({
    mutationFn: async () => {
      if (!activePatientId) throw new Error('Selecciona un paciente activo.');
      const res = await rpc.api.clinical.notes.$post({ json: { patientPartyId: activePatientId, subjective: soapSubj.trim(), objective: soapObj.trim(), assessment: soapAssess.trim(), plan: soapPlan.trim(), icd10: [] } });
      if (!res.ok) throw await readApiError(res);
      return res.json();
    },
    onSuccess: () => { setErrorMsg(null); setSoapSubj(''); setSoapObj(''); setSoapAssess(''); setSoapPlan(''); void queryClient.invalidateQueries({ queryKey: ['clinical', 'overview'] }); setStatusMsg('Nota SOAP guardada como DRAFT.'); },
    onError: (err: Error) => setErrorMsg(err.message),
  });

  const signNoteMutation = useMutation({
    mutationFn: async (noteId: string) => {
      const res = await rpc.api.clinical.notes[':id'].sign.$post({ param: { id: noteId } }, { init: { body: JSON.stringify({}), headers: { 'content-type': 'application/json' } } });
      if (!res.ok) throw await readApiError(res);
      return res.json();
    },
    onSuccess: () => { setErrorMsg(null); setStatusMsg('Nota clínica SOAP revisada y firmada (SIGNED).'); void queryClient.invalidateQueries({ queryKey: ['clinical', 'overview'] }); },
    onError: (err: Error) => setErrorMsg(err.message),
  });

  const rxMutation = useMutation({
    mutationFn: async () => {
      if (!activePatientId) throw new Error('Selecciona un paciente activo.');
      const res = await rpc.api.clinical.prescriptions.$post({ json: { clientMutationId: crypto.randomUUID(), patientPartyId: activePatientId, medicationName: rxName, dosage: rxDose, sigInstructions: rxSig } });
      if (!res.ok) throw await readApiError(res);
      return res.json();
    },
    onSuccess: () => { setErrorMsg(null); setRxName(''); setRxDose(''); setRxSig(''); void queryClient.invalidateQueries({ queryKey: ['clinical', 'overview'] }); setStatusMsg('Receta electrónica eRx transmitida.'); },
    onError: (err: Error) => setErrorMsg(err.message),
  });

  const encounters = (overviewQuery.data?.encounters ?? []) as Array<{ id: string; patient_party_id: string; chief_complaint: string; vitals_json: string; status: string }>;
  const notes = (overviewQuery.data?.notes ?? []) as Array<{ id: string; patient_party_id: string; subjective: string; assessment: string; plan?: string; status: string }>;
  const prescriptions = (overviewQuery.data?.prescriptions ?? []) as Array<{ id: string; patient_party_id?: string; prescriber_staff_id?: string; medication_name: string; dosage: string; sig_instructions: string; status: string }>;
  const labs = (overviewQuery.data?.labs ?? []) as Array<{ id: string; order_or_accession_no: string; modality_or_category: string; priority?: string; dicom_or_report_r2_key?: string | null; abnormal_flag: string; status: string }>;
  const rcmClaims = (overviewQuery.data?.rcmClaims ?? []) as Array<{ id: string; claim_or_check_number: string; total_charge_minor: number; patient_responsibility_minor: number; status: string }>;
  const chartItems = ((overviewQuery.data as { chartItems?: Array<{ id: string; patient_party_id: string; item_kind: string; title: string; severity?: string | null }> } | undefined)?.chartItems ?? []).filter((c) => !activePatientId || c.patient_party_id === activePatientId);
  const basalChartItems = chartItems.filter((c) => c.item_kind !== 'odontogram_tooth');

  return (
    <section className="space-y-4">
      <PageHeader
        title={`Historia Clínica EHR · ${vocabulary.partyPlural}`}
        description="Signos vitales, Alergias/Medicación basal, AI Scribe SOAP (borrador -> firma), eRx PDF, Laboratorio y RCM."
        actions={<button type="button" onClick={() => setScribeOpen(true)} className="inline-flex h-9 items-center gap-1.5 rounded-md bg-primary px-3.5 text-xs font-semibold text-primary-foreground shadow-xs"><Stethoscope className="size-3.5" /><span>Nueva Consulta + AI Scribe</span></button>}
      />

      <div className="flex flex-wrap items-end justify-between gap-3 rounded-xl border border-border bg-card p-3.5 shadow-xs">
        <label className="min-w-60 flex-1 space-y-1 text-xs">
          <span className="font-medium text-muted-foreground">{vocabulary.partySingular} Activo</span>
          <select value={activePatientId} onChange={(e) => setSelectedPatientId(e.target.value)} className={`${INPUT_CLS} w-full`}>
            {patients.length === 0 ? <option value="">Sin pacientes — registra uno</option> : null}
            {patients.map((p) => <option key={p.id} value={p.id}>{p.displayName}</option>)}
          </select>
        </label>
        <button type="button" onClick={() => setShowNewPatient((v) => !v)} className="inline-flex h-9 items-center gap-1.5 rounded-md border border-border px-3 text-xs font-medium hover:bg-muted"><UserPlus className="size-3.5" /><span>Registrar {vocabulary.partySingular}</span></button>
      </div>

      {showNewPatient ? (
        <form onSubmit={(e) => { e.preventDefault(); if (newPatientName.trim()) createPatientMutation.mutate(); }} className="flex gap-2 rounded-xl border border-border bg-card p-3">
          <input value={newPatientName} onChange={(e) => setNewPatientName(e.target.value)} placeholder={`Nombre del ${vocabulary.partySingular.toLowerCase()}`} className={`${INPUT_CLS} flex-1`} />
          <button type="submit" disabled={createPatientMutation.isPending} className="h-9 rounded-md bg-primary px-4 text-xs font-medium text-primary-foreground">Guardar</button>
        </form>
      ) : null}

      <div className="rounded-xl border border-border bg-card p-3.5 shadow-xs">
        <form onSubmit={(e) => { e.preventDefault(); if (chartTitle.trim()) chartMutation.mutate(undefined); }} className="flex flex-wrap items-end gap-2">
          <label className="space-y-1 text-xs"><span className="font-medium text-muted-foreground">Historia Basal</span>
            <select value={chartKind} onChange={(e) => setChartKind(e.target.value as typeof chartKind)} className={`${INPUT_CLS}`}>
              <option value="allergy">Alergia</option><option value="medical_history">Antecedente</option><option value="medication">Medicación Activa</option><option value="care_plan">Plan Terapéutico</option>
            </select>
          </label>
          <input value={chartTitle} onChange={(e) => setChartTitle(e.target.value)} placeholder="Ej. Penicilina / Hipertensión / Losartán 50mg" className={`${INPUT_CLS} min-w-56 flex-1`} />
          <button type="submit" disabled={chartMutation.isPending} className="h-9 rounded-md border border-border bg-background px-3 text-xs font-medium hover:bg-muted">+ Agregar a Historia</button>
        </form>
        {basalChartItems.length > 0 ? (
          <div className="mt-2.5 flex flex-wrap gap-1.5">
            {basalChartItems.map((ci) => <StatusBadge key={ci.id} label={`${ci.item_kind === 'allergy' ? 'Alergia' : ci.item_kind === 'medication' ? 'Medicación' : ci.item_kind === 'care_plan' ? 'Plan' : 'Antecedente'}: ${ci.title}`} tone={ci.item_kind === 'allergy' ? 'warning' : 'info'} />)}
          </div>
        ) : <p className="mt-2 text-[11px] text-muted-foreground">Sin alergias, antecedentes ni medicación activa registrada.</p>}
      </div>

      {errorMsg ? <div role="alert" className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">{errorMsg}</div> : null}
      {statusMsg ? <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs font-medium text-emerald-700 dark:text-emerald-300">{statusMsg}</div> : null}

      <SegmentedTabs activeId={tab} onSelect={(v) => setTab(v as TabId)} tabs={[
        { id: 'vitals', label: 'Signos & Espera', count: encounters.length, icon: <Activity className="size-3.5" /> },
        { id: 'odontogram', label: 'Odontograma', count: chartItems.filter((c) => c.item_kind === 'odontogram_tooth').length, icon: <Stethoscope className="size-3.5" /> },
        { id: 'soap', label: 'Notas SOAP', count: notes.length, icon: <FileText className="size-3.5" /> },
        { id: 'erx', label: 'Recetas eRx', count: prescriptions.length, icon: <Pill className="size-3.5" /> },
        { id: 'labs', label: 'Lab & Imagen', count: labs.length, icon: <FlaskConical className="size-3.5" /> },
        { id: 'rcm', label: 'Seguros RCM', count: rcmClaims.length, icon: <ShieldAlert className="size-3.5" /> },
      ]} />

      {tab === 'vitals' ? (
        <DataTable columns={[
          { id: 'pat', header: vocabulary.partySingular, cell: (r) => <span className="text-xs font-medium">{patientMap.get(r.patient_party_id) ?? r.patient_party_id}</span> },
          { id: 'cc', header: 'Motivo', cell: (r) => r.chief_complaint },
          { id: 'vit', header: 'Signos Vitales', cell: (r) => <span className="font-mono text-[11px] text-muted-foreground">{formatVitalsBadges(r.vitals_json)}</span> },
          { id: 'st', header: 'Estado', cell: (r) => <StatusBadge label={r.status} tone="info" appearance="dot" /> },
        ]} data={encounters} getRowId={(r) => r.id} emptyTitle="Sin consultas registradas" />
      ) : null}

      {tab === 'odontogram' ? (
        <ClinicalOdontogramPanel activePatientId={activePatientId} items={chartItems} pending={chartMutation.isPending} onSaveTooth={({ tooth, condition, note }) => chartMutation.mutate({ itemKind: 'odontogram_tooth', severity: condition, title: `FDI ${tooth} · ${condition}${note ? ` · ${note}` : ''}` })} />
      ) : null}

      {tab === 'soap' ? (
        <div className="space-y-4">
          <form onSubmit={(e) => { e.preventDefault(); createSoapMutation.mutate(); }} className="grid grid-cols-1 gap-2 rounded-xl border border-border bg-card p-3.5 sm:grid-cols-2">
            <input placeholder="S — Subjetivo (síntomas referidos)" value={soapSubj} onChange={(e) => setSoapSubj(e.target.value)} className={INPUT_CLS} required />
            <input placeholder="O — Objetivo (exploración física)" value={soapObj} onChange={(e) => setSoapObj(e.target.value)} className={INPUT_CLS} />
            <input placeholder="A — Evaluación / Diagnóstico CIE-10" value={soapAssess} onChange={(e) => setSoapAssess(e.target.value)} className={INPUT_CLS} required />
            <div className="flex gap-2"><input placeholder="P — Plan terapéutico" value={soapPlan} onChange={(e) => setSoapPlan(e.target.value)} className={`${INPUT_CLS} flex-1`} /><button type="submit" disabled={createSoapMutation.isPending} className="h-9 rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground">Guardar SOAP</button></div>
          </form>
          <DataTable columns={[
            { id: 'pat', header: vocabulary.partySingular, cell: (r) => <span className="text-xs font-medium">{patientMap.get(r.patient_party_id) ?? r.patient_party_id}</span> },
            { id: 'sub', header: 'Subjetivo', cell: (r) => <span className="line-clamp-2 text-xs">{r.subjective}</span> },
            { id: 'ass', header: 'Evaluación / CIE-10', cell: (r) => <span className="line-clamp-2 text-xs font-medium">{r.assessment}</span> },
            { id: 'st', header: 'Firma', cell: (r) => <div className="flex items-center gap-2"><StatusBadge label={r.status} tone={r.status === 'SIGNED' ? 'success' : 'warning'} appearance="dot" />{r.status !== 'SIGNED' ? <button type="button" onClick={() => signNoteMutation.mutate(r.id)} className="inline-flex h-7 items-center gap-1 rounded bg-primary px-2 text-[11px] font-medium text-primary-foreground"><Check className="size-3" /><span>Revisar y Firmar</span></button> : null}</div> },
          ]} data={notes} getRowId={(r) => r.id} emptyTitle="Sin notas SOAP aún" />
        </div>
      ) : null}

      {tab === 'erx' ? (
        <div className="space-y-4">
          <form className="grid grid-cols-1 items-end gap-2.5 rounded-xl border border-border bg-card p-4 sm:grid-cols-4" onSubmit={(e) => { e.preventDefault(); rxMutation.mutate(); }}>
            <label className="space-y-1 text-xs"><span className="font-medium text-muted-foreground">Medicamento</span><input placeholder="Amoxicilina" value={rxName} onChange={(e) => setRxName(e.target.value)} className={`${INPUT_CLS} w-full`} required /></label>
            <label className="space-y-1 text-xs"><span className="font-medium text-muted-foreground">Dosis</span><input placeholder="500mg" value={rxDose} onChange={(e) => setRxDose(e.target.value)} className={`${INPUT_CLS} w-full`} required /></label>
            <label className="space-y-1 text-xs"><span className="font-medium text-muted-foreground">Indicaciones (SIG)</span><input placeholder="Ej. Tomar 1 cada 8 horas por 7 días" value={rxSig} onChange={(e) => setRxSig(e.target.value)} className={`${INPUT_CLS} w-full`} required /></label>
            <div className="flex gap-1.5">
              <button type="submit" disabled={rxMutation.isPending} className="inline-flex h-9 flex-1 items-center justify-center rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground">Emitir eRx</button>
              <button type="button" onClick={() => typeof window !== 'undefined' && window.print?.()} className="inline-flex h-9 items-center gap-1 rounded-md border border-border bg-background px-2.5 text-xs font-medium hover:bg-muted" title="Imprimir / Descargar PDF con datos del prescriptor"><Printer className="size-3.5" /><span>PDF</span></button>
            </div>
          </form>
          <DataTable columns={[
            { id: 'med', header: 'Medicamento', cell: (r) => <span className="font-medium">{r.medication_name}</span> },
            { id: 'dose', header: 'Dosis', cell: (r) => r.dosage },
            { id: 'sig', header: 'Indicaciones', cell: (r) => r.sig_instructions },
            { id: 'presc', header: 'Prescriptor', cell: (r) => <span className="font-mono text-xs">{r.prescriber_staff_id ?? 'Médico Tratante'}</span> },
            { id: 'st', header: 'Estado', cell: (r) => <StatusBadge label={r.status} tone="success" /> },
          ]} data={prescriptions} getRowId={(r) => r.id} emptyTitle="Sin recetas emitidas" />
        </div>
      ) : null}

      {tab === 'labs' || tab === 'rcm' ? (
        <ClinicalLabsRcmPanel rpc={rpc} mode={tab} activePatientId={activePatientId} labs={labs} rcmClaims={rcmClaims} onStatus={setStatusMsg} onError={setErrorMsg} />
      ) : null}

      <ClinicalAiScribeModal open={scribeOpen} onClose={() => setScribeOpen(false)} rpc={rpc} patients={patients} selectedPatientId={activePatientId} onCreated={(m) => setStatusMsg(m)} />
    </section>
  );
}
