import './surface-lab.css';

import { useMemo, useRef, useState } from 'react';
import { createStateStore, JSONUIProvider, Renderer, type Spec } from '@json-render/react';
import { CheckCircle2, Code2, Eye, Play, Sparkles, X } from 'lucide-react';
import {
  CATALOG_COMPONENT_NAMES, SURFACE_PRESETS, surfaceLabRegistry,
  type SurfacePresetId,
} from './catalog-and-presets';
import { isDarkColor, themeSpecToCssVars, type ThemeSpec } from './theme-engine';

interface ActionLogEntry {
  action: string;
  presetId: SurfacePresetId;
  timestamp: string;
  params: Record<string, unknown>;
  state: Record<string, unknown>;
}

const PRESET_ORDER: SurfacePresetId[] = ['optical-lab', 'restaurant-gastro', 'auto-care-lube'];

function validatePayload(raw: string): { theme: ThemeSpec; spec: Spec } {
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

/** Interactive A2UI v2 Playground rendering 3 radically distinct vertical presets via @json-render/react. */
export function SurfaceLabView({ initialPresetId = 'optical-lab' }: SurfaceLabViewProps) {
  const [presetId, setPresetId] = useState<SurfacePresetId>(initialPresetId);
  const initialPreset = SURFACE_PRESETS[initialPresetId];
  const [splitMode, setSplitMode] = useState(true);
  const [activeTheme, setActiveTheme] = useState<ThemeSpec>(initialPreset.theme);
  const [activeSpec, setActiveSpec] = useState<Spec>(initialPreset.spec);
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

  function selectPreset(nextId: SurfacePresetId) {
    const next = SURFACE_PRESETS[nextId];
    setPresetId(nextId);
    setActiveTheme(next.theme);
    setActiveSpec(next.spec);
    setJsonText(JSON.stringify({ theme: next.theme, spec: next.spec }, null, 2));
    setJsonError(null);
    setActionLog(null);
    setStoreEpoch((n) => n + 1);
  }

  function handleJsonChange(nextRaw: string) {
    setJsonText(nextRaw);
    try {
      const { theme, spec } = validatePayload(nextRaw);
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
      <header className="sticky top-0 z-20 border-b border-slate-800 bg-slate-950/95 px-4 py-3 backdrop-blur">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="flex size-8 items-center justify-center rounded-lg bg-emerald-500/15 text-emerald-400">
              <Sparkles className="size-4" />
            </div>
            <div>
              <h1 className="text-sm font-bold tracking-tight text-white">SHAC A2UI v2 · Surface Lab</h1>
              <p className="text-xs text-slate-400">{activePreset.label} — {activePreset.subtitle}</p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Selector de presets">
            {PRESET_ORDER.map((id) => {
              const p = SURFACE_PRESETS[id];
              const selected = id === presetId;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => selectPreset(id)}
                  data-preset-id={id}
                  className={selected
                    ? 'rounded-md bg-white px-3 py-1.5 text-xs font-semibold text-slate-950 shadow-xs'
                    : 'rounded-md border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-300 hover:bg-slate-800'}
                >
                  {p.shortLabel}
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setSplitMode((v) => !v)}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800"
            >
              {splitMode ? <Eye className="size-3.5" /> : <Code2 className="size-3.5" />}
              {splitMode ? 'Live Preview' : 'Split JSON + Preview'}
            </button>
            <button
              type="button"
              onClick={() => recordAction(activePreset.primaryAction, { source: 'toolbar_test' })}
              className="inline-flex items-center gap-1.5 rounded-md bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-emerald-400"
            >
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
              <button type="button" onClick={() => setActionLog(null)} aria-label="Cerrar log" className="rounded p-0.5 hover:bg-emerald-900">
                <X className="size-3.5" />
              </button>
            </div>
            <pre className="max-h-40 overflow-auto rounded bg-slate-950/80 p-2 font-mono text-[11px] text-emerald-200">
              {JSON.stringify(actionLog, null, 2)}
            </pre>
          </div>
        </div>
      ) : null}

      <main className={splitMode ? 'mx-auto grid max-w-7xl grid-cols-1 gap-4 p-4 lg:grid-cols-12' : 'mx-auto max-w-6xl p-4'}>
        {splitMode ? (
          <section className="flex flex-col gap-2 lg:col-span-5" aria-label="Editor JSON en vivo">
            <div className="flex items-center justify-between text-xs text-slate-400">
              <span className="font-semibold text-slate-200">Spec + ThemeSpec JSON</span>
              <span>{jsonError ? 'Error de sintaxis/esquema' : 'Válido en tiempo real'}</span>
            </div>
            {jsonError ? (
              <div className="rounded-md border border-red-500/50 bg-red-950/70 px-3 py-2 text-xs text-red-200" role="alert">
                {jsonError}
              </div>
            ) : null}
            <textarea
              aria-label="Editor JSON A2UI"
              spellCheck={false}
              value={jsonText}
              onChange={(e) => handleJsonChange(e.target.value)}
              className="h-[680px] w-full resize-y rounded-lg border border-slate-800 bg-slate-900 p-3 font-mono text-xs leading-relaxed text-slate-100 outline-none focus:border-emerald-500"
            />
          </section>
        ) : null}

        <section className={splitMode ? 'lg:col-span-7' : 'w-full'} aria-label="Vista previa A2UI">
          <div
            data-slot="a2ui-theme-surface"
            data-preset={presetId}
            data-density={activeTheme.density}
            style={themeSpecToCssVars(activeTheme)}
            className={`${surfaceDark ? 'dark ' : ''}rounded-xl border p-4 shadow-lg transition-colors sm:p-6`}
          >
            <JSONUIProvider key={`${presetId}-${storeEpoch}`} registry={surfaceLabRegistry} store={store} handlers={handlers}>
              <Renderer spec={activeSpec} registry={surfaceLabRegistry} />
            </JSONUIProvider>
          </div>
        </section>
      </main>
    </div>
  );
}
