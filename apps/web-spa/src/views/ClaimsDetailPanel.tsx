import { useState } from 'react';
import { Ban, Check, Info, Pencil, Wrench, XCircle } from 'lucide-react';
import type { EditionPresetId } from '@shac/kernel';
import { StatusBadge } from '@shac/ui';
import { formatClaimStatus } from '../lib/humanLabels';
import type { UiLocale } from '../lib/posLocale';
import { INPUT_CLS } from './phase2-format';

export interface ClaimLineMeta {
  readonly sku: string | null;
  readonly serialNumber: string | null;
  readonly reason: string | null;
  readonly notes: string | null;
}

export interface ClaimDetailRecord {
  readonly id: string;
  readonly claimNumber: string;
  readonly partyId: string;
  readonly partyName: string | null;
  readonly priority: string;
  readonly status: string;
  readonly linesJson?: string;
  readonly returnTrackingNumber?: string | null;
}

const CLAIM_STEPS = {
  es: [
    { step: 1, title: 'Solicitud recibida', desc: 'Confirmamos la solicitud y notificamos al equipo.' },
    { step: 2, title: 'En evaluación / revisión', desc: 'Validación técnica o operativa en curso.' },
    { step: 3, title: 'Recepción / Ejecución', desc: 'Recepción física o ejecución de trabajo.' },
    { step: 4, title: 'Resuelto / Completado', desc: 'Caso cerrado, reemplazo o nota de crédito.' },
  ],
  en: [
    { step: 1, title: 'Request received', desc: 'Request confirmed and team notified.' },
    { step: 2, title: 'Under review', desc: 'Technical or operational validation in progress.' },
    { step: 3, title: 'Received / Execution', desc: 'Physical receipt or work execution.' },
    { step: 4, title: 'Resolved / Completed', desc: 'Case closed, replaced, or credited.' },
  ],
} as const;

export function parseClaimLinesMeta(linesJson?: string | null): ClaimLineMeta {
  if (!linesJson) return { sku: null, serialNumber: null, reason: null, notes: null };
  try {
    const parsed = JSON.parse(linesJson) as unknown;
    const item = Array.isArray(parsed) ? (parsed[0] as Record<string, unknown> | undefined) : parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : undefined;
    if (!item) return { sku: null, serialNumber: null, reason: null, notes: null };
    const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);
    return { sku: str(item.sku), serialNumber: str(item.serialNumber), reason: str(item.reason), notes: str(item.notes) };
  } catch {
    return { sku: null, serialNumber: null, reason: null, notes: null };
  }
}

export function ClaimsDetailPanel({
  locale, preset = 'tech-service', selectedClaim, activeStep, transitionPending, notesPending, onTransition, onSaveNotes, onConvertToWo,
}: {
  locale: UiLocale;
  preset?: EditionPresetId;
  selectedClaim: ClaimDetailRecord | null;
  activeStep: number;
  transitionPending: boolean;
  notesPending: boolean;
  onTransition: (id: string, nextStatus: 'APPROVED' | 'RECEIVED' | 'COMPLETED' | 'REJECTED' | 'CANCELLED') => void;
  onSaveNotes: (id: string, notes: string, serialNumber?: string) => Promise<void> | void;
  onConvertToWo?: (claim: ClaimDetailRecord) => void;
}) {
  const en = locale === 'en';
  const isCondo = preset === 'property-condo';
  const isRetailDistro = preset === 'retail-pos' || preset === 'distro-wms';
  const badgePrefix = isCondo ? 'Ticket' : isRetailDistro ? (en ? 'Return' : 'Devolución') : (en ? 'Warranty' : 'Garantía');
  const [editingNotes, setEditingNotes] = useState(false);
  const [draftNotes, setDraftNotes] = useState('');
  const [draftSerial, setDraftSerial] = useState('');
  const meta = selectedClaim ? parseClaimLinesMeta(selectedClaim.linesJson) : null;
  const serial = meta?.serialNumber ?? selectedClaim?.returnTrackingNumber ?? null;
  const isClosed = selectedClaim ? ['REJECTED', 'CANCELLED', 'COMPLETED'].includes(selectedClaim.status.toUpperCase()) : false;

  function openNotesEditor() { setDraftNotes(meta?.notes ?? meta?.reason ?? ''); setDraftSerial(serial ?? ''); setEditingNotes(true); }
  async function saveNotes() { if (!selectedClaim) return; await onSaveNotes(selectedClaim.id, draftNotes.trim(), isCondo ? undefined : draftSerial.trim() || undefined); setEditingNotes(false); }

  return (
    <div className="space-y-4 rounded-xl border border-border bg-card p-5 shadow-xs lg:col-span-2">
      <div className="space-y-1">
        <StatusBadge label={selectedClaim ? `${badgePrefix} ${selectedClaim.claimNumber}` : badgePrefix} tone="neutral" />
        <h2 className="pt-1 text-base font-semibold tracking-tight">
          {selectedClaim ? `${selectedClaim.partyName ?? selectedClaim.partyId} · ${formatClaimStatus(selectedClaim.status, locale)}`
            : isCondo ? 'Seguimiento Predial' : isRetailDistro ? 'Seguimiento de Devolución' : en ? 'Warranty Tracking' : 'Seguimiento de Garantía'}
        </h2>
      </div>

      {selectedClaim && (meta?.sku || serial || meta?.reason || meta?.notes) ? (
        <div className="space-y-1 rounded-lg border border-border bg-muted/30 p-3 text-xs">
          {meta?.sku ? <p><span className="font-medium text-muted-foreground">{isCondo ? 'Área / Elemento:' : en ? 'Product / SKU:' : 'Producto / SKU:'}</span> <span className="font-mono">{meta.sku}</span></p> : null}
          {!isCondo && serial ? <p><span className="font-medium text-muted-foreground">Serial / IMEI:</span> <span className="font-mono">{serial}</span></p> : null}
          {meta?.reason ? <p><span className="font-medium text-muted-foreground">{en ? 'Reason:' : 'Motivo:'}</span> {meta.reason}</p> : null}
          {meta?.notes ? <p><span className="font-medium text-muted-foreground">{en ? 'Notes / Diagnosis:' : 'Notas / Diagnóstico:'}</span> {meta.notes}</p> : null}
        </div>
      ) : null}

      <div className="flex items-start gap-2 rounded-lg border border-status-info-border bg-status-info-bg px-3 py-2 text-xs text-status-info-text">
        <Info className="mt-0.5 size-3.5 shrink-0 text-status-info-icon" />
        <span>{en ? 'Update the case status as review progresses.' : 'Actualiza el estado conforme avanza la atención del caso.'}</span>
      </div>

      <ol className="space-y-3 pt-1">
        {CLAIM_STEPS[locale].map((s) => {
          const done = !isClosed && (s.step < activeStep || (activeStep === 4 && s.step === 4)) || (selectedClaim?.status.toUpperCase() === 'COMPLETED' && s.step <= 4);
          const current = !isClosed && s.step === activeStep && activeStep < 4;
          return (
            <li key={s.step} className={`flex items-start justify-between gap-2 ${s.step > activeStep ? 'opacity-60' : ''}`}>
              <div className="flex items-start gap-2.5">
                <span className={`flex size-6 shrink-0 items-center justify-center rounded-full font-mono text-xs ${done ? 'bg-status-success-icon text-white' : current ? 'bg-primary font-semibold text-primary-foreground' : 'border border-border text-muted-foreground'}`}>
                  {done ? <Check className="size-3.5" /> : s.step}
                </span>
                <div><p className="text-xs font-medium">{s.title}</p><p className="text-[11px] text-muted-foreground">{s.desc}</p></div>
              </div>
            </li>
          );
        })}
      </ol>

      {selectedClaim ? (
        <div className="space-y-3 border-t border-border pt-3">
          {editingNotes ? (
            <div className="space-y-2 rounded-lg border border-border bg-muted/25 p-3">
              {!isCondo ? <label className="block space-y-1 text-xs"><span className="font-medium text-muted-foreground">Serial / IMEI</span><input value={draftSerial} onChange={(e) => setDraftSerial(e.target.value)} placeholder="Serial del equipo" className={`${INPUT_CLS} h-8 w-full font-mono text-xs`} /></label> : null}
              <label className="block space-y-1 text-xs"><span className="font-medium text-muted-foreground">{isCondo ? 'Notas de mantenimiento' : en ? 'Notes / Technical diagnosis' : 'Notas / Diagnóstico'}</span><textarea rows={3} value={draftNotes} onChange={(e) => setDraftNotes(e.target.value)} className={`${INPUT_CLS} h-auto w-full py-1.5 text-xs`} /></label>
              <div className="flex gap-2">
                <button type="button" disabled={notesPending} onClick={() => void saveNotes()} className="h-8 rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground">{en ? 'Save Notes' : 'Guardar Notas'}</button>
                <button type="button" onClick={() => setEditingNotes(false)} className="h-8 rounded-md border border-border px-2.5 text-xs">{en ? 'Cancel' : 'Cancelar'}</button>
              </div>
            </div>
          ) : null}

          <div className="flex flex-wrap gap-2">
            <button type="button" disabled={transitionPending} onClick={() => onTransition(selectedClaim.id, 'APPROVED')} className="h-8 rounded-md border border-border px-2.5 text-xs font-medium hover:bg-muted">{en ? 'Approve' : 'Aprobar'}</button>
            <button type="button" disabled={transitionPending} onClick={() => onTransition(selectedClaim.id, 'RECEIVED')} className="h-8 rounded-md border border-border px-2.5 text-xs font-medium hover:bg-muted">{en ? 'Received' : 'Recibido'}</button>
            <button type="button" disabled={transitionPending} onClick={() => onTransition(selectedClaim.id, 'COMPLETED')} className="h-8 rounded-md bg-primary px-2.5 text-xs font-medium text-primary-foreground">{en ? 'Complete' : 'Completar'}</button>
            <button type="button" disabled={transitionPending} onClick={() => onTransition(selectedClaim.id, 'REJECTED')} className="inline-flex h-8 items-center gap-1 rounded-md border border-destructive/40 px-2.5 text-xs font-medium text-destructive hover:bg-destructive/10"><XCircle className="size-3.5" /><span>{en ? 'Reject' : 'Rechazar'}</span></button>
            <button type="button" disabled={transitionPending} onClick={() => onTransition(selectedClaim.id, 'CANCELLED')} className="inline-flex h-8 items-center gap-1 rounded-md border border-border px-2.5 text-xs font-medium text-muted-foreground hover:bg-muted"><Ban className="size-3.5" /><span>{en ? 'Cancel' : 'Cancelar'}</span></button>
            <button type="button" onClick={openNotesEditor} className="inline-flex h-8 items-center gap-1 rounded-md border border-border px-2.5 text-xs font-medium hover:bg-muted"><Pencil className="size-3" /><span>{en ? 'Edit Notes' : isCondo ? 'Editar notas' : 'Editar notas / diagnóstico'}</span></button>
            {!isCondo && !isRetailDistro && onConvertToWo ? (
              <button type="button" onClick={() => onConvertToWo(selectedClaim)} className="inline-flex h-8 items-center gap-1 rounded-md border border-primary/40 bg-primary/10 px-2.5 text-xs font-medium text-primary hover:bg-primary/20">
                <Wrench className="size-3.5" /><span>RMA → Orden Técnica</span>
              </button>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}
