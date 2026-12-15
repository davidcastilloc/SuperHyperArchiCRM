import { useState, type FormEvent } from 'react';
import { Plus } from 'lucide-react';
import { DataTable, StatusBadge } from '@shac/ui';
import { INPUT_CLS } from './phase2-format';

export interface HousekeepingTaskItem {
  readonly id: string;
  readonly unit_id: string;
  readonly unitNumber?: string | null;
  readonly task_kind: string;
  readonly priority: string;
  readonly status: string;
  readonly assignedStaff?: string | null;
  readonly notes?: string | null;
}

export interface HousekeepingUnitOption {
  readonly id: string;
  readonly unit_number: string;
  readonly current_status: string;
}

export interface CreateHousekeepingPayload {
  readonly unitId: string;
  readonly taskKind: 'CLEANING' | 'INSPECTION' | 'MAINTENANCE';
  readonly targetUnitStatus: 'CLEAN' | 'DIRTY' | 'INSPECTED' | 'MAINTENANCE';
  readonly priority: 'LOW' | 'MEDIUM' | 'HIGH';
  readonly assignedStaff?: string;
  readonly notes?: string;
}

function targetStatusForKind(kind: CreateHousekeepingPayload['taskKind']): CreateHousekeepingPayload['targetUnitStatus'] {
  if (kind === 'MAINTENANCE') return 'MAINTENANCE';
  if (kind === 'INSPECTION') return 'INSPECTED';
  return 'DIRTY';
}

const KIND_LABELS: Record<string, string> = {
  CLEANING: 'Limpieza',
  TURNOVER: 'Limpieza Turnover',
  CHECKOUT_CLEANING: 'Limpieza Check-Out',
  INSPECTION: 'Inspección',
  MAINTENANCE: 'Mantenimiento',
};

/** Housekeeping tab workbench with always-available "+ Nueva Tarea de Housekeeping" creation form. */
export function HospitalityHousekeepingPanel({
  units,
  housekeeping,
  pending,
  onCreateOrUpdate,
}: {
  units: readonly HousekeepingUnitOption[];
  housekeeping: readonly HousekeepingTaskItem[];
  pending: boolean;
  onCreateOrUpdate: (payload: CreateHousekeepingPayload) => void;
}) {
  const [showForm, setShowForm] = useState(housekeeping.length === 0);
  const [unitId, setUnitId] = useState('');
  const [manualUnit, setManualUnit] = useState('');
  const [taskKind, setTaskKind] = useState<CreateHousekeepingPayload['taskKind']>('CLEANING');
  const [priority, setPriority] = useState<CreateHousekeepingPayload['priority']>('MEDIUM');
  const [assignedStaff, setAssignedStaff] = useState('');
  const [notes, setNotes] = useState('');

  const effectiveUnitId = units.length > 0 ? (unitId || units[0]?.id || '') : manualUnit.trim();

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!effectiveUnitId || pending) return;
    onCreateOrUpdate({
      unitId: effectiveUnitId,
      taskKind,
      targetUnitStatus: targetStatusForKind(taskKind),
      priority,
      assignedStaff: assignedStaff.trim() || undefined,
      notes: notes.trim() || undefined,
    });
    setManualUnit('');
    setAssignedStaff('');
    setNotes('');
  }

  return (
    <div className="space-y-3" data-slot="hospitality-housekeeping-panel">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-muted-foreground">
          Programa limpieza, inspección o mantenimiento de habitaciones y asigna camarera responsable.
        </p>
        <button
          type="button"
          onClick={() => setShowForm((v) => !v)}
          className="inline-flex h-8 items-center gap-1.5 rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground shadow-xs"
        >
          <Plus className="size-3.5" />
          <span>+ Nueva Tarea de Housekeeping</span>
        </button>
      </div>

      {showForm ? (
        <form onSubmit={handleSubmit} className="grid grid-cols-1 items-end gap-2.5 rounded-xl border border-border bg-card p-3.5 text-xs sm:grid-cols-6">
          <label className="space-y-1">
            <span className="font-medium text-muted-foreground">Habitación</span>
            {units.length > 0 ? (
              <select value={effectiveUnitId} onChange={(e) => setUnitId(e.target.value)} className={`${INPUT_CLS} h-8 w-full`}>
                {units.map((u) => <option key={u.id} value={u.id}>{u.unit_number} ({u.current_status})</option>)}
              </select>
            ) : (
              <input value={manualUnit} onChange={(e) => setManualUnit(e.target.value)} placeholder="Ej. 101" className={`${INPUT_CLS} h-8 w-full font-mono`} required />
            )}
          </label>
          <label className="space-y-1">
            <span className="font-medium text-muted-foreground">Tipo</span>
            <select value={taskKind} onChange={(e) => setTaskKind(e.target.value as CreateHousekeepingPayload['taskKind'])} className={`${INPUT_CLS} h-8 w-full`}>
              <option value="CLEANING">Limpieza</option>
              <option value="INSPECTION">Inspección</option>
              <option value="MAINTENANCE">Mantenimiento</option>
            </select>
          </label>
          <label className="space-y-1">
            <span className="font-medium text-muted-foreground">Prioridad</span>
            <select value={priority} onChange={(e) => setPriority(e.target.value as CreateHousekeepingPayload['priority'])} className={`${INPUT_CLS} h-8 w-full`}>
              <option value="LOW">Baja</option>
              <option value="MEDIUM">Media</option>
              <option value="HIGH">Alta</option>
            </select>
          </label>
          <label className="space-y-1">
            <span className="font-medium text-muted-foreground">Personal asignado</span>
            <input value={assignedStaff} onChange={(e) => setAssignedStaff(e.target.value)} placeholder="Camarera / Técnico" className={`${INPUT_CLS} h-8 w-full`} />
          </label>
          <label className="space-y-1">
            <span className="font-medium text-muted-foreground">Notas</span>
            <input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Amenidades, daño o detalle..." className={`${INPUT_CLS} h-8 w-full`} />
          </label>
          <button type="submit" disabled={pending || !effectiveUnitId} className="inline-flex h-8 items-center justify-center rounded-md bg-primary px-3 font-medium text-primary-foreground disabled:opacity-50">
            Crear Tarea
          </button>
        </form>
      ) : null}

      <DataTable
        columns={[
          { id: 'unit', header: 'Habitación', cell: (r) => <span className="font-mono text-xs font-medium">{r.unitNumber ?? r.unit_id}</span> },
          { id: 'kind', header: 'Tipo & Personal', cell: (r) => <div><p className="text-xs font-medium">{KIND_LABELS[r.task_kind] ?? r.task_kind}{r.assignedStaff ? ` · ${r.assignedStaff}` : ''}</p>{r.notes ? <p className="text-[11px] text-muted-foreground">{r.notes}</p> : null}</div> },
          { id: 'pri', header: 'Prioridad', cell: (r) => <StatusBadge label={r.priority} tone={r.priority === 'HIGH' ? 'warning' : 'info'} /> },
          { id: 'st', header: 'Estado', cell: (r) => <StatusBadge label={r.status} tone={r.status === 'PENDING' ? 'warning' : 'success'} appearance="dot" /> },
        ]}
        data={[...housekeeping]}
        getRowId={(r) => r.id}
        emptyTitle="Sin tareas de housekeeping"
        emptyDescription="Crea la primera tarea de limpieza, inspección o mantenimiento para esta propiedad."
        emptyActionLabel="+ Nueva Tarea de Housekeeping"
        onEmptyAction={() => setShowForm(true)}
        rowActions={(r) => [
          { id: 'clean', label: 'Marcar Limpia', onSelect: () => onCreateOrUpdate({ unitId: r.unit_id, taskKind: 'CLEANING', targetUnitStatus: 'CLEAN', priority: 'MEDIUM', assignedStaff: r.assignedStaff ?? undefined }) },
          { id: 'insp', label: 'Marcar Inspeccionada', onSelect: () => onCreateOrUpdate({ unitId: r.unit_id, taskKind: 'INSPECTION', targetUnitStatus: 'INSPECTED', priority: 'LOW', assignedStaff: r.assignedStaff ?? undefined }) },
        ]}
      />
    </div>
  );
}
