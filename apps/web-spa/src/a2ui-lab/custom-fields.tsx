import { type CSSProperties } from 'react';
import { type BaseComponentProps, useBoundProp, useStateStore } from '@json-render/react';
import {
  SVG_ASSET_ZONES, TechnicalSvgSchematic, type SvgZoneAssetId, type ZoneStatus,
} from './svg-schematics';

export type { ZoneStatus };
export const ZONE_CYCLE_ORDER: readonly ZoneStatus[] = ['ok', 'observacion', 'critico'];

export function nextZoneStatus(current: ZoneStatus | undefined): ZoneStatus {
  const idx = current ? ZONE_CYCLE_ORDER.indexOf(current) : -1;
  return ZONE_CYCLE_ORDER[(idx + 1) % ZONE_CYCLE_ORDER.length] ?? 'ok';
}

const ZONE_META: Record<ZoneStatus, { dot: string; label: string; bg: string; fg: string }> = {
  ok: { dot: '#10B981', label: 'OK', bg: 'rgba(16,185,129,0.10)', fg: '#059669' },
  observacion: { dot: '#D97706', label: 'Obs.', bg: 'rgba(245,158,11,0.14)', fg: '#D97706' },
  critico: { dot: '#DC2626', label: 'Crítico', bg: 'rgba(239,68,68,0.14)', fg: '#DC2626' },
};

export interface MetricFieldProps {
  label: string;
  value: string;
  delta?: string | null;
  trend?: 'positive' | 'negative' | 'neutral' | null;
}

export function MetricField({ props }: BaseComponentProps<MetricFieldProps>) {
  const deltaColor =
    props.trend === 'positive' ? '#10B981' : props.trend === 'negative' ? '#EF4444' : 'var(--shac-a2ui-text-muted)';
  const cardStyle: CSSProperties = {
    backgroundColor: 'var(--shac-a2ui-surface)',
    border: '1px solid var(--shac-a2ui-border)',
    borderRadius: 'var(--shac-a2ui-radius)',
    padding: 'var(--shac-a2ui-pad)',
  };
  return (
    <div style={cardStyle} className="flex flex-col justify-between gap-1" data-slot="a2ui-metric">
      <span className="text-[11px] font-medium uppercase tracking-wider" style={{ color: 'var(--shac-a2ui-text-muted)' }}>
        {props.label}
      </span>
      <span className="text-2xl font-semibold tracking-tight tabular-nums" style={{ fontFamily: 'var(--shac-a2ui-font-mono)', color: 'var(--shac-a2ui-text)' }}>
        {props.value}
      </span>
      {props.delta ? <span className="text-[11px] font-medium" style={{ color: deltaColor }}>{props.delta}</span> : null}
    </div>
  );
}

export interface MatrixFieldProps {
  label: string;
  statePath?: string | null;
  value?: Record<string, Record<string, number>> | null;
  rows: Array<{ id: string; label: string }>;
  columns: Array<{ id: string; label: string; step?: number | null; min?: number | null; max?: number | null; unit?: string | null }>;
  step?: number | null;
}

export function MatrixField({ props, bindings }: BaseComponentProps<MatrixFieldProps>) {
  const store = useStateStore();
  const [boundVal, setBoundVal] = useBoundProp<Record<string, Record<string, number>> | null>(props.value ?? undefined, bindings?.value);
  const path = bindings?.value ?? props.statePath ?? undefined;
  const matrix: Record<string, Record<string, number>> =
    boundVal ?? (path ? (store.get(path) as Record<string, Record<string, number>> | undefined) : undefined) ?? {};

  function updateCell(rowId: string, colId: string, raw: string) {
    const parsed = raw === '' ? 0 : Number(raw);
    const val = Number.isFinite(parsed) ? parsed : 0;
    const next = { ...matrix, [rowId]: { ...(matrix[rowId] ?? {}), [colId]: val } };
    if (bindings?.value) setBoundVal(next);
    else if (path) store.set(path, next);
  }

  return (
    <div className="flex flex-col gap-1.5" data-slot="a2ui-matrix-field">
      <div className="flex items-center justify-between">
        <span className="text-xs font-semibold" style={{ color: 'var(--shac-a2ui-text)' }}>{props.label}</span>
        <span className="text-[11px] tabular-nums" style={{ color: 'var(--shac-a2ui-text-muted)', fontFamily: 'var(--shac-a2ui-font-mono)' }}>
          Δ {props.step ?? 0.25}
        </span>
      </div>
      <div className="overflow-x-auto" style={{ border: '1px solid var(--shac-a2ui-border)', borderRadius: 'var(--shac-a2ui-radius)', backgroundColor: 'var(--shac-a2ui-surface)' }}>
        <table className="w-full border-collapse text-xs">
          <thead>
            <tr style={{ backgroundColor: 'var(--shac-a2ui-surface-elevated)', borderBottom: '1px solid var(--shac-a2ui-border)' }}>
              <th className="px-2.5 py-1.5 text-left text-[11px] font-medium" style={{ color: 'var(--shac-a2ui-text-muted)' }}>Ref.</th>
              {props.columns.map((c) => (
                <th key={c.id} className="px-2 py-1.5 text-right text-[11px] font-medium" style={{ color: 'var(--shac-a2ui-text-muted)' }}>
                  {c.label}{c.unit ? ` (${c.unit})` : ''}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {props.rows.map((r, ri) => (
              <tr key={r.id} style={ri < props.rows.length - 1 ? { borderBottom: '1px solid var(--shac-a2ui-border)' } : undefined}>
                <td className="px-2.5 py-1 text-xs font-medium whitespace-nowrap" style={{ color: 'var(--shac-a2ui-text)' }}>{r.label}</td>
                {props.columns.map((c) => (
                  <td key={c.id} className="px-1 py-1">
                    <input
                      type="number"
                      aria-label={`${r.label} ${c.label}`}
                      step={c.step ?? props.step ?? 0.25}
                      min={c.min ?? undefined}
                      max={c.max ?? undefined}
                      value={matrix[r.id]?.[c.id] ?? 0}
                      onChange={(e) => updateCell(r.id, c.id, e.target.value)}
                      style={{
                        height: 'var(--shac-a2ui-control-h)',
                        borderColor: 'var(--shac-a2ui-border)',
                        backgroundColor: 'var(--shac-a2ui-bg)',
                        color: 'var(--shac-a2ui-text)',
                        borderRadius: 'calc(var(--shac-a2ui-radius) * 0.75)',
                        fontFamily: 'var(--shac-a2ui-font-mono)',
                      }}
                      className="w-full min-w-14 border px-2 text-right text-xs tabular-nums outline-none focus:ring-1"
                    />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export interface InteractiveSvgZoneFieldProps {
  label: string;
  svgAssetId: SvgZoneAssetId;
  statePath?: string | null;
  value?: Record<string, ZoneStatus> | null;
}

export function InteractiveSvgZoneField({ props, bindings }: BaseComponentProps<InteractiveSvgZoneFieldProps>) {
  const store = useStateStore();
  const [boundVal, setBoundVal] = useBoundProp<Record<string, ZoneStatus> | null>(props.value ?? undefined, bindings?.value);
  const path = bindings?.value ?? props.statePath ?? undefined;
  const zonesState: Record<string, ZoneStatus> =
    boundVal ?? (path ? (store.get(path) as Record<string, ZoneStatus> | undefined) : undefined) ?? {};
  const zones = SVG_ASSET_ZONES[props.svgAssetId] ?? SVG_ASSET_ZONES['optical-frame-v1'];

  function toggleZone(zoneId: string) {
    const next = { ...zonesState, [zoneId]: nextZoneStatus(zonesState[zoneId]) };
    if (bindings?.value) setBoundVal(next);
    else if (path) store.set(path, next);
  }

  return (
    <div className="flex flex-col gap-1.5" data-slot="a2ui-svg-zone-field" data-asset-id={props.svgAssetId}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs font-semibold" style={{ color: 'var(--shac-a2ui-text)' }}>{props.label}</span>
        <div className="flex items-center gap-2.5 text-[11px]" style={{ color: 'var(--shac-a2ui-text-muted)' }}>
          {ZONE_CYCLE_ORDER.map((st) => (
            <span key={st} className="inline-flex items-center gap-1">
              <span className="size-1.5 rounded-full" style={{ backgroundColor: ZONE_META[st].dot }} />
              {ZONE_META[st].label}
            </span>
          ))}
        </div>
      </div>
      <div style={{ border: '1px solid var(--shac-a2ui-border)', borderRadius: 'var(--shac-a2ui-radius)', backgroundColor: 'var(--shac-a2ui-surface)', padding: 'var(--shac-a2ui-pad)' }}>
        <TechnicalSvgSchematic assetId={props.svgAssetId} label={props.label} states={zonesState} onToggle={toggleZone} />
        <div className="mt-2 flex flex-wrap gap-1.5 border-t pt-2" style={{ borderColor: 'var(--shac-a2ui-border)' }}>
          {zones.map((z) => {
            const st = ZONE_META[zonesState[z.id] ?? 'ok'];
            return (
              <button
                key={z.id}
                type="button"
                onClick={() => toggleZone(z.id)}
                className="inline-flex items-center gap-1.5 rounded border px-2 py-0.5 text-[11px] font-medium transition-opacity hover:opacity-80"
                style={{ borderColor: 'var(--shac-a2ui-border)', backgroundColor: st.bg, color: st.fg }}
              >
                <span className="size-1.5 rounded-full" style={{ backgroundColor: st.dot }} />
                {z.label}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
