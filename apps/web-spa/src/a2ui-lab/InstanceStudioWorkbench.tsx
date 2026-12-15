import './surface-lab.css';

import { useEffect, useState, type ReactNode } from 'react';
import type { Spec } from '@json-render/core';
import { Layers, Plus, RotateCcw, Terminal, X } from 'lucide-react';
import type { ActiveMarketProfile } from '../lib/marketProfile';
import { CATALOG_COMPONENT_NAMES } from './catalog-and-presets';
import {
  createBlankRouteSpec, DEFAULT_INSTANCE_ROUTE_SURFACES, recordInstanceAction,
  resetInstanceStudio, setInstanceTheme, setInstanceVocabulary,
  upsertRouteSurface, useInstanceStudio, type EditableVocabKey,
} from './instance-studio-store';
import { applyStudioPrompt, THEME_SWATCHES } from './studio-ops';
import { StudioInspectorPanel } from './StudioInspectorPanel';
import { StudioLeftRail } from './StudioLeftRail';
import type { ThemeSpec } from './theme-engine';

type DevDrawerTab = 'state' | 'prompt' | 'json' | 'console';

const SHAC_DEFAULT_THEME: ThemeSpec = {
  bg: '#f6f7f9', surface: '#ffffff', surfaceElevated: '#f1f5f9', border: '#e2e8f0',
  text: '#0f172a', textMuted: '#475569', accent: '#2563eb', accentFg: '#ffffff',
  radius: '0.5rem', density: 'compact',
  fontDisplay: '"Plus Jakarta Sans", system-ui, sans-serif', fontMono: '"JetBrains Mono", monospace',
};

const EMPTY_SPEC: Spec = { root: 'none', elements: {} };
const VOCAB_FIELDS: Array<{ key: EditableVocabKey; label: string }> = [
  { key: 'partySingular', label: 'Entidad (sing.)' },
  { key: 'partyPlural', label: 'Entidad (pl.)' },
  { key: 'orderSingular', label: 'Orden / Venta' },
  { key: 'branchSingular', label: 'Sucursal' },
];
const QUICK_PROMPTS = ['Modo oscuro táctil color ámbar', 'Tema claro compacto azul', 'Agrega KPI Ventas Hoy', 'Agrega esquema CAD vehículo'];

export interface InstanceStudioWorkbenchProps {
  pathname: string;
  activeProfile: ActiveMarketProfile;
  activeBranchName: string;
  onClose: () => void;
  children: ReactNode;
}

/** Live Developer Mode workbench wrapping the real authenticated SHAC CRM shell. */
export function InstanceStudioWorkbench({ pathname, activeProfile, activeBranchName, onClose, children }: InstanceStudioWorkbenchProps) {
  const studio = useInstanceStudio();
  const routeEntry = studio.routeSurfaces[pathname];
  const activeSpec = routeEntry?.enabled ? routeEntry.spec : null;
  const effectiveTheme = studio.theme ?? SHAC_DEFAULT_THEME;
  const [selectedKey, setSelectedKey] = useState<string>(activeSpec?.root ?? 'none');
  const [drawerOpen, setDrawerOpen] = useState(true);
  const [drawerTab, setDrawerTab] = useState<DevDrawerTab>('state');
  const [promptInput, setPromptInput] = useState('');
  const [promptSummary, setPromptSummary] = useState<string | null>(null);
  const [jsonText, setJsonText] = useState('');
  const [jsonError, setJsonError] = useState<string | null>(null);

  useEffect(() => {
    setSelectedKey(activeSpec?.root ?? 'none');
    setJsonText(JSON.stringify({ theme: effectiveTheme, spec: activeSpec }, null, 2));
    setJsonError(null);
  }, [pathname, activeSpec, effectiveTheme]);

  function enableRouteLayer() {
    const starter = routeEntry?.spec ?? DEFAULT_INSTANCE_ROUTE_SURFACES[pathname] ?? createBlankRouteSpec(pathname);
    upsertRouteSurface(pathname, { enabled: true, spec: starter });
    setSelectedKey(starter.root);
  }

  function disableRouteLayer() {
    if (!routeEntry) return;
    upsertRouteSurface(pathname, { ...routeEntry, enabled: false });
  }

  function runPrompt(raw: string) {
    const baseSpec = activeSpec ?? DEFAULT_INSTANCE_ROUTE_SURFACES[pathname] ?? createBlankRouteSpec(pathname);
    const res = applyStudioPrompt(baseSpec, effectiveTheme, raw);
    setInstanceTheme(res.theme);
    if (res.insertedKey || activeSpec) {
      upsertRouteSurface(pathname, { enabled: true, spec: res.spec });
      if (res.insertedKey) setSelectedKey(res.insertedKey);
    }
    setPromptSummary(res.summary);
  }

  function handleJsonEdit(raw: string) {
    setJsonText(raw);
    try {
      const parsed = JSON.parse(raw) as { theme?: ThemeSpec; spec?: Spec | null };
      if (parsed.theme?.bg && parsed.theme?.accent) setInstanceTheme(parsed.theme);
      if (parsed.spec && parsed.spec.root && parsed.spec.elements?.[parsed.spec.root]) {
        for (const [k, el] of Object.entries(parsed.spec.elements)) {
          if (!el || !CATALOG_COMPONENT_NAMES.has(el.type)) throw new Error(`Tipo no permitido en "${k}": ${String(el?.type)}`);
        }
        upsertRouteSurface(pathname, { enabled: true, spec: parsed.spec });
      }
      setJsonError(null);
    } catch (err) {
      setJsonError(err instanceof Error ? err.message : 'JSON inválido');
    }
  }

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-[#09090B] text-zinc-100" data-slot="instance-studio-workbench">
      <header className="flex h-10 shrink-0 items-center justify-between gap-2 border-b border-zinc-800/90 bg-[#0E0E11] px-3 text-xs">
        <div className="flex items-center gap-2">
          <span className="rounded border border-zinc-700 bg-zinc-900 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-zinc-200">MODO EDITOR</span>
          <span className="font-mono text-[11px] text-zinc-400">{pathname}</span>
          <span className="hidden rounded bg-zinc-900 px-1.5 py-0.5 font-mono text-[10px] text-zinc-500 sm:inline">{activeProfile.editionPreset}</span>
        </div>

        <div className="hidden items-center gap-1.5 md:flex">
          <button type="button" onClick={() => setInstanceTheme(null)} className={!studio.theme ? 'rounded border border-zinc-500 bg-zinc-800 px-2 py-0.5 text-[11px] text-white' : 'rounded border border-zinc-800 px-2 py-0.5 text-[11px] text-zinc-400 hover:text-white'}>
            SHAC Base
          </button>
          {THEME_SWATCHES.map((sw) => (
            <button key={sw.id} type="button" title={sw.label} onClick={() => setInstanceTheme(sw.theme)} className="flex size-5 items-center justify-center rounded-full border border-zinc-700 hover:border-zinc-200" style={{ backgroundColor: sw.theme.bg }}>
              <span className="size-2 rounded-full" style={{ backgroundColor: sw.theme.accent }} />
            </button>
          ))}
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => (activeSpec ? disableRouteLayer() : enableRouteLayer())}
            className={activeSpec ? 'inline-flex h-7 items-center gap-1 rounded border border-emerald-700/70 bg-emerald-950/60 px-2 text-[11px] font-medium text-emerald-300' : 'inline-flex h-7 items-center gap-1 rounded border border-zinc-700 bg-zinc-900 px-2 text-[11px] text-zinc-200 hover:bg-zinc-800'}
          >
            <Layers className="size-3" /> {activeSpec ? 'Capa A2UI: ON' : '+ Capa A2UI'}
          </button>
          <button type="button" onClick={() => setDrawerOpen((v) => !v)} className="inline-flex h-7 items-center gap-1 rounded border border-zinc-800 bg-zinc-900 px-2 text-[11px] text-zinc-300 hover:bg-zinc-800">
            <Terminal className="size-3" /> Consola
          </button>
          <button type="button" onClick={() => { resetInstanceStudio(); setPromptSummary(null); }} className="inline-flex h-7 items-center gap-1 rounded border border-zinc-800 bg-zinc-900 px-2 text-[11px] text-zinc-300 hover:bg-zinc-800">
            <RotateCcw className="size-3" /> Reset
          </button>
          <button type="button" onClick={onClose} className="inline-flex h-7 items-center gap-1 rounded bg-zinc-100 px-2.5 text-[11px] font-semibold text-zinc-950 hover:bg-white">
            <X className="size-3" /> Salir
          </button>
        </div>
      </header>

      <div className="flex min-h-0 flex-1 overflow-hidden">
        {activeSpec ? (
          <StudioLeftRail spec={activeSpec} selectedKey={selectedKey} onSelect={setSelectedKey} onCommitSpec={(s) => upsertRouteSurface(pathname, { enabled: true, spec: s })} />
        ) : (
          <aside className="flex w-56 shrink-0 flex-col justify-between border-r border-zinc-800/80 bg-[#111113] p-3 text-xs text-zinc-400">
            <div>
              <p className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-zinc-300">Ruta {pathname}</p>
              <p className="text-[11px] leading-relaxed text-zinc-500">
                El tema y vocabulario ya aplican en vivo sobre toda la pantalla. Activa una capa A2UI si deseas insertar KPIs, matrices o esquemas CAD arriba de esta vista.
              </p>
              <button type="button" onClick={enableRouteLayer} className="mt-3 inline-flex w-full items-center justify-center gap-1 rounded bg-zinc-100 px-2.5 py-1.5 text-[11px] font-semibold text-zinc-950 hover:bg-white">
                <Plus className="size-3.5" /> Activar Capa A2UI aquí
              </button>
            </div>
            <p className="font-mono text-[10px] text-zinc-600">Persistencia local · 0 escrituras D1</p>
          </aside>
        )}

        <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
          <div className="min-h-0 flex-1 overflow-hidden">{children}</div>

          {drawerOpen ? (
            <section className="flex h-48 shrink-0 flex-col border-t border-zinc-800/90 bg-[#0E0E11]" data-slot="instance-devtools-drawer">
              <div className="flex h-8 items-center justify-between border-b border-zinc-800/80 px-3 text-[11px]">
                <div className="flex items-center gap-3">
                  {([
                    { id: 'state', label: 'Estado CRM' },
                    { id: 'prompt', label: 'Prompt IA' },
                    { id: 'json', label: 'JSON' },
                    { id: 'console', label: studio.lastAction ? `Consola (${studio.lastAction.action})` : 'Consola' },
                  ] as const).map(({ id, label }) => (
                    <button key={id} type="button" onClick={() => setDrawerTab(id)} className={drawerTab === id ? 'font-semibold text-white' : 'text-zinc-500 hover:text-zinc-300'}>
                      {label}
                    </button>
                  ))}
                </div>
                <button type="button" onClick={() => setDrawerOpen(false)} aria-label="Cerrar consola" className="text-zinc-500 hover:text-white"><X className="size-3.5" /></button>
              </div>
              <div className="shac-ide-scroll flex-1 overflow-auto p-2.5 text-xs">
                {drawerTab === 'state' ? (
                  <pre className="font-mono text-[11px] text-zinc-300">{JSON.stringify({ pathname, tenantId: activeProfile.tenantId, preset: activeProfile.editionPreset, branch: activeBranchName, activeModules: activeProfile.activeModules, vocabOverrides: studio.vocabulary, activeA2uiRoutes: Object.entries(studio.routeSurfaces).filter(([, v]) => v.enabled).map(([k]) => k) }, null, 2)}</pre>
                ) : null}
                {drawerTab === 'prompt' ? (
                  <div className="flex flex-col gap-2">
                    <div className="flex gap-2">
                      <input type="text" value={promptInput} onChange={(e) => setPromptInput(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') runPrompt(promptInput); }} placeholder="Ej: Modo oscuro táctil color ámbar..." className="flex-1 rounded border border-zinc-800 bg-zinc-950 px-2.5 py-1 text-zinc-100 outline-none" />
                      <button type="button" onClick={() => runPrompt(promptInput)} className="rounded bg-zinc-100 px-3 py-1 font-semibold text-zinc-950">Aplicar</button>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {QUICK_PROMPTS.map((q) => <button key={q} type="button" onClick={() => { setPromptInput(q); runPrompt(q); }} className="rounded border border-zinc-800 bg-zinc-950 px-2 py-0.5 text-[11px] text-zinc-400 hover:text-white">{q}</button>)}
                    </div>
                    {promptSummary ? <p className="text-[11px] text-zinc-300">{promptSummary}</p> : null}
                  </div>
                ) : null}
                {drawerTab === 'json' ? (
                  <div className="flex h-full flex-col gap-1">
                    {jsonError ? <div className="rounded border border-red-800 bg-red-950/60 px-2 py-0.5 text-[11px] text-red-300">{jsonError}</div> : null}
                    <textarea spellCheck={false} value={jsonText} onChange={(e) => handleJsonEdit(e.target.value)} className="flex-1 resize-none rounded border border-zinc-800 bg-zinc-950 p-2 font-mono text-[11px] text-zinc-200 outline-none" />
                  </div>
                ) : null}
                {drawerTab === 'console' ? (
                  <div className="flex flex-col gap-2">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] text-zinc-500">Última acción capturada en la instancia:</span>
                      {studio.lastAction ? <button type="button" onClick={() => recordInstanceAction(null)} className="text-[11px] text-zinc-400 hover:text-white">Limpiar</button> : null}
                    </div>
                    <pre className="font-mono text-[11px] text-zinc-300">{studio.lastAction ? JSON.stringify(studio.lastAction, null, 2) : '// Activa una Capa A2UI y presiona un botón para inspeccionar su payload aquí.'}</pre>
                  </div>
                ) : null}
              </div>
            </section>
          ) : null}
        </div>

        <div className="flex h-full w-68 shrink-0 flex-col bg-[#111113]">
          <div className="min-h-0 flex-1 overflow-hidden">
            <StudioInspectorPanel theme={effectiveTheme} spec={activeSpec ?? EMPTY_SPEC} selectedKey={selectedKey} onCommit={(t, s) => { setInstanceTheme(t); if (activeSpec) upsertRouteSurface(pathname, { enabled: true, spec: s }); }} />
          </div>
          <div className="border-t border-l border-zinc-800/80 p-2.5 text-[11px]">
            <p className="mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-zinc-500">Vocabulario en vivo</p>
            <div className="grid grid-cols-2 gap-1.5">
              {VOCAB_FIELDS.map(({ key, label }) => (
                <input
                  key={key}
                  type="text"
                  aria-label={label}
                  placeholder={activeProfile.vocabulary[key]}
                  value={studio.vocabulary[key] ?? ''}
                  onChange={(e) => setInstanceVocabulary({ [key]: e.target.value })}
                  className="rounded border border-zinc-800 bg-zinc-950 px-2 py-1 text-[11px] text-zinc-200 placeholder:text-zinc-600 outline-none focus:border-zinc-500"
                />
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
