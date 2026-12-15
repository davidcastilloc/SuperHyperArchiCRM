import './surface-lab.css';

import { useMemo, useRef, useState } from 'react';
import { createStateStore, JSONUIProvider, Renderer, type Spec } from '@json-render/react';
import { CheckCircle2, Code2, Eye, Monitor, Play, RotateCcw, Smartphone, Sparkles, Tablet, Undo2, X } from 'lucide-react';
import {
  CATALOG_COMPONENT_NAMES, SURFACE_PRESETS, surfaceLabRegistry,
  type SurfacePresetId,
} from './catalog-and-presets';
import { StudioInspectorPanel } from './StudioInspectorPanel';
import { isDarkColor, themeSpecToCssVars, type ThemeSpec } from './theme-engine';

interface ActionLogEntry {
  action: string;
  presetId: SurfacePresetId;
  timestamp: string;
  params: Record<string, unknown>;
  state: Record<string, unknown>;
}

interface Snapshot { theme: ThemeSpec; spec: Spec }
type ViewportMode = 'desktop' | 'tablet' | 'mobile';

const PRESET_ORDER: SurfacePresetId[] = ['optical-lab', 'restaurant-gastro', 'auto-care-lube'];
const VIEWPORT_WIDTH: Record<ViewportMode, string> = {
  desktop: 'w-full',
  tablet: 'mx-auto w-full max-w-[768px]',
  mobile: 'mx-auto w-full max-w-[390px]',
};

function validatePayload(raw: string): Snapshot {
  const parsed = JSON.parse(raw) as { theme?: Partial<ThemeSpec>; spec?: Partial<Spec> };
  if (!parsed || typeof parsed !== 'object') throw new Error('El documento JSON debe ser un objeto.');
  const t = parsed.theme;
  if (!t || typeof t.bg !== 'string' || typeof t.surface !== 'string' || typeof t.accent !== 'string' || typeof t.text !== 'string') {
    throw new Error('theme debe definir bg, surface, accent y text como strings.');
  }
  const sp = parsed.spec;
  if (!sp || typeof sp.root !== 'string' || !sp.elements || typeof sp.elements !== 'object') {
    throw new Error('spec debe definir root (string) y elements (objeto).');
  }
  if (!(sp.root in sp.elements)) throw new Error(`spec.root ("${sp.root}") no existe en spec.elements.`);
  for (const [elKey, el] of Object.entries(sp.elements)) {
    if (!el || typeof el.type !== 'string' || !CATALOG_COMPONENT_NAMES.has(el.type)) {
      throw new Error(`Elemento "${elKey}" usa componente no permitido: "${String(el?.type)}".`);
    }
  }
  return { theme: t as ThemeSpec, spec: sp as Spec };
}

export interface SurfaceLabViewProps {
  initialPresetId?: SurfacePresetId;
}

/** Interactive A2UI v2 Playground & Developer Mode Surface Studio at /surface-lab. */
export function SurfaceLabView({ initialPresetId = 'optical-lab' }: SurfaceLabViewProps) {
  const [presetId, setPresetId] = useState<SurfacePresetId>(initialPresetId);
  const initialPreset = SURFACE_PRESETS[initialPresetId];
  const [devMode, setDevMode] = useState(true);
  const [viewport, setViewport] = useState<ViewportMode>('desktop');
  const [activeTheme, setActiveTheme] = useState<ThemeSpec>(initialPreset.theme);
  const [activeSpec, setActiveSpec] = useState<Spec>(initialPreset.spec);
  const [undoStack, setUndoStack] = useState<Snapshot[]>([]);
  const [jsonText, setJsonText] = useState(() => JSON.stringify({ theme: initialPreset.theme, spec: initialPreset.spec }, null, 2));
  const [jsonError, setJsonError] = useState<string | null>(null);
  const [storeEpoch, setStoreEpoch] = useState(0);
  const [actionLog, setActionLog] = useState<ActionLogEntry | null>(null);

  const storeRef = useRef(createStateStore(initialPreset.spec.state ?? {}));
  const store = useMemo(() => {
    storeRef.current = createStateStore(activeSpec.state ?? {});
    return storeRef.current;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [storeEpoch]);

  function commitStudioChange(nextTheme: ThemeSpec, nextSpec: Spec, recordUndo = true) {
    if (recordUndo) {
      setUndoStack((prev) => [...prev.slice(-24), { theme: activeTheme, spec: activeSpec }]);
    }
    setActiveTheme(nextTheme);
    setActiveSpec(nextSpec);
    setJsonText(JSON.stringify({ theme: nextTheme, spec: nextSpec }, null, 2));
    setJsonError(null);
    if (JSON.stringify(nextSpec.state ?? {}) !== JSON.stringify(activeSpec.state ?? {})) {
      setStoreEpoch((n) => n + 1);
    }
  }

  function selectPreset(nextId: SurfacePresetId) {
    const next = SURFACE_PRESETS[nextId];
    setPresetId(nextId);
    setUndoStack([]);
    setActionLog(null);
    setActiveTheme(next.theme);
    setActiveSpec(next.spec);
    setJsonText(JSON.stringify({ theme: next.theme, spec: next.spec }, null, 2));
    setJsonError(null);
    setStoreEpoch((n) => n + 1);
  }

  function handleUndo() {
    const prev = undoStack[undoStack.length - 1];
    if (!prev) return;
    setUndoStack((s) => s.slice(0, -1));
    commitStudioChange(prev.theme, prev.spec, false);
  }

  function handleJsonChange(nextRaw: string) {
    setJsonText(nextRaw);
    try {
      const { theme, spec } = validatePayload(nextRaw);
      setUndoStack((prev) => [...prev.slice(-24), { theme: activeTheme, spec: activeSpec }]);
      setActiveTheme(theme);
      setActiveSpec(spec);
      setJsonError(null);
      if (JSON.stringify(spec.state ?? {}) !== JSON.stringify(activeSpec.state ?? {})) {
        setStoreEpoch((n) => n + 1);
      }
    } catch (err) {
      setJsonError(err instanceof Error ? err.message : 'JSON inválido');
    }
  }

  function recordAction(action: string, params: Record<string, unknown> = {}) {
    setActionLog({
      action,
      presetId,
      timestamp: new Date().toISOString(),
      params,
      state: storeRef.current.getSnapshot(),
    });
  }

  const handlers = useMemo(() => ({
    tallar_lente_optico: async (params: Record<string, unknown>) => recordAction('tallar_lente_optico', params),
    comanda_rapida: async (params: Record<string, unknown>) => recordAction('comanda_rapida', params),
    registrar_inspeccion: async (params: Record<string, unknown>) => recordAction('registrar_inspeccion', params),
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [presetId]);

  const activePreset = SURFACE_PRESETS[presetId];
  const surfaceDark = isDarkColor(activeTheme.bg);

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100" data-slot="surface-lab-view">
      <header className="sticky top-0 z-20 border-b border-slate-800 bg-slate-950/95 px-4 py-2.5 backdrop-blur">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-2.5">
          <div className="flex items-center gap-2">
            <div className="flex size-8 items-center justify-center rounded-lg bg-emerald-500/15 text-emerald-400">
              <Sparkles className="size-4" />
            </div>
            <div>
              <h1 className="text-sm font-bold tracking-tight text-white">SHAC A2UI v2 · Surface Studio</h1>
              <p className="text-[11px] text-slate-400">{activePreset.label} — {activePreset.subtitle}</p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Selector de presets">
            {PRESET_ORDER.map((id) => (
              <button
                key={id}
                type="button"
                onClick={() => selectPreset(id)}
                data-preset-id={id}
                className={id === presetId
                  ? 'rounded-md bg-white px-2.5 py-1 text-xs font-semibold text-slate-950'
                  : 'rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1 text-xs font-medium text-slate-300 hover:bg-slate-800'}
              >
                {SURFACE_PRESETS[id].shortLabel}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <div className="inline-flex rounded-md border border-slate-800 bg-slate-900 p-0.5" role="group" aria-label="Simulador de pantalla">
              {([
                { id: 'desktop', label: 'Desktop', Icon: Monitor },
                { id: 'tablet', label: 'Tablet', Icon: Tablet },
                { id: 'mobile', label: 'Mobile', Icon: Smartphone },
              ] as const).map(({ id, label, Icon }) => (
                <button
                  key={id}
                  type="button"
                  aria-label={label}
                  onClick={() => setViewport(id)}
                  className={viewport === id ? 'inline-flex items-center gap-1 rounded bg-slate-700 px-2 py-1 text-[11px] font-semibold text-white' : 'inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] text-slate-400 hover:text-white'}
                >
                  <Icon className="size-3.5" /><span className="hidden sm:inline">{label}</span>
                </button>
              ))}
            </div>

            <button type="button" onClick={handleUndo} disabled={undoStack.length === 0} className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-200 disabled:opacity-40">
              <Undo2 className="size-3.5" /> Deshacer
            </button>
            <button type="button" onClick={() => selectPreset(presetId)} className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-200 hover:bg-slate-800">
              <RotateCcw className="size-3.5" /> Reset
            </button>
            <button type="button" onClick={() => setDevMode((v) => !v)} className={devMode ? 'inline-flex items-center gap-1 rounded-md border border-emerald-500/50 bg-emerald-950/60 px-2.5 py-1.5 text-xs font-semibold text-emerald-300' : 'inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-200'}>
              {devMode ? <Code2 className="size-3.5" /> : <Eye className="size-3.5" />}
              {devMode ? 'Modo Dev' : 'Vista Usuario'}
            </button>
            <button type="button" onClick={() => recordAction(activePreset.primaryAction, { source: 'toolbar_test' })} className="inline-flex items-center gap-1 rounded-md bg-emerald-500 px-2.5 py-1.5 text-xs font-semibold text-slate-950 hover:bg-emerald-400">
              <Play className="size-3.5" /> Probar Acción
            </button>
          </div>
        </div>
      </header>

      {actionLog ? (
        <div className="mx-auto mt-3 max-w-7xl px-4" role="status" data-slot="a2ui-action-toast">
          <div className="rounded-lg border border-emerald-500/40 bg-emerald-950/70 p-3 text-xs text-emerald-100">
            <div className="mb-1 flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 font-semibold text-emerald-300">
                <CheckCircle2 className="size-4" /> Acción capturada: <code>{actionLog.action}</code> ({actionLog.presetId})
              </span>
              <button type="button" onClick={() => setActionLog(null)} aria-label="Cerrar log" className="rounded p-0.5 hover:bg-emerald-900"><X className="size-3.5" /></button>
            </div>
            <pre className="max-h-40 overflow-auto rounded bg-slate-950/80 p-2 font-mono text-[11px] text-emerald-200">{JSON.stringify(actionLog, null, 2)}</pre>
          </div>
        </div>
      ) : null}

      <main className={devMode ? 'mx-auto grid max-w-7xl grid-cols-1 gap-4 p-4 lg:grid-cols-12' : 'mx-auto max-w-6xl p-4'}>
        {devMode ? (
          <div className="lg:col-span-5">
            <StudioInspectorPanel theme={activeTheme} spec={activeSpec} jsonText={jsonText} jsonError={jsonError} onChangeJson={handleJsonChange} onCommit={(t, s) => commitStudioChange(t, s)} />
          </div>
        ) : null}

        <section className={devMode ? 'lg:col-span-7' : 'w-full'} aria-label="Vista previa A2UI">
          <div className={VIEWPORT_WIDTH[viewport]}>
            <div
              data-slot="a2ui-theme-surface"
              data-preset={presetId}
              data-density={activeTheme.density}
              style={themeSpecToCssVars(activeTheme)}
              className={`${surfaceDark ? 'dark ' : ''}rounded-xl border p-4 shadow-lg transition-all sm:p-6`}
            >
              <JSONUIProvider key={`${presetId}-${storeEpoch}`} registry={surfaceLabRegistry} store={store} handlers={handlers}>
                <Renderer spec={activeSpec} registry={surfaceLabRegistry} />
              </JSONUIProvider>
            </div>
          </div>
        </section>
      </main>
    </div>
  );
}
