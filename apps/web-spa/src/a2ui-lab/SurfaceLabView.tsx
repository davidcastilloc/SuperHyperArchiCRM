import './surface-lab.css';

import { useMemo, useRef, useState } from 'react';
import { createStateStore, JSONUIProvider, Renderer, type Spec } from '@json-render/react';
import { Code2, Eye, Monitor, Play, RotateCcw, Smartphone, Tablet, Terminal, Undo2, X } from 'lucide-react';
import { CATALOG_COMPONENT_NAMES, SURFACE_PRESETS, surfaceLabRegistry, type SurfacePresetId } from './catalog-and-presets';
import { applyStudioPrompt } from './studio-ops';
import { StudioInspectorPanel } from './StudioInspectorPanel';
import { StudioLeftRail } from './StudioLeftRail';
import { isDarkColor, themeSpecToCssVars, type ThemeSpec } from './theme-engine';
import { isVerticalQaSearch, VerticalQaPreview } from './vertical-qa-preview';

interface ActionLogEntry { action: string; presetId: SurfacePresetId; timestamp: string; params: Record<string, unknown>; state: Record<string, unknown> }
interface Snapshot { theme: ThemeSpec; spec: Spec }
type ViewportMode = 'desktop' | 'tablet' | 'mobile';
type DrawerTab = 'json' | 'prompt' | 'console';

const PRESET_ORDER: SurfacePresetId[] = ['optical-lab', 'restaurant-gastro', 'auto-care-lube'];
const VIEWPORT_WIDTH: Record<ViewportMode, string> = { desktop: 'w-full max-w-5xl mx-auto', tablet: 'mx-auto w-full max-w-[768px]', mobile: 'mx-auto w-full max-w-[390px]' };
const VIEWPORT_PX: Record<ViewportMode, string> = { desktop: '100%', tablet: '768px', mobile: '390px' };
const QUICK_PROMPTS = ['Modo oscuro táctil color ámbar', 'Agrega KPI Ventas Hoy', 'Agrega mapa vehículo SVG', 'Modo claro compacto color morado'];

function validatePayload(raw: string): Snapshot {
  const parsed = JSON.parse(raw) as { theme?: Partial<ThemeSpec>; spec?: Partial<Spec> };
  if (!parsed || typeof parsed !== 'object') throw new Error('El documento JSON debe ser un objeto.');
  const t = parsed.theme;
  if (!t || typeof t.bg !== 'string' || typeof t.surface !== 'string' || typeof t.accent !== 'string' || typeof t.text !== 'string') {
    throw new Error('theme debe definir bg, surface, accent y text.');
  }
  const sp = parsed.spec;
  if (!sp || typeof sp.root !== 'string' || !sp.elements || typeof sp.elements !== 'object') throw new Error('spec debe definir root y elements.');
  if (!(sp.root in sp.elements)) throw new Error(`spec.root ("${sp.root}") no existe.`);
  for (const [k, el] of Object.entries(sp.elements)) {
    if (!el || typeof el.type !== 'string' || !CATALOG_COMPONENT_NAMES.has(el.type)) throw new Error(`Elemento "${k}" inválido: ${String(el?.type)}`);
  }
  return { theme: t as ThemeSpec, spec: sp as Spec };
}

export interface SurfaceLabViewProps { initialPresetId?: SurfacePresetId; searchOverride?: string }

/** Linear/Figma-grade IDE workbench for A2UI v2 live surfaces at /surface-lab. */
export function SurfaceLabView({ initialPresetId = 'optical-lab', searchOverride }: SurfaceLabViewProps) {
  const rawSearch = searchOverride ?? (typeof window !== 'undefined' ? window.location.search : '');
  if (isVerticalQaSearch(rawSearch)) return <VerticalQaPreview search={rawSearch} />;
  return <SurfaceLabIdeView initialPresetId={initialPresetId} />;
}

function SurfaceLabIdeView({ initialPresetId = 'optical-lab' }: { initialPresetId?: SurfacePresetId }) {
  const initial = SURFACE_PRESETS[initialPresetId];
  const [presetId, setPresetId] = useState<SurfacePresetId>(initialPresetId);
  const [devMode, setDevMode] = useState(true);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerTab, setDrawerTab] = useState<DrawerTab>('prompt');
  const [viewport, setViewport] = useState<ViewportMode>('desktop');
  const [activeTheme, setActiveTheme] = useState<ThemeSpec>(initial.theme);
  const [activeSpec, setActiveSpec] = useState<Spec>(initial.spec);
  const [selectedKey, setSelectedKey] = useState<string>(initial.spec.root);
  const [undoStack, setUndoStack] = useState<Snapshot[]>([]);
  const [jsonText, setJsonText] = useState(() => JSON.stringify({ theme: initial.theme, spec: initial.spec }, null, 2));
  const [jsonError, setJsonError] = useState<string | null>(null);
  const [promptInput, setPromptInput] = useState('');
  const [promptSummary, setPromptSummary] = useState<string | null>(null);
  const [storeEpoch, setStoreEpoch] = useState(0);
  const [actionLog, setActionLog] = useState<ActionLogEntry | null>(null);

  const storeRef = useRef(createStateStore(initial.spec.state ?? {}));
  const store = useMemo(() => {
    storeRef.current = createStateStore(activeSpec.state ?? {});
    return storeRef.current;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [storeEpoch]);

  function commitStudioChange(nextTheme: ThemeSpec, nextSpec: Spec, recordUndo = true) {
    if (recordUndo) setUndoStack((p) => [...p.slice(-24), { theme: activeTheme, spec: activeSpec }]);
    setActiveTheme(nextTheme);
    setActiveSpec(nextSpec);
    setJsonText(JSON.stringify({ theme: nextTheme, spec: nextSpec }, null, 2));
    setJsonError(null);
    if (JSON.stringify(nextSpec.state ?? {}) !== JSON.stringify(activeSpec.state ?? {})) setStoreEpoch((n) => n + 1);
  }

  function selectPreset(nextId: SurfacePresetId) {
    const next = SURFACE_PRESETS[nextId];
    setPresetId(nextId);
    setSelectedKey(next.spec.root);
    setUndoStack([]);
    setActionLog(null);
    setPromptSummary(null);
    commitStudioChange(next.theme, next.spec, false);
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
      commitStudioChange(theme, spec, true);
    } catch (err) {
      setJsonError(err instanceof Error ? err.message : 'JSON inválido');
    }
  }

  function runPrompt(raw: string) {
    const res = applyStudioPrompt(activeSpec, activeTheme, raw);
    setPromptSummary(res.summary);
    if (res.insertedKey) setSelectedKey(res.insertedKey);
    commitStudioChange(res.theme, res.spec);
  }

  function recordAction(action: string, params: Record<string, unknown> = {}) {
    setActionLog({ action, presetId, timestamp: new Date().toISOString(), params, state: storeRef.current.getSnapshot() });
    setDrawerOpen(true);
    setDrawerTab('console');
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
    <div className="flex h-screen flex-col overflow-hidden bg-[#09090B] text-zinc-100" data-slot="surface-lab-view">
      <header className="flex h-11 shrink-0 items-center justify-between gap-3 border-b border-zinc-800/80 bg-[#0E0E11] px-3">
        <div className="flex items-center gap-2.5">
          <div className="flex items-center gap-1.5 text-xs">
            <span className="rounded border border-zinc-700 bg-zinc-900 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-zinc-300">SHAC</span>
            <span className="text-zinc-600">/</span>
            <span className="font-semibold tracking-tight text-zinc-100">Surface Studio</span>
          </div>
          <div className="ml-2 flex items-center rounded-md border border-zinc-800 bg-zinc-950 p-0.5" role="group" aria-label="Selector de presets">
            {PRESET_ORDER.map((id) => (
              <button
                key={id}
                type="button"
                data-preset-id={id}
                onClick={() => selectPreset(id)}
                className={id === presetId ? 'rounded bg-zinc-800 px-2.5 py-1 text-[11px] font-medium text-white' : 'rounded px-2.5 py-1 text-[11px] text-zinc-500 hover:text-zinc-300'}
              >
                {SURFACE_PRESETS[id].shortLabel}
              </button>
            ))}
          </div>
        </div>

        <div className="hidden items-center gap-1 rounded-md border border-zinc-800 bg-zinc-950 p-0.5 md:flex" role="group" aria-label="Simulador de pantalla">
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
              className={viewport === id ? 'inline-flex items-center gap-1 rounded bg-zinc-800 px-2 py-0.5 text-[11px] font-medium text-white' : 'inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] text-zinc-500 hover:text-zinc-300'}
            >
              <Icon className="size-3" /><span>{label}</span>
            </button>
          ))}
          <span className="px-1.5 font-mono text-[10px] text-zinc-500">{VIEWPORT_PX[viewport]}</span>
        </div>

        <div className="flex items-center gap-1.5">
          <button type="button" onClick={handleUndo} disabled={undoStack.length === 0} title="Deshacer" className="inline-flex h-7 items-center gap-1 rounded border border-zinc-800 bg-zinc-900 px-2 text-[11px] text-zinc-300 hover:bg-zinc-800 disabled:opacity-35">
            <Undo2 className="size-3" /> Deshacer
          </button>
          <button type="button" onClick={() => selectPreset(presetId)} title="Restaurar preset" className="inline-flex h-7 items-center gap-1 rounded border border-zinc-800 bg-zinc-900 px-2 text-[11px] text-zinc-300 hover:bg-zinc-800">
            <RotateCcw className="size-3" /> Reset
          </button>
          <button type="button" onClick={() => setDrawerOpen((v) => !v)} className={drawerOpen ? 'inline-flex h-7 items-center gap-1 rounded border border-zinc-600 bg-zinc-800 px-2 text-[11px] font-medium text-white' : 'inline-flex h-7 items-center gap-1 rounded border border-zinc-800 bg-zinc-900 px-2 text-[11px] text-zinc-300 hover:bg-zinc-800'}>
            <Terminal className="size-3" /> DevTools
          </button>
          <button type="button" onClick={() => setDevMode((v) => !v)} className={devMode ? 'inline-flex h-7 items-center gap-1 rounded border border-zinc-600 bg-zinc-800 px-2 text-[11px] font-medium text-white' : 'inline-flex h-7 items-center gap-1 rounded border border-zinc-800 bg-zinc-900 px-2 text-[11px] text-zinc-300 hover:bg-zinc-800'}>
            {devMode ? <Code2 className="size-3" /> : <Eye className="size-3" />}
            {devMode ? 'Modo Dev' : 'Vista Usuario'}
          </button>
          <button type="button" onClick={() => recordAction(activePreset.primaryAction, { source: 'toolbar_run' })} className="inline-flex h-7 items-center gap-1 rounded bg-zinc-100 px-2.5 text-[11px] font-semibold text-zinc-950 hover:bg-white">
            <Play className="size-3" /> Ejecutar
          </button>
        </div>
      </header>

      <div className="flex min-h-0 flex-1 overflow-hidden">
        {devMode ? <StudioLeftRail spec={activeSpec} selectedKey={selectedKey} onSelect={setSelectedKey} onCommitSpec={(s) => commitStudioChange(activeTheme, s)} /> : null}

        <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
          <main className="shac-studio-canvas shac-ide-scroll flex-1 overflow-auto p-6" aria-label="Lienzo de superficie A2UI">
            <div className={VIEWPORT_WIDTH[viewport]}>
              <div className="mb-2 flex items-center justify-between px-0.5 font-mono text-[10px] text-zinc-500">
                <span>{presetId} · {activeTheme.density} · {activeTheme.accent}</span>
                <span>{activePreset.subtitle}</span>
              </div>
              <div
                data-slot="a2ui-theme-surface"
                data-preset={presetId}
                data-density={activeTheme.density}
                style={themeSpecToCssVars(activeTheme)}
                className={`${surfaceDark ? 'dark ' : ''}rounded-xl border p-5 shadow-2xl transition-colors sm:p-6`}
              >
                <JSONUIProvider key={`${presetId}-${storeEpoch}`} registry={surfaceLabRegistry} store={store} handlers={handlers}>
                  <Renderer spec={activeSpec} registry={surfaceLabRegistry} />
                </JSONUIProvider>
              </div>
            </div>
          </main>

          {devMode && drawerOpen ? (
            <section className="flex h-56 shrink-0 flex-col border-t border-zinc-800/80 bg-[#0E0E11]" data-slot="studio-devtools-drawer">
              <div className="flex h-8 items-center justify-between border-b border-zinc-800/80 px-3">
                <div className="flex items-center gap-3 text-[11px]">
                  {([
                    { id: 'prompt', label: 'Prompt IA' },
                    { id: 'json', label: 'JSON' },
                    { id: 'console', label: actionLog ? `Consola (${actionLog.action})` : 'Consola' },
                  ] as const).map(({ id, label }) => (
                    <button key={id} type="button" onClick={() => setDrawerTab(id)} className={drawerTab === id ? 'font-semibold text-white' : 'text-zinc-500 hover:text-zinc-300'}>
                      {label}
                    </button>
                  ))}
                </div>
                <button type="button" onClick={() => setDrawerOpen(false)} aria-label="Cerrar DevTools" className="text-zinc-500 hover:text-white"><X className="size-3.5" /></button>
              </div>
              <div className="shac-ide-scroll flex-1 overflow-auto p-3 text-xs">
                {drawerTab === 'prompt' ? (
                  <div className="flex flex-col gap-2">
                    <div className="flex gap-2">
                      <input type="text" aria-label="Prompt rápido de Studio" placeholder="Ej: Modo oscuro táctil color ámbar..." value={promptInput} onChange={(e) => setPromptInput(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') runPrompt(promptInput); }} className="flex-1 rounded border border-zinc-800 bg-zinc-950 px-2.5 py-1.5 text-zinc-100 outline-none focus:border-zinc-500" />
                      <button type="button" onClick={() => runPrompt(promptInput)} className="rounded bg-zinc-100 px-3 py-1.5 font-semibold text-zinc-950 hover:bg-white">Aplicar Patch</button>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {QUICK_PROMPTS.map((qp) => <button key={qp} type="button" onClick={() => { setPromptInput(qp); runPrompt(qp); }} className="rounded border border-zinc-800 bg-zinc-950 px-2 py-0.5 text-[11px] text-zinc-400 hover:text-white">{qp}</button>)}
                    </div>
                    {promptSummary ? <p className="text-[11px] text-zinc-300">{promptSummary}</p> : null}
                  </div>
                ) : null}
                {drawerTab === 'json' ? (
                  <div className="flex h-full flex-col gap-1.5">
                    {jsonError ? <div className="rounded border border-red-800 bg-red-950/60 px-2 py-1 text-[11px] text-red-300" role="alert">{jsonError}</div> : null}
                    <textarea aria-label="Editor JSON A2UI" spellCheck={false} value={jsonText} onChange={(e) => handleJsonChange(e.target.value)} className="flex-1 resize-none rounded border border-zinc-800 bg-zinc-950 p-2 font-mono text-[11px] text-zinc-200 outline-none" />
                  </div>
                ) : null}
                {drawerTab === 'console' ? (
                  <pre className="font-mono text-[11px] text-zinc-300">{actionLog ? JSON.stringify(actionLog, null, 2) : '// Sin acciones ejecutadas aún. Pulsa Ejecutar o un botón dentro del lienzo.'}</pre>
                ) : null}
              </div>
            </section>
          ) : null}
        </div>

        {devMode ? <StudioInspectorPanel theme={activeTheme} spec={activeSpec} selectedKey={selectedKey} onCommit={(t, s) => commitStudioChange(t, s)} /> : null}
      </div>
    </div>
  );
}
