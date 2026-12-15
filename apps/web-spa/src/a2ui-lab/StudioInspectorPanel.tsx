import { useState } from 'react';
import type { Spec } from '@json-render/react';
import { ArrowDown, ArrowUp, Boxes, Code2, Palette, Sparkles, Trash2 } from 'lucide-react';
import {
  applyStudioPrompt, COMPONENT_BLUEPRINTS, insertComponentIntoSpec, listTreeOutline,
  moveElementOrder, removeElementFromSpec, THEME_SWATCHES, updateElementProps,
} from './studio-ops';
import type { ThemeDensity, ThemeSpec } from './theme-engine';

export type StudioTabId = 'tema' | 'bloques' | 'prompt' | 'json';

export interface StudioInspectorPanelProps {
  theme: ThemeSpec;
  spec: Spec;
  jsonText: string;
  jsonError: string | null;
  onChangeJson: (raw: string) => void;
  onCommit: (nextTheme: ThemeSpec, nextSpec: Spec) => void;
}

const COLOR_FIELDS: Array<{ key: keyof Pick<ThemeSpec, 'bg' | 'surface' | 'surfaceElevated' | 'border' | 'text' | 'accent'>; label: string }> = [
  { key: 'bg', label: 'Fondo' },
  { key: 'surface', label: 'Card' },
  { key: 'surfaceElevated', label: 'Elevado' },
  { key: 'border', label: 'Borde' },
  { key: 'text', label: 'Texto' },
  { key: 'accent', label: 'Acento' },
];

const QUICK_PROMPTS = [
  'Modo oscuro táctil color ámbar',
  'Agrega KPI Ventas Hoy',
  'Agrega mapa vehículo SVG',
  'Modo claro compacto color morado',
];

const ACTION_OPTIONS = ['tallar_lente_optico', 'comanda_rapida', 'registrar_inspeccion'];

export function StudioInspectorPanel({ theme, spec, jsonText, jsonError, onChangeJson, onCommit }: StudioInspectorPanelProps) {
  const [tab, setTab] = useState<StudioTabId>('tema');
  const [selectedKey, setSelectedKey] = useState<string>(spec.root);
  const [targetContainer, setTargetContainer] = useState<string>(spec.root);
  const [promptInput, setPromptInput] = useState('');
  const [promptSummary, setPromptSummary] = useState<string | null>(null);

  const outline = listTreeOutline(spec);
  const containers = outline.filter((n) => n.isContainer);
  const activeKey = spec.elements[selectedKey] ? selectedKey : spec.root;
  const activeEl = spec.elements[activeKey];
  const activeContainer = spec.elements[targetContainer] ? targetContainer : spec.root;
  const pressBinding = activeEl?.on?.press;
  const activeAction = Array.isArray(pressBinding) ? pressBinding[0]?.action : pressBinding?.action;

  function runPrompt(rawPrompt: string) {
    const res = applyStudioPrompt(spec, theme, rawPrompt);
    setPromptSummary(res.summary);
    if (res.insertedKey) setSelectedKey(res.insertedKey);
    onCommit(res.theme, res.spec);
  }

  return (
    <aside className="flex flex-col gap-3 rounded-xl border border-slate-800 bg-slate-900/90 p-3 text-xs text-slate-100" data-slot="studio-inspector-panel">
      <div className="grid grid-cols-4 gap-1 rounded-lg bg-slate-950 p-1" role="tablist" aria-label="Herramientas de Studio">
        {([
          { id: 'tema', label: 'Tema', Icon: Palette },
          { id: 'bloques', label: 'Bloques', Icon: Boxes },
          { id: 'prompt', label: 'Prompt IA', Icon: Sparkles },
          { id: 'json', label: 'JSON', Icon: Code2 },
        ] as const).map(({ id, label, Icon }) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            onClick={() => setTab(id)}
            className={tab === id
              ? 'inline-flex items-center justify-center gap-1 rounded-md bg-emerald-500 px-2 py-1.5 font-semibold text-slate-950'
              : 'inline-flex items-center justify-center gap-1 rounded-md px-2 py-1.5 font-medium text-slate-400 hover:text-white'}
          >
            <Icon className="size-3.5" /> {label}
          </button>
        ))}
      </div>

      {tab === 'tema' ? (
        <div className="flex flex-col gap-3">
          <div>
            <p className="mb-1.5 font-semibold text-slate-300">Paletas Instantáneas</p>
            <div className="flex flex-wrap gap-1.5">
              {THEME_SWATCHES.map((sw) => (
                <button
                  key={sw.id}
                  type="button"
                  onClick={() => onCommit(sw.theme, spec)}
                  className="inline-flex items-center gap-1.5 rounded-md border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-medium text-slate-200 hover:border-emerald-400"
                >
                  <span className="size-2.5 rounded-full" style={{ backgroundColor: sw.theme.accent }} />
                  {sw.label}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2">
            {COLOR_FIELDS.map(({ key, label }) => (
              <label key={key} className="flex items-center justify-between gap-2 rounded-md border border-slate-800 bg-slate-950 px-2.5 py-1.5">
                <span className="text-slate-300">{label}</span>
                <span className="inline-flex items-center gap-1.5 font-mono text-[11px] text-slate-400">
                  {theme[key]}
                  <input
                    type="color"
                    aria-label={`Color ${label}`}
                    value={theme[key]}
                    onChange={(e) => onCommit({ ...theme, [key]: e.target.value }, spec)}
                    className="h-5 w-6 cursor-pointer rounded border-0 bg-transparent p-0"
                  />
                </span>
              </label>
            ))}
          </div>

          <div className="grid grid-cols-2 gap-2">
            <label className="flex flex-col gap-1">
              <span className="text-slate-400">Densidad</span>
              <select
                aria-label="Densidad"
                value={theme.density}
                onChange={(e) => onCommit({ ...theme, density: e.target.value as ThemeDensity }, spec)}
                className="rounded-md border border-slate-700 bg-slate-950 px-2 py-1.5 text-slate-100"
              >
                <option value="compact">compact (34px)</option>
                <option value="airy">airy (42px)</option>
                <option value="touch">touch (48px)</option>
              </select>
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-slate-400">Radio Borde</span>
              <select
                aria-label="Radio de borde"
                value={theme.radius}
                onChange={(e) => onCommit({ ...theme, radius: e.target.value }, spec)}
                className="rounded-md border border-slate-700 bg-slate-950 px-2 py-1.5 text-slate-100"
              >
                <option value="0px">0px · Técnico</option>
                <option value="0.25rem">0.25rem · Industrial</option>
                <option value="0.5rem">0.5rem · Clínico</option>
                <option value="0.875rem">0.875rem · Táctil</option>
                <option value="1.25rem">1.25rem · Pill</option>
              </select>
            </label>
          </div>
        </div>
      ) : null}

      {tab === 'bloques' ? (
        <div className="flex flex-col gap-3">
          <div className="flex flex-col gap-1.5">
            <label className="flex items-center justify-between gap-2 text-slate-300">
              <span className="font-semibold">Insertar en contenedor</span>
              <select
                aria-label="Contenedor destino"
                value={activeContainer}
                onChange={(e) => setTargetContainer(e.target.value)}
                className="max-w-[180px] rounded border border-slate-700 bg-slate-950 px-2 py-1 text-slate-100"
              >
                {containers.map((c) => <option key={c.key} value={c.key}>{c.key} ({c.type})</option>)}
              </select>
            </label>
            <div className="grid grid-cols-3 gap-1.5">
              {COMPONENT_BLUEPRINTS.map((bp) => (
                <button
                  key={bp.id}
                  type="button"
                  onClick={() => {
                    const res = insertComponentIntoSpec(spec, activeContainer, bp.id);
                    setSelectedKey(res.insertedKey);
                    onCommit(theme, res.spec);
                  }}
                  className="rounded border border-slate-700 bg-slate-950 px-2 py-1.5 text-left font-medium text-slate-200 hover:border-emerald-400"
                >
                  {bp.label}
                </button>
              ))}
            </div>
          </div>

          <div className="max-h-48 overflow-y-auto rounded-md border border-slate-800 bg-slate-950 p-1.5">
            {outline.map((node) => (
              <div
                key={node.key}
                style={{ paddingLeft: `${Math.min(node.depth, 5) * 10 + 6}px` }}
                className={node.key === activeKey
                  ? 'flex items-center justify-between gap-1 rounded bg-emerald-500/15 py-1 pr-1 text-emerald-300'
                  : 'flex items-center justify-between gap-1 rounded py-1 pr-1 text-slate-300 hover:bg-slate-900'}
              >
                <button type="button" onClick={() => setSelectedKey(node.key)} className="truncate text-left">
                  <span className="font-mono text-[10px] text-slate-500">{node.type}</span> · {node.summary}
                </button>
                {!node.isRoot ? (
                  <span className="flex shrink-0 items-center gap-0.5">
                    <button type="button" aria-label={`Subir ${node.key}`} onClick={() => onCommit(theme, moveElementOrder(spec, node.key, 'up'))} className="rounded p-0.5 hover:bg-slate-800"><ArrowUp className="size-3" /></button>
                    <button type="button" aria-label={`Bajar ${node.key}`} onClick={() => onCommit(theme, moveElementOrder(spec, node.key, 'down'))} className="rounded p-0.5 hover:bg-slate-800"><ArrowDown className="size-3" /></button>
                    <button type="button" aria-label={`Eliminar ${node.key}`} onClick={() => onCommit(theme, removeElementFromSpec(spec, node.key))} className="rounded p-0.5 text-red-400 hover:bg-red-950"><Trash2 className="size-3" /></button>
                  </span>
                ) : null}
              </div>
            ))}
          </div>

          {activeEl ? (
            <div className="flex flex-col gap-2 rounded-md border border-slate-800 bg-slate-950 p-2.5">
              <p className="font-semibold text-emerald-300">Propiedades: <span className="font-mono">{activeKey}</span> ({activeEl.type})</p>
              {(['text', 'title', 'description', 'label', 'value', 'delta'] as const).map((propKey) => {
                const rawVal = activeEl.props?.[propKey];
                if (typeof rawVal !== 'string') return null;
                return (
                  <label key={propKey} className="flex flex-col gap-0.5">
                    <span className="text-[11px] text-slate-400">{propKey}</span>
                    <input
                      type="text"
                      value={rawVal}
                      onChange={(e) => onCommit(theme, updateElementProps(spec, activeKey, { [propKey]: e.target.value }))}
                      className="rounded border border-slate-700 bg-slate-900 px-2 py-1 text-slate-100"
                    />
                  </label>
                );
              })}
              {activeEl.type === 'Grid' ? (
                <label className="flex items-center justify-between gap-2">
                  <span className="text-slate-400">Columnas</span>
                  <input
                    type="number"
                    min={1}
                    max={4}
                    value={Number(activeEl.props?.columns ?? 2)}
                    onChange={(e) => onCommit(theme, updateElementProps(spec, activeKey, { columns: Math.max(1, Math.min(4, Number(e.target.value) || 1)) }))}
                    className="w-16 rounded border border-slate-700 bg-slate-900 px-2 py-1 text-right font-mono"
                  />
                </label>
              ) : null}
              {activeEl.type === 'Button' ? (
                <label className="flex flex-col gap-0.5">
                  <span className="text-[11px] text-slate-400">Acción on.press</span>
                  <select
                    value={activeAction ?? ACTION_OPTIONS[0]}
                    onChange={(e) => onCommit(theme, updateElementProps(spec, activeKey, {}, e.target.value))}
                    className="rounded border border-slate-700 bg-slate-900 px-2 py-1 text-slate-100"
                  >
                    {ACTION_OPTIONS.map((a) => <option key={a} value={a}>{a}</option>)}
                  </select>
                </label>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}

      {tab === 'prompt' ? (
        <div className="flex flex-col gap-2.5">
          <div className="flex gap-1.5">
            <input
              type="text"
              aria-label="Prompt rápido de Studio"
              placeholder="Ej: Modo oscuro táctil color ámbar..."
              value={promptInput}
              onChange={(e) => setPromptInput(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') runPrompt(promptInput); }}
              className="flex-1 rounded-md border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-slate-100 outline-none focus:border-emerald-400"
            />
            <button type="button" onClick={() => runPrompt(promptInput)} className="rounded-md bg-emerald-500 px-3 py-1.5 font-semibold text-slate-950 hover:bg-emerald-400">
              Aplicar Patch
            </button>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {QUICK_PROMPTS.map((qp) => (
              <button key={qp} type="button" onClick={() => { setPromptInput(qp); runPrompt(qp); }} className="rounded border border-slate-700 bg-slate-950 px-2 py-1 text-[11px] text-slate-300 hover:border-emerald-400">
                {qp}
              </button>
            ))}
          </div>
          {promptSummary ? <p className="rounded border border-emerald-500/40 bg-emerald-950/50 px-2.5 py-2 text-emerald-200">{promptSummary}</p> : null}
        </div>
      ) : null}

      {tab === 'json' ? (
        <div className="flex flex-col gap-2">
          {jsonError ? <div className="rounded-md border border-red-500/50 bg-red-950/70 px-3 py-2 text-red-200" role="alert">{jsonError}</div> : null}
          <textarea
            aria-label="Editor JSON A2UI"
            spellCheck={false}
            value={jsonText}
            onChange={(e) => onChangeJson(e.target.value)}
            className="h-[540px] w-full resize-y rounded-lg border border-slate-800 bg-slate-950 p-3 font-mono text-[11px] leading-relaxed text-slate-100 outline-none focus:border-emerald-500"
          />
        </div>
      ) : null}
    </aside>
  );
}
