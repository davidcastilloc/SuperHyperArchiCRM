import type { Spec, UIElement } from '@json-render/core';
import type { LiveDataSourceId } from './live-data-engine';
import { buildVerticalSubRouteSpec, DOMAIN_TABLES, type TableDef } from './vertical-pov-subroutes';
import { isSupportedA2uiRoute, VERTICAL_POV_META, type VerticalPovId } from './vertical-pov-themes';

interface KpiDef { label: string; dataSource: LiveDataSourceId; metricKey: string; delta: string; navigateTo: string }
interface DashBlueprint {
  title: string;
  subtitle: string;
  badge: string;
  actions: Array<{ label: string; href: string; variant?: 'primary' | 'secondary' }>;
  kpis: [KpiDef, KpiDef, KpiDef, KpiDef];
  leftTable: TableDef;
  rightTable: TableDef;
  widget?: 'cad-vehicle' | 'matrix-vitals';
}

const DASH_MAP: Record<VerticalPovId, DashBlueprint> = {
  'distro-wms': {
    title: 'Torre Logística CEDI & Distribución B2B', subtitle: 'Control de stock FEFO, pedidos mayoristas y despacho por ruta', badge: 'DISTRO · WMS',
    actions: [{ label: 'Abrir WMS (F6)', href: '/wms', variant: 'primary' }, { label: 'Mayoristas', href: '/parties', variant: 'secondary' }, { label: 'Pedidos B2B', href: '/orders', variant: 'secondary' }],
    kpis: [
      { label: 'SKUs Activos', dataSource: 'catalog.products', metricKey: 'activeCount', delta: 'Catálogo maestro', navigateTo: '/catalog' },
      { label: 'Unidades CEDI', dataSource: 'wms.balances', metricKey: 'totalUnits', delta: 'Stock disponible', navigateTo: '/wms' },
      { label: 'Pedidos B2B', dataSource: 'pos.orders', metricKey: 'total', delta: 'Órdenes emitidas', navigateTo: '/orders' },
      { label: 'Mayoristas', dataSource: 'crm.parties', metricKey: 'total', delta: 'Cuentas activas', navigateTo: '/parties' },
    ],
    leftTable: DOMAIN_TABLES.wms, rightTable: DOMAIN_TABLES.orders,
  },
  'retail-pos': {
    title: 'Operación Comercial Retail & Caja Rápida', subtitle: 'Piso de venta táctil: tickets del turno, productos y compradores', badge: 'RETAIL · POS',
    actions: [{ label: 'Abrir Caja POS (F2)', href: '/pos', variant: 'primary' }, { label: 'Tickets', href: '/orders', variant: 'secondary' }, { label: 'Productos', href: '/catalog', variant: 'secondary' }],
    kpis: [
      { label: 'Tickets Emitidos', dataSource: 'pos.orders', metricKey: 'total', delta: 'Caja activa', navigateTo: '/orders' },
      { label: 'Volumen Ventas', dataSource: 'pos.orders', metricKey: 'revenueMajor', delta: 'Turno en curso', navigateTo: '/orders' },
      { label: 'Productos PVP', dataSource: 'catalog.products', metricKey: 'total', delta: 'SKUs en góndola', navigateTo: '/catalog' },
      { label: 'Compradores', dataSource: 'crm.parties', metricKey: 'total', delta: 'Club fidelización', navigateTo: '/parties' },
    ],
    leftTable: DOMAIN_TABLES.orders, rightTable: DOMAIN_TABLES.products,
  },
  'tech-service': {
    title: 'Mesa de Servicio Técnico & Laboratorio RMA', subtitle: 'Recepción de equipos, diagnóstico de fallas y control de garantías', badge: 'TALLER · RMA',
    actions: [{ label: 'Nueva Orden Técnica', href: '/claims', variant: 'primary' }, { label: 'Repuestos', href: '/catalog', variant: 'secondary' }, { label: 'Clientes', href: '/parties', variant: 'secondary' }],
    kpis: [
      { label: 'Tickets / RMAs', dataSource: 'services.claims', metricKey: 'total', delta: 'Cola técnica', navigateTo: '/claims' },
      { label: 'En Diagnóstico', dataSource: 'services.claims', metricKey: 'openCount', delta: 'Bancos activos', navigateTo: '/claims' },
      { label: 'Repuestos', dataSource: 'catalog.products', metricKey: 'total', delta: 'Partes y servicios', navigateTo: '/catalog' },
      { label: 'Clientes', dataSource: 'crm.parties', metricKey: 'total', delta: 'Propietarios', navigateTo: '/parties' },
    ],
    leftTable: DOMAIN_TABLES.claims, rightTable: DOMAIN_TABLES.partiesClinic,
  },
  'hospitality-pms': {
    title: 'Recepción Hotelera PMS, Habitaciones & KDS', subtitle: 'Rack de ocupación en vivo, check-ins y consumos de huéspedes', badge: 'HOSPITALITY · PMS',
    actions: [{ label: 'Rack Habitaciones', href: '/spaces', variant: 'primary' }, { label: 'Huéspedes', href: '/parties', variant: 'secondary' }, { label: 'Consumos POS', href: '/pos', variant: 'secondary' }],
    kpis: [
      { label: 'Habitaciones', dataSource: 'hospitality.units', metricKey: 'roomsCount', delta: 'Inventario rack', navigateTo: '/spaces' },
      { label: 'Reservas Activas', dataSource: 'hospitality.bookings', metricKey: 'activeBookingsCount', delta: 'Ocupación en curso', navigateTo: '/spaces' },
      { label: 'Huéspedes', dataSource: 'crm.parties', metricKey: 'total', delta: 'Directorio PMS', navigateTo: '/parties' },
      { label: 'Cargos & Folios', dataSource: 'pos.orders', metricKey: 'revenueMajor', delta: 'Consumos de estadía', navigateTo: '/orders' },
    ],
    leftTable: DOMAIN_TABLES.units, rightTable: DOMAIN_TABLES.bookings,
  },
  'clinic-practice': {
    title: 'Consola Asistencial & Consultorio Clínico', subtitle: 'Pacientes, signos vitales de triaje y arancel de procedimientos', badge: 'CLÍNICA · EHR',
    actions: [{ label: 'Historia Clínica', href: '/clinical-ehr', variant: 'primary' }, { label: 'Pacientes', href: '/parties', variant: 'secondary' }, { label: 'Agenda Médica', href: '/tasks', variant: 'secondary' }],
    kpis: [
      { label: 'Pacientes', dataSource: 'crm.parties', metricKey: 'total', delta: 'Expedientes activos', navigateTo: '/parties' },
      { label: 'Citas & Notas', dataSource: 'crm.interactions', metricKey: 'total', delta: 'Agenda asistencial', navigateTo: '/tasks' },
      { label: 'Procedimientos', dataSource: 'catalog.products', metricKey: 'total', delta: 'Arancel clínico', navigateTo: '/catalog' },
      { label: 'Facturación CxC', dataSource: 'finance.ar', metricKey: 'arCount', delta: 'Seguros y copagos', navigateTo: '/finance' },
    ],
    leftTable: DOMAIN_TABLES.partiesClinic, rightTable: DOMAIN_TABLES.products, widget: 'matrix-vitals',
  },
  'legal-psa': {
    title: 'Práctica Jurídica, Expedientes & Trust IOLTA', subtitle: 'Representados verificados, asuntos activos y minutas fiduciarias', badge: 'LEGAL · IOLTA',
    actions: [{ label: 'Legal Hub', href: '/legal-hub', variant: 'primary' }, { label: 'Representados', href: '/parties', variant: 'secondary' }, { label: 'Trust / IOLTA', href: '/finance', variant: 'secondary' }],
    kpis: [
      { label: 'Representados', dataSource: 'crm.parties', metricKey: 'total', delta: 'Sin conflicto', navigateTo: '/parties' },
      { label: 'Expedientes', dataSource: 'crm.deals', metricKey: 'openCount', delta: 'Asuntos en curso', navigateTo: '/deals' },
      { label: 'Minutas CxC', dataSource: 'finance.ar', metricKey: 'arCount', delta: 'Honorarios vigentes', navigateTo: '/finance' },
      { label: 'Actuaciones', dataSource: 'crm.interactions', metricKey: 'total', delta: 'Plazos procesales', navigateTo: '/tasks' },
    ],
    leftTable: DOMAIN_TABLES.deals, rightTable: DOMAIN_TABLES.financeAr,
  },
  'property-condo': {
    title: 'Administración Predial, Condominio & Alícuotas', subtitle: 'Padrón de residentes, mantenimiento predial y recaudación HOA', badge: 'CONDOMINIO · HOA',
    actions: [{ label: 'Unidades & Leases', href: '/leases', variant: 'primary' }, { label: 'Residentes', href: '/parties', variant: 'secondary' }, { label: 'Tickets Mant.', href: '/claims', variant: 'secondary' }],
    kpis: [
      { label: 'Residentes', dataSource: 'crm.parties', metricKey: 'total', delta: 'Copropietarios', navigateTo: '/parties' },
      { label: 'Tickets Mant.', dataSource: 'services.claims', metricKey: 'openCount', delta: 'Solicitudes abiertas', navigateTo: '/claims' },
      { label: 'Recibos CxC', dataSource: 'finance.ar', metricKey: 'arCount', delta: 'Recaudación HOA', navigateTo: '/finance' },
      { label: 'Cuentas Pagar', dataSource: 'finance.ar', metricKey: 'apCount', delta: 'Proveedores predio', navigateTo: '/finance' },
    ],
    leftTable: DOMAIN_TABLES.partiesCondo, rightTable: DOMAIN_TABLES.claims,
  },
  'industrial-gate': {
    title: 'Centro de Garita Industrial, Flota & Perímetro', subtitle: 'Control de accesos LPR, inspección 360° CAD y transportistas', badge: 'GARITA · LPR',
    actions: [{ label: 'Consola Garita', href: '/physical', variant: 'primary' }, { label: 'Transportistas', href: '/parties', variant: 'secondary' }, { label: 'Incidentes', href: '/claims', variant: 'secondary' }],
    kpis: [
      { label: 'Perímetro', dataSource: 'physical.passes', metricKey: 'lockdownStatus', delta: 'Seguridad física', navigateTo: '/physical' },
      { label: 'Equipos LAN', dataSource: 'physical.devices', metricKey: 'devicesCount', delta: 'Barreras & LPR', navigateTo: '/physical' },
      { label: 'Pases Patio', dataSource: 'physical.passes', metricKey: 'activePassesCount', delta: 'Tránsito vehicular', navigateTo: '/physical' },
      { label: 'Flotas', dataSource: 'crm.parties', metricKey: 'total', delta: 'Choferes activos', navigateTo: '/parties' },
    ],
    leftTable: DOMAIN_TABLES.passes, rightTable: DOMAIN_TABLES.devices, widget: 'cad-vehicle',
  },
  'omni-enterprise': {
    title: 'Consola Ejecutiva Multi-Vertical · SHAC', subtitle: 'Visión consolidada de cuentas, inventario, ventas y cobranza', badge: 'OMNI · ENTERPRISE',
    actions: [{ label: 'Abrir POS (F2)', href: '/pos', variant: 'primary' }, { label: 'Catálogo', href: '/catalog', variant: 'secondary' }, { label: 'WMS (F6)', href: '/wms', variant: 'secondary' }],
    kpis: [
      { label: 'Cuentas', dataSource: 'crm.parties', metricKey: 'total', delta: 'Directorio global', navigateTo: '/parties' },
      { label: 'SKUs Activos', dataSource: 'catalog.products', metricKey: 'activeCount', delta: 'Catálogo maestro', navigateTo: '/catalog' },
      { label: 'Órdenes', dataSource: 'pos.orders', metricKey: 'total', delta: 'Multi-sucursal', navigateTo: '/orders' },
      { label: 'Ventas', dataSource: 'pos.orders', metricKey: 'revenueMajor', delta: 'Facturación acumulada', navigateTo: '/orders' },
    ],
    leftTable: DOMAIN_TABLES.orders, rightTable: DOMAIN_TABLES.wms,
  },
};

function makeDashSpec(povId: VerticalPovId): Spec {
  const d = DASH_MAP[povId];
  const children = ['dash-head', 'dash-kpis', 'dash-split', ...(d.widget ? ['dash-widget'] : [])];
  const elements: Record<string, UIElement> = {
    'dash-root': { type: 'Stack', props: { direction: 'vertical', gap: 'md' }, children },
    'dash-head': { type: 'Stack', props: { direction: 'horizontal', justify: 'between', align: 'center' }, children: ['dash-title-grp', 'dash-actions'] },
    'dash-title-grp': { type: 'Stack', props: { direction: 'vertical', gap: 'none' }, children: ['dash-badge', 'dash-h1', 'dash-sub'] },
    'dash-badge': { type: 'Badge', props: { text: d.badge, variant: 'secondary' }, children: [] },
    'dash-h1': { type: 'Heading', props: { text: d.title, level: 'h2' }, children: [] },
    'dash-sub': { type: 'Text', props: { text: d.subtitle, variant: 'muted' }, children: [] },
    'dash-actions': { type: 'NavActionBar', props: { items: d.actions }, children: [] },
    'dash-kpis': { type: 'Grid', props: { columns: 4, gap: 'sm' }, children: ['kpi-1', 'kpi-2', 'kpi-3', 'kpi-4'] },
    'kpi-1': { type: 'LiveKpi', props: { ...d.kpis[0], trend: 'positive' }, children: [] },
    'kpi-2': { type: 'LiveKpi', props: { ...d.kpis[1], trend: 'positive' }, children: [] },
    'kpi-3': { type: 'LiveKpi', props: { ...d.kpis[2], trend: 'neutral' }, children: [] },
    'kpi-4': { type: 'LiveKpi', props: { ...d.kpis[3], trend: 'neutral' }, children: [] },
    'dash-split': { type: 'Grid', props: { columns: 2, gap: 'md' }, children: ['tbl-left', 'tbl-right'] },
    'tbl-left': { type: 'LiveDataTable', props: { ...d.leftTable, maxRows: 8 }, children: [] },
    'tbl-right': { type: 'LiveDataTable', props: { ...d.rightTable, maxRows: 8 }, children: [] },
  };
  const state: Record<string, unknown> = {};
  if (d.widget === 'cad-vehicle') {
    state.vehicleZones = { front_bumper: 'observacion', left_side: 'ok', roof: 'ok', right_side: 'ok', rear_bumper: 'ok' };
    elements['dash-widget'] = { type: 'InteractiveSvgZoneField', props: { label: 'Inspección Rápida de Garita (CAD)', svgAssetId: 'vehicle-top-4zones-v1', statePath: '/vehicleZones' }, children: [] };
  } else if (d.widget === 'matrix-vitals') {
    state.vitalsMatrix = { actual: { pas: 118, pad: 76, fc: 72, spo2: 98 }, basal: { pas: 120, pad: 80, fc: 70, spo2: 98 } };
    elements['dash-widget'] = { type: 'MatrixField', props: { label: 'Triaje & Signos Vitales de Consulta', statePath: '/vitalsMatrix', step: 1, rows: [{ id: 'actual', label: 'Actual' }, { id: 'basal', label: 'Basal' }], columns: [{ id: 'pas', label: 'PAS mmHg', step: 2, min: 60, max: 240 }, { id: 'pad', label: 'PAD mmHg', step: 2, min: 40, max: 140 }, { id: 'fc', label: 'FC lpm', step: 1, min: 35, max: 200 }, { id: 'spo2', label: 'SpO2 %', step: 1, min: 70, max: 100 }] }, children: [] };
  }
  return { root: 'dash-root', state, elements };
}

export function buildVerticalScreenSpec(povId: VerticalPovId, pathname: string): Spec | null {
  if (!isSupportedA2uiRoute(pathname)) return null;
  if (pathname === '/') return makeDashSpec(povId);
  return buildVerticalSubRouteSpec(povId, pathname);
}

export function createEditableBlankSpec(pathname: string, povId: VerticalPovId): Spec {
  const meta = VERTICAL_POV_META[povId];
  return {
    root: 'custom-root', state: {},
    elements: {
      'custom-root': { type: 'Stack', props: { direction: 'vertical', gap: 'md' }, children: ['custom-h1', 'custom-sub', 'custom-kpis', 'custom-tbl'] },
      'custom-h1': { type: 'Heading', props: { text: `Vista ${pathname} · ${meta.label}`, level: 'h2' }, children: [] },
      'custom-sub': { type: 'Text', props: { text: meta.tagline, variant: 'muted' }, children: [] },
      'custom-kpis': { type: 'Grid', props: { columns: 2, gap: 'sm' }, children: ['ck-a', 'ck-b'] },
      'ck-a': { type: 'LiveKpi', props: { label: 'Cuentas', dataSource: 'crm.parties', metricKey: 'total', trend: 'neutral' }, children: [] },
      'ck-b': { type: 'LiveKpi', props: { label: 'Catálogo', dataSource: 'catalog.products', metricKey: 'total', trend: 'positive' }, children: [] },
      'custom-tbl': { type: 'LiveDataTable', props: { ...DOMAIN_TABLES.partiesCommercial, maxRows: 10 }, children: [] },
    },
  };
}
