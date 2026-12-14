import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Mic, Sparkles, Stethoscope, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { INPUT_CLS, readApiError, type Phase2ViewProps } from './phase2-format';

interface ClinicalAiScribeModalProps {
  open: boolean;
  onClose: () => void;
  rpc: Phase2ViewProps['rpc'];
  patients: Array<{ id: string; displayName: string }>;
  selectedPatientId: string;
  onCreated: (msg: string) => void;
}

/** AI Medical Scribe & Vitals intake (zero pre-filled normal vitals, BMI auto-calc & voice dictation). */
export function ClinicalAiScribeModal({
  open, onClose, rpc, patients, selectedPatientId, onCreated,
}: ClinicalAiScribeModalProps) {
  const queryClient = useQueryClient();
  const [patientPartyId, setPatientPartyId] = useState(selectedPatientId);
  const [chiefComplaint, setChiefComplaint] = useState('');
  const [attendingDoctor, setAttendingDoctor] = useState('');
  const [bpSys, setBpSys] = useState('');
  const [bpDia, setBpDia] = useState('');
  const [hr, setHr] = useState('');
  const [rr, setRr] = useState('');
  const [tempC, setTempC] = useState('');
  const [spo2, setSpo2] = useState('');
  const [weightKg, setWeightKg] = useState('');
  const [heightCm, setHeightCm] = useState('');
  const [dictationText, setDictationText] = useState('');
  const [listening, setListening] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => { if (selectedPatientId) setPatientPartyId(selectedPatientId); }, [selectedPatientId]);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const w = Number(weightKg);
  const h = Number(heightCm);
  const computedBmi = w > 0 && h > 0 ? Number((w / Math.pow(h / 100, 2)).toFixed(1)) : undefined;

  function toggleVoiceDictation() {
    if (typeof window === 'undefined') return;
    const SR = (window as unknown as { SpeechRecognition?: new () => unknown; webkitSpeechRecognition?: new () => unknown }).SpeechRecognition
      ?? (window as unknown as { webkitSpeechRecognition?: new () => unknown }).webkitSpeechRecognition;
    if (!SR) {
      setErrorMsg('Dictado por voz no soportado en este navegador; ingresa el texto manualmente.');
      return;
    }
    const rec = new SR() as { lang: string; interimResults: boolean; onresult: (ev: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void; onend: () => void; start: () => void };
    rec.lang = 'es-ES';
    rec.interimResults = false;
    rec.onresult = (ev) => {
      const txt = ev.results?.[0]?.[0]?.transcript ?? '';
      if (txt) setDictationText((prev) => `${prev ? `${prev} ` : ''}${txt}`);
    };
    rec.onend = () => setListening(false);
    setListening(true);
    rec.start();
  }

  const mutation = useMutation({
    mutationFn: async () => {
      const targetPatient = patientPartyId || selectedPatientId || patients[0]?.id || '';
      if (!targetPatient) throw new Error('Selecciona o registra un paciente antes de iniciar la consulta.');
      const numOpt = (v: string) => (v.trim() && Number.isFinite(Number(v)) ? Number(v) : undefined);
      const vitals = {
        ...(numOpt(bpSys) ? { bpSystolic: Math.round(Number(bpSys)) } : {}),
        ...(numOpt(bpDia) ? { bpDiastolic: Math.round(Number(bpDia)) } : {}),
        ...(numOpt(hr) ? { heartRate: Math.round(Number(hr)) } : {}),
        ...(numOpt(rr) ? { respiratoryRate: Math.round(Number(rr)) } : {}),
        ...(numOpt(tempC) ? { tempC: Number(tempC) } : {}),
        ...(numOpt(spo2) ? { spo2Pct: Math.round(Number(spo2)) } : {}),
        ...(w > 0 ? { weightKg: w } : {}),
        ...(h > 0 ? { heightCm: h } : {}),
        ...(computedBmi ? { bmi: computedBmi } : {}),
      };
      const res = await rpc.api.clinical.encounters.$post({
        json: {
          clientMutationId: crypto.randomUUID(),
          patientPartyId: targetPatient,
          chiefComplaint: chiefComplaint.trim() || 'Consulta general',
          ...(attendingDoctor.trim() ? { attendingDoctor: attendingDoctor.trim() } : {}),
          vitals,
          dictationText,
        },
      });
      if (!res.ok) throw await readApiError(res);
      return res.json();
    },
    onSuccess: () => {
      setErrorMsg(null);
      void queryClient.invalidateQueries({ queryKey: ['clinical', 'overview'] });
      onCreated('Consulta registrada y borrador SOAP (DRAFT) generado para revisión médica.');
      setChiefComplaint(''); setDictationText(''); setBpSys(''); setBpDia(''); setHr(''); setRr(''); setTempC(''); setSpo2(''); setWeightKg(''); setHeightCm('');
      onClose();
    },
    onError: (err: Error) => setErrorMsg(err.message),
  });

  if (!open) return null;

  return (
    <div role="dialog" aria-modal="true" aria-label="AI Scribe Clínico" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }} className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4">
      <div className="max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-xl border border-border bg-card p-5 shadow-xl">
        <div className="mb-3 flex items-center justify-between border-b border-border pb-2.5">
          <div className="flex items-center gap-2"><Stethoscope className="size-4 text-primary" /><h3 className="text-sm font-semibold">Nueva Consulta · Signos Vitales + AI Scribe</h3></div>
          <button type="button" onClick={onClose} aria-label="Cerrar AI Scribe" className="rounded p-1 text-muted-foreground hover:bg-muted"><X className="size-4" /></button>
        </div>
        {errorMsg ? <div role="alert" className="mb-3 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">{errorMsg}</div> : null}
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); mutation.mutate(); }}>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            <label className="space-y-1 text-xs">
              <span className="font-medium text-muted-foreground">Paciente</span>
              <select value={patientPartyId || patients[0]?.id || ''} onChange={(e) => setPatientPartyId(e.target.value)} className={`${INPUT_CLS} w-full`}>
                {patients.length === 0 ? <option value="">Sin pacientes registrados</option> : null}
                {patients.map((p) => <option key={p.id} value={p.id}>{p.displayName}</option>)}
              </select>
            </label>
            <label className="space-y-1 text-xs">
              <span className="font-medium text-muted-foreground">Médico Tratante</span>
              <input placeholder="Dr. / Dra. Responsable" value={attendingDoctor} onChange={(e) => setAttendingDoctor(e.target.value)} className={`${INPUT_CLS} w-full`} />
            </label>
            <label className="space-y-1 text-xs">
              <span className="font-medium text-muted-foreground">Motivo de consulta</span>
              <input placeholder="Motivo de consulta" value={chiefComplaint} onChange={(e) => setChiefComplaint(e.target.value)} className={`${INPUT_CLS} w-full`} required />
            </label>
          </div>
          <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-5">
            <label className="text-[10px] text-muted-foreground">PAS<input placeholder="120" value={bpSys} onChange={(e) => setBpSys(e.target.value)} className={`${INPUT_CLS} mt-0.5 w-full font-mono`} /></label>
            <label className="text-[10px] text-muted-foreground">PAD<input placeholder="80" value={bpDia} onChange={(e) => setBpDia(e.target.value)} className={`${INPUT_CLS} mt-0.5 w-full font-mono`} /></label>
            <label className="text-[10px] text-muted-foreground">FC<input placeholder="76" value={hr} onChange={(e) => setHr(e.target.value)} className={`${INPUT_CLS} mt-0.5 w-full font-mono`} /></label>
            <label className="text-[10px] text-muted-foreground">FR (rpm)<input placeholder="16" value={rr} onChange={(e) => setRr(e.target.value)} className={`${INPUT_CLS} mt-0.5 w-full font-mono`} /></label>
            <label className="text-[10px] text-muted-foreground">Temp °C<input placeholder="36.7" value={tempC} onChange={(e) => setTempC(e.target.value)} className={`${INPUT_CLS} mt-0.5 w-full font-mono`} /></label>
            <label className="text-[10px] text-muted-foreground">SpO2 %<input placeholder="98" value={spo2} onChange={(e) => setSpo2(e.target.value)} className={`${INPUT_CLS} mt-0.5 w-full font-mono`} /></label>
            <label className="text-[10px] text-muted-foreground">Peso (kg)<input placeholder="70.0" value={weightKg} onChange={(e) => setWeightKg(e.target.value)} className={`${INPUT_CLS} mt-0.5 w-full font-mono`} /></label>
            <label className="text-[10px] text-muted-foreground">Talla (cm)<input placeholder="172" value={heightCm} onChange={(e) => setHeightCm(e.target.value)} className={`${INPUT_CLS} mt-0.5 w-full font-mono`} /></label>
            <div className="col-span-2 flex flex-col justify-end rounded border border-border/60 bg-muted/30 px-2 py-1 text-[10px] text-muted-foreground">
              <span>IMC Calculado</span><strong className="font-mono text-xs text-foreground">{computedBmi ?? '—'}</strong>
            </div>
          </div>
          <label className="block space-y-1 text-xs">
            <div className="flex items-center justify-between">
              <span className="font-medium text-muted-foreground">Dictado o resumen clínico</span>
              <button type="button" onClick={toggleVoiceDictation} className={`inline-flex items-center gap-1 rounded border border-border px-2 py-0.5 text-[11px] font-medium ${listening ? 'bg-destructive/15 text-destructive' : 'bg-background hover:bg-muted'}`}>
                <Mic className="size-3" /><span>{listening ? 'Escuchando...' : 'Dictar por Voz'}</span>
              </button>
            </div>
            <textarea rows={4} value={dictationText} onChange={(e) => setDictationText(e.target.value)} placeholder="El AI Scribe genera un borrador SOAP (DRAFT) para tu firma..." className="w-full rounded-md border border-input bg-background p-3 text-xs" />
          </label>
          <button type="submit" disabled={mutation.isPending || patients.length === 0} className="inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-md bg-primary text-xs font-semibold text-primary-foreground disabled:opacity-45">
            <Sparkles className="size-3.5" /><span>{mutation.isPending ? 'Generando SOAP con IA...' : 'Guardar Signos y Generar Borrador SOAP'}</span>
          </button>
        </form>
      </div>
    </div>
  );
}
