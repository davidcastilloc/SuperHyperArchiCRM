import { useSyncExternalStore } from 'react';
import type { Spec } from '@json-render/core';
import { isDarkColor, themeSpecToCssVars, type ThemeSpec } from './theme-engine';

export type EditableVocabKey = 'partySingular' | 'partyPlural' | 'orderSingular' | 'branchSingular' | 'spaceSingular' | 'caseSingular';
export interface RouteSurfaceEntry { enabled: boolean; spec: Spec }
export interface InstanceActionLog { action: string; route: string; timestamp: string; params: Record<string, unknown>; state: Record<string, unknown> }
export interface InstanceStudioState {
  theme: ThemeSpec | null;
  vocabulary: Partial<Record<EditableVocabKey, string>>;
  routeSurfaces: Record<string, RouteSurfaceEntry>;
  lastAction: InstanceActionLog | null;
}

const STORAGE_KEY = 'shac.instance.studio.v1';
const EMPTY_STATE: InstanceStudioState = { theme: null, vocabulary: {}, routeSurfaces: {}, lastAction: null };
const listeners = new Set<() => void>();
let state: InstanceStudioState = readPersisted();

function readPersisted(): InstanceStudioState {
  if (typeof localStorage === 'undefined') return EMPTY_STATE;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return EMPTY_STATE;
    const p = JSON.parse(raw) as Partial<InstanceStudioState>;
    return { theme: p.theme ?? null, vocabulary: p.vocabulary ?? {}, routeSurfaces: p.routeSurfaces ?? {}, lastAction: p.lastAction ?? null };
  } catch {
    return EMPTY_STATE;
  }
}

function commit(next: InstanceStudioState) {
  state = next;
  if (typeof localStorage !== 'undefined') {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(next)); } catch { /* noop */ }
  }
  for (const fn of listeners) fn();
}

export function useInstanceStudio(): InstanceStudioState {
  return useSyncExternalStore((fn) => { listeners.add(fn); return () => listeners.delete(fn); }, () => state, () => EMPTY_STATE);
}

export function setInstanceTheme(theme: ThemeSpec | null) { commit({ ...state, theme }); }
export function setInstanceVocabulary(patch: Partial<Record<EditableVocabKey, string>>) {
  const nextVocab = { ...state.vocabulary, ...patch };
  for (const [k, v] of Object.entries(nextVocab)) {
    if (!v || !v.trim()) delete nextVocab[k as EditableVocabKey];
  }
  commit({ ...state, vocabulary: nextVocab });
}
export function upsertRouteSurface(pathname: string, entry: RouteSurfaceEntry | null) {
  const next = { ...state.routeSurfaces };
  if (!entry) delete next[pathname];
  else next[pathname] = entry;
  commit({ ...state, routeSurfaces: next });
}
export function recordInstanceAction(lastAction: InstanceActionLog | null) { commit({ ...state, lastAction }); }
export function resetInstanceStudio() { commit(EMPTY_STATE); }

const MANAGED_CSS_KEYS = [
  '--background', '--foreground', '--card', '--card-foreground', '--popover', '--popover-foreground',
  '--primary', '--primary-foreground', '--secondary', '--secondary-foreground', '--muted', '--muted-foreground',
  '--accent', '--accent-foreground', '--border', '--input', '--ring', '--radius', '--font-sans', '--font-mono',
  '--sidebar', '--sidebar-foreground', '--sidebar-primary', '--sidebar-primary-foreground',
  '--sidebar-accent', '--sidebar-accent-foreground', '--sidebar-border',
  '--shac-a2ui-bg', '--shac-a2ui-surface', '--shac-a2ui-surface-elevated', '--shac-a2ui-border',
  '--shac-a2ui-text', '--shac-a2ui-text-muted', '--shac-a2ui-accent', '--shac-a2ui-accent-fg',
  '--shac-a2ui-radius', '--shac-a2ui-font-display', '--shac-a2ui-font-mono',
  '--shac-a2ui-control-h', '--shac-a2ui-pad', '--shac-a2ui-gap',
];

export function applyInstanceThemeToDocument(theme: ThemeSpec | null): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  if (!theme) {
    for (const k of MANAGED_CSS_KEYS) root.style.removeProperty(k);
    root.style.removeProperty('color-scheme');
    return;
  }
  const vars = themeSpecToCssVars(theme) as Record<string, string>;
  for (const [k, v] of Object.entries(vars)) {
    if (k.startsWith('--')) root.style.setProperty(k, v);
  }
  root.style.setProperty('--sidebar', theme.surface);
  root.style.setProperty('--sidebar-foreground', theme.text);
  root.style.setProperty('--sidebar-primary', theme.accent);
  root.style.setProperty('--sidebar-primary-foreground', theme.accentFg);
  root.style.setProperty('--sidebar-accent', theme.surfaceElevated);
  root.style.setProperty('--sidebar-accent-foreground', theme.text);
  root.style.setProperty('--sidebar-border', theme.border);
  root.style.colorScheme = isDarkColor(theme.bg) ? 'dark' : 'light';
  root.classList.toggle('dark', isDarkColor(theme.bg));
}

export function createBlankRouteSpec(pathname: string): Spec {
  return {
    root: 'slot-root',
    state: { note: '' },
    elements: {
      'slot-root': { type: 'Card', props: { title: `Bloque Editable · ${pathname}`, description: 'Superficie A2UI v2 sobre la vista real del CRM' }, children: ['slot-stack'] },
      'slot-stack': { type: 'Stack', props: { direction: 'vertical', gap: 'sm' }, children: ['slot-kpis', 'slot-note'] },
      'slot-kpis': { type: 'Grid', props: { columns: 3, gap: 'sm' }, children: ['slot-m1', 'slot-m2', 'slot-m3'] },
      'slot-m1': { type: 'Metric', props: { label: 'Ruta', value: pathname, delta: 'A2UI v2 activo', trend: 'positive' }, children: [] },
      'slot-m2': { type: 'Metric', props: { label: 'Modo', value: 'Live Slot', delta: '0 KiB Workers', trend: 'neutral' }, children: [] },
      'slot-m3': { type: 'Metric', props: { label: 'SLA Edge', value: '< 1 ms', delta: 'Local Sandbox', trend: 'positive' }, children: [] },
      'slot-note': { type: 'Input', props: { label: 'Nota Operativa de Prueba', name: 'note', type: 'text', value: { $bindState: '/note' }, placeholder: 'Edita este bloque desde Capas / Propiedades...' }, children: [] },
    },
  };
}

export const DEFAULT_INSTANCE_ROUTE_SURFACES: Record<string, Spec> = {
  '/': {
    root: 'dash-slot',
    state: {},
    elements: {
      'dash-slot': { type: 'Card', props: { title: 'Executive Pulse · Capa Editable A2UI', description: 'KPIs y accesos rápidos montados en vivo encima del Dashboard real' }, children: ['dash-grid'] },
      'dash-grid': { type: 'Grid', props: { columns: 3, gap: 'sm' }, children: ['d-m1', 'd-m2', 'd-m3'] },
      'd-m1': { type: 'Metric', props: { label: 'Conversión Día', value: '34.2%', delta: '+4.8% vs semana ant.', trend: 'positive' }, children: [] },
      'd-m2': { type: 'Metric', props: { label: 'Tickets SLA', value: '98.4%', delta: 'Meta 95% superada', trend: 'positive' }, children: [] },
      'd-m3': { type: 'Metric', props: { label: 'Margen Neto', value: '$1,940', delta: 'Sin fugas de precio', trend: 'neutral' }, children: [] },
    },
  },
  '/claims': {
    root: 'cl-slot',
    state: {
      frameZones: { od_lens: 'ok', os_lens: 'ok', bridge: 'ok', left_temple: 'observacion', right_temple: 'ok' },
      rxMatrix: { od: { esf: -1.75, cil: -0.5, eje: 90, add: 1.25 }, os: { esf: -2.0, cil: -0.75, eje: 85, add: 1.25 } },
    },
    elements: {
      'cl-slot': { type: 'Card', props: { title: 'Laboratorio Óptico / Taller · Capa A2UI', description: 'Matriz de precisión + inspección CAD sobre Órdenes Técnicas reales' }, children: ['cl-grid'] },
      'cl-grid': { type: 'Grid', props: { columns: 2, gap: 'md' }, children: ['cl-rx', 'cl-right'] },
      'cl-rx': { type: 'MatrixField', props: { label: 'Receta OD / OS (paso 0.25 D)', statePath: '/rxMatrix', step: 0.25, rows: [{ id: 'od', label: 'OD' }, { id: 'os', label: 'OS' }], columns: [{ id: 'esf', label: 'Esf', step: 0.25 }, { id: 'cil', label: 'Cil', step: 0.25 }, { id: 'eje', label: 'Eje', step: 1, min: 0, max: 180 }, { id: 'add', label: 'Add', step: 0.25 }] }, children: [] },
      'cl-right': { type: 'Stack', props: { direction: 'vertical', gap: 'sm' }, children: ['cl-svg', 'cl-btn'] },
      'cl-svg': { type: 'InteractiveSvgZoneField', props: { label: 'Inspección Montura', svgAssetId: 'optical-frame-v1', statePath: '/frameZones' }, children: [] },
      'cl-btn': { type: 'Button', props: { label: 'Enviar a Tallado · tallar_lente_optico', variant: 'primary' }, on: { press: { action: 'tallar_lente_optico', params: { source: 'claims_slot' } } }, children: [] },
    },
  },
  '/physical': {
    root: 'phy-slot',
    state: { vehicleZones: { front_bumper: 'observacion', left_side: 'ok', roof: 'ok', right_side: 'critico', rear_bumper: 'ok' } },
    elements: {
      'phy-slot': { type: 'Card', props: { title: 'Inspección Vehicular 360° CAD', description: 'Marca daños en garita y captura el payload en Consola' }, children: ['phy-st'] },
      'phy-st': { type: 'Stack', props: { direction: 'vertical', gap: 'sm' }, children: ['phy-svg', 'phy-btn'] },
      'phy-svg': { type: 'InteractiveSvgZoneField', props: { label: 'Vista Superior CAD (5 zonas)', svgAssetId: 'vehicle-top-4zones-v1', statePath: '/vehicleZones' }, children: [] },
      'phy-btn': { type: 'Button', props: { label: 'Registrar Inspección · registrar_inspeccion', variant: 'primary' }, on: { press: { action: 'registrar_inspeccion', params: { source: 'physical_slot' } } }, children: [] },
    },
  },
  '/spaces': {
    root: 'sp-slot',
    state: { quickTable: 'Mesa 04 · Barra Alta', area: 'salon' },
    elements: {
      'sp-slot': { type: 'Card', props: { title: 'KDS & Comanda Rápida · Capa A2UI', description: 'Control táctil en vivo sobre Espacios / Hospitality' }, children: ['sp-st'] },
      'sp-st': { type: 'Stack', props: { direction: 'vertical', gap: 'sm' }, children: ['sp-sel', 'sp-btn'] },
      'sp-sel': { type: 'Select', props: { label: 'Mesa / Zona', name: 'quickTable', options: ['Mesa 01 · Salón', 'Mesa 04 · Barra Alta', 'Lounge T1'], value: { $bindState: '/quickTable' } }, children: [] },
      'sp-btn': { type: 'Button', props: { label: 'Despachar Comanda · comanda_rapida', variant: 'primary' }, on: { press: { action: 'comanda_rapida', params: { table: { $state: '/quickTable' } } } }, children: [] },
    },
  },
  '/clinical-ehr': {
    root: 'ehr-slot',
    state: { rxMatrix: { od: { esf: -0.75, cil: -0.25, eje: 90 }, os: { esf: -1.0, cil: -0.5, eje: 85 } } },
    elements: {
      'ehr-slot': { type: 'Card', props: { title: 'Evaluación Cuantitativa · Capa A2UI', description: 'Grilla paramétrica editable integrada en Historia Clínica' }, children: ['ehr-mx'] },
      'ehr-mx': { type: 'MatrixField', props: { label: 'Parámetros Oculares / Clínicos', statePath: '/rxMatrix', step: 0.25, rows: [{ id: 'od', label: 'OD' }, { id: 'os', label: 'OS' }], columns: [{ id: 'esf', label: 'Esf', step: 0.25 }, { id: 'cil', label: 'Cil', step: 0.25 }, { id: 'eje', label: 'Eje', step: 1 }] }, children: [] },
    },
  },
};
