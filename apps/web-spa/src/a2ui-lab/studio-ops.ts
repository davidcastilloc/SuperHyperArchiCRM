import type { Spec, UIElement } from '@json-render/core';
import type { ThemeSpec } from './theme-engine';

export interface ThemeSwatch { id: string; label: string; theme: ThemeSpec }
export interface ComponentBlueprint { id: string; label: string; type: string; makeElement: (key: string) => UIElement }
export interface TreeOutlineNode { key: string; type: string; summary: string; depth: number; isRoot: boolean; isContainer: boolean }

const BASE_FONTS = { fontDisplay: '"Plus Jakarta Sans", system-ui, sans-serif', fontMono: '"JetBrains Mono", monospace' };

export const THEME_SWATCHES: ThemeSwatch[] = [
  { id: 'teal-clinic', label: 'Quirúrgico Teal', theme: { bg: '#F4FBF9', surface: '#FFFFFF', surfaceElevated: '#E6F4F1', border: '#B8DDD5', text: '#0C2D2A', textMuted: '#4A6F6A', accent: '#0F766E', accentFg: '#FFFFFF', radius: '0.5rem', density: 'compact', ...BASE_FONTS } },
  { id: 'gastro-amber', label: 'Gastro Dark Ámbar', theme: { bg: '#0B0D12', surface: '#141821', surfaceElevated: '#1D2330', border: '#2B3345', text: '#F8FAFC', textMuted: '#94A3B8', accent: '#F59E0B', accentFg: '#0B0D12', radius: '0.875rem', density: 'touch', ...BASE_FONTS } },
  { id: 'ind-blue', label: 'Industrial Azul', theme: { bg: '#F1F5F9', surface: '#FFFFFF', surfaceElevated: '#E2E8F0', border: '#CBD5E1', text: '#0F172A', textMuted: '#475569', accent: '#2563EB', accentFg: '#FFFFFF', radius: '0.25rem', density: 'compact', ...BASE_FONTS } },
  { id: 'legal-purple', label: 'Legal Púrpura', theme: { bg: '#FAF9FF', surface: '#FFFFFF', surfaceElevated: '#F1EBFE', border: '#DDD6FE', text: '#1E1B4B', textMuted: '#5B4E8A', accent: '#6D28D9', accentFg: '#FFFFFF', radius: '0.625rem', density: 'airy', ...BASE_FONTS } },
  { id: 'night-emerald', label: 'Nocturno Esmeralda', theme: { bg: '#07110E', surface: '#0D1F19', surfaceElevated: '#132C24', border: '#1E4639', text: '#ECFDF5', textMuted: '#6EE7B7', accent: '#10B981', accentFg: '#052E16', radius: '0.875rem', density: 'touch', ...BASE_FONTS } },
];

export const COMPONENT_BLUEPRINTS: ComponentBlueprint[] = [
  { id: 'heading', label: '+ Título', type: 'Heading', makeElement: () => ({ type: 'Heading', props: { text: 'Nueva Sección Operativa', level: 'h3' }, children: [] }) },
  { id: 'metric', label: '+ KPI', type: 'Metric', makeElement: () => ({ type: 'Metric', props: { label: 'Ventas Hoy', value: '$1,480', delta: '+18% vs ayer', trend: 'positive' }, children: [] }) },
  { id: 'card', label: '+ Card', type: 'Card', makeElement: () => ({ type: 'Card', props: { title: 'Nuevo Bloque', description: 'Contenedor editable del Studio' }, children: [] }) },
  { id: 'badge', label: '+ Badge', type: 'Badge', makeElement: () => ({ type: 'Badge', props: { text: 'ESTADO ACTIVO', variant: 'default' }, children: [] }) },
  { id: 'input', label: '+ Input', type: 'Input', makeElement: (key) => ({ type: 'Input', props: { label: 'Campo Libre', name: key, type: 'text', placeholder: 'Escribe aquí...' }, children: [] }) },
  { id: 'select', label: '+ Select', type: 'Select', makeElement: (key) => ({ type: 'Select', props: { label: 'Prioridad', name: key, options: ['Normal', 'Alta', 'Urgente'], value: 'Normal' }, children: [] }) },
  { id: 'button', label: '+ Botón', type: 'Button', makeElement: () => ({ type: 'Button', props: { label: 'Ejecutar Acción Demo', variant: 'primary' }, on: { press: { action: 'tallar_lente_optico', params: { source: 'studio_button' } } }, children: [] }) },
  { id: 'matrix', label: '+ Matriz', type: 'MatrixField', makeElement: (key) => ({ type: 'MatrixField', props: { label: 'Matriz Numérica Editable', statePath: `/${key}`, step: 0.25, rows: [{ id: 'r1', label: 'Fila 1' }, { id: 'r2', label: 'Fila 2' }], columns: [{ id: 'c1', label: 'Valor A', step: 0.25 }, { id: 'c2', label: 'Valor B', step: 0.25 }] }, children: [] }) },
  { id: 'svg', label: '+ SVG Zonas', type: 'InteractiveSvgZoneField', makeElement: (key) => ({ type: 'InteractiveSvgZoneField', props: { label: 'Inspección Visual Interactiva', svgAssetId: 'vehicle-top-4zones-v1', statePath: `/${key}` }, children: [] }) },
];

export const CONTAINER_TYPES = new Set(['Stack', 'Grid', 'Card', 'Tabs']);

function summarizeElement(el: UIElement): string {
  const p = el.props ?? {};
  const text = p.text ?? p.title ?? p.label;
  return typeof text === 'string' && text.trim() ? text.slice(0, 28) : el.type;
}

export function listTreeOutline(spec: Spec): TreeOutlineNode[] {
  const out: TreeOutlineNode[] = [];
  const visited = new Set<string>();
  function walk(key: string, depth: number) {
    if (visited.has(key)) return;
    const el = spec.elements[key];
    if (!el) return;
    visited.add(key);
    out.push({ key, type: el.type, summary: summarizeElement(el), depth, isRoot: key === spec.root, isContainer: CONTAINER_TYPES.has(el.type) });
    for (const childKey of el.children ?? []) walk(childKey, depth + 1);
  }
  walk(spec.root, 0);
  return out;
}

export function insertComponentIntoSpec(spec: Spec, containerKey: string, blueprintId: string): { spec: Spec; insertedKey: string } {
  const bp = COMPONENT_BLUEPRINTS.find((b) => b.id === blueprintId) ?? COMPONENT_BLUEPRINTS[0];
  let seq = Object.keys(spec.elements).length + 1;
  let insertedKey = `studio_${bp?.id ?? 'node'}_${seq}`;
  while (insertedKey in spec.elements) {
    seq += 1;
    insertedKey = `studio_${bp?.id ?? 'node'}_${seq}`;
  }
  const targetKey = spec.elements[containerKey] ? containerKey : spec.root;
  const targetEl = spec.elements[targetKey];
  if (!bp || !targetEl) return { spec, insertedKey: spec.root };
  const newEl = bp.makeElement(insertedKey);
  const nextElements: Record<string, UIElement> = {
    ...spec.elements,
    [insertedKey]: newEl,
    [targetKey]: { ...targetEl, children: [...(targetEl.children ?? []), insertedKey] },
  };
  return { spec: { ...spec, elements: nextElements }, insertedKey };
}

export function updateElementProps(spec: Spec, elementKey: string, propPatch: Record<string, unknown>, actionName?: string): Spec {
  const existing = spec.elements[elementKey];
  if (!existing) return spec;
  const nextProps: Record<string, unknown> = { ...(existing.props ?? {}), ...propPatch };
  let nextOn = existing.on;
  if (actionName && existing.type === 'Button') {
    const prevPress = existing.on?.press;
    const single = Array.isArray(prevPress) ? prevPress[0] : prevPress;
    nextOn = { ...(existing.on ?? {}), press: { ...(single ?? {}), action: actionName } };
  }
  return {
    ...spec,
    elements: { ...spec.elements, [elementKey]: { ...existing, props: nextProps, ...(nextOn ? { on: nextOn } : {}) } },
  };
}

export function moveElementOrder(spec: Spec, elementKey: string, direction: 'up' | 'down'): Spec {
  if (elementKey === spec.root) return spec;
  const nextElements = { ...spec.elements };
  for (const [k, el] of Object.entries(nextElements)) {
    const children = el.children ?? [];
    const idx = children.indexOf(elementKey);
    if (idx === -1) continue;
    const swapIdx = direction === 'up' ? idx - 1 : idx + 1;
    if (swapIdx < 0 || swapIdx >= children.length) return spec;
    const copy = [...children];
    const tmp = copy[idx]!;
    copy[idx] = copy[swapIdx]!;
    copy[swapIdx] = tmp;
    nextElements[k] = { ...el, children: copy };
    return { ...spec, elements: nextElements };
  }
  return spec;
}

export function removeElementFromSpec(spec: Spec, elementKey: string): Spec {
  if (elementKey === spec.root || !(elementKey in spec.elements)) return spec;
  const nextElements: Record<string, UIElement> = {};
  for (const [k, el] of Object.entries(spec.elements)) {
    if (k === elementKey) continue;
    const children = (el.children ?? []).filter((c) => c !== elementKey);
    nextElements[k] = { ...el, children };
  }
  return { ...spec, elements: nextElements };
}

const COLOR_MAP: Array<[RegExp, { accent: string; accentFg: string; label: string }]> = [
  [/rojo|red|carmes/i, { accent: '#DC2626', accentFg: '#FFFFFF', label: 'Rojo' }],
  [/verde|esmeralda|emerald|green/i, { accent: '#10B981', accentFg: '#052E16', label: 'Esmeralda' }],
  [/azul|blue/i, { accent: '#2563EB', accentFg: '#FFFFFF', label: 'Azul' }],
  [/[áa]mbar|amarillo|amber|gold/i, { accent: '#F59E0B', accentFg: '#0B0D12', label: 'Ámbar' }],
  [/morado|p[úu]rpura|purple|violet/i, { accent: '#7C3AED', accentFg: '#FFFFFF', label: 'Púrpura' }],
  [/teal|turquesa|cl[íi]nico/i, { accent: '#0F766E', accentFg: '#FFFFFF', label: 'Teal' }],
];

export function applyStudioPrompt(
  spec: Spec,
  theme: ThemeSpec,
  prompt: string,
): { spec: Spec; theme: ThemeSpec; summary: string; insertedKey?: string } {
  const q = prompt.trim();
  if (!q) return { spec, theme, summary: 'Escribe una instrucción para aplicar cambios.' };
  let nextTheme = { ...theme };
  let nextSpec = spec;
  let insertedKey: string | undefined;
  const notes: string[] = [];

  if (/oscuro|dark|nocturn/i.test(q)) {
    nextTheme = { ...nextTheme, bg: '#0B0D12', surface: '#141821', surfaceElevated: '#1D2330', border: '#2B3345', text: '#F8FAFC', textMuted: '#94A3B8' };
    notes.push('Tema oscuro');
  } else if (/claro|light|blanco/i.test(q)) {
    nextTheme = { ...nextTheme, bg: '#F8FAFC', surface: '#FFFFFF', surfaceElevated: '#F1F5F9', border: '#CBD5E1', text: '#0F172A', textMuted: '#475569' };
    notes.push('Tema claro');
  }
  if (/t[áa]ctil|touch|grande/i.test(q)) {
    nextTheme = { ...nextTheme, density: 'touch' };
    notes.push('Densidad touch (48px)');
  } else if (/compact|denso/i.test(q)) {
    nextTheme = { ...nextTheme, density: 'compact' };
    notes.push('Densidad compacta');
  } else if (/amplio|airy|espacioso/i.test(q)) {
    nextTheme = { ...nextTheme, density: 'airy' };
    notes.push('Densidad airy');
  }
  for (const [re, c] of COLOR_MAP) {
    if (re.test(q)) {
      nextTheme = { ...nextTheme, accent: c.accent, accentFg: c.accentFg };
      notes.push(`Acento ${c.label}`);
      break;
    }
  }
  const addMatch: Array<[RegExp, string, string]> = [
    [/kpi|m[ée]trica|ventas/i, 'metric', 'KPI agregado'],
    [/matriz|tabla|grilla/i, 'matrix', 'Matriz agregada'],
    [/veh[íi]culo|montura|svg|zona|mapa/i, 'svg', 'Mapa SVG agregado'],
    [/bot[óo]n|acci[óo]n/i, 'button', 'Botón agregado'],
    [/campo|input|texto/i, 'input', 'Campo agregado'],
    [/t[íi]tulo|heading|secci[óo]n/i, 'heading', 'Título agregado'],
  ];
  for (const [re, bpId, label] of addMatch) {
    if (re.test(q)) {
      const res = insertComponentIntoSpec(nextSpec, nextSpec.root, bpId);
      nextSpec = res.spec;
      insertedKey = res.insertedKey;
      notes.push(label);
      break;
    }
  }
  return { spec: nextSpec, theme: nextTheme, summary: notes.length ? notes.join(' · ') : 'Patch evaluado sin cambios coincidentes.', insertedKey };
}
