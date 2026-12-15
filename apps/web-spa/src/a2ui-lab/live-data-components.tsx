import { useState, type CSSProperties, type FormEvent } from 'react';
import type { BaseComponentProps } from '@json-render/react';
import { ArrowUpRight, RefreshCw, Search } from 'lucide-react';
import {
  useExecuteLiveAction, useLiveDataset, useLiveStudioContext,
  type LiveDataSourceId,
} from './live-data-engine';

const BADGE_LABELS: Record<string, string> = {
  PAID: 'PAGADO', OPEN: 'ABIERTO', REFUND_PARTIAL: 'DEV. PARCIAL', DISPATCHED: 'DESPACHADO',
  PICKING: 'EN PICKING', CONFIRMED: 'CONFIRMADO', INVOICED: 'FACTURADO', PENDING: 'PENDIENTE',
  IN_PROGRESS: 'EN PROCESO', APPROVED: 'APROBADO', COMPLETED: 'COMPLETADO', CHECKED_IN: 'CHECK-IN',
  OCCUPIED: 'OCUPADA', CLEAN: 'LIMPIA', DIRTY: 'SUCIA', ACTIVE: 'ACTIVO', CLOSED: 'CERRADO',
  HIGH: 'ALTA', MEDIUM: 'MEDIA', LOW: 'BAJA', CRITICAL: 'CRÍTICA', ONLINE: 'EN LÍNEA',
  LOCKED: 'BLOQUEADA', NORMAL: 'NORMAL', AUTHORIZED: 'AUTORIZADO', INSPECTION: 'INSPECCIÓN',
  EXITED: 'SALIDA', FLAGGED: 'ALERTA', BILLED: 'FACTURADO', READY: 'LISTO',
  WAITING_PARTS: 'ESP. REPUESTO', PENDING_INSURANCE: 'PEND. SEGURO', TRUST_APPLIED: 'TRUST APLICADO',
  IN_REVIEW: 'EN REVISIÓN', DRAFT: 'BORRADOR', OVERDUE: 'VENCIDO', PARTIAL: 'PARCIAL', ISSUED: 'EMITIDO',
  customer: 'Cliente', vip: 'VIP', patient: 'Paciente', insurer: 'Aseguradora',
  guest: 'Huésped', corporate: 'Corporativo', client: 'Representado', owner: 'Propietario',
  tenant: 'Inquilino', commercial: 'Comercial', carrier: 'Transportista', contractor: 'Contratista',
  enterprise: 'Corporación', subsidiary: 'Filial', property: 'Condominio',
  negotiation: 'En curso', closed_won: 'Cerrado', closed_lost: 'Perdido', proposal: 'Propuesta',
};

export function localizeBadgeValue(raw: string): string {
  return BADGE_LABELS[raw] ?? BADGE_LABELS[raw.toUpperCase()] ?? raw;
}

export interface LiveKpiProps {
  label: string;
  dataSource: LiveDataSourceId;
  metricKey: string;
  prefix?: string | null;
  suffix?: string | null;
  delta?: string | null;
  trend?: 'positive' | 'negative' | 'neutral' | null;
  navigateTo?: string | null;
}

export function LiveKpiField({ props }: BaseComponentProps<LiveKpiProps>) {
  const ctx = useLiveStudioContext();
  const snap = useLiveDataset(props.dataSource);
  const raw = snap.metrics[props.metricKey];
  const display = snap.isLoading ? '...' : `${props.prefix ?? ''}${raw !== undefined ? String(raw) : '0'}${props.suffix ?? ''}`;
  const deltaColor = props.trend === 'positive' ? '#10B981' : props.trend === 'negative' ? '#EF4444' : 'var(--shac-a2ui-text-muted)';
  const style: CSSProperties = {
    backgroundColor: 'var(--shac-a2ui-surface)',
    border: '1px solid var(--shac-a2ui-border)',
    borderRadius: 'var(--shac-a2ui-radius)',
    padding: 'var(--shac-a2ui-pad)',
  };
  const clickable = Boolean(props.navigateTo && !ctx.editorOpen && ctx.onNavigate);

  return (
    <div
      style={style}
      onClick={clickable ? () => ctx.onNavigate?.(props.navigateTo!) : undefined}
      className={clickable ? 'flex min-w-0 cursor-pointer flex-col justify-between gap-1 overflow-hidden transition-colors hover:border-[var(--shac-a2ui-accent)]' : 'flex min-w-0 flex-col justify-between gap-1 overflow-hidden'}
      data-slot="a2ui-live-kpi"
    >
      <div className="flex min-w-0 items-center justify-between gap-2">
        <span className="truncate text-[11px] font-medium uppercase tracking-wider" style={{ color: 'var(--shac-a2ui-text-muted)' }}>{props.label}</span>
        {props.navigateTo ? <ArrowUpRight className="size-3.5 shrink-0" style={{ color: 'var(--shac-a2ui-text-muted)' }} /> : null}
      </div>
      <span className="truncate text-xl font-semibold tracking-tight tabular-nums sm:text-2xl" style={{ fontFamily: 'var(--shac-a2ui-font-mono)', color: 'var(--shac-a2ui-text)' }}>
        {display}
      </span>
      {snap.error ? (
        <span className="truncate text-[11px] font-medium text-red-500">Sin datos disponibles</span>
      ) : props.delta ? (
        <span className="truncate text-[11px] font-medium" style={{ color: deltaColor }}>{props.delta}</span>
      ) : null}
    </div>
  );
}

export interface LiveDataColumn {
  key: string;
  label: string;
  format?: 'text' | 'currencyMinor' | 'badge' | 'date' | null;
}

export interface LiveDataTableProps {
  title: string;
  description?: string | null;
  dataSource: LiveDataSourceId;
  columns: LiveDataColumn[];
  searchPlaceholder?: string | null;
  emptyText?: string | null;
  maxRows?: number | null;
}

function formatCellValue(val: unknown, format?: LiveDataColumn['format']): string {
  if (val === null || val === undefined || val === '') return '—';
  if (Array.isArray(val)) return val.map((v) => localizeBadgeValue(String(v))).join(', ');
  if (format === 'badge') return localizeBadgeValue(String(val));
  if (format === 'currencyMinor') {
    const n = Number(val);
    return Number.isFinite(n) ? `$${(n / 100).toFixed(2)}` : String(val);
  }
  if (format === 'date') {
    const n = Number(val);
    if (Number.isFinite(n) && n > 10_000) {
      const ms = n < 10_000_000_000 ? n * 1000 : n;
      return new Date(ms).toLocaleDateString();
    }
    return String(val);
  }
  return String(val);
}

export function LiveDataTableField({ props }: BaseComponentProps<LiveDataTableProps>) {
  const [search, setSearch] = useState('');
  const snap = useLiveDataset(props.dataSource);
  const limit = props.maxRows ?? 12;
  const term = search.trim().toLowerCase();
  const filtered = snap.items
    .filter((row) => !term || props.columns.some((c) => formatCellValue(row[c.key], c.format).toLowerCase().includes(term)))
    .slice(0, limit);

  const cardStyle: CSSProperties = {
    backgroundColor: 'var(--shac-a2ui-surface)',
    border: '1px solid var(--shac-a2ui-border)',
    borderRadius: 'var(--shac-a2ui-radius)',
  };

  return (
    <div style={cardStyle} className="w-full min-w-0 overflow-hidden" data-slot="a2ui-live-table">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b px-3 py-2.5 sm:px-4 sm:py-3" style={{ borderColor: 'var(--shac-a2ui-border)' }}>
        <div className="min-w-0">
          <h3 className="truncate text-sm font-semibold" style={{ color: 'var(--shac-a2ui-text)' }}>{props.title}</h3>
          {props.description ? <p className="truncate text-xs" style={{ color: 'var(--shac-a2ui-text-muted)' }}>{props.description}</p> : null}
        </div>
        <div className="flex items-center gap-1.5">
          <label className="relative flex items-center">
            <Search className="pointer-events-none absolute left-2.5 size-3.5" style={{ color: 'var(--shac-a2ui-text-muted)' }} />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={props.searchPlaceholder ?? 'Filtrar...'}
              className="h-8 w-32 rounded-md border pl-8 pr-2 text-xs outline-none sm:w-44"
              style={{ backgroundColor: 'var(--shac-a2ui-surface-elevated)', borderColor: 'var(--shac-a2ui-border)', color: 'var(--shac-a2ui-text)' }}
            />
          </label>
          <button
            type="button"
            aria-label="Actualizar datos"
            onClick={snap.refetch}
            className="inline-flex h-8 items-center gap-1 rounded-md border px-2 text-xs"
            style={{ borderColor: 'var(--shac-a2ui-border)', color: 'var(--shac-a2ui-text-muted)' }}
          >
            <RefreshCw className="size-3.5" />
          </button>
        </div>
      </div>

      <div className="w-full max-w-full overflow-x-auto">
        <table className="w-full table-auto text-left text-xs">
          <thead>
            <tr className="border-b" style={{ borderColor: 'var(--shac-a2ui-border)', backgroundColor: 'var(--shac-a2ui-surface-elevated)' }}>
              {props.columns.map((col, idx) => (
                <th
                  key={col.key}
                  className={idx >= 2 ? 'hidden px-3 py-2 text-[11px] font-semibold uppercase tracking-wider sm:table-cell sm:px-4' : 'px-3 py-2 text-[11px] font-semibold uppercase tracking-wider sm:px-4'}
                  style={{ color: 'var(--shac-a2ui-text-muted)' }}
                >
                  {col.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {snap.isLoading ? (
              <tr><td colSpan={props.columns.length} className="px-4 py-6 text-center text-xs" style={{ color: 'var(--shac-a2ui-text-muted)' }}>Cargando registros...</td></tr>
            ) : filtered.length === 0 ? (
              <tr><td colSpan={props.columns.length} className="px-4 py-6 text-center text-xs" style={{ color: 'var(--shac-a2ui-text-muted)' }}>{props.emptyText ?? 'Sin registros disponibles.'}</td></tr>
            ) : (
              filtered.map((row, idx) => (
                <tr key={String(row.id ?? idx)} className="border-b last:border-b-0" style={{ borderColor: 'var(--shac-a2ui-border)' }}>
                  {props.columns.map((col, colIdx) => {
                    const txt = formatCellValue(row[col.key], col.format);
                    const cellCls = colIdx >= 2 ? 'hidden px-3 py-2 sm:table-cell sm:px-4 sm:py-2.5' : 'px-3 py-2 sm:px-4 sm:py-2.5';
                    return (
                      <td key={col.key} className={cellCls} style={{ color: 'var(--shac-a2ui-text)' }}>
                        {col.format === 'badge' ? (
                          <span className="inline-flex rounded-full px-2 py-0.5 text-[10px] font-medium whitespace-nowrap" style={{ backgroundColor: 'var(--shac-a2ui-surface-elevated)', border: '1px solid var(--shac-a2ui-border)' }}>
                            {txt}
                          </span>
                        ) : col.format === 'currencyMinor' ? (
                          <span className="font-mono tabular-nums whitespace-nowrap">{txt}</span>
                        ) : <span className="break-words">{txt}</span>}
                      </td>
                    );
                  })}
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export interface LiveFormFieldDef {
  name: string;
  label: string;
  type?: 'text' | 'email' | 'number' | null;
  placeholder?: string | null;
  required?: boolean | null;
}

export interface LiveRecordFormProps {
  title: string;
  description?: string | null;
  actionId: string;
  submitLabel: string;
  fields: LiveFormFieldDef[];
}

export function LiveRecordFormField({ props }: BaseComponentProps<LiveRecordFormProps>) {
  const executeAction = useExecuteLiveAction();
  const [values, setValues] = useState<Record<string, string>>({});
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setStatus(null);
    try {
      const res = await executeAction(props.actionId, values);
      setStatus(res.message);
      if (res.mode === 'live') setValues({});
    } catch (err) {
      setStatus(err instanceof Error ? err.message : 'Error ejecutando operación');
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      onSubmit={(e) => { void onSubmit(e); }}
      style={{ backgroundColor: 'var(--shac-a2ui-surface)', border: '1px solid var(--shac-a2ui-border)', borderRadius: 'var(--shac-a2ui-radius)', padding: 'var(--shac-a2ui-pad)' }}
      className="flex w-full min-w-0 flex-col gap-3"
      data-slot="a2ui-live-form"
    >
      <div className="min-w-0">
        <h3 className="text-sm font-semibold" style={{ color: 'var(--shac-a2ui-text)' }}>{props.title}</h3>
        {props.description ? <p className="text-xs" style={{ color: 'var(--shac-a2ui-text-muted)' }}>{props.description}</p> : null}
      </div>
      {props.fields.map((f) => (
        <label key={f.name} className="flex flex-col gap-1 text-xs">
          <span className="font-medium" style={{ color: 'var(--shac-a2ui-text-muted)' }}>{f.label}</span>
          <input
            type={f.type ?? 'text'}
            required={Boolean(f.required)}
            placeholder={f.placeholder ?? ''}
            value={values[f.name] ?? ''}
            onChange={(e) => setValues((prev) => ({ ...prev, [f.name]: e.target.value }))}
            className="w-full rounded-md border px-3 text-xs outline-none"
            style={{ height: 'var(--shac-a2ui-control-h)', backgroundColor: 'var(--shac-a2ui-bg)', borderColor: 'var(--shac-a2ui-border)', color: 'var(--shac-a2ui-text)' }}
          />
        </label>
      ))}
      <button
        type="submit"
        disabled={busy}
        className="inline-flex items-center justify-center rounded-md px-3 text-xs font-semibold transition-opacity disabled:opacity-60"
        style={{ height: 'var(--shac-a2ui-control-h)', backgroundColor: 'var(--shac-a2ui-accent)', color: 'var(--shac-a2ui-accent-fg)' }}
      >
        {busy ? 'Procesando...' : props.submitLabel}
      </button>
      {status ? <p className="font-mono text-[11px]" style={{ color: 'var(--shac-a2ui-text-muted)' }}>{status}</p> : null}
    </form>
  );
}

export interface NavActionBarProps {
  items: Array<{ label: string; href: string; variant?: 'primary' | 'secondary' | null }>;
}

export function NavActionBarField({ props }: BaseComponentProps<NavActionBarProps>) {
  const ctx = useLiveStudioContext();
  return (
    <div className="flex flex-wrap items-center gap-2" data-slot="a2ui-nav-bar">
      {props.items.map((item) => {
        const primary = item.variant === 'primary';
        return (
          <button
            key={item.href + item.label}
            type="button"
            onClick={() => ctx.onNavigate?.(item.href)}
            className="inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-opacity hover:opacity-90"
            style={primary
              ? { backgroundColor: 'var(--shac-a2ui-accent)', color: 'var(--shac-a2ui-accent-fg)' }
              : { backgroundColor: 'var(--shac-a2ui-surface)', border: '1px solid var(--shac-a2ui-border)', color: 'var(--shac-a2ui-text)' }}
          >
            <span>{item.label}</span>
            <ArrowUpRight className="size-3.5" />
          </button>
        );
      })}
    </div>
  );
}
