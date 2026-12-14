export interface TapeChartUnit {
  id: string;
  unit_number: string;
  current_status: string;
}

export interface TapeChartBooking {
  id: string;
  confirmation_code: string;
  unit_id: string | null;
  guestName?: string | null;
  source_channel?: string;
  scheduled_start: number;
  scheduled_end?: number;
  status: string;
}

/** 7-day Horizontal Tape Chart (Habitaciones × Fechas) for Hospitality PMS Rack Visual. */
export function HospitalityTapeChart({
  units,
  bookings,
  onQuickReserve,
}: {
  units: readonly TapeChartUnit[];
  bookings: readonly TapeChartBooking[];
  onQuickReserve: () => void;
}) {
  const days = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(Date.now() + i * 86_400_000);
    d.setUTCHours(0, 0, 0, 0);
    return {
      iso: d.toISOString().slice(0, 10),
      label: d.toLocaleDateString('es', { weekday: 'short', day: 'numeric' }),
      startSec: Math.floor(d.getTime() / 1000),
      endSec: Math.floor(d.getTime() / 1000) + 86_400,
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
                  const hit = bookings.find(
                    (b) => b.unit_id === u.id && b.status !== 'cancelled' && b.status !== 'checked_out'
                      && b.scheduled_start < day.endSec && (b.scheduled_end ?? b.scheduled_start + 86_400) > day.startSec,
                  );
                  return (
                    <td key={day.iso} className="p-1 text-center">
                      {hit ? (
                        <span title={`${hit.confirmation_code} · ${hit.guestName ?? 'Huésped'}`} className="block truncate rounded bg-primary/15 px-1 py-1 font-mono text-[10px] font-semibold text-primary">
                          {hit.guestName?.split(' ')[0] ?? hit.confirmation_code.slice(-4)}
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
