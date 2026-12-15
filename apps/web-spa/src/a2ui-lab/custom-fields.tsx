import { type CSSProperties } from 'react';
import { type BaseComponentProps, useBoundProp, useStateStore } from '@json-render/react';

export type ZoneStatus = 'ok' | 'observacion' | 'critico';
export const ZONE_CYCLE_ORDER: readonly ZoneStatus[] = ['ok', 'observacion', 'critico'];

export function nextZoneStatus(current: ZoneStatus | undefined): ZoneStatus {
  const idx = current ? ZONE_CYCLE_ORDER.indexOf(current) : -1;
  return ZONE_CYCLE_ORDER[(idx + 1) % ZONE_CYCLE_ORDER.length] ?? 'ok';
}

const ZONE_STYLE: Record<ZoneStatus, { fill: string; stroke: string; label: string; bg: string; fg: string }> = {
  ok: { fill: 'rgba(16,185,129,0.22)', stroke: '#10B981', label: 'OK', bg: 'rgba(16,185,129,0.14)', fg: '#10B981' },
  observacion: { fill: 'rgba(245,158,11,0.28)', stroke: '#F59E0B', label: 'Obs.', bg: 'rgba(245,158,11,0.16)', fg: '#F59E0B' },
  critico: { fill: 'rgba(239,68,68,0.32)', stroke: '#EF4444', label: 'Crítico', bg: 'rgba(239,68,68,0.16)', fg: '#EF4444' },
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
    backgroundColor: 'var(--shac-a2ui-surface-elevated)',
    border: '1px solid var(--shac-a2ui-border)',
    borderRadius: 'var(--shac-a2ui-radius)',
    padding: 'var(--shac-a2ui-pad)',
  };
  return (
    <div style={cardStyle} className="flex flex-col gap-1" data-slot="a2ui-metric">
      <span className="text-xs font-medium" style={{ color: 'var(--shac-a2ui-text-muted)' }}>{props.label}</span>
      <span className="text-2xl font-bold tracking-tight" style={{ fontFamily: 'var(--shac-a2ui-font-mono)', color: 'var(--shac-a2ui-text)' }}>
        {props.value}
      </span>
      {props.delta ? <span className="text-xs font-semibold" style={{ color: deltaColor }}>{props.delta}</span> : null}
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
    <div className="flex flex-col gap-2" data-slot="a2ui-matrix-field">
      <div className="flex items-center justify-between">
        <span className="text-sm font-semibold" style={{ color: 'var(--shac-a2ui-text)' }}>{props.label}</span>
        <span className="text-xs" style={{ color: 'var(--shac-a2ui-text-muted)', fontFamily: 'var(--shac-a2ui-font-mono)' }}>
          paso {props.step ?? 0.25}
        </span>
      </div>
      <div className="overflow-x-auto" style={{ border: '1px solid var(--shac-a2ui-border)', borderRadius: 'var(--shac-a2ui-radius)', backgroundColor: 'var(--shac-a2ui-surface)' }}>
        <table className="w-full border-collapse text-xs">
          <thead>
            <tr style={{ backgroundColor: 'var(--shac-a2ui-surface-elevated)', borderBottom: '1px solid var(--shac-a2ui-border)' }}>
              <th className="px-3 py-2 text-left font-semibold" style={{ color: 'var(--shac-a2ui-text-muted)' }}>Eje / Ref.</th>
              {props.columns.map((c) => (
                <th key={c.id} className="px-2 py-2 text-left font-semibold" style={{ color: 'var(--shac-a2ui-text-muted)' }}>
                  {c.label}{c.unit ? ` (${c.unit})` : ''}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {props.rows.map((r) => (
              <tr key={r.id} style={{ borderBottom: '1px solid var(--shac-a2ui-border)' }}>
                <td className="px-3 py-2 font-semibold whitespace-nowrap" style={{ color: 'var(--shac-a2ui-text)' }}>{r.label}</td>
                {props.columns.map((c) => {
                  const cellVal = matrix[r.id]?.[c.id] ?? 0;
                  return (
                    <td key={c.id} className="px-2 py-1.5">
                      <input
                        type="number"
                        aria-label={`${r.label} ${c.label}`}
                        step={c.step ?? props.step ?? 0.25}
                        min={c.min ?? undefined}
                        max={c.max ?? undefined}
                        value={cellVal}
                        onChange={(e) => updateCell(r.id, c.id, e.target.value)}
                        style={{
                          height: 'var(--shac-a2ui-control-h)',
                          borderColor: 'var(--shac-a2ui-border)',
                          backgroundColor: 'var(--shac-a2ui-bg)',
                          color: 'var(--shac-a2ui-text)',
                          borderRadius: 'var(--shac-a2ui-radius)',
                          fontFamily: 'var(--shac-a2ui-font-mono)',
                        }}
                        className="w-20 border px-2 text-right text-xs outline-none focus:ring-2"
                      />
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

interface SvgZoneMeta { id: string; label: string; kind: 'rect' | 'ellipse' | 'path'; attrs: Record<string, string | number>; lx: number; ly: number }
export type SvgZoneAssetId = 'optical-frame-v1' | 'vehicle-top-4zones-v1';

const SVG_ASSETS: Record<SvgZoneAssetId, { viewBox: string; outline: string; zones: SvgZoneMeta[] }> = {
  'optical-frame-v1': {
    viewBox: '0 0 360 140',
    outline: 'M32,48 L56,48 M304,48 L328,48',
    zones: [
      { id: 'left_temple', label: 'Varilla Izq.', kind: 'rect', attrs: { x: 10, y: 40, width: 42, height: 18, rx: 4 }, lx: 31, ly: 52 },
      { id: 'od_lens', label: 'Lente OD', kind: 'rect', attrs: { x: 58, y: 24, width: 96, height: 84, rx: 18 }, lx: 106, ly: 70 },
      { id: 'bridge', label: 'Puente', kind: 'rect', attrs: { x: 158, y: 44, width: 44, height: 22, rx: 6 }, lx: 180, ly: 59 },
      { id: 'os_lens', label: 'Lente OS', kind: 'rect', attrs: { x: 206, y: 24, width: 96, height: 84, rx: 18 }, lx: 254, ly: 70 },
      { id: 'right_temple', label: 'Varilla Der.', kind: 'rect', attrs: { x: 308, y: 40, width: 42, height: 18, rx: 4 }, lx: 329, ly: 52 },
    ],
  },
  'vehicle-top-4zones-v1': {
    viewBox: '0 0 360 150',
    outline: 'M54,28 L306,28 Q328,28 332,75 Q328,122 306,122 L54,122 Q32,122 28,75 Q32,28 54,28 Z',
    zones: [
      { id: 'front_bumper', label: 'Frontal', kind: 'rect', attrs: { x: 30, y: 34, width: 64, height: 82, rx: 14 }, lx: 62, ly: 79 },
      { id: 'left_side', label: 'Lat. Izq.', kind: 'rect', attrs: { x: 100, y: 22, width: 160, height: 26, rx: 6 }, lx: 180, ly: 39 },
      { id: 'roof', label: 'Techo', kind: 'rect', attrs: { x: 108, y: 52, width: 144, height: 46, rx: 8 }, lx: 180, ly: 79 },
      { id: 'right_side', label: 'Lat. Der.', kind: 'rect', attrs: { x: 100, y: 102, width: 160, height: 26, rx: 6 }, lx: 180, ly: 119 },
      { id: 'rear_bumper', label: 'Trasero', kind: 'rect', attrs: { x: 266, y: 34, width: 64, height: 82, rx: 14 }, lx: 298, ly: 79 },
    ],
  },
};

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
  const asset = SVG_ASSETS[props.svgAssetId] ?? SVG_ASSETS['optical-frame-v1'];

  function toggleZone(zoneId: string) {
    const nextStatus = nextZoneStatus(zonesState[zoneId]);
    const next = { ...zonesState, [zoneId]: nextStatus };
    if (bindings?.value) setBoundVal(next);
    else if (path) store.set(path, next);
  }

  return (
    <div className="flex flex-col gap-2" data-slot="a2ui-svg-zone-field" data-asset-id={props.svgAssetId}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-sm font-semibold" style={{ color: 'var(--shac-a2ui-text)' }}>{props.label}</span>
        <div className="flex items-center gap-2 text-xs">
          {ZONE_CYCLE_ORDER.map((st) => (
            <span key={st} className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-medium" style={{ backgroundColor: ZONE_STYLE[st].bg, color: ZONE_STYLE[st].fg }}>
              <span className="size-2 rounded-full" style={{ backgroundColor: ZONE_STYLE[st].stroke }} />
              {ZONE_STYLE[st].label}
            </span>
          ))}
        </div>
      </div>
      <div style={{ border: '1px solid var(--shac-a2ui-border)', borderRadius: 'var(--shac-a2ui-radius)', backgroundColor: 'var(--shac-a2ui-surface)', padding: 'var(--shac-a2ui-pad)' }}>
        <svg viewBox={asset.viewBox} className="mx-auto h-36 w-full max-w-md select-none" role="img" aria-label={props.label}>
          <path d={asset.outline} fill="none" stroke="var(--shac-a2ui-border)" strokeWidth="2" />
          {asset.zones.map((z) => {
            const status = zonesState[z.id] ?? 'ok';
            const st = ZONE_STYLE[status];
            return (
              <g key={z.id} onClick={() => toggleZone(z.id)} className="cursor-pointer">
                <rect {...z.attrs} fill={st.fill} stroke={st.stroke} strokeWidth="2.5" />
                <text x={z.lx} y={z.ly} textAnchor="middle" fontSize="10" fontWeight="700" fill="currentColor" style={{ color: 'var(--shac-a2ui-text)' }}>
                  {z.label}
                </text>
              </g>
            );
          })}
        </svg>
        <div className="mt-2 flex flex-wrap gap-1.5">
          {asset.zones.map((z) => {
            const status = zonesState[z.id] ?? 'ok';
            const st = ZONE_STYLE[status];
            return (
              <button
                key={z.id}
                type="button"
                onClick={() => toggleZone(z.id)}
                className="rounded border px-2 py-1 text-xs font-medium transition-opacity hover:opacity-85"
                style={{ borderColor: st.stroke, backgroundColor: st.bg, color: st.fg, minHeight: 'var(--shac-a2ui-control-h)' }}
              >
                {z.label}: {st.label}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
