import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarDays, CheckCircle2, ListTodo, Pencil, Plus, Trash2 } from 'lucide-react';
import { DataTable, KpiCard, PageHeader, StatusBadge, type DataTableColumn } from '@shac/ui';
import { formatInteractionKind, formatPriorityLabel, localizeVocabulary } from '../lib/humanLabels';
import { useLocale } from '../lib/marketProfile';
import {
  CustomerTasksAgenda,
  formatScheduledDate,
  parseDatetimeLocalToEpoch,
  sortAgendaTasks,
  toDatetimeLocalValue,
  type AgendaTaskItem,
} from './CustomerTasksAgenda';
import { INPUT_CLS, readApiError, type Phase2ViewProps } from './phase2-format';

export { sortAgendaTasks };

type InteractionKind = 'task' | 'call' | 'meeting' | 'note' | 'interaction';
type InteractionPriority = 'low' | 'normal' | 'high' | 'urgent';

/** Open Mercato DS v3 Customer Tasks, Activity Log, and Schedule Calendar view. */
export function CustomerTasksView({ vocabulary, rpc }: Phase2ViewProps) {
  const [locale] = useLocale();
  const en = locale === 'en';
  const locVoc = localizeVocabulary(vocabulary, locale);
  const queryClient = useQueryClient();
  const [viewMode, setViewMode] = useState<'list' | 'calendar'>('list');
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [partyId, setPartyId] = useState('');
  const [kind, setKind] = useState<InteractionKind>('task');
  const [priority, setPriority] = useState<InteractionPriority>('normal');
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [dueAtInput, setDueAtInput] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const tasksQuery = useQuery({
    queryKey: ['customers', 'interactions', 'all'],
    queryFn: async () => {
      const res = await rpc.api.customers.interactions.$get({ query: { limit: '100' } });
      if (!res.ok) throw await readApiError(res);
      return res.json();
    },
  });

  const partiesQuery = useQuery({
    queryKey: ['customers', 'parties', 'tasks-select'],
    queryFn: async () => {
      const res = await rpc.api.customers.parties.$get({ query: { limit: '50' } });
      if (!res.ok) throw await readApiError(res);
      return res.json();
    },
  });

  const upsertMutation = useMutation({
    mutationFn: async (payload: {
      id?: string;
      partyId?: string | null;
      kind: InteractionKind;
      priority: InteractionPriority;
      title: string;
      body?: string | null;
      status: 'open' | 'in_progress' | 'completed';
      dueAt?: number | null;
      scheduledStart?: number | null;
    }) => {
      const res = await rpc.api.customers.interactions.$post({
        json: { clientMutationId: crypto.randomUUID(), ...payload },
      });
      if (!res.ok) throw await readApiError(res);
      return res.json();
    },
    onSuccess: () => {
      setErrorMsg(null); setEditingId(null); setTitle(''); setBody(''); setDueAtInput(''); setShowForm(false);
      void queryClient.invalidateQueries({ queryKey: ['customers', 'interactions'] });
      void queryClient.invalidateQueries({ queryKey: ['dashboard', 'tasks'] });
    },
    onError: (err: Error) => setErrorMsg(err.message),
  });

  const deleteMutation = useMutation({
    mutationFn: async (id: string) => {
      const res = await rpc.api.customers.interactions[':id'].$delete({ param: { id } });
      if (!res.ok) throw await readApiError(res);
      return res.json();
    },
    onSuccess: () => {
      setErrorMsg(null); setConfirmDeleteId(null);
      void queryClient.invalidateQueries({ queryKey: ['customers', 'interactions'] });
      void queryClient.invalidateQueries({ queryKey: ['dashboard', 'tasks'] });
    },
    onError: (err: Error) => setErrorMsg(err.message),
  });

  const items = (tasksQuery.data?.items ?? []) as AgendaTaskItem[];
  const parties = partiesQuery.data?.items ?? [];
  const summary = tasksQuery.data?.summary;

  function startEdit(t: AgendaTaskItem) {
    setEditingId(t.id);
    setPartyId(t.partyId ?? '');
    setKind((t.kind as InteractionKind) || 'task');
    setPriority((t.priority as InteractionPriority) || 'normal');
    setTitle(t.title);
    setBody(t.body ?? '');
    setDueAtInput(toDatetimeLocalValue(t.dueAt ?? t.scheduledStart));
    setShowForm(true);
  }

  function handleCreateOrEdit(e: FormEvent) {
    e.preventDefault();
    if (!title.trim() || upsertMutation.isPending) return;
    const dueEpoch = parseDatetimeLocalToEpoch(dueAtInput);
    upsertMutation.mutate({
      ...(editingId ? { id: editingId } : {}),
      partyId: partyId || parties[0]?.id || null,
      kind,
      priority,
      title: title.trim(),
      body: body.trim() || null,
      status: 'open',
      dueAt: dueEpoch,
      scheduledStart: dueEpoch,
    });
  }

  function completeTask(t: AgendaTaskItem) {
    upsertMutation.mutate({
      id: t.id,
      partyId: t.partyId,
      kind: (t.kind as InteractionKind) || 'task',
      priority: (t.priority as InteractionPriority) || 'normal',
      title: t.title,
      body: t.body,
      dueAt: t.dueAt ?? null,
      scheduledStart: t.scheduledStart ?? null,
      status: 'completed',
    });
  }

  const columns: DataTableColumn<AgendaTaskItem>[] = [
    {
      id: 'title', header: en ? 'Task / Activity' : 'Tarea / Actividad', sortValue: (t) => t.title,
      cell: (t) => {
        const sched = formatScheduledDate(t.dueAt ?? t.scheduledStart, locale);
        return (
          <div className="space-y-0.5">
            <p className="font-medium text-foreground">{t.title}</p>
            <p className="text-[11px] text-muted-foreground">
              {formatInteractionKind(t.kind, locale)}
              {sched ? ` · ${sched}` : ''}
            </p>
          </div>
        );
      },
    },
    { id: 'party', header: locVoc.partySingular, cell: (t) => <span className="text-xs">{t.partyName ?? 'General'}</span> },
    {
      id: 'priority', header: en ? 'Priority' : 'Prioridad',
      cell: (t) => <StatusBadge label={formatPriorityLabel(t.priority, locale)} tone={t.priority === 'urgent' || t.priority === 'high' ? 'warning' : 'neutral'} />,
    },
    {
      id: 'status', header: en ? 'Status' : 'Estado',
      cell: (t) => <StatusBadge label={t.status === 'completed' ? (en ? 'Completed' : 'Completada') : (en ? 'Pending' : 'Pendiente')} tone={t.status === 'completed' ? 'success' : 'info'} appearance="dot" />,
    },
    {
      id: 'done', header: en ? 'Actions' : 'Acciones', align: 'right',
      cell: (t) => (
        <div className="inline-flex flex-wrap items-center justify-end gap-1">
          {t.status !== 'completed' ? (
            <button type="button" onClick={() => completeTask(t)} className="inline-flex h-7 items-center gap-1 rounded-md border border-border bg-background px-2 text-xs font-medium hover:bg-muted">
              <CheckCircle2 className="size-3.5 text-status-success-icon" /><span>{en ? 'Complete' : 'Completar'}</span>
            </button>
          ) : null}
          <button type="button" onClick={() => startEdit(t)} className="inline-flex h-7 items-center gap-1 rounded-md border border-border bg-background px-2 text-xs hover:bg-muted">
            <Pencil className="size-3" /><span>{en ? 'Edit' : 'Editar'}</span>
          </button>
          {confirmDeleteId === t.id ? (
            <>
              <button type="button" disabled={deleteMutation.isPending} onClick={() => deleteMutation.mutate(t.id)} className="h-7 rounded-md bg-destructive px-2 text-xs font-medium text-destructive-foreground">{en ? 'Confirm' : 'Confirmar'}</button>
              <button type="button" onClick={() => setConfirmDeleteId(null)} className="h-7 rounded-md border border-border px-2 text-xs">{en ? 'Cancel' : 'Cancelar'}</button>
            </>
          ) : (
            <button type="button" onClick={() => setConfirmDeleteId(t.id)} className="inline-flex h-7 items-center gap-1 rounded-md border border-destructive/40 px-2 text-xs text-destructive hover:bg-destructive/10">
              <Trash2 className="size-3" /><span>{en ? 'Delete' : 'Eliminar'}</span>
            </button>
          )}
        </div>
      ),
    },
  ];

  return (
    <section className="space-y-5" data-slot="customer-tasks-view">
      <PageHeader
        title={en ? 'Customer Tasks & Schedule' : 'Tareas de Clientes & Calendario'}
        description={en ? `Follow-ups, calls, meetings and interactions linked to ${locVoc.partyPlural.toLowerCase()}.` : `Seguimientos, llamadas, reuniones e interacciones vinculadas a ${locVoc.partyPlural.toLowerCase()}.`}
        onRefresh={() => void tasksQuery.refetch()}
        refreshing={tasksQuery.isFetching}
        actions={
          <>
            <div className="inline-flex rounded-md border border-border bg-background p-0.5 shadow-xs">
              <button type="button" onClick={() => setViewMode('list')} className={`inline-flex h-8 items-center gap-1.5 rounded px-2.5 text-xs font-medium ${viewMode === 'list' ? 'bg-muted text-foreground' : 'text-muted-foreground'}`}>
                <ListTodo className="size-3.5" /><span>{en ? 'List' : 'Lista'}</span>
              </button>
              <button type="button" onClick={() => setViewMode('calendar')} className={`inline-flex h-8 items-center gap-1.5 rounded px-2.5 text-xs font-medium ${viewMode === 'calendar' ? 'bg-muted text-foreground' : 'text-muted-foreground'}`}>
                <CalendarDays className="size-3.5" /><span>{en ? 'Schedule' : 'Agenda'}</span>
              </button>
            </div>
            <button type="button" onClick={() => { if (showForm) { setEditingId(null); setShowForm(false); } else setShowForm(true); }} className="inline-flex h-9 items-center gap-1.5 rounded-md bg-primary px-3.5 text-xs font-medium text-primary-foreground shadow-xs">
              <Plus className="size-3.5" /><span>{showForm ? (en ? 'Close' : 'Cerrar') : (en ? 'New Task' : 'Nueva Tarea')}</span>
            </button>
          </>
        }
      />

      {errorMsg ? <p role="alert" className="rounded-md border border-status-error-border bg-status-error-bg px-3 py-2 text-xs text-status-error-text">{errorMsg}</p> : null}

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <KpiCard title={en ? 'Total Activities' : 'Actividades Totales'} value={summary?.totalCount ?? items.length} loading={tasksQuery.isLoading} />
        <KpiCard title={en ? 'Pending Tasks' : 'Tareas Pendientes'} value={summary?.openCount ?? 0} loading={tasksQuery.isLoading} />
        <KpiCard title={en ? 'Completed' : 'Completadas'} value={summary?.completedCount ?? 0} loading={tasksQuery.isLoading} />
      </div>

      {showForm ? (
        <form onSubmit={handleCreateOrEdit} className="grid grid-cols-1 items-end gap-3 rounded-xl border border-border bg-card p-4 shadow-xs md:grid-cols-6">
          <label className="space-y-1 text-xs">
            <span className="font-medium text-muted-foreground">{locVoc.partySingular}</span>
            <select value={partyId || parties[0]?.id || ''} onChange={(e) => setPartyId(e.target.value)} className={`${INPUT_CLS} w-full`}>
              {parties.map((p) => <option key={p.id} value={p.id}>{p.displayName}</option>)}
            </select>
          </label>
          <label className="space-y-1 text-xs">
            <span className="font-medium text-muted-foreground">{en ? 'Type' : 'Tipo'}</span>
            <select value={kind} onChange={(e) => setKind(e.target.value as InteractionKind)} className={`${INPUT_CLS} w-full`}>
              <option value="task">{formatInteractionKind('task', locale)}</option>
              <option value="note">{formatInteractionKind('note', locale)}</option>
              <option value="call">{formatInteractionKind('call', locale)}</option>
              <option value="meeting">{formatInteractionKind('meeting', locale)}</option>
              <option value="interaction">{formatInteractionKind('interaction', locale)}</option>
            </select>
          </label>
          <label className="space-y-1 text-xs">
            <span className="font-medium text-muted-foreground">{en ? 'Priority' : 'Prioridad'}</span>
            <select value={priority} onChange={(e) => setPriority(e.target.value as InteractionPriority)} className={`${INPUT_CLS} w-full`}>
              <option value="normal">{formatPriorityLabel('normal', locale)}</option>
              <option value="high">{formatPriorityLabel('high', locale)}</option>
              <option value="urgent">{formatPriorityLabel('urgent', locale)}</option>
            </select>
          </label>
          <label className="space-y-1 text-xs">
            <span className="font-medium text-muted-foreground">{en ? 'Scheduled date & time' : 'Fecha y hora programada'}</span>
            <input name="dueAt" type="datetime-local" value={dueAtInput} onChange={(e) => setDueAtInput(e.target.value)} className={`${INPUT_CLS} w-full font-mono text-xs`} />
          </label>
          <label className="space-y-1 text-xs">
            <span className="font-medium text-muted-foreground">{en ? 'Title' : 'Título'}</span>
            <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder={en ? 'Task or note title...' : 'Título de tarea o nota...'} className={`${INPUT_CLS} w-full`} />
          </label>
          <button type="submit" disabled={!title.trim() || upsertMutation.isPending} className="h-9 rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground disabled:opacity-50">
            {editingId ? (en ? 'Save Changes' : 'Actualizar Tarea') : (en ? 'Save Task' : 'Guardar Tarea')}
          </button>
        </form>
      ) : null}

      {viewMode === 'list' ? (
        <DataTable
          columns={columns} data={items} getRowId={(t) => t.id} loading={tasksQuery.isLoading}
          emptyTitle={en ? 'No recorded tasks' : 'Sin tareas registradas'}
          emptyDescription={en ? 'Schedule calls, follow-ups or reminders for your team.' : 'Programa llamadas, seguimientos o recordatorios para tu equipo.'}
          emptyActionLabel={en ? 'New Task' : 'Nueva Tarea'}
          onEmptyAction={() => setShowForm(true)}
        />
      ) : (
        <CustomerTasksAgenda locale={locale} items={items} onComplete={completeTask} onEdit={startEdit} />
      )}
    </section>
  );
}
