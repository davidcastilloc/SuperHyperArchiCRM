export interface TapeChartUnit {
  id: string;
  unit_number: string;
  current_status: string;
}

export interface TapeChartBooking {
  id?: string;
  confirmation_code?: string;
  unit_id?: string | null;
  guestName?: string | null;
  source_channel?: string;
  checkInDate?: string | null;
  checkOutDate?: string | null;
  scheduled_start: number;
  scheduled_end?: number;
  status: string;
}

const EXCLUDED_TAPE_STATUSES = new Set(['CANCELLED', 'CHECKED_OUT', 'NO_SHOW']);

export function localTodayIso(now = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function toCalendarDateIso(epochOrIso: number | string): string {
  if (typeof epochOrIso === 'string') {
    const clean = epochOrIso.trim().slice(0, 10);
    if (/^\d{4}-\d{2}-\d{2}$/.test(clean)) return clean;
  }
  const num = Number(epochOrIso);
  if (!Number.isFinite(num)) return localTodayIso();
  const ms = num >= 1e12 ? num : num * 1000;
  return new Date(ms).toISOString().slice(0, 10);
}

export function addDaysUtcIso(baseIso: string, offsetDays: number): string {
  const ms = Date.parse(`${baseIso}T00:00:00Z`) + offsetDays * 86_400_000;
  return new Date(ms).toISOString().slice(0, 10);
}

/** Standard hotel semi-open interval occupancy: checkInIso <= dayIso < checkOutIso. */
export function isNightOccupied(booking: TapeChartBooking, dayIso: string): boolean {
  const status = (booking.status ?? '').trim().toUpperCase();
  if (EXCLUDED_TAPE_STATUSES.has(status)) return false;
  const checkInIso = booking.checkInDate?.slice(0, 10) || toCalendarDateIso(booking.scheduled_start);
  const rawOutIso =
    booking.checkOutDate?.slice(0, 10) ||
    (booking.scheduled_end ? toCalendarDateIso(booking.scheduled_end) : addDaysUtcIso(checkInIso, 1));
  const checkOutIso = rawOutIso <= checkInIso ? addDaysUtcIso(checkInIso, 1) : rawOutIso;
  return checkInIso <= dayIso && dayIso < checkOutIso;
}

/** 7-day Horizontal Tape Chart (Habitaciones × Fechas) for Hospitality PMS Rack Visual. */
export function HospitalityTapeChart({
  units,
  bookings,
  startDateIso,
  onQuickReserve,
}: {
  units: readonly TapeChartUnit[];
  bookings: readonly TapeChartBooking[];
  startDateIso?: string;
  onQuickReserve: () => void;
}) {
  const originIso = startDateIso && /^\d{4}-\d{2}-\d{2}$/.test(startDateIso) ? startDateIso : localTodayIso();
  const days = Array.from({ length: 7 }, (_, i) => {
    const iso = addDaysUtcIso(originIso, i);
    const utcDate = new Date(`${iso}T00:00:00Z`);
    return {
      iso,
      label: utcDate.toLocaleDateString('es', { weekday: 'short', day: 'numeric', timeZone: 'UTC' }),
    };
  });

  if (units.length === 0) return null;

  return (
    <div className="space-y-2 rounded-xl border border-border bg-card p-3 shadow-xs" data-slot="hospitality-tape-chart">
      <div className="flex items-center justify-between">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Tape Chart (Habitaciones × 7 días)</h3>
        <button type="button" onClick={onQuickReserve} className="text-xs font-medium text-primary hover:underline">+ Reserva rápida</button>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[600px] border-collapse text-xs">
          <thead>
            <tr className="border-b border-border text-muted-foreground">
              <th className="py-1.5 pr-2 text-left font-medium">Habitación</th>
              {days.map((day) => <th key={day.iso} className="px-1.5 py-1.5 text-center font-mono text-[11px] font-medium">{day.label}</th>)}
            </tr>
          </thead>
          <tbody className="divide-y divide-border/60">
            {units.map((u) => (
              <tr key={u.id}>
                <td className="py-1.5 pr-2 font-mono font-semibold text-foreground">{u.unit_number}</td>
                {days.map((day) => {
                  const hit = bookings.find((b) => b.unit_id === u.id && isNightOccupied(b, day.iso));
                  return (
                    <td key={day.iso} data-date={day.iso} data-occupied={hit ? 'true' : 'false'} className="p-1 text-center">
                      {hit ? (
                        <span title={`${hit.confirmation_code ?? ''} · ${hit.guestName ?? 'Huésped'}`} className="block truncate rounded bg-primary/15 px-1 py-1 font-mono text-[10px] font-semibold text-primary">
                          {hit.guestName?.split(' ')[0] ?? (hit.confirmation_code ? hit.confirmation_code.slice(-4) : 'Ocup.')}
                        </span>
                      ) : (
                        <span className="block rounded border border-dashed border-border/70 py-1 text-[10px] text-muted-foreground/60">Libre</span>
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
