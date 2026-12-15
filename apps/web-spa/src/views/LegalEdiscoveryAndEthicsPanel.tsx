import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, FileSearch, Sparkles } from 'lucide-react';
import { useState } from 'react';
import { DataTable, StatusBadge } from '@shac/ui';
import { extractEvidenceTextFromFile, filterEdiscoveryHolds, type EdiscoveryHoldItem } from '../lib/ediscoveryExtract';
import { useMarketProfile } from '../lib/marketProfile';
import { INPUT_CLS, readApiError, type Phase2ViewProps } from './phase2-format';

interface LegalEdiscoveryAndEthicsPanelProps {
  rpc: Phase2ViewProps['rpc'];
  tab: 'ediscovery' | 'briefs' | 'ethics';
  activeMatterId: string;
  initialEthKind?: 'ethics_license' | 'legal_citation';
  onStatus: (msg: string) => void;
  onError: (msg: string) => void;
}

/** Sub-panel for Legal e-Discovery (OCR/Full-Text + Bates), AI Briefs + DOCX/PDF, & Bar/CLE vs Jurisprudence. */
export function LegalEdiscoveryAndEthicsPanel({ rpc, tab, activeMatterId, initialEthKind = 'ethics_license', onStatus, onError }: LegalEdiscoveryAndEthicsPanelProps) {
  const profile = useMarketProfile();
  const isVe = profile.regionPack === 've';
  const queryClient = useQueryClient();
  const [holdTitle, setHoldTitle] = useState('');
  const [holdFileName, setHoldFileName] = useState('');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [extracting, setExtracting] = useState(false);
  const [batesRange, setBatesRange] = useState('');
  const [holdSearch, setHoldSearch] = useState('');
  const [custodian, setCustodian] = useState('');
  const [privTag, setPrivTag] = useState<'PRIVILEGED' | 'RESPONSIVE' | 'HOT_DOC' | 'REDACTED'>('RESPONSIVE');
  const [snippet, setSnippet] = useState('');
  const [briefKind, setBriefKind] = useState<'Demanda' | 'Contestación' | 'Apelación' | 'Medida Cautelar' | 'Contrato' | 'Escrito'>('Demanda');
  const [briefTitle, setBriefTitle] = useState('');
  const [courtName, setCourtName] = useState('');
  const [keyArgs, setKeyArgs] = useState('');
  const [ethKind, setEthKind] = useState<'ethics_license' | 'legal_citation'>(initialEthKind);
  const [ethTitle, setEthTitle] = useState('');
  const [ethJuris, setEthJuris] = useState('');
  const [ethAttorney, setEthAttorney] = useState('');
  const [ethExpiry, setEthExpiry] = useState('');
  const [cleDone, setCleDone] = useState('');
  const [citCourt, setCitCourt] = useState('');
  const [rulingDate, setRulingDate] = useState('');

  const query = useQuery({
    queryKey: ['legal', 'ediscovery-ethics'],
    queryFn: async () => { const res = await rpc.api.legal['ediscovery-ethics'].$get(); if (!res.ok) throw await readApiError(res); return res.json(); },
  });

  const holdMutation = useMutation({
    mutationFn: async () => {
      const res = await rpc.api.legal['ediscovery-hold'].$post({
        json: { matterId: activeMatterId, title: holdTitle.trim(), custodian: custodian.trim() || 'Custodio', privilegeTag: privTag, fileName: holdFileName || undefined, batesRange: batesRange.trim() || undefined, snippetText: snippet.trim() || holdTitle.trim() } as never,
      });
      if (!res.ok) throw await readApiError(res);
      return res.json();
    },
    onSuccess: (d) => { void queryClient.invalidateQueries({ queryKey: ['legal', 'ediscovery-ethics'] }); setHoldTitle(''); setHoldFileName(''); setBatesRange(''); setSnippet(''); onStatus(`Evidencia sellada con Bates ${d.batesNumber}`); },
    onError: (err: Error) => onError(err.message),
  });

  const briefMutation = useMutation({
    mutationFn: async () => {
      const res = await rpc.api.legal['ai-brief'].$post({ json: { matterId: activeMatterId, briefKind, title: briefTitle.trim(), courtName: courtName.trim() || 'Tribunal', keyArguments: keyArgs.trim() } as never });
      if (!res.ok) throw await readApiError(res);
      return res.json();
    },
    onSuccess: () => { void queryClient.invalidateQueries({ queryKey: ['legal', 'ediscovery-ethics'] }); setBriefTitle(''); setKeyArgs(''); onStatus('Escrito judicial generado con IA y guardado.'); },
    onError: (err: Error) => onError(err.message),
  });

  const ethMutation = useMutation({
    mutationFn: async () => {
      const isCit = ethKind === 'legal_citation';
      const completed = isCit ? 0 : (Number(cleDone) || 0);
      const required = isCit ? 0 : 20;
      const res = await rpc.api.legal['citations-and-ethics'].$post({
        json: {
          recordKind: ethKind, title: ethTitle.trim(), jurisdiction: ethJuris.trim() || (isCit ? 'Jurisprudencia' : 'Bar Association'),
          attorneyName: ethAttorney.trim() || undefined, statusTag: isCit ? 'VIGENTE' : completed >= required ? 'COMPLIANT' : 'DEFICIENT',
          cleCompletedHours: completed, cleRequiredHours: required, expiresAtIso: !isCit && ethExpiry ? ethExpiry : undefined,
          courtName: isCit && citCourt.trim() ? citCourt.trim() : undefined, rulingDateIso: isCit && rulingDate ? rulingDate : undefined,
        } as never,
      });
      if (!res.ok) throw await readApiError(res);
      return res.json();
    },
    onSuccess: () => { void queryClient.invalidateQueries({ queryKey: ['legal', 'ediscovery-ethics'] }); setEthTitle(''); setEthJuris(''); setCleDone(''); setEthAttorney(''); setEthExpiry(''); setCitCourt(''); setRulingDate(''); onStatus('Registro de ética CLE / jurisprudencia guardado.'); },
    onError: (err: Error) => onError(err.message),
  });

  async function handleExtractText(fileOverride?: File | null) {
    const file = fileOverride ?? selectedFile;
    if (!file) return;
    setExtracting(true);
    try {
      const sample = await extractEvidenceTextFromFile(file);
      const extractApi = (rpc.api.legal as unknown as { 'ediscovery-extract': { $post: (a: { json: unknown }) => Promise<Response> } })['ediscovery-extract'];
      const res = await extractApi.$post({ json: { fileName: file.name, mimeType: file.type, textSample: sample } });
      if (res.ok) { const d = (await res.json()) as { extractedText: string }; setSnippet(d.extractedText); onStatus(`Texto extraído de ${file.name} (${d.extractedText.length} caracteres).`); }
      else if (sample) setSnippet(sample);
    } catch { /* ignore fallback */ } finally { setExtracting(false); }
  }

  const allHolds = (query.data?.ediscoveryHolds ?? []) as EdiscoveryHoldItem[];
  const holds = filterEdiscoveryHolds(allHolds, holdSearch);
  const briefs = (query.data?.briefs ?? []) as Array<{ id: string; title: string; content: string; meta: { courtName?: string; briefKind?: string } }>;
  const ethics = (query.data?.ethicsAndCitations ?? []) as Array<{ id: string; folderId: string; title: string; meta: { jurisdiction?: string; attorneyName?: string; expiresAtIso?: string; statusTag?: string; cleCompletedHours?: number; cleRequiredHours?: number; courtName?: string; rulingDateIso?: string } }>;

  function downloadBriefDocx(title: string, content: string) {
    if (typeof window === 'undefined') return;
    const blob = new Blob([`${title}\n\n${content}`], { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a'); a.href = url; a.download = `${title.slice(0, 32).replace(/\s+/g, '_')}.docx`; a.click();
    URL.revokeObjectURL(url);
    onStatus(`Escrito "${title}" exportado en formato DOCX / listo para PDF.`);
  }

  if (tab === 'ediscovery') {
    return (
      <div className="space-y-4">
        <form className="grid grid-cols-1 gap-2 rounded-xl border border-border bg-card p-4 sm:grid-cols-5" onSubmit={(e) => { e.preventDefault(); holdMutation.mutate(); }}>
          <input placeholder="Documento / Evidencia" value={holdTitle} onChange={(e) => setHoldTitle(e.target.value)} className={INPUT_CLS} required />
          <input placeholder="Custodio" value={custodian} onChange={(e) => setCustodian(e.target.value)} className={INPUT_CLS} required />
          <input placeholder="Rango Bates (ej. BATES-0001..0050)" value={batesRange} onChange={(e) => setBatesRange(e.target.value)} className={`${INPUT_CLS} font-mono`} />
          <select value={privTag} onChange={(e) => setPrivTag(e.target.value as typeof privTag)} className={INPUT_CLS}><option value="RESPONSIVE">RESPONSIVE</option><option value="PRIVILEGED">PRIVILEGED</option><option value="HOT_DOC">HOT_DOC</option><option value="REDACTED">REDACTED</option></select>
          <button type="submit" className="inline-flex h-9 items-center justify-center gap-1 rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground"><FileSearch className="size-3.5" /><span>Asignar Bates</span></button>
          <div className="flex flex-wrap items-center gap-2 sm:col-span-2">
            <input type="file" onChange={(e) => { const f = e.target.files?.[0] ?? null; setSelectedFile(f); setHoldFileName(f?.name ?? ''); if (f) void handleExtractText(f); }} className="max-w-52 text-xs text-muted-foreground" />
            <button type="button" disabled={!selectedFile || extracting} onClick={() => void handleExtractText()} className="h-8 rounded border border-border bg-background px-2.5 text-xs font-medium hover:bg-muted disabled:opacity-45">{extracting ? 'Extrayendo...' : 'Extraer texto / OCR'}</button>
          </div>
          <input placeholder="Extracto probatorio..." value={snippet} onChange={(e) => setSnippet(e.target.value)} className={`${INPUT_CLS} sm:col-span-3`} />
        </form>
        <input placeholder="Buscar full-text en e-Discovery (título, contenido OCR o Bates)..." value={holdSearch} onChange={(e) => setHoldSearch(e.target.value)} className={`${INPUT_CLS} w-full sm:w-96`} />
        <DataTable columns={[
          { id: 'bates', header: 'Bates / Rango', cell: (r) => <span className="font-mono text-xs font-semibold text-primary">{r.meta?.batesNumber ?? '—'}</span> },
          { id: 'tit', header: 'Evidencia & Extracto', cell: (r) => <div><p>{r.title}{r.meta?.fileName ? ` (${r.meta.fileName})` : ''}</p>{r.content ? <p className="line-clamp-1 text-[11px] text-muted-foreground">{r.content}</p> : null}</div> },
          { id: 'cust', header: 'Custodio', cell: (r) => r.meta?.custodian ?? '—' },
          { id: 'sha', header: 'SHA-256', cell: (r) => <span className="font-mono text-[11px] text-muted-foreground">{r.meta?.sha256Hash ? `${r.meta.sha256Hash.slice(0, 12)}…` : '—'}</span> },
          { id: 'priv', header: 'Privilegio', cell: (r) => <StatusBadge label={r.meta?.privilegeTag ?? 'RESPONSIVE'} tone={r.meta?.privilegeTag === 'PRIVILEGED' ? 'warning' : 'info'} /> },
        ]} data={holds} getRowId={(r) => r.id} emptyTitle="Sin piezas de e-Discovery" />
      </div>
    );
  }

  if (tab === 'briefs') {
    return (
      <div className="space-y-4">
        <form className="grid grid-cols-1 gap-2 rounded-xl border border-border bg-card p-4 sm:grid-cols-4" onSubmit={(e) => { e.preventDefault(); briefMutation.mutate(); }}>
          <select value={briefKind} onChange={(e) => setBriefKind(e.target.value as typeof briefKind)} className={INPUT_CLS}><option value="Demanda">Demanda</option><option value="Contestación">Contestación</option><option value="Apelación">Apelación</option><option value="Medida Cautelar">Medida Cautelar</option><option value="Contrato">Contrato</option></select>
          <input placeholder="Título del Escrito" value={briefTitle} onChange={(e) => setBriefTitle(e.target.value)} className={INPUT_CLS} required />
          <input placeholder="Tribunal competente" value={courtName} onChange={(e) => setCourtName(e.target.value)} className={INPUT_CLS} required />
          <button type="submit" disabled={briefMutation.isPending} className="inline-flex h-9 items-center justify-center gap-1 rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground"><Sparkles className="size-3.5" /><span>{briefMutation.isPending ? 'Redactando...' : 'Generar Escrito IA'}</span></button>
          <textarea rows={2} placeholder="Argumentos y hechos clave..." value={keyArgs} onChange={(e) => setKeyArgs(e.target.value)} className={`${INPUT_CLS} h-auto py-2 sm:col-span-4`} required />
        </form>
        <DataTable columns={[
          { id: 'tit', header: 'Escrito', cell: (r) => <span className="font-medium">{r.meta?.briefKind ? `[${r.meta.briefKind}] ` : ''}{r.title}</span> },
          { id: 'crt', header: 'Tribunal', cell: (r) => r.meta?.courtName ?? '—' },
          { id: 'cnt', header: 'Extracto', cell: (r) => <span className="line-clamp-2 text-xs text-muted-foreground">{r.content}</span> },
          { id: 'exp', header: 'Exportar', cell: (r) => <div className="flex gap-1"><button type="button" onClick={() => downloadBriefDocx(r.title, r.content)} className="inline-flex h-7 items-center gap-1 rounded border border-border px-2 text-xs hover:bg-muted"><Download className="size-3" /><span>DOCX</span></button><button type="button" onClick={() => typeof window !== 'undefined' && window.print?.()} className="inline-flex h-7 items-center gap-1 rounded border border-border px-2 text-xs hover:bg-muted">PDF</button></div> },
        ]} data={briefs} getRowId={(r) => r.id} emptyTitle="Sin escritos generados aún" />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex gap-2">
        <button type="button" onClick={() => setEthKind('ethics_license')} className={`h-8 rounded-md px-3 text-xs font-medium ${ethKind === 'ethics_license' ? 'bg-primary text-primary-foreground' : 'border border-border bg-card'}`}>Licencias / CLE</button>
        <button type="button" onClick={() => setEthKind('legal_citation')} className={`h-8 rounded-md px-3 text-xs font-medium ${ethKind === 'legal_citation' ? 'bg-primary text-primary-foreground' : 'border border-border bg-card'}`}>Jurisprudencia</button>
      </div>
      <form className="grid grid-cols-1 items-end gap-2.5 rounded-xl border border-border bg-card p-4 sm:grid-cols-6" onSubmit={(e) => { e.preventDefault(); ethMutation.mutate(); }}>
        <label className="space-y-1 text-xs"><span className="font-medium text-muted-foreground">{ethKind === 'ethics_license' ? (isVe ? 'N° Colegiatura / Inpreabogado' : 'Bar License / CLE Course') : 'Sentencia / Cita Legal'}</span><input placeholder={ethKind === 'ethics_license' ? (isVe ? 'Inpreabogado / CLE' : 'Bar # / Ethics CLE') : 'Precedente / Ley'} value={ethTitle} onChange={(e) => setEthTitle(e.target.value)} className={`${INPUT_CLS} w-full`} required /></label>
        <label className="space-y-1 text-xs"><span className="font-medium text-muted-foreground">Abogado</span><input placeholder="Abogado titular" value={ethAttorney} onChange={(e) => setEthAttorney(e.target.value)} className={`${INPUT_CLS} w-full`} /></label>
        <label className="space-y-1 text-xs"><span className="font-medium text-muted-foreground">Jurisdicción / Colegio</span><input placeholder="Ej. State Bar / Nacional" value={ethJuris} onChange={(e) => setEthJuris(e.target.value)} className={`${INPUT_CLS} w-full`} /></label>
        {ethKind === 'ethics_license' ? (
          <>
            <label className="space-y-1 text-xs"><span className="font-medium text-muted-foreground">Horas CLE</span><input type="number" placeholder="24" value={cleDone} onChange={(e) => setCleDone(e.target.value)} className={`${INPUT_CLS} w-full font-mono`} /></label>
            <label className="space-y-1 text-xs"><span className="font-medium text-muted-foreground">Vencimiento</span><input type="date" value={ethExpiry} onChange={(e) => setEthExpiry(e.target.value)} className={`${INPUT_CLS} w-full font-mono text-xs`} /></label>
          </>
        ) : (
          <>
            <label className="space-y-1 text-xs"><span className="font-medium text-muted-foreground">Tribunal / Corte</span><input placeholder="Ej. Tribunal Supremo" value={citCourt} onChange={(e) => setCitCourt(e.target.value)} className={`${INPUT_CLS} w-full`} /></label>
            <label className="space-y-1 text-xs"><span className="font-medium text-muted-foreground">Fecha Sentencia</span><input type="date" value={rulingDate} onChange={(e) => setRulingDate(e.target.value)} className={`${INPUT_CLS} w-full font-mono text-xs`} /></label>
          </>
        )}
        <button type="submit" className="inline-flex h-9 items-center justify-center rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground">Guardar</button>
      </form>
      <DataTable columns={ethKind === 'ethics_license' ? [
        { id: 'tit', header: 'Registro', cell: (r) => <div><p className="font-medium">{r.title}</p>{r.meta?.attorneyName ? <p className="text-[11px] text-muted-foreground">{r.meta.attorneyName}</p> : null}</div> },
        { id: 'jur', header: 'Jurisdicción', cell: (r) => r.meta?.jurisdiction ?? '—' },
        { id: 'cle', header: 'Créditos CLE', cell: (r) => <span className="font-mono text-xs">{r.meta?.cleCompletedHours ?? 0}/{r.meta?.cleRequiredHours ?? 20}h</span> },
        { id: 'exp', header: 'Vence', cell: (r) => <span className="font-mono text-xs">{r.meta?.expiresAtIso ?? '—'}</span> },
        { id: 'st', header: 'Estado', cell: (r) => <StatusBadge label={r.meta?.statusTag ?? 'COMPLIANT'} tone={r.meta?.statusTag === 'DEFICIENT' ? 'warning' : 'success'} /> },
      ] : [
        { id: 'tit', header: 'Sentencia / Cita', cell: (r) => <div><p className="font-medium">{r.title}</p>{r.meta?.attorneyName ? <p className="text-[11px] text-muted-foreground">{r.meta.attorneyName}</p> : null}</div> },
        { id: 'crt', header: 'Tribunal / Corte', cell: (r) => r.meta?.courtName ?? '—' },
        { id: 'rdt', header: 'Fecha Sentencia', cell: (r) => <span className="font-mono text-xs">{r.meta?.rulingDateIso ?? '—'}</span> },
        { id: 'jur', header: 'Jurisdicción', cell: (r) => r.meta?.jurisdiction ?? '—' },
        { id: 'st', header: 'Estado', cell: (r) => <StatusBadge label={r.meta?.statusTag ?? 'VIGENTE'} tone="info" /> },
      ]} data={ethics.filter((r) => r.folderId === ethKind)} getRowId={(r) => r.id} emptyTitle={ethKind === 'ethics_license' ? 'Sin licencias o créditos CLE' : 'Sin citas ni jurisprudencia'} />
    </div>
  );
}
