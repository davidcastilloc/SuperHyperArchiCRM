import { Clock, LogOut } from 'lucide-react';
import { formatMinorUnits } from './phase2-format';

export interface ExitPreviewData {
  readonly passId: string;
  readonly holderName: string;
  readonly licensePlate: string | null;
  readonly entryAtSec: number;
  readonly exitAtSec: number;
  readonly dwellMinutes: number;
  readonly dwellFormatted: string;
  readonly hourlyRateMinor: number;
  readonly graceMinutes: number;
  readonly parkingFeeMinor: number;
}

export function formatGateTimestamp(epochSec: number | undefined): string {
  if (!epochSec || !Number.isFinite(epochSec)) return '—';
  try {
    return new Date(epochSec * 1000).toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit' });
  } catch {
    return String(epochSec);
  }
}

export function calcExitPreview(
  pass: { id: string; holderName: string; licensePlate: string | null; entryAtSec: number },
  nowSec: number,
  hourlyRateMinor: number,
  graceMinutes: number,
): ExitPreviewData {
  const dwellMinutes = Math.max(0, Math.round((nowSec - pass.entryAtSec) / 60));
  const hh = String(Math.floor(dwellMinutes / 60)).padStart(2, '0');
  const mm = String(dwellMinutes % 60).padStart(2, '0');
  const withinGrace = graceMinutes > 0 && dwellMinutes <= graceMinutes;
  const billableHours = withinGrace ? 0 : Math.max(1, Math.ceil(Math.max(0, dwellMinutes - graceMinutes) / 60));
  const parkingFeeMinor = billableHours * hourlyRateMinor;
  return {
    passId: pass.id,
    holderName: pass.holderName,
    licensePlate: pass.licensePlate,
    entryAtSec: pass.entryAtSec,
    exitAtSec: nowSec,
    dwellMinutes,
    dwellFormatted: `${hh}:${mm}`,
    hourlyRateMinor,
    graceMinutes,
    parkingFeeMinor,
  };
}

/** Confirmation strip showing paired Entry/Exit timestamps, exact hh:mm dwell & calculated parking fee before closing pass. */
export function HeliosExitPreviewCard({
  preview,
  pending,
  onConfirm,
  onCancel,
}: {
  preview: ExitPreviewData;
  pending: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <div data-slot="helios-exit-preview" className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-4 text-xs shadow-xs">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-1">
          <p className="inline-flex items-center gap-1.5 font-semibold text-foreground">
            <Clock className="size-4 text-amber-600" />
            <span>Liquidación de Salida Garita · {preview.holderName}{preview.licensePlate ? ` (${preview.licensePlate})` : ''}</span>
          </p>
          <p className="font-mono text-muted-foreground">
            Entrada: <strong>{formatGateTimestamp(preview.entryAtSec)}</strong> · Salida: <strong>{formatGateTimestamp(preview.exitAtSec)}</strong> · Permanencia: <strong>{preview.dwellFormatted}</strong> ({preview.dwellMinutes} min) · Cortesía: {preview.graceMinutes} min · Tarifa: {formatMinorUnits(preview.hourlyRateMinor, 'USD')}/h
          </p>
        </div>
        <div className="flex items-center gap-2">
          <div className="rounded-md border border-border bg-background px-3 py-1.5 font-mono">
            <span className="text-[10px] text-muted-foreground">Monto a cobrar </span>
            <strong className="text-sm text-foreground">{formatMinorUnits(preview.parkingFeeMinor, 'USD')}</strong>
          </div>
          <button
            type="button"
            disabled={pending}
            onClick={onConfirm}
            className="inline-flex h-9 items-center gap-1.5 rounded-md bg-primary px-3 font-semibold text-primary-foreground"
          >
            <LogOut className="size-3.5" />
            <span>Confirmar Salida y Cerrar Pase</span>
          </button>
          <button type="button" onClick={onCancel} className="h-9 rounded-md border border-border bg-background px-2.5">
            Cancelar
          </button>
        </div>
      </div>
    </div>
  );
}
