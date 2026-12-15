import { defineCatalog, type Spec } from '@json-render/core';
import { defineRegistry, schema } from '@json-render/react';
import { shadcnComponentDefinitions, shadcnComponents } from '@json-render/shadcn';
import { z } from 'zod';
import { InteractiveSvgZoneField, MatrixField, MetricField } from './custom-fields';
import { LiveDataTableField, LiveKpiField, LiveRecordFormField, NavActionBarField } from './live-data-components';
import { LIVE_DATA_SOURCE_OPTIONS } from './live-data-engine';
import { ResponsiveGridField, ResponsiveStackField } from './live-layout-components';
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
const liveSourceSchema = z.enum(LIVE_DATA_SOURCE_OPTIONS);
const liveColSchema = z.object({ key: z.string(), label: z.string(), format: z.enum(['text', 'currencyMinor', 'badge', 'date']).nullable() });
const liveFormFieldSchema = z.object({ name: z.string(), label: z.string(), type: z.enum(['text', 'email', 'number']).nullable(), placeholder: z.string().nullable(), required: z.boolean().nullable() });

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
      description: 'Editorial KPI metric cell',
    },
    MatrixField: {
      props: z.object({ label: z.string(), statePath: z.string().nullable(), value: z.record(z.string(), z.record(z.string(), z.number())).nullable(), rows: z.array(matrixRowSchema), columns: z.array(matrixColSchema), step: z.number().nullable() }),
      description: 'Editable precision tabular matrix',
    },
    InteractiveSvgZoneField: {
      props: z.object({ label: z.string(), svgAssetId: z.enum(['optical-frame-v1', 'vehicle-top-4zones-v1']), statePath: z.string().nullable(), value: zoneMapSchema }),
      description: 'Clickable CAD SVG zone inspection field',
    },
    LiveKpi: {
      props: z.object({ label: z.string(), dataSource: liveSourceSchema, metricKey: z.string(), prefix: z.string().nullable(), suffix: z.string().nullable(), delta: z.string().nullable(), trend: z.enum(['positive', 'negative', 'neutral']).nullable(), navigateTo: z.string().nullable() }),
      description: 'KPI card bound to live CRM RPC dataset',
    },
    LiveDataTable: {
      props: z.object({ title: z.string(), description: z.string().nullable(), dataSource: liveSourceSchema, columns: z.array(liveColSchema), searchPlaceholder: z.string().nullable(), emptyText: z.string().nullable(), maxRows: z.number().nullable() }),
      description: 'Filterable live RPC data table with editable columns',
    },
    LiveRecordForm: {
      props: z.object({ title: z.string(), description: z.string().nullable(), actionId: z.string(), submitLabel: z.string(), fields: z.array(liveFormFieldSchema) }),
      description: 'Live or dry-run mutation form bound to CRM RPC commands',
    },
    NavActionBar: {
      props: z.object({ items: z.array(z.object({ label: z.string(), href: z.string(), variant: z.enum(['primary', 'secondary']).nullable() })) }),
      description: 'Quick route action bar',
    },
  },
  actions: {
    tallar_lente_optico: { params: z.object({ orderRef: z.string().optional(), material: z.string().optional() }), description: 'Enviar receta óptica OD/OS a laboratorio de tallado' },
    comanda_rapida: { params: z.object({ table: z.string().optional(), course: z.string().optional() }), description: 'Despachar comanda rápida a cocina KDS' },
    registrar_inspeccion: { params: z.object({ bay: z.string().optional(), vehicleId: z.string().optional() }), description: 'Guardar inspección 360° de vehículo' },
  },
});

const registryResult = defineRegistry(surfaceLabCatalog, {
  components: {
    Card: shadcnComponents.Card, Stack: ResponsiveStackField, Grid: ResponsiveGridField, Tabs: shadcnComponents.Tabs,
    Heading: shadcnComponents.Heading, Text: shadcnComponents.Text, Badge: shadcnComponents.Badge, Button: shadcnComponents.Button,
    Input: shadcnComponents.Input, Select: shadcnComponents.Select,
    Metric: MetricField, MatrixField, InteractiveSvgZoneField,
    LiveKpi: LiveKpiField, LiveDataTable: LiveDataTableField, LiveRecordForm: LiveRecordFormField, NavActionBar: NavActionBarField,
  },
  actions: { tallar_lente_optico: async () => {}, comanda_rapida: async () => {}, registrar_inspeccion: async () => {} },
});

export const surfaceLabRegistry = registryResult.registry;
export const CATALOG_COMPONENT_NAMES = new Set(Object.keys(surfaceLabRegistry));

const DISPLAY_FONT = '"Plus Jakarta Sans", system-ui, sans-serif';
const MONO_FONT = '"JetBrains Mono", monospace';

export const SURFACE_PRESETS: Record<SurfacePresetId, SurfacePreset> = {
  'optical-lab': {
    id: 'optical-lab', label: 'Óptica Clínica', shortLabel: 'Óptica',
    subtitle: 'Alabastro clínico · 2 columnas OD/OS + biselado', primaryAction: 'tallar_lente_optico',
    theme: {
      bg: '#F8F9FA', surface: '#FFFFFF', surfaceElevated: '#F1F4F5', border: '#E4E7EC',
      text: '#101828', textMuted: '#475467', accent: '#0D6E6E', accentFg: '#FFFFFF',
      radius: '0.5rem', density: 'compact', fontDisplay: DISPLAY_FONT, fontMono: MONO_FONT,
    },
    spec: {
      root: 'opt-root',
      state: {
        patientName: 'Elena Vance', material: 'Policarbonato AR 1.67',
        frameZones: { od_lens: 'ok', os_lens: 'ok', bridge: 'ok', left_temple: 'observacion', right_temple: 'ok' },
        rxMatrix: { od: { esf: -1.75, cil: -0.5, eje: 90, add: 1.25, dp: 31.5 }, os: { esf: -2.0, cil: -0.75, eje: 85, add: 1.25, dp: 32.0 } },
      },
      elements: {
        'opt-root': { type: 'Stack', props: { direction: 'vertical', gap: 'md' }, children: ['opt-head', 'opt-metrics', 'opt-split'] },
        'opt-head': { type: 'Stack', props: { direction: 'horizontal', justify: 'between', align: 'center' }, children: ['opt-title-grp', 'opt-badge'] },
        'opt-title-grp': { type: 'Stack', props: { direction: 'vertical', gap: 'none' }, children: ['opt-h1', 'opt-sub'] },
        'opt-h1': { type: 'Heading', props: { text: 'Laboratorio Oftálmico · RX-4092', level: 'h2' }, children: [] },
        'opt-sub': { type: 'Text', props: { text: 'Fórmula clínica OD/OS y verificación de montura previo a tallado', variant: 'muted' }, children: [] },
        'opt-badge': { type: 'Badge', props: { text: 'ISO 0.25 D', variant: 'secondary' }, children: [] },
        'opt-metrics': { type: 'Grid', props: { columns: 3, gap: 'sm' }, children: ['opt-m1', 'opt-m2', 'opt-m3'] },
        'opt-m1': { type: 'Metric', props: { label: 'Índice', value: '1.67 HD', delta: 'Tratamiento AR+', trend: 'positive' }, children: [] },
        'opt-m2': { type: 'Metric', props: { label: 'SLA Lab', value: '45 min', delta: 'Turno prioritario', trend: 'neutral' }, children: [] },
        'opt-m3': { type: 'Metric', props: { label: 'Tolerancia', value: '±1°', delta: 'Bisel CNC 3D', trend: 'positive' }, children: [] },
        'opt-split': { type: 'Grid', props: { columns: 2, gap: 'md' }, children: ['opt-left-col', 'opt-right-col'] },
        'opt-left-col': { type: 'Card', props: { title: 'Receta Optométrica OD / OS', description: 'Paciente, índice óptico y graduación por paso 0.25 D' }, children: ['opt-left-stack'] },
        'opt-left-stack': { type: 'Stack', props: { direction: 'vertical', gap: 'md' }, children: ['opt-inputs', 'opt-rx'] },
        'opt-inputs': { type: 'Grid', props: { columns: 2, gap: 'sm' }, children: ['opt-patient', 'opt-mat'] },
        'opt-patient': { type: 'Input', props: { label: 'Paciente', name: 'patientName', type: 'text', value: { $bindState: '/patientName' } }, children: [] },
        'opt-mat': { type: 'Select', props: { label: 'Material', name: 'material', options: ['CR-39 Base', 'Policarbonato AR 1.67', 'Alto Índice 1.74', 'Fotocromático Pro'], value: { $bindState: '/material' } }, children: [] },
        'opt-rx': { type: 'MatrixField', props: { label: 'Graduación Dióptrica', statePath: '/rxMatrix', step: 0.25, rows: [{ id: 'od', label: 'OD' }, { id: 'os', label: 'OS' }], columns: [{ id: 'esf', label: 'Esf', step: 0.25 }, { id: 'cil', label: 'Cil', step: 0.25 }, { id: 'eje', label: 'Eje', step: 1, min: 0, max: 180 }, { id: 'add', label: 'Add', step: 0.25 }, { id: 'dp', label: 'DP', step: 0.5 }] }, children: [] },
        'opt-right-col': { type: 'Card', props: { title: 'Montura & Despacho', description: 'Marca defectos o ajustes en armazón antes de tallar' }, children: ['opt-right-stack'] },
        'opt-right-stack': { type: 'Stack', props: { direction: 'vertical', gap: 'md' }, children: ['opt-frame', 'opt-submit'] },
        'opt-frame': { type: 'InteractiveSvgZoneField', props: { label: 'Esquema de Montura', svgAssetId: 'optical-frame-v1', statePath: '/frameZones' }, children: [] },
        'opt-submit': { type: 'Button', props: { label: 'Enviar a Tallado · tallar_lente_optico', variant: 'primary' }, on: { press: { action: 'tallar_lente_optico', params: { orderRef: 'RX-4092', material: { $state: '/material' } } } }, children: [] },
      },
    },
  },
  'restaurant-gastro': {
    id: 'restaurant-gastro', label: 'Gastro-Bar / KDS', shortLabel: 'Gastro KDS',
    subtitle: 'Obsidiana mate · Touch 48px, tabs de sala & comanda', primaryAction: 'comanda_rapida',
    theme: {
      bg: '#11100F', surface: '#191716', surfaceElevated: '#23201E', border: '#2E2A27',
      text: '#FAF8F5', textMuted: '#A8A29E', accent: '#EA8C2E', accentFg: '#11100F',
      radius: '0.75rem', density: 'touch', fontDisplay: DISPLAY_FONT, fontMono: MONO_FONT,
    },
    spec: {
      root: 'kds-root',
      state: { activeArea: 'salon', quickTable: 'Mesa 04 · Barra Alta', quickDish: 'Smash Burger Trufada x2', quickNotes: 'Término medio, sin cebolla' },
      elements: {
        'kds-root': { type: 'Stack', props: { direction: 'vertical', gap: 'md' }, children: ['kds-head', 'kds-kpis', 'kds-tabs', 'kds-order'] },
        'kds-head': { type: 'Stack', props: { direction: 'horizontal', justify: 'between', align: 'center' }, children: ['kds-h1', 'kds-badge'] },
        'kds-h1': { type: 'Heading', props: { text: 'KDS & Sala · Turno Noche', level: 'h2' }, children: [] },
        'kds-badge': { type: 'Badge', props: { text: 'COCINA ACTIVA · TOUCH', variant: 'default' }, children: [] },
        'kds-kpis': { type: 'Grid', props: { columns: 3, gap: 'md' }, children: ['kds-m1', 'kds-m2', 'kds-m3'] },
        'kds-m1': { type: 'Metric', props: { label: 'Mesas Activas', value: '14 / 18', delta: '78% ocupación', trend: 'positive' }, children: [] },
        'kds-m2': { type: 'Metric', props: { label: 'Ticket Medio', value: '$46.80', delta: '+12% vs viernes', trend: 'positive' }, children: [] },
        'kds-m3': { type: 'Metric', props: { label: 'Ciclo KDS', value: '09:40', delta: 'Bajo SLA 12m', trend: 'neutral' }, children: [] },
        'kds-tabs': { type: 'Tabs', props: { value: { $bindState: '/activeArea' }, tabs: [{ label: 'Salón Principal', value: 'salon' }, { label: 'Terraza & Barra', value: 'terraza' }] }, children: ['kds-salon', 'kds-terraza'] },
        'kds-salon': { type: 'Grid', props: { columns: 3, gap: 'sm' }, visible: { $state: '/activeArea', eq: 'salon' }, children: ['kds-t1', 'kds-t2', 'kds-t3'] },
        'kds-t1': { type: 'Card', props: { title: 'Mesa 01 · 4 pax', description: 'En marcha · 11 min · $94.00' }, children: ['kds-t1-b'] },
        'kds-t1-b': { type: 'Badge', props: { text: 'FUEGO / CALIENTE', variant: 'default' }, children: [] },
        'kds-t2': { type: 'Card', props: { title: 'Mesa 02 · 2 pax', description: 'Postres pedidos · $52.50' }, children: ['kds-t2-b'] },
        'kds-t2-b': { type: 'Badge', props: { text: 'LISTO PARA SERVIR', variant: 'secondary' }, children: [] },
        'kds-t3': { type: 'Card', props: { title: 'Mesa 04 · Barra', description: 'Recién sentados · 02 min' }, children: ['kds-t3-b'] },
        'kds-t3-b': { type: 'Badge', props: { text: 'SIN COMANDA', variant: 'outline' }, children: [] },
        'kds-terraza': { type: 'Grid', props: { columns: 2, gap: 'sm' }, visible: { $state: '/activeArea', eq: 'terraza' }, children: ['kds-t4', 'kds-t5'] },
        'kds-t4': { type: 'Card', props: { title: 'Lounge T1 · 6 pax', description: 'Coctelería + Tapas · $148.00' }, children: ['kds-t4-b'] },
        'kds-t4-b': { type: 'Badge', props: { text: 'MIXOLOGÍA', variant: 'default' }, children: [] },
        'kds-t5': { type: 'Card', props: { title: 'Terraza T2 · 2 pax', description: 'Cuenta solicitada · $61.00' }, children: ['kds-t5-b'] },
        'kds-t5-b': { type: 'Badge', props: { text: 'POR COBRAR', variant: 'destructive' }, children: [] },
        'kds-order': { type: 'Card', props: { title: 'Comanda Rápida Directa', description: 'Despacho inmediato a impresora / pantalla de cocina' }, children: ['kds-order-stack'] },
        'kds-order-stack': { type: 'Stack', props: { direction: 'vertical', gap: 'md' }, children: ['kds-order-grid', 'kds-send'] },
        'kds-order-grid': { type: 'Grid', props: { columns: 3, gap: 'md' }, children: ['kds-sel-mesa', 'kds-sel-dish', 'kds-in-notes'] },
        'kds-sel-mesa': { type: 'Select', props: { label: 'Mesa / Barra', name: 'quickTable', options: ['Mesa 01 · Salón', 'Mesa 04 · Barra Alta', 'Lounge T1', 'Para Llevar'], value: { $bindState: '/quickTable' } }, children: [] },
        'kds-sel-dish': { type: 'Select', props: { label: 'Plato / Combo', name: 'quickDish', options: ['Smash Burger Trufada x2', 'Tiradito Nikkei', 'Ribeye 400g Carbón', '2x Negroni Ahumado'], value: { $bindState: '/quickDish' } }, children: [] },
        'kds-in-notes': { type: 'Input', props: { label: 'Modificadores', name: 'quickNotes', type: 'text', value: { $bindState: '/quickNotes' } }, children: [] },
        'kds-send': { type: 'Button', props: { label: 'Despachar Comanda · comanda_rapida', variant: 'primary' }, on: { press: { action: 'comanda_rapida', params: { table: { $state: '/quickTable' }, course: { $state: '/quickDish' } } } }, children: [] },
      },
    },
  },
  'auto-care-lube': {
    id: 'auto-care-lube', label: 'Taller / Detailing', shortLabel: 'Auto-Care',
    subtitle: 'Taller técnico · Bahías arriba + inspección 360° en split', primaryAction: 'registrar_inspeccion',
    theme: {
      bg: '#F3F4F6', surface: '#FFFFFF', surfaceElevated: '#E5E7EB', border: '#D1D5DB',
      text: '#111827', textMuted: '#4B5563', accent: '#1D4ED8', accentFg: '#FFFFFF',
      radius: '0.25rem', density: 'compact', fontDisplay: DISPLAY_FONT, fontMono: MONO_FONT,
    },
    spec: {
      root: 'auto-root',
      state: {
        plate: 'AB-942-XK · Toyota 4Runner', serviceBay: 'Bahía 02 · Elevador Hidráulico',
        vehicleZones: { front_bumper: 'observacion', left_side: 'ok', roof: 'ok', right_side: 'critico', rear_bumper: 'ok' },
        fluidCheck: { motor: { nivel: 85, vida_pct: 20 }, transmision: { nivel: 95, vida_pct: 75 }, frenos: { nivel: 70, vida_pct: 40 } },
      },
      elements: {
        'auto-root': { type: 'Stack', props: { direction: 'vertical', gap: 'md' }, children: ['auto-head', 'auto-bays', 'auto-split'] },
        'auto-head': { type: 'Stack', props: { direction: 'horizontal', justify: 'between', align: 'center' }, children: ['auto-h1', 'auto-badge'] },
        'auto-h1': { type: 'Heading', props: { text: 'Recepción Técnica & Bahías · Taller Central', level: 'h2' }, children: [] },
        'auto-badge': { type: 'Badge', props: { text: 'INSPECCIÓN 360°', variant: 'secondary' }, children: [] },
        'auto-bays': { type: 'Grid', props: { columns: 3, gap: 'sm' }, children: ['auto-b1', 'auto-b2', 'auto-b3'] },
        'auto-b1': { type: 'Card', props: { title: 'Bahía 01 · Lubricación', description: 'Sintético 5W-30 · Carlos M.' }, children: ['auto-b1-st'] },
        'auto-b1-st': { type: 'Badge', props: { text: 'EN ELEVADOR · 65%', variant: 'secondary' }, children: [] },
        'auto-b2': { type: 'Card', props: { title: 'Bahía 02 · Detailing', description: 'Descontaminado + Cerámico 2 pasos' }, children: ['auto-b2-st'] },
        'auto-b2-st': { type: 'Badge', props: { text: 'ACTIVA', variant: 'default' }, children: [] },
        'auto-b3': { type: 'Card', props: { title: 'Bahía 03 · Frenos / OBD', description: 'Disponible · Turno 10:30' }, children: ['auto-b3-st'] },
        'auto-b3-st': { type: 'Badge', props: { text: 'LIBRE', variant: 'outline' }, children: [] },
        'auto-split': { type: 'Grid', props: { columns: 2, gap: 'md' }, children: ['auto-svg-card', 'auto-fluid-card'] },
        'auto-svg-card': { type: 'Card', props: { title: 'Inspección de Carrocería', description: 'Toca zonas para reportar golpes, rayones o estado OK' }, children: ['auto-svg'] },
        'auto-svg': { type: 'InteractiveSvgZoneField', props: { label: 'Vista Superior CAD (5 zonas)', svgAssetId: 'vehicle-top-4zones-v1', statePath: '/vehicleZones' }, children: [] },
        'auto-fluid-card': { type: 'Card', props: { title: 'Fluidos & Checklist', description: 'Asigna bahía, registra porcentajes y cierra orden' }, children: ['auto-right-stack'] },
        'auto-right-stack': { type: 'Stack', props: { direction: 'vertical', gap: 'md' }, children: ['auto-top-inputs', 'auto-matrix', 'auto-btn'] },
        'auto-top-inputs': { type: 'Grid', props: { columns: 2, gap: 'sm' }, children: ['auto-plate', 'auto-bay'] },
        'auto-plate': { type: 'Input', props: { label: 'Placa / Vehículo', name: 'plate', type: 'text', value: { $bindState: '/plate' } }, children: [] },
        'auto-bay': { type: 'Select', props: { label: 'Bahía', name: 'serviceBay', options: ['Bahía 01 · Aceite', 'Bahía 02 · Elevador Hidráulico', 'Bahía 03 · Scanner'], value: { $bindState: '/serviceBay' } }, children: [] },
        'auto-matrix': { type: 'MatrixField', props: { label: 'Telemetría de Fluidos (%)', statePath: '/fluidCheck', step: 5, rows: [{ id: 'motor', label: 'Aceite Motor' }, { id: 'transmision', label: 'Transmisión' }, { id: 'frenos', label: 'Frenos' }], columns: [{ id: 'nivel', label: 'Nivel', step: 5, min: 0, max: 100, unit: '%' }, { id: 'vida_pct', label: 'Vida', step: 5, min: 0, max: 100, unit: '%' }] }, children: [] },
        'auto-btn': { type: 'Button', props: { label: 'Guardar Inspección · registrar_inspeccion', variant: 'primary' }, on: { press: { action: 'registrar_inspeccion', params: { bay: { $state: '/serviceBay' }, vehicleId: { $state: '/plate' } } } }, children: [] },
      },
    },
  },
};
