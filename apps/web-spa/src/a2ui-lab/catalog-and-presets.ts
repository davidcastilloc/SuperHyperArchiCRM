import { defineCatalog, type Spec } from '@json-render/core';
import { defineRegistry, schema } from '@json-render/react';
import { shadcnComponentDefinitions, shadcnComponents } from '@json-render/shadcn';
import { z } from 'zod';
import { InteractiveSvgZoneField, MatrixField, MetricField } from './custom-fields';
import type { ThemeSpec } from './theme-engine';

export type SurfacePresetId = 'optical-lab' | 'restaurant-gastro' | 'auto-care-lube';

export interface SurfacePreset {
  id: SurfacePresetId;
  label: string;
  shortLabel: string;
  subtitle: string;
  primaryAction: string;
  theme: ThemeSpec;
  spec: Spec;
}

const matrixColSchema = z.object({ id: z.string(), label: z.string(), step: z.number().nullable(), min: z.number().nullable(), max: z.number().nullable(), unit: z.string().nullable() });
const matrixRowSchema = z.object({ id: z.string(), label: z.string() });
const zoneMapSchema = z.record(z.string(), z.enum(['ok', 'observacion', 'critico'])).nullable();

export const surfaceLabCatalog = defineCatalog(schema, {
  components: {
    Card: shadcnComponentDefinitions.Card,
    Stack: shadcnComponentDefinitions.Stack,
    Grid: shadcnComponentDefinitions.Grid,
    Tabs: shadcnComponentDefinitions.Tabs,
    Heading: shadcnComponentDefinitions.Heading,
    Text: shadcnComponentDefinitions.Text,
    Badge: shadcnComponentDefinitions.Badge,
    Button: shadcnComponentDefinitions.Button,
    Input: shadcnComponentDefinitions.Input,
    Select: shadcnComponentDefinitions.Select,
    Metric: {
      props: z.object({ label: z.string(), value: z.string(), delta: z.string().nullable(), trend: z.enum(['positive', 'negative', 'neutral']).nullable() }),
      description: 'KPI metric tile respecting active ThemeSpec tokens',
    },
    MatrixField: {
      props: z.object({ label: z.string(), statePath: z.string().nullable(), value: z.record(z.string(), z.record(z.string(), z.number())).nullable(), rows: z.array(matrixRowSchema), columns: z.array(matrixColSchema), step: z.number().nullable() }),
      description: 'Editable tabular numeric matrix',
    },
    InteractiveSvgZoneField: {
      props: z.object({ label: z.string(), svgAssetId: z.enum(['optical-frame-v1', 'vehicle-top-4zones-v1']), statePath: z.string().nullable(), value: zoneMapSchema }),
      description: 'Clickable SVG zone inspection field cycling ok -> observacion -> critico',
    },
  },
  actions: {
    tallar_lente_optico: { params: z.object({ orderRef: z.string().optional(), material: z.string().optional() }), description: 'Enviar receta óptica OD/OS a laboratorio de tallado' },
    comanda_rapida: { params: z.object({ table: z.string().optional(), course: z.string().optional() }), description: 'Despachar comanda rápida a cocina KDS' },
    registrar_inspeccion: { params: z.object({ bay: z.string().optional(), vehicleId: z.string().optional() }), description: 'Guardar inspección 360° de vehículo y checklist de taller' },
  },
});

const registryResult = defineRegistry(surfaceLabCatalog, {
  components: {
    Card: shadcnComponents.Card,
    Stack: shadcnComponents.Stack,
    Grid: shadcnComponents.Grid,
    Tabs: shadcnComponents.Tabs,
    Heading: shadcnComponents.Heading,
    Text: shadcnComponents.Text,
    Badge: shadcnComponents.Badge,
    Button: shadcnComponents.Button,
    Input: shadcnComponents.Input,
    Select: shadcnComponents.Select,
    Metric: MetricField,
    MatrixField,
    InteractiveSvgZoneField,
  },
  actions: {
    tallar_lente_optico: async () => {},
    comanda_rapida: async () => {},
    registrar_inspeccion: async () => {},
  },
});

export const surfaceLabRegistry = registryResult.registry;
export const CATALOG_COMPONENT_NAMES = new Set(Object.keys(surfaceLabRegistry));

export const SURFACE_PRESETS: Record<SurfacePresetId, SurfacePreset> = {
  'optical-lab': {
    id: 'optical-lab',
    label: 'Óptica Clínica',
    shortLabel: 'Óptica',
    subtitle: 'Laboratorio oftálmico · Receta OD/OS & montura',
    primaryAction: 'tallar_lente_optico',
    theme: {
      bg: '#F4FBF9', surface: '#FFFFFF', surfaceElevated: '#E6F4F1', border: '#B8DDD5',
      text: '#0C2D2A', textMuted: '#4A6F6A', accent: '#0F766E', accentFg: '#FFFFFF',
      radius: '0.5rem', density: 'compact', fontDisplay: '"Plus Jakarta Sans", system-ui, sans-serif', fontMono: '"JetBrains Mono", monospace',
    },
    spec: {
      root: 'opt-root',
      state: {
        patientName: 'Elena Vance', material: 'Policarbonato AR 1.67', frameZones: { od_lens: 'ok', os_lens: 'ok', bridge: 'ok', left_temple: 'observacion', right_temple: 'ok' },
        rxMatrix: { od: { esf: -1.75, cil: -0.5, eje: 90, add: 1.25, dp: 31.5 }, os: { esf: -2.0, cil: -0.75, eje: 85, add: 1.25, dp: 32.0 } },
      },
      elements: {
        'opt-root': { type: 'Stack', props: { direction: 'vertical', gap: 'md' }, children: ['opt-head', 'opt-metrics', 'opt-form'] },
        'opt-head': { type: 'Stack', props: { direction: 'horizontal', justify: 'between', align: 'center' }, children: ['opt-title-grp', 'opt-badge'] },
        'opt-title-grp': { type: 'Stack', props: { direction: 'vertical', gap: 'none' }, children: ['opt-h1', 'opt-sub'] },
        'opt-h1': { type: 'Heading', props: { text: 'Orden de Laboratorio Óptico · RX-4092', level: 'h2' }, children: [] },
        'opt-sub': { type: 'Text', props: { text: 'Superficie quirúrgica adaptativa generada 100 % desde JSON', variant: 'muted' }, children: [] },
        'opt-badge': { type: 'Badge', props: { text: 'CALIBRADO ISO · 0.25 D', variant: 'secondary' }, children: [] },
        'opt-metrics': { type: 'Grid', props: { columns: 3, gap: 'sm' }, children: ['opt-m1', 'opt-m2', 'opt-m3'] },
        'opt-m1': { type: 'Metric', props: { label: 'Índice Refracción', value: '1.67 HD', delta: 'Ultraligero AR+', trend: 'positive' }, children: [] },
        'opt-m2': { type: 'Metric', props: { label: 'SLA Tallado', value: '45 min', delta: 'Prioridad Clínica', trend: 'neutral' }, children: [] },
        'opt-m3': { type: 'Metric', props: { label: 'Tolerancia Eje', value: '±1°', delta: 'Bisel Digital 3D', trend: 'positive' }, children: [] },
        'opt-form': { type: 'Card', props: { title: 'Fórmula Oftálmica & Revisión de Montura', description: 'Edita dioptrías OD/OS y marca zonas en la montura antes de enviar a tallado.' }, children: ['opt-body'] },
        'opt-body': { type: 'Stack', props: { direction: 'vertical', gap: 'md' }, children: ['opt-inputs', 'opt-rx', 'opt-frame', 'opt-submit'] },
        'opt-inputs': { type: 'Grid', props: { columns: 2, gap: 'md' }, children: ['opt-patient', 'opt-mat'] },
        'opt-patient': { type: 'Input', props: { label: 'Paciente', name: 'patientName', type: 'text', value: { $bindState: '/patientName' } }, children: [] },
        'opt-mat': { type: 'Select', props: { label: 'Material & Tratamiento', name: 'material', options: ['CR-39 Base', 'Policarbonato AR 1.67', 'Alto Índice 1.74 BlueCut', 'Fotocromático Pro'], value: { $bindState: '/material' } }, children: [] },
        'opt-rx': { type: 'MatrixField', props: { label: 'Receta Optométrica (OD / OS)', statePath: '/rxMatrix', step: 0.25, rows: [{ id: 'od', label: 'OD (Ojo Derecho)' }, { id: 'os', label: 'OS (Ojo Izquierdo)' }], columns: [{ id: 'esf', label: 'Esfera', step: 0.25, unit: 'D' }, { id: 'cil', label: 'Cilindro', step: 0.25, unit: 'D' }, { id: 'eje', label: 'Eje', step: 1, min: 0, max: 180, unit: '°' }, { id: 'add', label: 'Adición', step: 0.25, unit: 'D' }, { id: 'dp', label: 'DP', step: 0.5, unit: 'mm' }] }, children: [] },
        'opt-frame': { type: 'InteractiveSvgZoneField', props: { label: 'Inspección Visual de Montura (Click para marcar)', svgAssetId: 'optical-frame-v1', statePath: '/frameZones' }, children: [] },
        'opt-submit': { type: 'Button', props: { label: 'Enviar a Tallado Láser (tallar_lente_optico)', variant: 'primary' }, on: { press: { action: 'tallar_lente_optico', params: { orderRef: 'RX-4092', material: { $state: '/material' } } } }, children: [] },
      },
    },
  },
  'restaurant-gastro': {
    id: 'restaurant-gastro',
    label: 'Gastro-Bar / KDS',
    shortLabel: 'Restaurante',
    subtitle: 'Comandero táctil nocturno · Sala & cocina KDS',
    primaryAction: 'comanda_rapida',
    theme: {
      bg: '#0B0D12', surface: '#141821', surfaceElevated: '#1D2330', border: '#2B3345',
      text: '#F8FAFC', textMuted: '#94A3B8', accent: '#F59E0B', accentFg: '#0B0D12',
      radius: '0.875rem', density: 'touch', fontDisplay: '"Plus Jakarta Sans", system-ui, sans-serif', fontMono: '"JetBrains Mono", monospace',
    },
    spec: {
      root: 'kds-root',
      state: { activeArea: 'salon', quickTable: 'Mesa 04 · Barra Alta', quickDish: 'Smash Burger Trufada x2', quickNotes: 'Término medio, sin cebolla' },
      elements: {
        'kds-root': { type: 'Stack', props: { direction: 'vertical', gap: 'md' }, children: ['kds-head', 'kds-kpis', 'kds-tabs', 'kds-order'] },
        'kds-head': { type: 'Stack', props: { direction: 'horizontal', justify: 'between', align: 'center' }, children: ['kds-h1', 'kds-badge'] },
        'kds-h1': { type: 'Heading', props: { text: 'KDS & Comanda Táctil · Servicio Nocturno', level: 'h2' }, children: [] },
        'kds-badge': { type: 'Badge', props: { text: 'COCINA ACTIVA · MODO TOUCH', variant: 'default' }, children: [] },
        'kds-kpis': { type: 'Grid', props: { columns: 3, gap: 'md' }, children: ['kds-m1', 'kds-m2', 'kds-m3'] },
        'kds-m1': { type: 'Metric', props: { label: 'Mesas Activas', value: '14 / 18', delta: '78% ocupación', trend: 'positive' }, children: [] },
        'kds-m2': { type: 'Metric', props: { label: 'Ticket Promedio', value: '$46.80', delta: '+12% vs viernes', trend: 'positive' }, children: [] },
        'kds-m3': { type: 'Metric', props: { label: 'Tiempo KDS', value: '09:40', delta: 'Dentro de SLA 12m', trend: 'neutral' }, children: [] },
        'kds-tabs': { type: 'Tabs', props: { value: { $bindState: '/activeArea' }, tabs: [{ label: 'Salón Principal', value: 'salon' }, { label: 'Terraza & Barra', value: 'terraza' }] }, children: ['kds-salon', 'kds-terraza'] },
        'kds-salon': { type: 'Grid', props: { columns: 3, gap: 'sm' }, visible: { $state: '/activeArea', eq: 'salon' }, children: ['kds-t1', 'kds-t2', 'kds-t3'] },
        'kds-t1': { type: 'Card', props: { title: 'Mesa 01 · 4 pax', description: 'En marcha · 11 min · $94.00' }, children: ['kds-t1-b'] },
        'kds-t1-b': { type: 'Badge', props: { text: 'FUEGO / CALIENTE', variant: 'default' }, children: [] },
        'kds-t2': { type: 'Card', props: { title: 'Mesa 02 · 2 pax', description: 'Postres pedidos · $52.50' }, children: ['kds-t2-b'] },
        'kds-t2-b': { type: 'Badge', props: { text: 'LISTO PARA SERVIR', variant: 'secondary' }, children: [] },
        'kds-t3': { type: 'Card', props: { title: 'Mesa 04 · Barra', description: 'Recién sentados · 02 min' }, children: ['kds-t3-b'] },
        'kds-t3-b': { type: 'Badge', props: { text: 'ESPERANDO COMANDA', variant: 'outline' }, children: [] },
        'kds-terraza': { type: 'Grid', props: { columns: 2, gap: 'sm' }, visible: { $state: '/activeArea', eq: 'terraza' }, children: ['kds-t4', 'kds-t5'] },
        'kds-t4': { type: 'Card', props: { title: 'Lounge T1 · 6 pax', description: 'Coctelería + Tapas · $148.00' }, children: ['kds-t4-b'] },
        'kds-t4-b': { type: 'Badge', props: { text: 'BARRA MIXOLOGÍA', variant: 'default' }, children: [] },
        'kds-t5': { type: 'Card', props: { title: 'Terraza T2 · 2 pax', description: 'Cuenta solicitada · $61.00' }, children: ['kds-t5-b'] },
        'kds-t5-b': { type: 'Badge', props: { text: 'POR COBRAR', variant: 'destructive' }, children: [] },
        'kds-order': { type: 'Card', props: { title: 'Comanda Rápida Directa', description: 'Envía plato o bebida directo a la pantalla KDS sin cambiar de vista.' }, children: ['kds-order-stack'] },
        'kds-order-stack': { type: 'Stack', props: { direction: 'vertical', gap: 'md' }, children: ['kds-order-grid', 'kds-send'] },
        'kds-order-grid': { type: 'Grid', props: { columns: 3, gap: 'md' }, children: ['kds-sel-mesa', 'kds-sel-dish', 'kds-in-notes'] },
        'kds-sel-mesa': { type: 'Select', props: { label: 'Mesa / Barra', name: 'quickTable', options: ['Mesa 01 · Salón', 'Mesa 04 · Barra Alta', 'Lounge T1', 'Para Llevar'], value: { $bindState: '/quickTable' } }, children: [] },
        'kds-sel-dish': { type: 'Select', props: { label: 'Plato / Combo', name: 'quickDish', options: ['Smash Burger Trufada x2', 'Tiradito Nikkei', 'Ribeye 400g Carbón', '2x Negroni Ahumado'], value: { $bindState: '/quickDish' } }, children: [] },
        'kds-in-notes': { type: 'Input', props: { label: 'Modificadores / Alergias', name: 'quickNotes', type: 'text', value: { $bindState: '/quickNotes' } }, children: [] },
        'kds-send': { type: 'Button', props: { label: 'Enviar Comanda a Cocina (comanda_rapida)', variant: 'primary' }, on: { press: { action: 'comanda_rapida', params: { table: { $state: '/quickTable' }, course: { $state: '/quickDish' } } } }, children: [] },
      },
    },
  },
  'auto-care-lube': {
    id: 'auto-care-lube',
    label: 'Taller / Detailing',
    shortLabel: 'Auto-Care',
    subtitle: 'Recepción técnica 360° · Carrocería, bahías & fluidos',
    primaryAction: 'registrar_inspeccion',
    theme: {
      bg: '#F1F5F9', surface: '#FFFFFF', surfaceElevated: '#E2E8F0', border: '#CBD5E1',
      text: '#0F172A', textMuted: '#475569', accent: '#2563EB', accentFg: '#FFFFFF',
      radius: '0.25rem', density: 'compact', fontDisplay: '"Plus Jakarta Sans", system-ui, sans-serif', fontMono: '"JetBrains Mono", monospace',
    },
    spec: {
      root: 'auto-root',
      state: {
        plate: 'AB-942-XK · Toyota 4Runner', serviceBay: 'Bahía 02 · Elevador Hidráulico',
        vehicleZones: { front_bumper: 'observacion', left_side: 'ok', roof: 'ok', right_side: 'critico', rear_bumper: 'ok' },
        fluidCheck: { motor: { nivel: 85, vida_pct: 20 }, transmision: { nivel: 95, vida_pct: 75 }, frenos: { nivel: 70, vida_pct: 40 } },
      },
      elements: {
        'auto-root': { type: 'Stack', props: { direction: 'vertical', gap: 'md' }, children: ['auto-head', 'auto-bays', 'auto-card'] },
        'auto-head': { type: 'Stack', props: { direction: 'horizontal', justify: 'between', align: 'center' }, children: ['auto-h1', 'auto-badge'] },
        'auto-h1': { type: 'Heading', props: { text: 'Recepción Técnica & Detailing · Bahía Activa', level: 'h2' }, children: [] },
        'auto-badge': { type: 'Badge', props: { text: 'CHECKLIST MULTIPUNTO', variant: 'secondary' }, children: [] },
        'auto-bays': { type: 'Grid', props: { columns: 3, gap: 'sm' }, children: ['auto-b1', 'auto-b2', 'auto-b3'] },
        'auto-b1': { type: 'Card', props: { title: 'Bahía 01 · Cambio Aceite', description: 'Sintético 5W-30 · Técnico Carlos M.' }, children: ['auto-b1-st'] },
        'auto-b1-st': { type: 'Badge', props: { text: 'EN ELEVADOR · 65%', variant: 'secondary' }, children: [] },
        'auto-b2': { type: 'Card', props: { title: 'Bahía 02 · Detailing Cerámico', description: 'Descontaminado + Pulido 2 pasos' }, children: ['auto-b2-st'] },
        'auto-b2-st': { type: 'Badge', props: { text: 'INSPECCIÓN ACTIVA', variant: 'default' }, children: [] },
        'auto-b3': { type: 'Card', props: { title: 'Bahía 03 · Frenos & Scanner', description: 'Libre · Próximo turno 10:30' }, children: ['auto-b3-st'] },
        'auto-b3-st': { type: 'Badge', props: { text: 'DISPONIBLE', variant: 'outline' }, children: [] },
        'auto-card': { type: 'Card', props: { title: 'Inspección 360° de Carrocería & Fluidos', description: 'Toca zonas del vehículo para reportar rayones/golpes y ajusta porcentajes de desgaste.' }, children: ['auto-body'] },
        'auto-body': { type: 'Stack', props: { direction: 'vertical', gap: 'md' }, children: ['auto-top-inputs', 'auto-svg', 'auto-matrix', 'auto-btn'] },
        'auto-top-inputs': { type: 'Grid', props: { columns: 2, gap: 'md' }, children: ['auto-plate', 'auto-bay'] },
        'auto-plate': { type: 'Input', props: { label: 'Placa / Vehículo', name: 'plate', type: 'text', value: { $bindState: '/plate' } }, children: [] },
        'auto-bay': { type: 'Select', props: { label: 'Bahía Asignada', name: 'serviceBay', options: ['Bahía 01 · Aceite', 'Bahía 02 · Elevador Hidráulico', 'Bahía 03 · Scanner'], value: { $bindState: '/serviceBay' } }, children: [] },
        'auto-svg': { type: 'InteractiveSvgZoneField', props: { label: 'Mapa Superior 5 Zonas (Click cicla OK / Obs. / Crítico)', svgAssetId: 'vehicle-top-4zones-v1', statePath: '/vehicleZones' }, children: [] },
        'auto-matrix': { type: 'MatrixField', props: { label: 'Checklist Cuantitativo de Fluidos (%)', statePath: '/fluidCheck', step: 5, rows: [{ id: 'motor', label: 'Aceite Motor' }, { id: 'transmision', label: 'Transmisión' }, { id: 'frenos', label: 'Líquido Frenos' }], columns: [{ id: 'nivel', label: 'Nivel', step: 5, min: 0, max: 100, unit: '%' }, { id: 'vida_pct', label: 'Vida Útil', step: 5, min: 0, max: 100, unit: '%' }] }, children: [] },
        'auto-btn': { type: 'Button', props: { label: 'Registrar Inspección 360° (registrar_inspeccion)', variant: 'primary' }, on: { press: { action: 'registrar_inspeccion', params: { bay: { $state: '/serviceBay' }, vehicleId: { $state: '/plate' } } } }, children: [] },
      },
    },
  },
};
