import { useEffect, useRef, useState } from 'react';
import type { Spec } from '@json-render/core';
import { Plus, Trash2 } from 'lucide-react';
import { LIVE_DATA_SOURCE_OPTIONS } from './live-data-engine';
import { getStudioCopy, localizeSwatchLabel, type StudioLocale } from './studio-chrome-i18n';
import { THEME_SWATCHES, updateElementProps } from './studio-ops';
import type { ThemeDensity, ThemeSpec } from './theme-engine';

export type InspectorTabId = 'design' | 'props';

export interface StudioInspectorPanelProps {
  theme: ThemeSpec;
  spec: Spec;
  selectedKey: string;
  locale?: StudioLocale;
  onCommit: (nextTheme: ThemeSpec, nextSpec: Spec) => void;
}

const COLOR_KEYS: Array<keyof Pick<ThemeSpec, 'bg' | 'surface' | 'surfaceElevated' | 'border' | 'text' | 'accent'>> = [
  'bg',
  'surface',
  'surfaceElevated',
  'border',
  'text',
  'accent',
];

const RADIUS_PILLS = [
  { value: '0px', label: '0' },
  { value: '0.25rem', label: '4' },
  { value: '0.5rem', label: '8' },
  { value: '0.75rem', label: '12' },
  { value: '1.25rem', label: '20' },
];

const ACTION_OPTIONS = ['tallar_lente_optico', 'comanda_rapida', 'registrar_inspeccion'];
const TEXT_PROP_KEYS = ['text', 'title', 'description', 'label', 'value', 'delta', 'metricKey', 'prefix', 'navigateTo', 'submitLabel', 'actionId'] as const;

interface TableColShape { key: string; label: string; format?: string | null }

export function StudioInspectorPanel({ theme, spec, selectedKey, locale = 'es', onCommit }: StudioInspectorPanelProps) {
  const [tab, setTab] = useState<InspectorTabId>('design');
  const prevKeyRef = useRef(selectedKey);
  const activeKey = spec.elements[selectedKey] ? selectedKey : spec.root;
  const activeEl = spec.elements[activeKey];
  const pressBinding = activeEl?.on?.press;
  const activeAction = Array.isArray(pressBinding) ? pressBinding[0]?.action : pressBinding?.action;
  const tableCols = activeEl?.type === 'LiveDataTable' && Array.isArray(activeEl.props?.columns)
    ? (activeEl.props.columns as TableColShape[])
    : null;
  const t = getStudioCopy(locale).inspector;

  useEffect(() => {
    if (prevKeyRef.current !== selectedKey && selectedKey && selectedKey !== 'none' && selectedKey !== spec.root && spec.elements[selectedKey]) {
      setTab('props');
    }
    prevKeyRef.current = selectedKey;
  }, [selectedKey, spec.elements, spec.root]);

  function updateTableCols(nextCols: TableColShape[]) {
    onCommit(theme, updateElementProps(spec, activeKey, { columns: nextCols }));
  }

  return (
    <aside
      className="flex h-full w-68 shrink-0 flex-col border-l border-zinc-800/80 bg-[#111113] text-xs text-zinc-200"
      data-slot="studio-inspector-panel"
    >
      <div className="flex h-9 border-b border-zinc-800/80 px-2" role="tablist" aria-label={t.panelAria}>
        {([{ id: 'design', label: t.design }, { id: 'props', label: t.props }] as const).map(({ id, label }) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            onClick={() => setTab(id)}
            className={tab === id ? 'border-b-2 border-zinc-100 px-3 text-[11px] font-semibold text-zinc-100' : 'border-b-2 border-transparent px-3 text-[11px] font-medium text-zinc-500 hover:text-zinc-300'}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="shac-ide-scroll flex-1 overflow-y-auto p-3">
        {tab === 'design' ? (
          <div className="flex flex-col gap-4">
            <div>
              <p className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-zinc-500">{t.presets}</p>
              <div className="flex items-center gap-2">
                {THEME_SWATCHES.map((sw) => {
                  const swLabel = localizeSwatchLabel(sw.id, sw.label, locale);
                  return (
                    <button key={sw.id} type="button" title={swLabel} aria-label={swLabel} onClick={() => onCommit(sw.theme, spec)} className="flex size-6 items-center justify-center rounded-full border border-zinc-700 hover:border-zinc-300" style={{ backgroundColor: sw.theme.bg }}>
                      <span className="size-2.5 rounded-full" style={{ backgroundColor: sw.theme.accent }} />
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <p className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-zinc-500">{t.colorTokens}</p>
              <div className="divide-y divide-zinc-800/70 rounded-md border border-zinc-800/80 bg-zinc-950/60">
                {COLOR_KEYS.map((key) => {
                  const label = t.colorLabels[key];
                  return (
                    <label key={key} className="flex items-center justify-between px-2.5 py-1.5">
                      <span className="text-[11px] text-zinc-400">{label}</span>
                      <span className="inline-flex items-center gap-2 font-mono text-[11px] text-zinc-300">
                        {theme[key]}
                        <input type="color" aria-label={`${t.colorAriaPrefix} ${label}`} value={theme[key]} onChange={(e) => onCommit({ ...theme, [key]: e.target.value }, spec)} className="h-4 w-5 cursor-pointer rounded border border-zinc-700 bg-transparent p-0" />
                      </span>
                    </label>
                  );
                })}
              </div>
            </div>

            <div>
              <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-zinc-500">{t.density}</p>
              <div className="grid grid-cols-3 gap-1 rounded-md bg-zinc-950 p-1">
                {(['compact', 'airy', 'touch'] as ThemeDensity[]).map((d) => (
                  <button key={d} type="button" onClick={() => onCommit({ ...theme, density: d }, spec)} className={theme.density === d ? 'rounded bg-zinc-800 py-1 text-[11px] font-semibold text-white' : 'rounded py-1 text-[11px] text-zinc-500 hover:text-zinc-300'}>{d}</button>
                ))}
              </div>
            </div>

            <div>
              <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-zinc-500">{t.radiusPx}</p>
              <div className="grid grid-cols-5 gap-1 rounded-md bg-zinc-950 p-1">
                {RADIUS_PILLS.map((r) => (
                  <button key={r.value} type="button" onClick={() => onCommit({ ...theme, radius: r.value }, spec)} className={theme.radius === r.value ? 'rounded bg-zinc-800 py-1 font-mono text-[11px] font-semibold text-white' : 'rounded py-1 font-mono text-[11px] text-zinc-500 hover:text-zinc-300'}>{r.label}</button>
                ))}
              </div>
            </div>
          </div>
        ) : activeEl ? (
          <div className="flex flex-col gap-3">
            <div className="rounded border border-zinc-800 bg-zinc-950/70 px-2.5 py-2">
              <div className="font-mono text-[11px] font-semibold text-zinc-100">{activeKey}</div>
              <div className="text-[10px] text-zinc-500">{activeEl.type}</div>
            </div>

            {(activeEl.type === 'LiveKpi' || activeEl.type === 'LiveDataTable') ? (
              <label className="flex flex-col gap-1">
                <span className="text-[11px] text-zinc-500">{t.dataSource}</span>
                <select
                  value={String(activeEl.props?.dataSource ?? 'crm.parties')}
                  onChange={(e) => onCommit(theme, updateElementProps(spec, activeKey, { dataSource: e.target.value }))}
                  className="rounded border border-zinc-800 bg-zinc-950 px-2 py-1.5 font-mono text-[11px] text-zinc-100"
                >
                  {LIVE_DATA_SOURCE_OPTIONS.map((src) => <option key={src} value={src}>{src}</option>)}
                </select>
              </label>
            ) : null}

            {TEXT_PROP_KEYS.map((propKey) => {
              const rawVal = activeEl.props?.[propKey];
              if (typeof rawVal !== 'string') return null;
              return (
                <label key={propKey} className="flex flex-col gap-1">
                  <span className="text-[11px] text-zinc-500">{propKey}</span>
                  <input type="text" value={rawVal} onChange={(e) => onCommit(theme, updateElementProps(spec, activeKey, { [propKey]: e.target.value }))} className="rounded border border-zinc-800 bg-zinc-950 px-2.5 py-1.5 text-[11px] text-zinc-100 outline-none focus:border-zinc-500" />
                </label>
              );
            })}

            {tableCols ? (
              <div className="flex flex-col gap-1.5 rounded border border-zinc-800/80 bg-zinc-950/50 p-2">
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-semibold uppercase tracking-wider text-zinc-500">{t.columns} ({tableCols.length})</span>
                  <button
                    type="button"
                    onClick={() => updateTableCols([...tableCols, { key: 'id', label: 'ID', format: 'text' }])}
                    className="inline-flex items-center gap-0.5 text-[10px] text-zinc-300 hover:text-white"
                  >
                    <Plus className="size-3" /> {t.addColumn}
                  </button>
                </div>
                {tableCols.map((col, idx) => (
                  <div key={`${col.key}-${idx}`} className="flex items-center gap-1">
                    <input
                      type="text"
                      aria-label={`${t.colLabelAria} ${idx + 1}`}
                      value={col.label}
                      onChange={(e) => updateTableCols(tableCols.map((c, i) => (i === idx ? { ...c, label: e.target.value } : c)))}
                      className="min-w-0 flex-1 rounded border border-zinc-800 bg-zinc-950 px-1.5 py-1 text-[11px] text-zinc-200 outline-none"
                    />
                    <input
                      type="text"
                      aria-label={`${t.colKeyAria} ${idx + 1}`}
                      value={col.key}
                      onChange={(e) => updateTableCols(tableCols.map((c, i) => (i === idx ? { ...c, key: e.target.value } : c)))}
                      className="w-20 rounded border border-zinc-800 bg-zinc-950 px-1.5 py-1 font-mono text-[10px] text-zinc-400 outline-none"
                    />
                    {tableCols.length > 1 ? (
                      <button type="button" aria-label={`${t.removeColAria} ${idx + 1}`} onClick={() => updateTableCols(tableCols.filter((_, i) => i !== idx))} className="text-zinc-500 hover:text-red-400">
                        <Trash2 className="size-3" />
                      </button>
                    ) : null}
                  </div>
                ))}
              </div>
            ) : null}

            {activeEl.type === 'Grid' ? (
              <label className="flex items-center justify-between gap-2">
                <span className="text-[11px] text-zinc-500">{t.gridColumns}</span>
                <input type="number" min={1} max={4} value={Number(activeEl.props?.columns ?? 2)} onChange={(e) => onCommit(theme, updateElementProps(spec, activeKey, { columns: Math.max(1, Math.min(4, Number(e.target.value) || 1)) }))} className="w-16 rounded border border-zinc-800 bg-zinc-950 px-2 py-1 text-right font-mono text-[11px] text-zinc-100" />
              </label>
            ) : null}

            {activeEl.type === 'Button' ? (
              <label className="flex flex-col gap-1">
                <span className="text-[11px] text-zinc-500">{t.onPressAction}</span>
                <select value={activeAction ?? ACTION_OPTIONS[0]} onChange={(e) => onCommit(theme, updateElementProps(spec, activeKey, {}, e.target.value))} className="rounded border border-zinc-800 bg-zinc-950 px-2 py-1.5 font-mono text-[11px] text-zinc-100">
                  {ACTION_OPTIONS.map((a) => <option key={a} value={a}>{a}</option>)}
                </select>
              </label>
            ) : null}
          </div>
        ) : null}
      </div>
    </aside>
  );
}
