import { CalendarDays, CheckCircle2, Pencil } from 'lucide-react';
import { StatusBadge } from '@shac/ui';
import { formatInteractionKind } from '../lib/humanLabels';
import type { UiLocale } from '../lib/posLocale';

export interface AgendaTaskItem {
  readonly id: string;
  readonly partyId: string | null;
  readonly partyName: string | null;
  readonly kind: string;
  readonly priority: string;
  readonly title: string;
  readonly body: string | null;
  readonly status: string;
  readonly dueAt?: number | null;
  readonly scheduledStart?: number | null;
  readonly createdAt: number;
}

export function toDatetimeLocalValue(epochSec: number | null | undefined): string {
  if (!epochSec || !Number.isFinite(epochSec)) return '';
  const d = new Date(epochSec * 1000);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function parseDatetimeLocalToEpoch(raw: string): number | null {
  const clean = raw.trim();
  if (!clean) return null;
  const ms = Date.parse(clean);
  return Number.isFinite(ms) ? Math.floor(ms / 1000) : null;
}

export function formatScheduledDate(epochSec: number | null | undefined, locale: UiLocale): string | null {
  if (!epochSec || !Number.isFinite(epochSec)) return null;
  try {
    return new Date(epochSec * 1000).toLocaleString(locale === 'en' ? 'en-US' : 'es', {
      month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit',
    });
  } catch {
    return null;
  }
}

/** Sorts agenda items chronologically ascending by dueAt / scheduledStart / createdAt. */
export function sortAgendaTasks<T extends { dueAt?: number | null; scheduledStart?: number | null; createdAt: number }>(
  items: readonly T[],
): T[] {
  return [...items].sort((a, b) => {
    const tA = a.dueAt ?? a.scheduledStart ?? a.createdAt;
    const tB = b.dueAt ?? b.scheduledStart ?? b.createdAt;
    return tA - tB;
  });
}

export function CustomerTasksAgenda({
  locale,
  items,
  onComplete,
  onEdit,
}: {
  locale: UiLocale;
  items: readonly AgendaTaskItem[];
  onComplete: (t: AgendaTaskItem) => void;
  onEdit: (t: AgendaTaskItem) => void;
}) {
  const en = locale === 'en';
  const sorted = sortAgendaTasks(items);
  return (
    <div className="divide-y divide-border rounded-xl border border-border bg-card shadow-xs">
      {sorted.length === 0 ? (
        <p className="p-8 text-center text-xs text-muted-foreground">{en ? 'No scheduled events.' : 'Sin eventos programados en la agenda.'}</p>
      ) : (
        sorted.map((t) => {
          const sched = formatScheduledDate(t.dueAt ?? t.scheduledStart ?? t.createdAt, locale);
          return (
            <div key={t.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5">
              <div className="space-y-0.5">
                <p className="text-sm font-medium">{t.title}</p>
                <p className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                  <span>{t.partyName ?? 'General'} · {formatInteractionKind(t.kind, locale)}</span>
                  {sched ? (
                    <span className="inline-flex items-center gap-1 font-mono">
                      <CalendarDays className="size-3" />
                      <span>{sched}</span>
                    </span>
                  ) : null}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <StatusBadge
                  label={t.status === 'completed' ? (en ? 'Completed' : 'Completada') : (en ? 'Scheduled' : 'Programada')}
                  tone={t.status === 'completed' ? 'success' : 'info'}
                  appearance="dot"
                />
                {t.status !== 'completed' ? (
                  <button type="button" onClick={() => onComplete(t)} className="inline-flex h-7 items-center gap-1 rounded-md border border-border bg-background px-2.5 text-xs font-medium hover:bg-muted">
                    <CheckCircle2 className="size-3.5 text-status-success-icon" /><span>{en ? 'Complete' : 'Completar'}</span>
                  </button>
                ) : null}
                <button type="button" onClick={() => onEdit(t)} className="inline-flex h-7 items-center gap-1 rounded-md border border-border bg-background px-2 text-xs hover:bg-muted">
                  <Pencil className="size-3" /><span>{en ? 'Edit' : 'Editar'}</span>
                </button>
              </div>
            </div>
          );
        })
      )}
    </div>
  );
}
