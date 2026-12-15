import { useState } from 'react';
import { CalendarDays } from 'lucide-react';
import { DataTable, StatusBadge } from '@shac/ui';
import { INPUT_CLS } from './phase2-format';

export interface AmenityHubRecord {
  readonly id: string;
  readonly unit_id: string | null;
  readonly title: string;
  readonly body_or_details_json: string;
  readonly status: string;
}

export const AMENITY_TIME_BLOCKS = ['08:00 - 12:00', '12:00 - 16:00', '16:00 - 20:00'] as const;

function parseAmenityDetails(raw: string): { amenity?: string; date?: string; slot?: string } {
  try { return JSON.parse(raw || '{}') as { amenity?: string; date?: string; slot?: string }; } catch { return {}; }
}

function buildWeekDays(startDate: Date): string[] {
  const days: string[] = [];
  for (let i = 0; i < 7; i += 1) {
    const d = new Date(startDate.getTime() + i * 86_400_000);
    days.push(d.toISOString().slice(0, 10));
  }
  return days;
}

/** Amenity availability calendar (Week / Month grid) showing busy vs free slots with 1-click prefill. */
export function CondoAmenitiesCalendarPanel({
  amenities,
  onPickFreeSlot,
}: {
  amenities: readonly AmenityHubRecord[];
  onPickFreeSlot: (amenityName: string, dateIso: string, slot: string) => void;
}) {
  const [viewSpan, setViewSpan] = useState<'week' | 'month'>('week');
  const [selectedAmenity, setSelectedAmenity] = useState('Salón de Fiestas');
  const today = new Date();
  const weekDays = buildWeekDays(today);
  const parsedList = amenities.map((a) => ({ ...a, meta: parseAmenityDetails(a.body_or_details_json) }));
  const amenityChoices = Array.from(new Set(['Salón de Fiestas', 'Piscina / Terraza', 'Cancha Pádel', ...parsedList.map((a) => a.meta.amenity || a.title).filter(Boolean)]));

  const monthDays = Array.from({ length: 28 }, (_, idx) => {
    const d = new Date(today.getFullYear(), today.getMonth(), idx + 1);
    return d.toISOString().slice(0, 10);
  });

  function findBooking(dateIso: string, slot?: string) {
    return parsedList.find((b) => {
      const name = (b.meta.amenity || b.title || '').toLowerCase();
      const matchesAmenity = name.includes(selectedAmenity.toLowerCase()) || selectedAmenity === 'Todas';
      if (!matchesAmenity || b.meta.date !== dateIso) return false;
      return slot ? (b.meta.slot || '').includes(slot.slice(0, 5)) || b.meta.slot === slot : true;
    });
  }

  return (
    <div className="space-y-4" data-slot="condo-amenities-calendar">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-card p-3.5 shadow-xs">
        <div className="flex items-center gap-2 text-xs">
          <CalendarDays className="size-4 text-primary" />
          <span className="font-semibold">Calendario de Disponibilidad</span>
          <select value={selectedAmenity} onChange={(e) => setSelectedAmenity(e.target.value)} className={`${INPUT_CLS} h-8 text-xs`}>
            <option value="Todas">Todas las amenidades</option>
            {amenityChoices.map((am) => <option key={am} value={am}>{am}</option>)}
          </select>
        </div>
        <div className="inline-flex rounded-md border border-border bg-background p-0.5 text-xs">
          <button type="button" onClick={() => setViewSpan('week')} className={`rounded px-2.5 py-1 font-medium ${viewSpan === 'week' ? 'bg-primary text-primary-foreground' : ''}`}>Semana</button>
          <button type="button" onClick={() => setViewSpan('month')} className={`rounded px-2.5 py-1 font-medium ${viewSpan === 'month' ? 'bg-primary text-primary-foreground' : ''}`}>Mes</button>
        </div>
      </div>

      {viewSpan === 'week' ? (
        <div className="overflow-x-auto rounded-xl border border-border bg-card shadow-xs">
          <table className="w-full min-w-[640px] border-collapse text-xs">
            <thead>
              <tr className="border-b border-border bg-muted/40">
                <th className="p-2 text-left font-medium text-muted-foreground">Bloque Horario</th>
                {weekDays.map((day) => <th key={day} className="p-2 text-center font-mono font-medium">{day.slice(5)}</th>)}
              </tr>
            </thead>
            <tbody>
              {AMENITY_TIME_BLOCKS.map((slot) => (
                <tr key={slot} className="border-b border-border/60 last:border-b-0">
                  <td className="p-2 font-mono text-[11px] font-semibold text-muted-foreground">{slot}</td>
                  {weekDays.map((day) => {
                    const hit = findBooking(day, slot);
                    return (
                      <td key={`${day}-${slot}`} className="p-1.5 text-center">
                        {hit ? (
                          <span className="inline-block w-full rounded bg-amber-500/15 px-1.5 py-1 text-[10px] font-semibold text-amber-700 dark:text-amber-300">
                            Ocupado ({hit.unit_id ?? 'Res.'})
                          </span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => onPickFreeSlot(selectedAmenity === 'Todas' ? 'Salón de Fiestas' : selectedAmenity, day, slot)}
                            className="w-full rounded border border-emerald-500/30 bg-emerald-500/10 px-1.5 py-1 text-[10px] font-medium text-emerald-700 hover:bg-emerald-500/20 dark:text-emerald-300"
                          >
                            Libre
                          </button>
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="grid grid-cols-7 gap-2 rounded-xl border border-border bg-card p-3 shadow-xs">
          {monthDays.map((day) => {
            const hit = findBooking(day);
            return (
              <button
                key={day}
                type="button"
                onClick={() => onPickFreeSlot(selectedAmenity === 'Todas' ? 'Salón de Fiestas' : selectedAmenity, day, AMENITY_TIME_BLOCKS[0])}
                className={`rounded-lg border p-2 text-left text-xs ${hit ? 'border-amber-500/40 bg-amber-500/10' : 'border-emerald-500/30 bg-emerald-500/5 hover:bg-emerald-500/15'}`}
              >
                <p className="font-mono font-semibold">{day.slice(8)}</p>
                <p className="text-[10px] text-muted-foreground">{hit ? `Ocupado (${hit.unit_id ?? 'Res.'})` : 'Disponible'}</p>
              </button>
            );
          })}
        </div>
      )}

      <DataTable
        columns={[
          { id: 'unit', header: 'Unidad', cell: (r) => <span className="font-mono text-xs">{r.unit_id ?? 'General'}</span> },
          { id: 'tit', header: 'Amenidad & Horario', cell: (r) => { const m = parseAmenityDetails(r.body_or_details_json); return <span>{r.title}{m.date ? ` · ${m.date}` : ''}{m.slot ? ` · ${m.slot}` : ''}</span>; } },
          { id: 'st', header: 'Estado', cell: (r) => <StatusBadge label={r.status} tone="success" /> },
        ]}
        data={[...amenities]}
        getRowId={(r) => r.id}
        emptyTitle="Sin reservas de amenidades registradas"
      />
    </div>
  );
}
