import type { Spec, UIElement } from '@json-render/core';
import type { ThemeSpec } from './theme-engine';
import type { VerticalPovId } from './vertical-pov-themes';

export interface ThemeSwatch { id: string; label: string; theme: ThemeSpec }
export interface ComponentBlueprint { id: string; label: string; type: string; makeElement: (key: string) => UIElement }
export interface TreeOutlineNode { key: string; type: string; summary: string; depth: number; isRoot: boolean; isContainer: boolean }

const BASE_FONTS = { fontDisplay: '"Plus Jakarta Sans", system-ui, sans-serif', fontMono: '"JetBrains Mono", monospace' };

export const THEME_SWATCHES: ThemeSwatch[] = [
  { id: 'teal-clinic', label: 'Teal Clínico', theme: { bg: '#F6FAF9', surface: '#FFFFFF', surfaceElevated: '#EBF4F2', border: '#D3E5E2', text: '#0F1F1D', textMuted: '#47635F', accent: '#0D6E6E', accentFg: '#FFFFFF', radius: '0.5rem', density: 'compact', ...BASE_FONTS } },
  { id: 'obsidian-amber', label: 'Obsidiana Ámbar', theme: { bg: '#121214', surface: '#1A1A1E', surfaceElevated: '#242429', border: '#2E2E35', text: '#FAF8F5', textMuted: '#A1A1AA', accent: '#EA8C2E', accentFg: '#121214', radius: '0.75rem', density: 'touch', ...BASE_FONTS } },
  { id: 'steel-cobalt', label: 'Acero Cobalto', theme: { bg: '#F4F6F8', surface: '#FFFFFF', surfaceElevated: '#EAEFF4', border: '#D4DCE5', text: '#0F172A', textMuted: '#475569', accent: '#0F4C81', accentFg: '#FFFFFF', radius: '0.375rem', density: 'compact', ...BASE_FONTS } },
  { id: 'editorial-graphite', label: 'Editorial Grafito', theme: { bg: '#F8F9FA', surface: '#FFFFFF', surfaceElevated: '#F1F3F5', border: '#E4E4E7', text: '#18181B', textMuted: '#52525B', accent: '#18181B', accentFg: '#FAFAFA', radius: '0.5rem', density: 'airy', ...BASE_FONTS } },
  { id: 'forest-night', label: 'Bosque Nocturno', theme: { bg: '#0C0E10', surface: '#14181C', surfaceElevated: '#1C2228', border: '#273038', text: '#F1F5F9', textMuted: '#94A3B8', accent: '#10B981', accentFg: '#052E16', radius: '0.25rem', density: 'compact', ...BASE_FONTS } },
];

export const COMPONENT_BLUEPRINTS: ComponentBlueprint[] = [
  {
    id: 'live-kpi', label: 'KPI Vivo', type: 'LiveKpi',
    makeElement: () => ({ type: 'LiveKpi', props: { label: 'Cuentas Activas', dataSource: 'crm.parties', metricKey: 'total', delta: 'En tiempo real', trend: 'positive', navigateTo: '/parties' }, children: [] }),
  },
  {
    id: 'live-table', label: 'Tabla Viva', type: 'LiveDataTable',
    makeElement: () => ({
      type: 'LiveDataTable',
      props: {
        title: 'Catálogo en Vivo', description: 'Datos reales desde D1', dataSource: 'catalog.products', maxRows: 8,
        columns: [{ key: 'sku', label: 'SKU' }, { key: 'name', label: 'Producto' }, { key: 'basePriceMinor', label: 'Precio', format: 'currencyMinor' }],
      },
      children: [],
    }),
  },
  {
    id: 'live-form', label: 'Form RPC', type: 'LiveRecordForm',
    makeElement: () => ({
      type: 'LiveRecordForm',
      props: {
        title: 'Alta Rápida de Cliente', actionId: 'customers.parties.upsert', submitLabel: 'Guardar Cuenta',
        fields: [{ name: 'displayName', label: 'Nombre', type: 'text', required: true }, { name: 'primaryEmail', label: 'Correo', type: 'email' }],
      },
      children: [],
    }),
  },
  { id: 'heading', label: 'Título', type: 'Heading', makeElement: () => ({ type: 'Heading', props: { text: 'Nueva Sección', level: 'h3' }, children: [] }) },
  { id: 'metric', label: 'KPI Fijo', type: 'Metric', makeElement: () => ({ type: 'Metric', props: { label: 'Ventas Hoy', value: '$1,480', delta: '+18% vs ayer', trend: 'positive' }, children: [] }) },
  { id: 'card', label: 'Card', type: 'Card', makeElement: () => ({ type: 'Card', props: { title: 'Nuevo Bloque', description: 'Contenedor editable' }, children: [] }) },
  { id: 'button', label: 'Botón', type: 'Button', makeElement: () => ({ type: 'Button', props: { label: 'Ejecutar Acción', variant: 'primary' }, on: { press: { action: 'tallar_lente_optico', params: { source: 'studio_button' } } }, children: [] }) },
  { id: 'matrix', label: 'Matriz', type: 'MatrixField', makeElement: (key) => ({ type: 'MatrixField', props: { label: 'Matriz Numérica', statePath: `/${key}`, step: 0.25, rows: [{ id: 'r1', label: 'Fila 1' }, { id: 'r2', label: 'Fila 2' }], columns: [{ id: 'c1', label: 'Valor A', step: 0.25 }, { id: 'c2', label: 'Valor B', step: 0.25 }] }, children: [] }) },
  { id: 'svg', label: 'SVG CAD', type: 'InteractiveSvgZoneField', makeElement: (key) => ({ type: 'InteractiveSvgZoneField', props: { label: 'Inspección CAD', svgAssetId: 'vehicle-top-4zones-v1', statePath: `/${key}` }, children: [] }) },
];

export const CONTAINER_TYPES = new Set(['Stack', 'Grid', 'Card', 'Tabs']);

function summarizeElement(el: UIElement): string {
  const p = el.props ?? {};
  const text = p.text ?? p.title ?? p.label;
  return typeof text === 'string' && text.trim() ? text.slice(0, 26) : el.type;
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
    nextElements[k] = { ...el, children: (el.children ?? []).filter((c) => c !== elementKey) };
  }
  return { ...spec, elements: nextElements };
}

const COLOR_MAP: Array<[RegExp, { accent: string; accentFg: string; label: string }]> = [
  [/rojo|red|carmes/i, { accent: '#DC2626', accentFg: '#FFFFFF', label: 'Rojo' }],
  [/verde|esmeralda|emerald|green/i, { accent: '#10B981', accentFg: '#052E16', label: 'Esmeralda' }],
  [/azul|blue|cobalto/i, { accent: '#1D4ED8', accentFg: '#FFFFFF', label: 'Cobalto' }],
  [/[áa]mbar|amarillo|amber|gold/i, { accent: '#EA8C2E', accentFg: '#121214', label: 'Ámbar' }],
  [/morado|p[úu]rpura|purple|violet/i, { accent: '#6D28D9', accentFg: '#FFFFFF', label: 'Púrpura' }],
  [/teal|turquesa|cl[íi]nico/i, { accent: '#0D6E6E', accentFg: '#FFFFFF', label: 'Teal' }],
];

const POV_PATTERNS: Array<[RegExp, VerticalPovId]> = [
  [/pov\s+retail|retail-pos/i, 'retail-pos'],
  [/pov\s+cl[íi]nic|clinic-practice/i, 'clinic-practice'],
  [/pov\s+hotel|hospitality/i, 'hospitality-pms'],
  [/pov\s+legal|legal-psa/i, 'legal-psa'],
  [/pov\s+garita|pov\s+industrial|industrial-gate/i, 'industrial-gate'],
  [/pov\s+taller|tech-service/i, 'tech-service'],
  [/pov\s+condo|property/i, 'property-condo'],
  [/pov\s+distro|distro-wms/i, 'distro-wms'],
  [/pov\s+omni|omni-enterprise/i, 'omni-enterprise'],
];

const DOMAIN_KPI_INTENTS: Array<[RegExp, Record<string, unknown>]> = [
  [/ventas|sales|facturaci[óo]n|ingresos|revenue/i, { label: 'Ventas Reales', dataSource: 'pos.orders', metricKey: 'revenueMajor', delta: 'Facturación en vivo', trend: 'positive', navigateTo: '/orders' }],
  [/stock|inventario|unidades|lotes|wms/i, { label: 'Unidades en Stock', dataSource: 'wms.balances', metricKey: 'totalUnits', delta: 'Inventario FEFO', trend: 'positive', navigateTo: '/wms' }],
  [/tickets|casos|reclamos|rma/i, { label: 'Casos Abiertos', dataSource: 'services.claims', metricKey: 'openCount', delta: 'Cola operativa', trend: 'neutral', navigateTo: '/claims' }],
  [/productos|cat[áa]logo|sku/i, { label: 'SKUs Activos', dataSource: 'catalog.products', metricKey: 'activeCount', delta: 'Catálogo maestro', trend: 'positive', navigateTo: '/catalog' }],
  [/clientes|cuentas|pacientes/i, { label: 'Cuentas Activas', dataSource: 'crm.parties', metricKey: 'total', delta: 'En tiempo real', trend: 'positive', navigateTo: '/parties' }],
];

function resolvePromptKpiPatch(prompt: string): Record<string, unknown> | null {
  for (const [re, patch] of DOMAIN_KPI_INTENTS) {
    if (re.test(prompt)) return patch;
  }
  return null;
}

function resolvePromptTablePatch(prompt: string): Record<string, unknown> | null {
  if (/ventas|[óo]rdenes|tickets/i.test(prompt)) {
    return {
      title: 'Órdenes & Ventas en Vivo', dataSource: 'pos.orders',
      columns: [{ key: 'orderNumber', label: 'N° Orden' }, { key: 'partyName', label: 'Cuenta' }, { key: 'grandTotalMinor', label: 'Total', format: 'currencyMinor' }, { key: 'status', label: 'Estado', format: 'badge' }],
    };
  }
  if (/clientes|cuentas|pacientes/i.test(prompt)) {
    return {
      title: 'Clientes Activos', dataSource: 'crm.parties',
      columns: [{ key: 'displayName', label: 'Nombre' }, { key: 'rolesMask', label: 'Rol', format: 'badge' }, { key: 'primaryEmail', label: 'Correo' }],
    };
  }
  if (/stock|inventario|lotes/i.test(prompt)) {
    return {
      title: 'Inventario & Lotes FEFO', dataSource: 'wms.balances',
      columns: [{ key: 'sku', label: 'SKU' }, { key: 'lotCode', label: 'Lote' }, { key: 'availableUnits', label: 'Disp.' }, { key: 'fefoStatus', label: 'FEFO', format: 'badge' }],
    };
  }
  return null;
}

export function applyStudioPrompt(
  spec: Spec,
  theme: ThemeSpec,
  prompt: string,
): { spec: Spec; theme: ThemeSpec; summary: string; insertedKey?: string; povSwitch?: VerticalPovId } {
  const q = prompt.trim();
  if (!q) return { spec, theme, summary: 'Escribe una instrucción para aplicar cambios.' };
  for (const [re, povId] of POV_PATTERNS) {
    if (re.test(q)) return { spec, theme, povSwitch: povId, summary: `POV cambiado a ${povId}` };
  }
  let nextTheme = { ...theme };
  let nextSpec = spec;
  let insertedKey: string | undefined;
  const notes: string[] = [];

  if (/oscuro|dark|nocturn|obsidiana/i.test(q)) {
    nextTheme = { ...nextTheme, bg: '#121214', surface: '#1A1A1E', surfaceElevated: '#242429', border: '#2E2E35', text: '#FAF8F5', textMuted: '#A1A1AA' };
    notes.push('Tema oscuro');
  } else if (/claro|light|blanco/i.test(q)) {
    nextTheme = { ...nextTheme, bg: '#F8F9FA', surface: '#FFFFFF', surfaceElevated: '#F1F4F5', border: '#E4E7EC', text: '#101828', textMuted: '#475467' };
    notes.push('Tema claro');
  }
  if (/t[áa]ctil|touch|grande/i.test(q)) { nextTheme = { ...nextTheme, density: 'touch' }; notes.push('Densidad touch'); }
  else if (/compact|denso/i.test(q)) { nextTheme = { ...nextTheme, density: 'compact' }; notes.push('Densidad compact'); }
  else if (/amplio|airy|espacioso/i.test(q)) { nextTheme = { ...nextTheme, density: 'airy' }; notes.push('Densidad airy'); }
  for (const [re, c] of COLOR_MAP) {
    if (re.test(q)) { nextTheme = { ...nextTheme, accent: c.accent, accentFg: c.accentFg }; notes.push(`Acento ${c.label}`); break; }
  }
  const kpiPatch = resolvePromptKpiPatch(q);
  const useLiveKpi = Boolean(kpiPatch) || /real|vivo|live/i.test(q);
  const addMatch: Array<[RegExp, string, string]> = [
    [/tabla|table/i, 'live-table', 'Tabla en vivo agregada'],
    [/formulario|form\b/i, 'live-form', 'Formulario RPC agregado'],
    [/kpi|m[ée]trica|ventas|stock|tickets/i, useLiveKpi ? 'live-kpi' : 'metric', 'KPI agregado'],
    [/matriz|grilla/i, 'matrix', 'Matriz agregada'],
    [/veh[íi]culo|montura|svg|zona|mapa/i, 'svg', 'Esquema CAD agregado'],
    [/bot[óo]n|acci[óo]n/i, 'button', 'Botón agregado'],
    [/t[íi]tulo|heading|secci[óo]n/i, 'heading', 'Título agregado'],
  ];
  for (const [re, bpId, label] of addMatch) {
    if (re.test(q)) {
      const res = insertComponentIntoSpec(nextSpec, nextSpec.root, bpId);
      nextSpec = res.spec;
      insertedKey = res.insertedKey;
      if (bpId === 'live-kpi' && kpiPatch) nextSpec = updateElementProps(nextSpec, insertedKey, kpiPatch);
      else if (bpId === 'live-table') {
        const tblPatch = resolvePromptTablePatch(q);
        if (tblPatch) nextSpec = updateElementProps(nextSpec, insertedKey, tblPatch);
      }
      notes.push(label);
      break;
    }
  }
  return { spec: nextSpec, theme: nextTheme, summary: notes.length ? notes.join(' · ') : 'Sin cambios coincidentes.', insertedKey };
}
