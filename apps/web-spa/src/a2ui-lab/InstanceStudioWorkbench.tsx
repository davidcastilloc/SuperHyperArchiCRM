import './surface-lab.css';

import { useEffect, useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { Spec } from '@json-render/core';
import type { StudioBlueprintRevision } from '@shac/kernel';
import { Eye, Plus, RotateCcw, Terminal, Upload, X } from 'lucide-react';
import type { ActiveMarketProfile } from '../lib/marketProfile';
import type { createRpcClient } from '../lib/rpc';
import { CATALOG_COMPONENT_NAMES } from './catalog-and-presets';
import {
  clearInstanceActionLog, getInstanceStudioSnapshot, clearNavOverrides, hydrateTenantBlueprint, markBlueprintPublished, resetInstanceStudio,
  setActivePovOverride, setClassicRouteMode, setInstanceTheme, setInstanceVocabulary,
  setLiveMutationsEnabled, setNavItemOverride, upsertRouteSurface, useInstanceStudio,
  type EditableVocabKey, type VerticalPovId,
} from './instance-studio-store';
import { countLiveDatasetRecords } from './live-data-engine';
import { applyStudioPrompt } from './studio-ops';
import { extractBlueprintPayload, publishTenantStudioBlueprint, resolveStudioRollbackAction, rollbackTenantStudioBlueprint } from './studio-remote-sync';
import { StudioHistoryDrawer } from './StudioHistoryDrawer';
import { StudioInspectorPanel } from './StudioInspectorPanel';
import { StudioLeftRail, type EditableNavItem } from './StudioLeftRail';
import type { ThemeSpec } from './theme-engine';
import { buildVerticalScreenSpec, createEditableBlankSpec } from './vertical-pov-blueprints';
import { resolveVerticalPovId, VERTICAL_POV_META, VERTICAL_POV_ORDER } from './vertical-pov-themes';

type DevDrawerTab = 'prompt' | 'json' | 'data' | 'console' | 'publish';

const EMPTY_SPEC: Spec = { root: 'none', elements: {} };
const VOCAB_FIELDS: Array<{ key: EditableVocabKey; label: string }> = [
  { key: 'partySingular', label: 'Entidad (sing.)' },
  { key: 'partyPlural', label: 'Entidad (pl.)' },
  { key: 'orderSingular', label: 'Orden / Venta' },
  { key: 'branchSingular', label: 'Sucursal' },
];
const QUICK_PROMPTS = [
  'POV Retail táctil',
  'POV Clínica teal',
  'POV Garita industrial',
  'Agrega tabla de productos',
  'Agrega KPI ventas reales',
  'Agrega formulario cliente',
];

export interface InstanceStudioWorkbenchProps {
  pathname: string;
  povId: VerticalPovId;
  baseEditionPreset?: string;
  activeProfile: ActiveMarketProfile;
  activeBranchName: string;
  navItems: EditableNavItem[];
  effectiveTheme: ThemeSpec;
  selectedKey: string;
  onSelectKey: (key: string) => void;
  rpc?: ReturnType<typeof createRpcClient>;
  canPublish?: boolean;
  history?: StudioBlueprintRevision[];
  onBlueprintChanged?: (nextCurrent: StudioBlueprintRevision | null) => void;
  onClose: () => void;
  children: ReactNode;
}

/** 100% Editable CRM Presentation Studio with 9 vertical POVs, live data binding & direct canvas selection. */
export function InstanceStudioWorkbench({
  pathname, povId, baseEditionPreset, activeProfile, activeBranchName, navItems, effectiveTheme,
  selectedKey, onSelectKey, rpc, canPublish = false, history = [], onBlueprintChanged, onClose, children,
}: InstanceStudioWorkbenchProps) {
  const studio = useInstanceStudio();
  const queryClient = useQueryClient();
  const effectiveSpec = studio.routeSurfaces[pathname] ?? buildVerticalScreenSpec(povId, pathname);
  const isClassic = Boolean(studio.classicRoutes[pathname]) || !effectiveSpec;
  const [drawerOpen, setDrawerOpen] = useState(true);
  const [drawerTab, setDrawerTab] = useState<DevDrawerTab>('prompt');
  const [promptInput, setPromptInput] = useState('');
  const [promptSummary, setPromptSummary] = useState<string | null>(null);
  const [jsonText, setJsonText] = useState('');
  const [jsonError, setJsonError] = useState<string | null>(null);

  useEffect(() => {
    setJsonText(JSON.stringify({
      povId,
      theme: effectiveTheme,
      vocabulary: studio.vocabulary,
      navOverrides: studio.navOverrides,
      spec: effectiveSpec,
    }, null, 2));
    setJsonError(null);
  }, [pathname, povId, effectiveSpec, effectiveTheme, studio.vocabulary, studio.navOverrides]);

  async function handleRemotePublish(note?: string) {
    if (!rpc) throw new Error('RPC no disponible en vista preview');
    const res = await publishTenantStudioBlueprint(rpc, extractBlueprintPayload(getInstanceStudioSnapshot()), note);
    markBlueprintPublished(res.current);
    onBlueprintChanged?.(res.current);
  }
  async function handleRemoteRollback(targetRevisionId: string | null, note?: string) {
    if (resolveStudioRollbackAction(getInstanceStudioSnapshot(), targetRevisionId) === 'local-reset') {
      hydrateTenantBlueprint(null, true);
      setPromptSummary(null);
      return;
    }
    if (!rpc) throw new Error('RPC no disponible en vista preview');
    const res = await rollbackTenantStudioBlueprint(rpc, targetRevisionId, note);
    hydrateTenantBlueprint(res.current, true);
    if (targetRevisionId === null) setPromptSummary(null);
    onBlueprintChanged?.(res.current);
  }
  function convertClassicRoute() {
    const starter = createEditableBlankSpec(pathname, povId);
    upsertRouteSurface(pathname, starter);
    setClassicRouteMode(pathname, false);
    onSelectKey(starter.root);
  }

  function runPrompt(raw: string) {
    const baseSpec = effectiveSpec ?? createEditableBlankSpec(pathname, povId);
    const res = applyStudioPrompt(baseSpec, effectiveTheme, raw);
    if (res.povSwitch) {
      setActivePovOverride(res.povSwitch);
      setPromptSummary(res.summary);
      return;
    }
    setInstanceTheme(res.theme);
    if (res.insertedKey || effectiveSpec) {
      upsertRouteSurface(pathname, res.spec);
      if (res.insertedKey) onSelectKey(res.insertedKey);
    }
    setPromptSummary(res.summary);
  }

  function handleJsonEdit(raw: string) {
    setJsonText(raw);
    try {
      const parsed = JSON.parse(raw) as { povId?: VerticalPovId; theme?: ThemeSpec; spec?: Spec | null };
      if (parsed.povId && parsed.povId in VERTICAL_POV_META && parsed.povId !== povId) {
        setActivePovOverride(parsed.povId);
      }
      if (parsed.theme?.bg && parsed.theme?.accent) setInstanceTheme(parsed.theme);
      if (parsed.spec && parsed.spec.root && parsed.spec.elements?.[parsed.spec.root]) {
        for (const [k, el] of Object.entries(parsed.spec.elements)) {
          if (!el || !CATALOG_COMPONENT_NAMES.has(el.type)) throw new Error(`Tipo inválido "${k}": ${String(el?.type)}`);
        }
        upsertRouteSurface(pathname, parsed.spec);
      }
      setJsonError(null);
    } catch (err) {
      setJsonError(err instanceof Error ? err.message : 'JSON inválido');
    }
  }

  const liveQueries = queryClient.getQueryCache().findAll({ queryKey: ['a2ui-live'] }).map((q) => {
    const source = String(q.queryKey[1] ?? '');
    const data = q.state.data as Record<string, unknown> | undefined;
    return { source, status: q.state.status, records: countLiveDatasetRecords(source, data) };
  });

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-[#09090B] text-zinc-100" data-slot="instance-studio-workbench">
      <header className="flex h-10 shrink-0 items-center justify-between gap-2 border-b border-zinc-800/90 bg-[#0E0E11] px-3 text-xs">
        <div className="flex items-center gap-2">
          <span className="rounded border border-zinc-700 bg-zinc-900 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-zinc-100">STUDIO</span>
          <span className="font-mono text-[11px] text-zinc-400">{pathname}</span>
          <select
            aria-label="POV de Vertical"
            value={povId}
            onChange={(e) => setActivePovOverride(e.target.value as VerticalPovId)}
            className="h-7 rounded border border-zinc-700 bg-zinc-950 px-2 text-[11px] font-medium text-zinc-100 outline-none"
          >
            {VERTICAL_POV_ORDER.map((id) => (
              <option key={id} value={id}>{VERTICAL_POV_META[id].label}</option>
            ))}
          </select>
        </div>

        <div className="flex items-center gap-1.5">
          {effectiveSpec ? (
            <button
              type="button"
              onClick={() => setClassicRouteMode(pathname, !isClassic)}
              className={isClassic ? 'inline-flex h-7 items-center gap-1 rounded border border-zinc-700 bg-zinc-900 px-2 text-[11px] text-zinc-300' : 'inline-flex h-7 items-center gap-1 rounded border border-indigo-500/60 bg-indigo-950/60 px-2 text-[11px] font-medium text-indigo-200'}
            >
              <Eye className="size-3" /> {isClassic ? 'Vista Clásica' : 'A2UI Vivo'}
            </button>
          ) : (
            <button type="button" onClick={convertClassicRoute} className="inline-flex h-7 items-center gap-1 rounded border border-zinc-700 bg-zinc-900 px-2 text-[11px] text-zinc-200 hover:bg-zinc-800">
              <Plus className="size-3" /> Convertir a A2UI
            </button>
          )}
          <button
            type="button"
            onClick={() => setLiveMutationsEnabled(!studio.liveMutationsEnabled)}
            className={studio.liveMutationsEnabled ? 'inline-flex h-7 items-center rounded border border-amber-600/70 bg-amber-950/60 px-2 font-mono text-[10px] text-amber-300' : 'inline-flex h-7 items-center rounded border border-zinc-800 bg-zinc-900 px-2 font-mono text-[10px] text-zinc-400'}
          >
            {studio.liveMutationsEnabled ? 'RPC: LIVE' : 'RPC: DRY-RUN'}
          </button>
          <button type="button" onClick={() => { setDrawerOpen(true); setDrawerTab('publish'); }} className={studio.remoteDirty ? 'inline-flex h-7 items-center gap-1 rounded border border-amber-600/70 bg-amber-950/60 px-2 text-[11px] font-medium text-amber-200' : 'inline-flex h-7 items-center gap-1 rounded border border-zinc-800 bg-zinc-900 px-2 text-[11px] text-zinc-300 hover:bg-zinc-800'}>
            <Upload className="size-3" /> {canPublish ? (studio.remoteDirty ? 'Publicar*' : 'Publicar') : (studio.publishedRevision ? `v${studio.publishedRevision.version}` : 'Sync')}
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
        <StudioLeftRail
          spec={effectiveSpec && !isClassic ? effectiveSpec : EMPTY_SPEC}
          selectedKey={selectedKey}
          onSelect={onSelectKey}
          onCommitSpec={(s) => upsertRouteSurface(pathname, s)}
          navItems={navItems}
          navOverrides={studio.navOverrides}
          onNavOverride={setNavItemOverride}
          onClearNavOverrides={clearNavOverrides}
        />

        <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
          <div className="min-h-0 flex-1 overflow-hidden">{children}</div>

          {drawerOpen ? (
            <section className="flex h-44 shrink-0 flex-col border-t border-zinc-800/90 bg-[#0E0E11]" data-slot="instance-devtools-drawer">
              <div className="flex h-8 items-center justify-between border-b border-zinc-800/80 px-3 text-[11px]">
                <div className="flex items-center gap-3">
                  {([
                    { id: 'prompt', label: 'Agente / Prompt' },
                    { id: 'json', label: 'Blueprint JSON' },
                    { id: 'data', label: `Datos en Vivo (${liveQueries.length})` },
                    { id: 'console', label: `Consola (${studio.actionLog.length})` },
                    { id: 'publish', label: studio.remoteDirty ? 'Publicar & Historial*' : 'Publicar & Historial' },
                  ] as const).map(({ id, label }) => (
                    <button key={id} type="button" onClick={() => setDrawerTab(id)} className={drawerTab === id ? 'font-semibold text-white' : 'text-zinc-500 hover:text-zinc-300'}>
                      {label}
                    </button>
                  ))}
                </div>
                <button type="button" onClick={() => setDrawerOpen(false)} aria-label="Cerrar consola" className="text-zinc-500 hover:text-white"><X className="size-3.5" /></button>
              </div>
              <div className="shac-ide-scroll flex-1 overflow-auto p-2.5 text-xs">
                {drawerTab === 'prompt' ? (
                  <div className="flex flex-col gap-2">
                    <div className="flex gap-2">
                      <input type="text" value={promptInput} onChange={(e) => setPromptInput(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') runPrompt(promptInput); }} placeholder="Ej: POV Retail táctil, Agrega tabla de productos, Agrega KPI ventas reales..." className="flex-1 rounded border border-zinc-800 bg-zinc-950 px-2.5 py-1 text-zinc-100 outline-none" />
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
                {drawerTab === 'data' ? (
                  <pre className="font-mono text-[11px] text-zinc-300">{JSON.stringify({ povId, tenantId: activeProfile.tenantId, branch: activeBranchName, datasets: liveQueries, agentBridge: 'window.__SHAC_STUDIO_AGENT__' }, null, 2)}</pre>
                ) : null}
                {drawerTab === 'console' ? (
                  <div className="flex flex-col gap-2">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] text-zinc-500">Acciones y mutaciones de la instancia:</span>
                      {studio.actionLog.length ? <button type="button" onClick={clearInstanceActionLog} className="text-[11px] text-zinc-400 hover:text-white">Limpiar</button> : null}
                    </div>
                    <pre className="font-mono text-[11px] text-zinc-300">{studio.actionLog.length ? JSON.stringify(studio.actionLog, null, 2) : '// Ejecuta un formulario o botón en pantalla para ver el payload aquí.'}</pre>
                  </div>
                ) : null}
                {drawerTab === 'publish' ? <StudioHistoryDrawer studio={studio} canPublish={canPublish} defaultPresetLabel={VERTICAL_POV_META[resolveVerticalPovId(baseEditionPreset ?? activeProfile.editionPreset, null)].label} history={history} onPublish={handleRemotePublish} onRollback={handleRemoteRollback} /> : null}
              </div>
            </section>
          ) : null}
        </div>

        <div className="flex h-full w-68 shrink-0 flex-col bg-[#111113]">
          <div className="min-h-0 flex-1 overflow-hidden">
            <StudioInspectorPanel
              theme={effectiveTheme}
              spec={effectiveSpec && !isClassic ? effectiveSpec : EMPTY_SPEC}
              selectedKey={selectedKey}
              onCommit={(t, s) => { setInstanceTheme(t); if (effectiveSpec && s.root !== 'none') upsertRouteSurface(pathname, s); }}
            />
          </div>
          <div className="border-t border-l border-zinc-800/80 p-2.5 text-[11px]">
            <p className="mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-zinc-500">Vocabulario ({VERTICAL_POV_META[povId].label})</p>
            <div className="grid grid-cols-2 gap-1.5">
              {VOCAB_FIELDS.map(({ key, label }) => (
                <input key={key} type="text" aria-label={label} placeholder={activeProfile.vocabulary[key]} value={studio.vocabulary[key] ?? ''} onChange={(e) => setInstanceVocabulary({ [key]: e.target.value })} className="rounded border border-zinc-800 bg-zinc-950 px-2 py-1 text-[11px] text-zinc-200 placeholder:text-zinc-600 outline-none focus:border-zinc-500" />
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
