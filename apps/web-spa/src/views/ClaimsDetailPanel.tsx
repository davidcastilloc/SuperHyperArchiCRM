import { useState } from 'react';
import { Ban, Check, Info, Pencil, XCircle } from 'lucide-react';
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
    { step: 1, title: 'Reclamo recibido', desc: 'Confirmamos la solicitud y notificamos a sucursal.' },
    { step: 2, title: 'En revisión técnica', desc: 'El equipo valida cobertura de garantía y serial.' },
    { step: 3, title: 'Unidad recibida / Diagnóstico', desc: 'Recepción física o reemplazo anticipado.' },
    { step: 4, title: 'Resuelto / Completado', desc: 'Reemplazo despachado, reparación o nota de crédito.' },
  ],
  en: [
    { step: 1, title: 'Claim received', desc: 'Request confirmed and branch notified.' },
    { step: 2, title: 'Technical review', desc: 'Team validates warranty coverage and serial.' },
    { step: 3, title: 'Unit received / Diagnosis', desc: 'Physical receipt or advance replacement.' },
    { step: 4, title: 'Resolved / Completed', desc: 'Replacement shipped, repaired or credited.' },
  ],
} as const;

export function parseClaimLinesMeta(linesJson?: string | null): ClaimLineMeta {
  if (!linesJson) return { sku: null, serialNumber: null, reason: null, notes: null };
  try {
    const parsed = JSON.parse(linesJson) as unknown;
    const item = Array.isArray(parsed)
      ? (parsed[0] as Record<string, unknown> | undefined)
      : parsed && typeof parsed === 'object'
        ? (parsed as Record<string, unknown>)
        : undefined;
    if (!item) return { sku: null, serialNumber: null, reason: null, notes: null };
    const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);
    return {
      sku: str(item.sku),
      serialNumber: str(item.serialNumber),
      reason: str(item.reason),
      notes: str(item.notes),
    };
  } catch {
    return { sku: null, serialNumber: null, reason: null, notes: null };
  }
}

export function ClaimsDetailPanel({
  locale,
  selectedClaim,
  activeStep,
  transitionPending,
  notesPending,
  onTransition,
  onSaveNotes,
}: {
  locale: UiLocale;
  selectedClaim: ClaimDetailRecord | null;
  activeStep: number;
  transitionPending: boolean;
  notesPending: boolean;
  onTransition: (id: string, nextStatus: 'APPROVED' | 'RECEIVED' | 'COMPLETED' | 'REJECTED' | 'CANCELLED') => void;
  onSaveNotes: (id: string, notes: string, serialNumber?: string) => Promise<void> | void;
}) {
  const en = locale === 'en';
  const [editingNotes, setEditingNotes] = useState(false);
  const [draftNotes, setDraftNotes] = useState('');
  const [draftSerial, setDraftSerial] = useState('');
  const meta = selectedClaim ? parseClaimLinesMeta(selectedClaim.linesJson) : null;
  const serial = meta?.serialNumber ?? selectedClaim?.returnTrackingNumber ?? null;
  const isClosed = selectedClaim ? ['REJECTED', 'CANCELLED', 'COMPLETED'].includes(selectedClaim.status.toUpperCase()) : false;

  function openNotesEditor() {
    setDraftNotes(meta?.notes ?? meta?.reason ?? '');
    setDraftSerial(serial ?? '');
    setEditingNotes(true);
  }

  async function saveNotes() {
    if (!selectedClaim) return;
    await onSaveNotes(selectedClaim.id, draftNotes.trim(), draftSerial.trim() || undefined);
    setEditingNotes(false);
  }

  return (
    <div className="space-y-4 rounded-xl border border-border bg-card p-5 shadow-xs lg:col-span-2">
      <div className="space-y-1">
        <StatusBadge label={selectedClaim ? `${en ? 'Warranty' : 'Garantía'} ${selectedClaim.claimNumber}` : en ? 'Warranty' : 'Garantía'} tone="neutral" />
        <h2 className="pt-1 text-base font-semibold tracking-tight">
          {selectedClaim
            ? `${selectedClaim.partyName ?? selectedClaim.partyId} · ${formatClaimStatus(selectedClaim.status, locale)}`
            : en ? 'Warranty Tracking' : 'Seguimiento de Garantía'}
        </h2>
      </div>

      {selectedClaim && (meta?.sku || serial || meta?.reason || meta?.notes) ? (
        <div className="space-y-1 rounded-lg border border-border bg-muted/30 p-3 text-xs">
          {meta?.sku ? <p><span className="font-medium text-muted-foreground">{en ? 'Product / SKU:' : 'Producto / SKU:'}</span> <span className="font-mono">{meta.sku}</span></p> : null}
          {serial ? <p><span className="font-medium text-muted-foreground">{en ? 'Serial / IMEI:' : 'Serial / IMEI:'}</span> <span className="font-mono">{serial}</span></p> : null}
          {meta?.reason ? <p><span className="font-medium text-muted-foreground">{en ? 'Reason:' : 'Motivo:'}</span> {meta.reason}</p> : null}
          {meta?.notes ? <p><span className="font-medium text-muted-foreground">{en ? 'Notes / Diagnosis:' : 'Notas / Diagnóstico:'}</span> {meta.notes}</p> : null}
        </div>
      ) : null}

      <div className="flex items-start gap-2 rounded-lg border border-status-info-border bg-status-info-bg px-3 py-2 text-xs text-status-info-text">
        <Info className="mt-0.5 size-3.5 shrink-0 text-status-info-icon" />
        <span>{en ? 'Update the RMA status as technical review progresses.' : 'Actualiza el estado del RMA conforme avanza la revisión técnica.'}</span>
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
                <div>
                  <p className="text-xs font-medium">{s.title}</p>
                  <p className="text-[11px] text-muted-foreground">{s.desc}</p>
                </div>
              </div>
            </li>
          );
        })}
      </ol>

      {selectedClaim ? (
        <div className="space-y-3 border-t border-border pt-3">
          {editingNotes ? (
            <div className="space-y-2 rounded-lg border border-border bg-muted/25 p-3">
              <label className="block space-y-1 text-xs">
                <span className="font-medium text-muted-foreground">{en ? 'Serial / IMEI' : 'Serial / IMEI'}</span>
                <input value={draftSerial} onChange={(e) => setDraftSerial(e.target.value)} placeholder="SN-00123" className={`${INPUT_CLS} h-8 w-full font-mono text-xs`} />
              </label>
              <label className="block space-y-1 text-xs">
                <span className="font-medium text-muted-foreground">{en ? 'Notes / Technical diagnosis' : 'Notas / Diagnóstico técnico'}</span>
                <textarea rows={3} value={draftNotes} onChange={(e) => setDraftNotes(e.target.value)} className={`${INPUT_CLS} h-auto w-full py-1.5 text-xs`} />
              </label>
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
            <button type="button" disabled={transitionPending} onClick={() => onTransition(selectedClaim.id, 'REJECTED')} className="inline-flex h-8 items-center gap-1 rounded-md border border-destructive/40 px-2.5 text-xs font-medium text-destructive hover:bg-destructive/10">
              <XCircle className="size-3.5" /><span>{en ? 'Reject' : 'Rechazar'}</span>
            </button>
            <button type="button" disabled={transitionPending} onClick={() => onTransition(selectedClaim.id, 'CANCELLED')} className="inline-flex h-8 items-center gap-1 rounded-md border border-border px-2.5 text-xs font-medium text-muted-foreground hover:bg-muted">
              <Ban className="size-3.5" /><span>{en ? 'Cancel Claim' : 'Cancelar'}</span>
            </button>
            <button type="button" onClick={openNotesEditor} className="inline-flex h-8 items-center gap-1 rounded-md border border-border px-2.5 text-xs font-medium hover:bg-muted">
              <Pencil className="size-3" /><span>{en ? 'Edit Notes / Diagnosis' : 'Editar notas / diagnóstico'}</span>
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
