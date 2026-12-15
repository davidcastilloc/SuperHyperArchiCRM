import { CheckCircle2, Pencil, Plus } from 'lucide-react';
import type { AgendaTaskItem } from './CustomerTasksAgenda';

export const CLINIC_HOURS = [8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19] as const;

function toDateKey(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function buildColumns(span: 'day' | 'week'): Array<{ dateKey: string; label: string }> {
  const base = new Date();
  const count = span === 'day' ? 1 : 7;
  return Array.from({ length: count }, (_, idx) => {
    const d = new Date(base.getTime() + idx * 86_400_000);
    const label = d.toLocaleDateString('es', { weekday: 'short', day: 'numeric', month: 'short' });
    return { dateKey: toDateKey(d), label };
  });
}

function itemSlotKey(item: AgendaTaskItem): { dateKey: string; hour: number } {
  const epochSec = item.dueAt ?? item.scheduledStart ?? item.createdAt;
  const d = new Date(epochSec * 1000);
  const rawHour = d.getHours();
  const clampedHour = Math.min(19, Math.max(8, rawHour));
  return { dateKey: toDateKey(d), hour: clampedHour };
}

/** Visual medical schedule grid (08:00-19:00) for Day/Week views with quick "+ Agendar" slot triggers. */
export function ClinicMedicalScheduleGrid({
  span,
  items,
  onComplete,
  onEdit,
  onSelectSlot,
}: {
  span: 'day' | 'week';
  items: readonly AgendaTaskItem[];
  onComplete: (t: AgendaTaskItem) => void;
  onEdit: (t: AgendaTaskItem) => void;
  onSelectSlot: (datetimeLocal: string) => void;
}) {
  const columns = buildColumns(span);

  return (
    <div className="overflow-x-auto rounded-xl border border-border bg-card shadow-xs" data-slot="clinic-schedule-grid">
      <table className="w-full min-w-[540px] border-collapse text-xs">
        <thead>
          <tr className="border-b border-border bg-muted/40">
            <th className="w-20 p-2 text-left font-mono font-semibold text-muted-foreground">Hora</th>
            {columns.map((col) => (
              <th key={col.dateKey} className="p-2 text-left font-semibold capitalize text-foreground">{col.label}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {CLINIC_HOURS.map((hour) => {
            const hhLabel = `${String(hour).padStart(2, '0')}:00`;
            return (
              <tr key={hour} className="border-b border-border/60 align-top last:border-b-0">
                <td className="p-2 font-mono text-[11px] font-semibold text-muted-foreground">{hhLabel}</td>
                {columns.map((col) => {
                  const slotItems = items.filter((it) => {
                    const k = itemSlotKey(it);
                    return k.dateKey === col.dateKey && k.hour === hour;
                  });
                  return (
                    <td key={`${col.dateKey}-${hour}`} className="min-w-36 border-l border-border/50 p-1.5">
                      {slotItems.length > 0 ? (
                        <div className="space-y-1">
                          {slotItems.map((it) => (
                            <div key={it.id} className="rounded-md border border-primary/30 bg-primary/10 p-1.5">
                              <p className="truncate font-semibold text-foreground">{it.title}</p>
                              <p className="truncate text-[10px] text-muted-foreground">{it.partyName ?? 'Paciente'}</p>
                              <div className="mt-1 flex items-center gap-1">
                                {it.status !== 'completed' ? (
                                  <button type="button" onClick={() => onComplete(it)} className="inline-flex items-center gap-0.5 rounded border border-border bg-background px-1.5 py-0.5 text-[10px]">
                                    <CheckCircle2 className="size-2.5 text-status-success-icon" /><span>OK</span>
                                  </button>
                                ) : null}
                                <button type="button" onClick={() => onEdit(it)} className="inline-flex items-center gap-0.5 rounded border border-border bg-background px-1.5 py-0.5 text-[10px]">
                                  <Pencil className="size-2.5" /><span>Editar</span>
                                </button>
                              </div>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => onSelectSlot(`${col.dateKey}T${hhLabel}`)}
                          className="inline-flex w-full items-center justify-center gap-1 rounded border border-dashed border-border/70 py-1.5 text-[10px] text-muted-foreground hover:border-primary/50 hover:bg-primary/5 hover:text-primary"
                        >
                          <Plus className="size-2.5" />
                          <span>Agendar</span>
                        </button>
                      )}
                    </td>
                  );
                })}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
