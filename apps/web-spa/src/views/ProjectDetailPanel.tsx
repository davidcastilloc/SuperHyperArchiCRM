import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Clock, Plus } from 'lucide-react';
import { StatusBadge } from '@shac/ui';
import { formatMinorUnits, INPUT_CLS, readApiError, type Phase2ViewProps } from './phase2-format';

export interface ProjectMilestone {
  id: string;
  title: string;
  done: boolean;
  assignee?: string;
}

export interface ProjectRowItem {
  id: string;
  code: string;
  name: string;
  partyId?: string | null;
  budgetKind: string;
  budgetValue: number;
  hourlyRateMinor: number;
  loggedMinutes?: number;
  tasks?: ProjectMilestone[];
  status: 'ACTIVE' | 'PAUSED' | 'COMPLETED';
}

/** Detail panel for PSA & Technical Service projects: milestones, assigned technician, hours vs budget & status controls. */
export function ProjectDetailPanel({
  rpc,
  project,
  onUpdated,
  onError,
}: {
  rpc: Phase2ViewProps['rpc'];
  project: ProjectRowItem | null;
  onUpdated: (msg: string) => void;
  onError: (msg: string) => void;
}) {
  const qc = useQueryClient();
  const [newTask, setNewTask] = useState('');
  const [assignee, setAssignee] = useState('');
  const [showHoursForm, setShowHoursForm] = useState(false);
  const [hoursStaff, setHoursStaff] = useState('Técnico Principal');
  const [hoursCount, setHoursCount] = useState('1');
  const [minutesCount, setMinutesCount] = useState('0');
  const [workDate, setWorkDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [hoursDesc, setHoursDesc] = useState('');
  const [billable, setBillable] = useState(true);

  const logHoursMutation = useMutation({
    mutationFn: async () => {
      if (!project) return null;
      const totalMins = Math.max(1, (Number(hoursCount) || 0) * 60 + (Number(minutesCount) || 0));
      const res = await rpc.api.staff.timesheets.$post({
        json: { recordType: 'timesheet', staffId: hoursStaff.trim() || 'Técnico', projectOrCaseId: project.id, durationMinutes: totalMins, hourlyRateMinor: billable ? project.hourlyRateMinor : 0, status: 'approved', description: hoursDesc.trim() || undefined, workDate, billable } as never,
      });
      if (!res.ok) throw await readApiError(res);
      return res.json();
    },
    onSuccess: () => { setHoursDesc(''); setShowHoursForm(false); void qc.invalidateQueries({ queryKey: ['staff', 'projects'] }); onUpdated('Horas registradas en el proyecto.'); },
    onError: (e: Error) => onError(e.message),
  });

  const patchMutation = useMutation({
    mutationFn: async (body: { status?: 'ACTIVE' | 'PAUSED' | 'COMPLETED'; tasks?: ProjectMilestone[] }) => {
      if (!project) return null;
      const res = await rpc.api.staff.projects[':id'].$patch(
        { param: { id: project.id } },
        { init: { body: JSON.stringify(body), headers: { 'content-type': 'application/json' } } },
      );
      if (!res.ok) throw await readApiError(res);
      return res.json();
    },
    onSuccess: (_data, vars) => {
      void qc.invalidateQueries({ queryKey: ['staff', 'projects'] });
      onUpdated(vars.status ? `Proyecto actualizado a ${vars.status}.` : 'Hito guardado.');
    },
    onError: (e: Error) => onError(e.message),
  });

  if (!project) {
    return (
      <div className="rounded-xl border border-dashed border-border bg-muted/20 p-5 text-center text-xs text-muted-foreground">
        Selecciona un proyecto para gestionar hitos, técnico y horas consumidas.
      </div>
    );
  }

  const tasks = Array.isArray(project.tasks) ? project.tasks : [];
  const loggedHours = Math.round(((project.loggedMinutes ?? 0) / 60) * 10) / 10;
  const pct = project.budgetValue > 0 ? Math.min(100, Math.round((loggedHours * 100) / project.budgetValue)) : 0;

  function addMilestone() {
    if (!newTask.trim()) return;
    const next: ProjectMilestone[] = [...tasks, { id: `ms_${Date.now()}`, title: newTask.trim(), done: false, assignee: assignee.trim() || undefined }];
    setNewTask('');
    setAssignee('');
    patchMutation.mutate({ tasks: next });
  }

  function toggleMilestone(id: string) {
    const next = tasks.map((t) => (t.id === id ? { ...t, done: !t.done } : t));
    patchMutation.mutate({ tasks: next });
  }

  return (
    <aside data-slot="project-detail-panel" className="space-y-4 rounded-xl border border-border bg-card p-4 shadow-xs">
      <div className="flex flex-wrap items-start justify-between gap-2 border-b border-border pb-3">
        <div>
          <p className="font-mono text-xs text-muted-foreground">{project.code}</p>
          <h3 className="text-sm font-bold text-foreground">{project.name}</h3>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <StatusBadge label={project.status} tone={project.status === 'ACTIVE' ? 'success' : project.status === 'COMPLETED' ? 'info' : 'neutral'} appearance="dot" />
          {(['ACTIVE', 'PAUSED', 'COMPLETED'] as const).map((st) => (
            <button key={st} type="button" disabled={project.status === st || patchMutation.isPending} onClick={() => patchMutation.mutate({ status: st })} className="h-7 rounded border border-border px-2 text-[11px] hover:bg-muted disabled:opacity-45">
              {st}
            </button>
          ))}
        </div>
      </div>

      <div className="space-y-1.5 text-xs">
        <div className="flex items-center justify-between font-mono tabular-nums">
          <span className="text-muted-foreground">Horas consumidas vs Presupuesto</span>
          <span className="font-semibold">{loggedHours}h / {project.budgetValue}h ({pct}%) · {formatMinorUnits(project.hourlyRateMinor, 'USD')}/h</span>
        </div>
        <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
          <div className={`h-full rounded-full ${pct > 95 ? 'bg-status-warning-icon' : 'bg-primary'}`} style={{ width: `${pct}%` }} />
        </div>
        <div className="pt-1">
          <button type="button" onClick={() => setShowHoursForm((v) => !v)} className="inline-flex h-7 items-center gap-1 rounded border border-border bg-background px-2.5 text-[11px] font-medium hover:bg-muted">
            <Clock className="size-3" /><span>+ Registrar Horas</span>
          </button>
        </div>
        {showHoursForm ? (
          <form onSubmit={(e) => { e.preventDefault(); logHoursMutation.mutate(); }} className="grid grid-cols-2 gap-2 rounded-lg border border-border bg-muted/20 p-2.5">
            <input value={hoursStaff} onChange={(e) => setHoursStaff(e.target.value)} placeholder="Técnico" className={`${INPUT_CLS} h-8 text-xs`} required />
            <input type="date" value={workDate} onChange={(e) => setWorkDate(e.target.value)} className={`${INPUT_CLS} h-8 font-mono text-xs`} />
            <div className="flex gap-1">
              <input type="number" min={0} value={hoursCount} onChange={(e) => setHoursCount(e.target.value)} placeholder="Horas" className={`${INPUT_CLS} h-8 w-1/2 font-mono text-xs`} />
              <input type="number" min={0} max={59} value={minutesCount} onChange={(e) => setMinutesCount(e.target.value)} placeholder="Min" className={`${INPUT_CLS} h-8 w-1/2 font-mono text-xs`} />
            </div>
            <label className="flex items-center gap-1.5 text-xs"><input type="checkbox" checked={billable} onChange={(e) => setBillable(e.target.checked)} /><span>Facturable</span></label>
            <input value={hoursDesc} onChange={(e) => setHoursDesc(e.target.value)} placeholder="Descripción de labor..." className={`${INPUT_CLS} col-span-2 h-8 text-xs`} />
            <button type="submit" disabled={logHoursMutation.isPending} className="col-span-2 h-8 rounded bg-primary text-xs font-medium text-primary-foreground">Guardar Horas</button>
          </form>
        ) : null}
      </div>

      <div className="space-y-2 border-t border-border pt-3">
        <p className="text-xs font-semibold text-muted-foreground">Hitos / Tareas & Técnico asignado</p>
        {tasks.length === 0 ? <p className="text-xs text-muted-foreground">Sin hitos registrados.</p> : (
          <ul className="space-y-1.5">
            {tasks.map((t) => (
              <li key={t.id} className="flex items-center justify-between gap-2 rounded-md border border-border bg-background px-2.5 py-1.5 text-xs">
                <button type="button" onClick={() => toggleMilestone(t.id)} className="flex items-center gap-2 text-left">
                  <CheckCircle2 className={`size-3.5 ${t.done ? 'text-status-success-icon' : 'text-muted-foreground/40'}`} />
                  <span className={t.done ? 'line-through text-muted-foreground' : 'font-medium'}>{t.title}</span>
                </button>
                {t.assignee ? <StatusBadge label={t.assignee} tone="neutral" /> : null}
              </li>
            ))}
          </ul>
        )}
        <div className="flex flex-wrap gap-2 pt-1">
          <input value={newTask} onChange={(e) => setNewTask(e.target.value)} placeholder="Nuevo hito o entregable" className={`${INPUT_CLS} h-8 min-w-44 flex-1 text-xs`} />
          <input value={assignee} onChange={(e) => setAssignee(e.target.value)} placeholder="Técnico asignado" className={`${INPUT_CLS} h-8 w-36 text-xs`} />
          <button type="button" onClick={addMilestone} disabled={patchMutation.isPending} className="inline-flex h-8 items-center gap-1 rounded bg-primary px-2.5 text-xs font-medium text-primary-foreground">
            <Plus className="size-3.5" /><span>Agregar Hito</span>
          </button>
        </div>
      </div>
    </aside>
  );
}
