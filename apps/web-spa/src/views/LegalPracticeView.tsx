import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Briefcase, Clock, FileSearch, Gavel, Landmark, Pause, Play, Plus, RotateCcw, Scale, ShieldCheck, Sparkles } from 'lucide-react';
import { useEffect, useState } from 'react';
import { AiCopilotBanner, DataTable, KpiCard, PageHeader, SegmentedTabs, StatusBadge } from '@shac/ui';
import { useAuthSession } from '../lib/authSession';
import { useMarketProfile } from '../lib/marketProfile';
import { LegalAiContractModal } from './LegalAiContractModal';
import { LegalEdiscoveryAndEthicsPanel } from './LegalEdiscoveryAndEthicsPanel';
import { LegalTrustAndDocketsPanel } from './LegalTrustAndDocketsPanel';
import { formatMinorUnits, INPUT_CLS, parseMajorToMinor, readApiError, type Phase2ViewProps } from './phase2-format';

type LegalTab = 'matters' | 'time' | 'iolta' | 'dockets' | 'ediscovery' | 'briefs' | 'ethics';

function bumpMatterRef(ref: string): string {
  const m = /^(.*?)(\d+)$/.exec(ref.trim());
  return m ? `${m[1]}${String(Number(m[2]) + 1).padStart(m[2]!.length, '0')}` : `${ref}-2`;
}

/** Legal Practice Suite: Matters (Attorney/Opposing/Court/Fees), Timer + Retroactive UTBMS, Trust IOLTA & Dockets. */
export function LegalPracticeView({ rpc, vocabulary }: Phase2ViewProps) {
  const queryClient = useQueryClient();
  const profile = useMarketProfile();
  const session = useAuthSession();
  const timerKey = `shac.legal.timer.${profile.tenantId}.${session?.actor.orgId ?? 'org_1'}`;

  const [tab, setTab] = useState<LegalTab>('matters');
  const [aiModalOpen, setAiModalOpen] = useState(false);
  const [timerRunning, setTimerRunning] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(() => {
    try { const raw = typeof window !== 'undefined' ? window.localStorage.getItem(timerKey) : null; return raw ? Math.max(0, Number.parseInt(raw, 10) || 0) : 0; } catch { return 0; }
  });
  const [hourlyRateMajor, setHourlyRateMajor] = useState('150.00');
  const [activeMatterRef, setActiveMatterRef] = useState('');
  const [clientPartyId, setClientPartyId] = useState('');
  const [matterRef, setMatterRef] = useState('EXP-2026-01');
  const [matterTitle, setMatterTitle] = useState('');
  const [practiceArea, setPracticeArea] = useState('Corporativo');
  const [leadAttorney, setLeadAttorney] = useState('');
  const [opposingParty, setOpposingParty] = useState('');
  const [courtJurisdiction, setCourtJurisdiction] = useState('');
  const [openedDateIso, setOpenedDateIso] = useState('');
  const [feeArrangement, setFeeArrangement] = useState<'hourly' | 'flat_fee' | 'contingency' | 'retainer'>('hourly');

  const [timeDesc, setTimeDesc] = useState('');
  const [timeUtbms, setTimeUtbms] = useState('L120');
  const [timeMins, setTimeMins] = useState('60');
  const [timeDateIso, setTimeDateIso] = useState('');
  const [timeBillable, setTimeBillable] = useState(true);
  const [timeCurrency, setTimeCurrency] = useState('USD');

  const [aiReply, setAiReply] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => { try { window.localStorage.setItem(timerKey, String(elapsedSec)); } catch { /* ignore */ } }, [timerKey, elapsedSec]);
  useEffect(() => { if (!timerRunning) return; const id = setInterval(() => setElapsedSec((s) => s + 1), 1000); return () => clearInterval(id); }, [timerRunning]);

  const partiesQuery = useQuery({
    queryKey: ['customers', 'parties', 'legal-clients'],
    queryFn: async () => { const res = await rpc.api.customers.parties.$get({ query: { limit: '100' } }); if (!res.ok) throw await readApiError(res); return res.json(); },
  });
  const overviewQuery = useQuery({
    queryKey: ['legal', 'overview'],
    queryFn: async () => { const res = await rpc.api.legal.overview.$get(); if (!res.ok) throw await readApiError(res); return res.json(); },
  });

  const clients = partiesQuery.data?.items ?? [];
  const matters = (overviewQuery.data?.matters ?? []) as Array<{ id: string; reference_number: string; client_party_id: string; lead_lawyer_staff_id?: string; practice_area: string; title: string; billing_mode?: string; status: string; custom_fields?: string }>;
  const currentMatterRef = activeMatterRef || matters[0]?.reference_number || matterRef;

  const matterMutation = useMutation({
    mutationFn: async () => {
      const targetClient = clientPartyId || clients[0]?.id || '';
      if (!targetClient) throw new Error(`Registra primero un ${vocabulary.partySingular.toLowerCase()} en Directorio.`);
      const res = await rpc.api.legal.matters.$post({
        json: { referenceNumber: matterRef.trim(), clientPartyId: targetClient, practiceArea, title: matterTitle.trim(), leadAttorney: leadAttorney.trim() || undefined, opposingParty: opposingParty.trim() || undefined, courtJurisdiction: courtJurisdiction.trim() || undefined, openedDateIso: openedDateIso || undefined, feeArrangement } as never,
      });
      if (!res.ok) throw await readApiError(res);
      return res.json();
    },
    onSuccess: (d) => {
      setErrorMsg(null); void queryClient.invalidateQueries({ queryKey: ['legal', 'overview'] });
      setActiveMatterRef(d.referenceNumber); setMatterRef((prev) => bumpMatterRef(prev));
      setMatterTitle(''); setOpposingParty(''); setStatusMsg(`Expediente ${d.referenceNumber} abierto.`);
    },
    onError: (err: Error) => setErrorMsg(err.message),
  });

  const logTimeMutation = useMutation({
    mutationFn: async (manual?: boolean) => {
      const mins = manual ? Math.max(1, Number(timeMins) || 60) : Math.max(15, Math.ceil(elapsedSec / 60));
      const res = await rpc.api.legal['time-entries'].$post({
        json: {
          matterId: currentMatterRef, durationMinutes: mins, hourlyRateMinor: parseMajorToMinor(hourlyRateMajor),
          description: timeDesc.trim() || `Sesión cronometrada (${mins} min)`, isBillable: timeBillable,
          utbmsCode: timeUtbms.trim() || undefined, currency: timeCurrency, entryDateIso: timeDateIso || undefined,
        } as never,
      });
      if (!res.ok) throw await readApiError(res);
      return res.json();
    },
    onSuccess: (d) => {
      setErrorMsg(null); setTimerRunning(false); setElapsedSec(0); setTimeDesc('');
      void queryClient.invalidateQueries({ queryKey: ['legal', 'overview'] });
      setStatusMsg(`Horas registradas en ${currentMatterRef}: ${formatMinorUnits(d.amountMinor, timeCurrency)}`);
    },
    onError: (err: Error) => setErrorMsg(err.message),
  });

  const aiMutation = useMutation({
    mutationFn: async (prompt: string) => { const res = await rpc.api.automation['ai-chat'].$post({ json: { prompt } }); if (!res.ok) throw await readApiError(res); return res.json(); },
    onSuccess: (d) => { setErrorMsg(null); setAiReply(d.reply); },
    onError: (err: Error) => setErrorMsg(err.message),
  });

  const dockets = ((overviewQuery.data?.dockets ?? []) as Array<{ id: string; matter_id: string; case_number: string; case_title: string; court_name: string; filing_status: string; entries_and_deadlines_json?: string }>).filter((d) => !activeMatterRef || d.matter_id === activeMatterRef);
  const timeEntries = ((overviewQuery.data?.timeEntries ?? []) as Array<{ id: string; matter_id: string; duration_minutes: number; amount_minor: number; is_billable?: number; description: string; custom_fields?: string }>).filter((t) => !activeMatterRef || t.matter_id === activeMatterRef);
  const trustLedgers = (overviewQuery.data?.trustLedgers ?? []) as Array<{ id: string; matter_or_lease_id: string; currency: string; balance_minor: number; status: string }>;

  const hh = String(Math.floor(elapsedSec / 3600)).padStart(2, '0');
  const mm = String(Math.floor((elapsedSec % 3600) / 60)).padStart(2, '0');
  const ss = String(elapsedSec % 60).padStart(2, '0');

  return (
    <section className="space-y-4" data-slot="legal-practice-view">
      <PageHeader
        title="Suite Legal, Dockets & Fideicomiso IOLTA"
        description="Expedientes, cronómetro y horas UTBMS/LEDES, cuentas Trust IOLTA, dockets y auditoría IA."
        onRefresh={() => void overviewQuery.refetch()} refreshing={overviewQuery.isFetching}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border bg-card px-2 font-mono text-xs tabular-nums">
              <Clock className="size-3.5 text-primary" /><span>{hh}:{mm}:{ss}</span>
              <input value={hourlyRateMajor} onChange={(e) => setHourlyRateMajor(e.target.value)} aria-label="Tarifa USD/h" className="w-14 border-l border-border bg-transparent pl-1.5 text-[11px]" />
              <button type="button" onClick={() => setTimerRunning((v) => !v)} aria-label="Iniciar o pausar cronómetro" className="rounded p-0.5 hover:bg-muted">{timerRunning ? <Pause className="size-3.5 text-amber-500" /> : <Play className="size-3.5 text-emerald-600" />}</button>
              <button type="button" onClick={() => { setTimerRunning(false); setElapsedSec(0); }} aria-label="Reiniciar cronómetro" className="rounded p-0.5 text-muted-foreground hover:bg-muted"><RotateCcw className="size-3" /></button>
              <button type="button" onClick={() => logTimeMutation.mutate(false)} disabled={logTimeMutation.isPending} className="rounded bg-primary/10 px-1.5 py-0.5 text-[10px] font-semibold text-primary">Guardar</button>
            </div>
            <button type="button" onClick={() => setAiModalOpen(true)} className="inline-flex h-8 items-center gap-1.5 rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground"><Scale className="size-3.5" /><span>Revisar Contrato IA</span></button>
          </div>
        }
      />

      <div className="flex flex-wrap items-end gap-3 rounded-xl border border-border bg-card p-3 shadow-xs">
        <label className="min-w-64 flex-1 space-y-1 text-xs"><span className="font-medium text-muted-foreground">Expediente Activo</span>
          <select value={activeMatterRef} onChange={(e) => setActiveMatterRef(e.target.value)} className={`${INPUT_CLS} w-full`}><option value="">Todos los expedientes</option>{matters.map((m) => <option key={m.id} value={m.reference_number}>{m.reference_number} · {m.title}</option>)}</select>
        </label>
        <input placeholder="Narrativa cronómetro (opcional)..." value={timeDesc} onChange={(e) => setTimeDesc(e.target.value)} className={`${INPUT_CLS} min-w-56 flex-1`} />
        <input placeholder="UTBMS (L120)" value={timeUtbms} onChange={(e) => setTimeUtbms(e.target.value)} className={`${INPUT_CLS} w-28 font-mono`} />
      </div>

      <AiCopilotBanner title="Copiloto Jurídico IA" summary="Analiza cláusulas de riesgo, detecta conflictos de interés y resume plazos procesales." prompts={['Resumir horas facturables aprobadas', 'Auditar saldos IOLTA activos']} onRunPrompt={(p) => aiMutation.mutate(p)} reply={aiReply} onClearReply={() => setAiReply(null)} loading={aiMutation.isPending} />

      <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        <KpiCard title="Expedientes" value={matters.length} /><KpiCard title="Dockets Judiciales" value={dockets.length} />
        <KpiCard title="Registros de Tiempo" value={timeEntries.length} /><KpiCard title="Cuentas IOLTA" value={trustLedgers.length} />
      </div>

      {errorMsg ? <div role="alert" className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">{errorMsg}</div> : null}
      {statusMsg ? <p className="rounded-md border border-status-info-border bg-status-info-bg px-3 py-2 text-xs font-medium text-status-info-text">{statusMsg}</p> : null}

      <SegmentedTabs activeId={tab} onSelect={(id) => setTab(id as LegalTab)} tabs={[
        { id: 'matters', label: 'Expedientes', count: matters.length, icon: <Briefcase className="size-3.5" /> },
        { id: 'time', label: 'Horas Facturables', count: timeEntries.length, icon: <Clock className="size-3.5" /> },
        { id: 'iolta', label: 'Trust IOLTA', count: trustLedgers.length, icon: <Landmark className="size-3.5" /> },
        { id: 'dockets', label: 'Dockets', count: dockets.length, icon: <Gavel className="size-3.5" /> },
        { id: 'ediscovery', label: 'e-Discovery', icon: <FileSearch className="size-3.5" /> },
        { id: 'briefs', label: 'Escritos IA', icon: <Sparkles className="size-3.5" /> },
        { id: 'ethics', label: 'Ética & CLE', icon: <ShieldCheck className="size-3.5" /> },
      ]} />

      {tab === 'matters' ? (
        <div className="space-y-4">
          <form className="grid grid-cols-1 items-end gap-2.5 rounded-xl border border-border bg-card p-4 sm:grid-cols-4" onSubmit={(e) => { e.preventDefault(); matterMutation.mutate(); }}>
            <label className="space-y-1 text-xs"><span className="font-medium text-muted-foreground">{vocabulary.partySingular}</span><select value={clientPartyId || clients[0]?.id || ''} onChange={(e) => setClientPartyId(e.target.value)} className={`${INPUT_CLS} w-full`}>{clients.length === 0 ? <option value="">Sin {vocabulary.partyPlural.toLowerCase()}</option> : null}{clients.map((c) => <option key={c.id} value={c.id}>{c.displayName}</option>)}</select></label>
            <label className="space-y-1 text-xs"><span className="font-medium text-muted-foreground">Referencia</span><input value={matterRef} onChange={(e) => setMatterRef(e.target.value)} className={`${INPUT_CLS} w-full font-mono`} required /></label>
            <label className="space-y-1 text-xs"><span className="font-medium text-muted-foreground">Título del Caso</span><input value={matterTitle} onChange={(e) => setMatterTitle(e.target.value)} className={`${INPUT_CLS} w-full`} required /></label>
            <label className="space-y-1 text-xs"><span className="font-medium text-muted-foreground">Área</span><input value={practiceArea} onChange={(e) => setPracticeArea(e.target.value)} className={`${INPUT_CLS} w-full`} required /></label>
            <label className="space-y-1 text-xs"><span className="font-medium text-muted-foreground">Abogado Responsable</span><input placeholder="Dr. / Lic. Titular" value={leadAttorney} onChange={(e) => setLeadAttorney(e.target.value)} className={`${INPUT_CLS} w-full`} /></label>
            <label className="space-y-1 text-xs"><span className="font-medium text-muted-foreground">Contraparte (Conflictos)</span><input placeholder="Contraparte / Demandado" value={opposingParty} onChange={(e) => setOpposingParty(e.target.value)} className={`${INPUT_CLS} w-full`} /></label>
            <label className="space-y-1 text-xs"><span className="font-medium text-muted-foreground">Juzgado / Jurisdicción</span><input placeholder="Tribunal / Jurisdicción" value={courtJurisdiction} onChange={(e) => setCourtJurisdiction(e.target.value)} className={`${INPUT_CLS} w-full`} /></label>
            <div className="grid grid-cols-2 gap-1.5">
              <label className="space-y-1 text-xs"><span className="font-medium text-muted-foreground">Apertura</span><input type="date" value={openedDateIso} onChange={(e) => setOpenedDateIso(e.target.value)} className={`${INPUT_CLS} w-full font-mono text-xs`} /></label>
              <label className="space-y-1 text-xs"><span className="font-medium text-muted-foreground">Honorarios</span>
                <select value={feeArrangement} onChange={(e) => setFeeArrangement(e.target.value as typeof feeArrangement)} className={`${INPUT_CLS} w-full`}><option value="hourly">Por hora</option><option value="flat_fee">Tarifa fija</option><option value="contingency">Cuota Litis</option><option value="retainer">Retainer</option></select>
              </label>
            </div>
            <button type="submit" disabled={matterMutation.isPending} className="inline-flex h-9 items-center justify-center gap-1 rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground sm:col-span-4"><Plus className="size-3.5" /><span>Abrir Expediente</span></button>
          </form>
          <DataTable columns={[
            { id: 'ref', header: 'Referencia', cell: (r) => <span className="font-mono text-xs">{r.reference_number}</span> },
            { id: 'tit', header: 'Título / Contraparte', cell: (r) => { const m = JSON.parse(r.custom_fields || '{}') as { opposingParty?: string; courtJurisdiction?: string }; return <div><p className="font-medium">{r.title}</p>{m.opposingParty ? <p className="text-[11px] text-muted-foreground">vs. {m.opposingParty} {m.courtJurisdiction ? `· ${m.courtJurisdiction}` : ''}</p> : null}</div>; } },
            { id: 'law', header: 'Abogado', cell: (r) => r.lead_lawyer_staff_id ?? 'Titular' },
            { id: 'fee', header: 'Honorarios', cell: (r) => <StatusBadge label={r.billing_mode ?? 'hourly'} tone="neutral" /> },
            { id: 'st', header: 'Estado', cell: (r) => <StatusBadge label={r.status} tone="info" /> },
          ]} data={matters} getRowId={(r) => r.id} emptyTitle="Sin expedientes abiertos" />
        </div>
      ) : null}

      {tab === 'time' ? (
        <div className="space-y-4">
          <form className="grid grid-cols-1 items-end gap-2.5 rounded-xl border border-border bg-card p-4 sm:grid-cols-6" onSubmit={(e) => { e.preventDefault(); logTimeMutation.mutate(true); }}>
            <label className="space-y-1 text-xs sm:col-span-2"><span className="font-medium text-muted-foreground">Narrativa / Descripción</span><input placeholder="Redacción de demanda o audiencia..." value={timeDesc} onChange={(e) => setTimeDesc(e.target.value)} className={`${INPUT_CLS} w-full`} required /></label>
            <label className="space-y-1 text-xs"><span className="font-medium text-muted-foreground">Código UTBMS/LEDES</span><input value={timeUtbms} onChange={(e) => setTimeUtbms(e.target.value)} className={`${INPUT_CLS} w-full font-mono`} /></label>
            <label className="space-y-1 text-xs"><span className="font-medium text-muted-foreground">Minutos / Moneda</span>
              <div className="flex gap-1"><input type="number" value={timeMins} onChange={(e) => setTimeMins(e.target.value)} className={`${INPUT_CLS} w-1/2 font-mono`} /><select value={timeCurrency} onChange={(e) => setTimeCurrency(e.target.value)} className={`${INPUT_CLS} w-1/2`}><option value="USD">USD</option><option value="EUR">EUR</option></select></div>
            </label>
            <label className="space-y-1 text-xs"><span className="font-medium text-muted-foreground">Fecha Retroactiva</span><input type="date" value={timeDateIso} onChange={(e) => setTimeDateIso(e.target.value)} className={`${INPUT_CLS} w-full font-mono text-xs`} /></label>
            <div className="flex flex-col gap-1"><label className="inline-flex items-center gap-1.5 text-[11px]"><input type="checkbox" checked={timeBillable} onChange={(e) => setTimeBillable(e.target.checked)} /><span>Facturable</span></label><button type="submit" disabled={logTimeMutation.isPending} className="h-9 rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground">Registrar Horas</button></div>
          </form>
          <DataTable columns={[
            { id: 'mat', header: 'Expediente', cell: (r) => <span className="font-mono text-xs">{r.matter_id}</span> },
            { id: 'desc', header: 'Narrativa & UTBMS', cell: (r) => { const m = JSON.parse(r.custom_fields || '{}') as { utbmsCode?: string }; return <span>{m.utbmsCode ? `[${m.utbmsCode}] ` : ''}{r.description}</span>; } },
            { id: 'min', header: 'Duración', cell: (r) => <span className="font-mono tabular-nums">{r.duration_minutes}m</span> },
            { id: 'bill', header: 'Facturable', cell: (r) => <StatusBadge label={r.is_billable === 0 ? 'No Facturable' : 'Facturable'} tone={r.is_billable === 0 ? 'neutral' : 'success'} /> },
            { id: 'amt', header: 'Importe', cell: (r) => { const m = JSON.parse(r.custom_fields || '{}') as { currency?: string }; return <span className="font-mono font-semibold tabular-nums">{formatMinorUnits(r.amount_minor, m.currency ?? 'USD')}</span>; } },
          ]} data={timeEntries} getRowId={(r) => r.id} emptyTitle="Sin horas facturables" />
        </div>
      ) : null}

      {tab === 'iolta' || tab === 'dockets' ? <LegalTrustAndDocketsPanel rpc={rpc} mode={tab} currentMatterRef={currentMatterRef} parties={clients} trustLedgers={trustLedgers} dockets={dockets} onStatus={setStatusMsg} onError={setErrorMsg} /> : null}
      {tab === 'ediscovery' || tab === 'briefs' || tab === 'ethics' ? <LegalEdiscoveryAndEthicsPanel rpc={rpc} tab={tab} activeMatterId={currentMatterRef} onStatus={setStatusMsg} onError={setErrorMsg} /> : null}
      <LegalAiContractModal open={aiModalOpen} onClose={() => setAiModalOpen(false)} rpc={rpc} />
    </section>
  );
}
