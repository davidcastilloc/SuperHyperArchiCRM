import type { Spec, UIElement } from '@json-render/core';
import type { LiveDataSourceId } from './live-data-engine';
import { isSupportedA2uiRoute, VERTICAL_POV_META, type VerticalPovId } from './vertical-pov-themes';

interface KpiDef { label: string; dataSource: LiveDataSourceId; metricKey: string; delta: string; navigateTo: string }
interface TableDef { title: string; description: string; dataSource: LiveDataSourceId; columns: Array<{ key: string; label: string; format?: 'text' | 'currencyMinor' | 'badge' | 'date' }> }
interface DashBlueprint {
  title: string;
  subtitle: string;
  badge: string;
  actions: Array<{ label: string; href: string; variant?: 'primary' | 'secondary' }>;
  kpis: [KpiDef, KpiDef, KpiDef, KpiDef];
  leftTable: TableDef;
  rightTable: TableDef;
  widget?: 'cad-vehicle' | 'matrix-rx';
}

const PARTIES_TABLE: TableDef = {
  title: 'Directorio Activo', description: 'Registros en tiempo real desde crm_parties', dataSource: 'crm.parties',
  columns: [{ key: 'displayName', label: 'Nombre' }, { key: 'rolesMask', label: 'Rol', format: 'badge' }, { key: 'primaryEmail', label: 'Correo' }, { key: 'creditLimitMinor', label: 'Crédito', format: 'currencyMinor' }],
};
const PRODUCTS_TABLE: TableDef = {
  title: 'Catálogo & Tarifas', description: 'SKUs activos desde catalog.products', dataSource: 'catalog.products',
  columns: [{ key: 'sku', label: 'SKU' }, { key: 'name', label: 'Producto' }, { key: 'basePriceMinor', label: 'Precio', format: 'currencyMinor' }, { key: 'primaryCurrency', label: 'Moneda', format: 'badge' }],
};
const ORDERS_TABLE: TableDef = {
  title: 'Órdenes & Tickets', description: 'Transacciones en vivo desde pos.orders', dataSource: 'pos.orders',
  columns: [{ key: 'orderNumber', label: 'N° Orden' }, { key: 'partyName', label: 'Cliente' }, { key: 'grandTotalMinor', label: 'Total', format: 'currencyMinor' }, { key: 'status', label: 'Estado', format: 'badge' }],
};
const WMS_TABLE: TableDef = {
  title: 'Inventario & Lotes FEFO', description: 'Balances reales en BranchInventoryDO', dataSource: 'wms.balances',
  columns: [{ key: 'sku', label: 'SKU' }, { key: 'lotCode', label: 'Lote' }, { key: 'availableUnits', label: 'Disp.' }, { key: 'expiryDate', label: 'Vence', format: 'date' }],
};
const CLAIMS_TABLE: TableDef = {
  title: 'Órdenes Técnicas & RMA', description: 'Cola operativa desde services.claims', dataSource: 'services.claims',
  columns: [{ key: 'claimNumber', label: 'Ticket' }, { key: 'priority', label: 'Prioridad', format: 'badge' }, { key: 'status', label: 'Estado', format: 'badge' }, { key: 'notes', label: 'Notas' }],
};

const DASH_MAP: Record<VerticalPovId, DashBlueprint> = {
  'distro-wms': {
    title: 'Torre Logística CEDI & Distribución B2B', subtitle: 'Control de stock FEFO, pedidos mayoristas y despacho por ruta', badge: 'POV DISTRO-WMS',
    actions: [{ label: 'Abrir WMS (F6)', href: '/wms', variant: 'primary' }, { label: 'Mayoristas', href: '/parties', variant: 'secondary' }, { label: 'Pedidos B2B', href: '/orders', variant: 'secondary' }],
    kpis: [
      { label: 'SKUs Activos', dataSource: 'catalog.products', metricKey: 'activeCount', delta: 'Catálogo maestro', navigateTo: '/catalog' },
      { label: 'Unidades en CEDI', dataSource: 'wms.balances', metricKey: 'totalUnits', delta: 'Stock disponible', navigateTo: '/wms' },
      { label: 'Pedidos B2B', dataSource: 'pos.orders', metricKey: 'total', delta: 'Órdenes emitidas', navigateTo: '/orders' },
      { label: 'Mayoristas', dataSource: 'crm.parties', metricKey: 'total', delta: 'Cuentas activas', navigateTo: '/parties' },
    ],
    leftTable: WMS_TABLE, rightTable: ORDERS_TABLE,
  },
  'retail-pos': {
    title: 'Operación Comercial Retail & Caja Rápida', subtitle: 'Vista táctil de mostrador: ventas del día, inventario y compradores', badge: 'POV RETAIL-POS',
    actions: [{ label: 'Abrir Caja POS (F2)', href: '/pos', variant: 'primary' }, { label: 'Tickets', href: '/orders', variant: 'secondary' }, { label: 'Productos', href: '/catalog', variant: 'secondary' }],
    kpis: [
      { label: 'Tickets Emitidos', dataSource: 'pos.orders', metricKey: 'total', delta: 'Caja activa', navigateTo: '/orders' },
      { label: 'Volumen Ventas', dataSource: 'pos.orders', metricKey: 'revenueMajor', delta: 'Facturación acumulada', navigateTo: '/orders' },
      { label: 'Productos PVP', dataSource: 'catalog.products', metricKey: 'total', delta: 'SKUs en góndola', navigateTo: '/catalog' },
      { label: 'Compradores', dataSource: 'crm.parties', metricKey: 'total', delta: 'Club & fidelización', navigateTo: '/parties' },
    ],
    leftTable: ORDERS_TABLE, rightTable: PRODUCTS_TABLE,
  },
  'tech-service': {
    title: 'Mesa de Servicio Técnico & Laboratorio RMA', subtitle: 'Recepción de equipos, diagnóstico por matriz y control de garantías', badge: 'POV TECH-SERVICE',
    actions: [{ label: 'Nueva Orden Técnica', href: '/claims', variant: 'primary' }, { label: 'Repuestos', href: '/catalog', variant: 'secondary' }, { label: 'Clientes', href: '/parties', variant: 'secondary' }],
    kpis: [
      { label: 'Tickets / RMAs', dataSource: 'services.claims', metricKey: 'total', delta: 'Cola técnica', navigateTo: '/claims' },
      { label: 'Casos Abiertos', dataSource: 'services.claims', metricKey: 'openCount', delta: 'En diagnóstico', navigateTo: '/claims' },
      { label: 'Repuestos', dataSource: 'catalog.products', metricKey: 'total', delta: 'Partes y servicios', navigateTo: '/catalog' },
      { label: 'Clientes', dataSource: 'crm.parties', metricKey: 'total', delta: 'Propietarios', navigateTo: '/parties' },
    ],
    leftTable: CLAIMS_TABLE, rightTable: PARTIES_TABLE, widget: 'matrix-rx',
  },
  'hospitality-pms': {
    title: 'Recepción Hotelera PMS, Habitaciones & KDS', subtitle: 'Check-in de huéspedes, ocupación y consumos de restaurante/bar', badge: 'POV HOSPITALITY',
    actions: [{ label: 'Rack Habitaciones', href: '/spaces', variant: 'primary' }, { label: 'Huéspedes', href: '/parties', variant: 'secondary' }, { label: 'Consumos POS', href: '/pos', variant: 'secondary' }],
    kpis: [
      { label: 'Habitaciones', dataSource: 'hospitality.overview', metricKey: 'roomsCount', delta: 'Inventario rack', navigateTo: '/spaces' },
      { label: 'Reservas Activas', dataSource: 'hospitality.overview', metricKey: 'activeBookingsCount', delta: 'Ocupación en curso', navigateTo: '/spaces' },
      { label: 'Huéspedes', dataSource: 'crm.parties', metricKey: 'total', delta: 'Directorio PMS', navigateTo: '/parties' },
      { label: 'Cargos & Folios', dataSource: 'pos.orders', metricKey: 'revenueMajor', delta: 'Consumos registrados', navigateTo: '/orders' },
    ],
    leftTable: PARTIES_TABLE, rightTable: ORDERS_TABLE,
  },
  'clinic-practice': {
    title: 'Consola Asistencial & Consultorio Clínico', subtitle: 'Pacientes, evaluaciones paramétricas, agenda y prestaciones', badge: 'POV CLINIC',
    actions: [{ label: 'Historia Clínica', href: '/clinical-ehr', variant: 'primary' }, { label: 'Pacientes', href: '/parties', variant: 'secondary' }, { label: 'Agenda Médica', href: '/tasks', variant: 'secondary' }],
    kpis: [
      { label: 'Pacientes', dataSource: 'crm.parties', metricKey: 'total', delta: 'Expedientes activos', navigateTo: '/parties' },
      { label: 'Interacciones', dataSource: 'crm.interactions', metricKey: 'total', delta: 'Citas y notas', navigateTo: '/tasks' },
      { label: 'Servicios / Rx', dataSource: 'catalog.products', metricKey: 'total', delta: 'Arancel clínico', navigateTo: '/catalog' },
      { label: 'Facturas CxC', dataSource: 'finance.overview', metricKey: 'arCount', delta: 'Seguros y copagos', navigateTo: '/finance' },
    ],
    leftTable: PARTIES_TABLE, rightTable: PRODUCTS_TABLE, widget: 'matrix-rx',
  },
  'legal-psa': {
    title: 'Práctica Jurídica, Conflictos & Trust IOLTA', subtitle: 'Cartera de clientes legales, expedientes activos y control fiduciario', badge: 'POV LEGAL-PSA',
    actions: [{ label: 'Legal Hub', href: '/legal-hub', variant: 'primary' }, { label: 'Clientes Legales', href: '/parties', variant: 'secondary' }, { label: 'Trust / IOLTA', href: '/finance', variant: 'secondary' }],
    kpis: [
      { label: 'Clientes Legales', dataSource: 'crm.parties', metricKey: 'total', delta: 'Conflict-checked', navigateTo: '/parties' },
      { label: 'Asuntos / Deals', dataSource: 'crm.deals', metricKey: 'openCount', delta: 'Casos en curso', navigateTo: '/deals' },
      { label: 'CxC Honorarios', dataSource: 'finance.overview', metricKey: 'arCount', delta: 'Minutas emitidas', navigateTo: '/finance' },
      { label: 'Actuaciones', dataSource: 'crm.interactions', metricKey: 'total', delta: 'Bitácora de plazos', navigateTo: '/tasks' },
    ],
    leftTable: PARTIES_TABLE, rightTable: ORDERS_TABLE,
  },
  'property-condo': {
    title: 'Administración Predial, Condominio & Alícuotas', subtitle: 'Residentes, mantenimiento predial y cobranza de cuotas HOA', badge: 'POV PROPERTY',
    actions: [{ label: 'Unidades & Contratos', href: '/leases', variant: 'primary' }, { label: 'Residentes', href: '/parties', variant: 'secondary' }, { label: 'Tickets Mant.', href: '/claims', variant: 'secondary' }],
    kpis: [
      { label: 'Residentes', dataSource: 'crm.parties', metricKey: 'total', delta: 'Copropietarios', navigateTo: '/parties' },
      { label: 'Tickets Mant.', dataSource: 'services.claims', metricKey: 'openCount', delta: 'Solicitudes abiertas', navigateTo: '/claims' },
      { label: 'Cuotas CxC', dataSource: 'finance.overview', metricKey: 'arCount', delta: 'Recaudación HOA', navigateTo: '/finance' },
      { label: 'Cuentas por Pagar', dataSource: 'finance.overview', metricKey: 'apCount', delta: 'Proveedores predio', navigateTo: '/finance' },
    ],
    leftTable: PARTIES_TABLE, rightTable: CLAIMS_TABLE,
  },
  'industrial-gate': {
    title: 'Centro de Garita Industrial, Flota & Perímetro', subtitle: 'Control de accesos vehiculares, inspección 360° CAD y transportistas', badge: 'POV INDUSTRIAL',
    actions: [{ label: 'Consola Garita', href: '/physical', variant: 'primary' }, { label: 'Transportistas', href: '/parties', variant: 'secondary' }, { label: 'Flota e-POD', href: '/labels-fleet', variant: 'secondary' }],
    kpis: [
      { label: 'Estado Perímetro', dataSource: 'physical.overview', metricKey: 'lockdownStatus', delta: 'Seguridad física', navigateTo: '/physical' },
      { label: 'Dispositivos LAN', dataSource: 'physical.overview', metricKey: 'devicesCount', delta: 'Barreras & LPR', navigateTo: '/physical' },
      { label: 'Pases Activos', dataSource: 'physical.overview', metricKey: 'activePassesCount', delta: 'Entradas / Salidas', navigateTo: '/physical' },
      { label: 'Transportistas', dataSource: 'crm.parties', metricKey: 'total', delta: 'Choferes autorizados', navigateTo: '/parties' },
    ],
    leftTable: PARTIES_TABLE, rightTable: WMS_TABLE, widget: 'cad-vehicle',
  },
  'omni-enterprise': {
    title: 'Consola Ejecutiva Multi-Vertical · SHAC', subtitle: 'Visión consolidada de cuentas, catálogo maestro, ventas e inventario en vivo', badge: 'POV OMNI-ENTERPRISE',
    actions: [{ label: 'Abrir POS (F2)', href: '/pos', variant: 'primary' }, { label: 'Directorio', href: '/parties', variant: 'secondary' }, { label: 'WMS (F6)', href: '/wms', variant: 'secondary' }],
    kpis: [
      { label: 'Cuentas Activas', dataSource: 'crm.parties', metricKey: 'total', delta: 'Directorio CRM', navigateTo: '/parties' },
      { label: 'SKUs Catálogo', dataSource: 'catalog.products', metricKey: 'activeCount', delta: 'Productos y tarifas', navigateTo: '/catalog' },
      { label: 'Órdenes & Tickets', dataSource: 'pos.orders', metricKey: 'total', delta: 'Operación comercial', navigateTo: '/orders' },
      { label: 'Volumen Ventas', dataSource: 'pos.orders', metricKey: 'revenueMajor', delta: 'Total transaccionado', navigateTo: '/orders' },
    ],
    leftTable: ORDERS_TABLE, rightTable: PARTIES_TABLE,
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
  } else if (d.widget === 'matrix-rx') {
    state.rxMatrix = { od: { esf: -1.5, cil: -0.5, eje: 90 }, os: { esf: -1.75, cil: -0.5, eje: 85 } };
    elements['dash-widget'] = { type: 'MatrixField', props: { label: 'Matriz Técnica / Paramétrica Editable', statePath: '/rxMatrix', step: 0.25, rows: [{ id: 'od', label: 'Canal A' }, { id: 'os', label: 'Canal B' }], columns: [{ id: 'esf', label: 'Base', step: 0.25 }, { id: 'cil', label: 'Ajuste', step: 0.25 }, { id: 'eje', label: 'Ángulo', step: 1, min: 0, max: 180 }] }, children: [] };
  }
  return { root: 'dash-root', state, elements };
}

function makeSubRouteSpec(povId: VerticalPovId, pathname: string): Spec | null {
  const meta = VERTICAL_POV_META[povId];
  const partyLabel = meta.vocabulary.partyPlural ?? 'Cuentas';
  const partySing = meta.vocabulary.partySingular ?? 'Cuenta';

  if (pathname === '/parties') {
    return {
      root: 'p-root', state: {},
      elements: {
        'p-root': { type: 'Stack', props: { direction: 'vertical', gap: 'md' }, children: ['p-head', 'p-kpis', 'p-split'] },
        'p-head': { type: 'Stack', props: { direction: 'vertical', gap: 'none' }, children: ['p-h1', 'p-sub'] },
        'p-h1': { type: 'Heading', props: { text: `${partyLabel} · ${meta.label}`, level: 'h2' }, children: [] },
        'p-sub': { type: 'Text', props: { text: meta.tagline, variant: 'muted' }, children: [] },
        'p-kpis': { type: 'Grid', props: { columns: 3, gap: 'sm' }, children: ['pk-1', 'pk-2', 'pk-3'] },
        'pk-1': { type: 'LiveKpi', props: { label: `Total ${partyLabel}`, dataSource: 'crm.parties', metricKey: 'total', trend: 'positive' }, children: [] },
        'pk-2': { type: 'LiveKpi', props: { label: 'Con Correo', dataSource: 'crm.parties', metricKey: 'withEmail', trend: 'neutral' }, children: [] },
        'pk-3': { type: 'LiveKpi', props: { label: 'Crédito Otorgado', dataSource: 'crm.parties', metricKey: 'totalCreditMajor', trend: 'positive' }, children: [] },
        'p-split': { type: 'Grid', props: { columns: 2, gap: 'md' }, children: ['p-tbl', 'p-form'] },
        'p-tbl': { type: 'LiveDataTable', props: { ...PARTIES_TABLE, title: `Listado de ${partyLabel}`, maxRows: 12 }, children: [] },
        'p-form': {
          type: 'LiveRecordForm',
          props: {
            title: `Nuevo ${partySing}`, description: 'Activa RPC Live en la barra superior para persistir en D1, o prueba en Dry-Run',
            actionId: 'customers.parties.upsert', submitLabel: `Crear ${partySing}`,
            fields: [
              { name: 'displayName', label: `Nombre / Razón Social (${partySing})`, type: 'text', placeholder: 'Ej. Distribuidora Norte', required: true },
              { name: 'primaryEmail', label: 'Correo electrónico', type: 'email', placeholder: 'contacto@empresa.com' },
              { name: 'taxIdNumber', label: 'ID Fiscal / Documento', type: 'text', placeholder: 'J-00000000-0' },
            ],
          },
          children: [],
        },
      },
    };
  }
  if (pathname === '/catalog') {
    return {
      root: 'cat-root', state: {},
      elements: {
        'cat-root': { type: 'Stack', props: { direction: 'vertical', gap: 'md' }, children: ['cat-h1', 'cat-kpis', 'cat-tbl'] },
        'cat-h1': { type: 'Heading', props: { text: `Catálogo & Tarifas · ${meta.label}`, level: 'h2' }, children: [] },
        'cat-kpis': { type: 'Grid', props: { columns: 3, gap: 'sm' }, children: ['ck-1', 'ck-2', 'ck-3'] },
        'ck-1': { type: 'LiveKpi', props: { label: 'Total SKUs', dataSource: 'catalog.products', metricKey: 'total', trend: 'neutral' }, children: [] },
        'ck-2': { type: 'LiveKpi', props: { label: 'Activos', dataSource: 'catalog.products', metricKey: 'activeCount', trend: 'positive' }, children: [] },
        'ck-3': { type: 'LiveKpi', props: { label: 'Unidades WMS', dataSource: 'wms.balances', metricKey: 'totalUnits', trend: 'neutral' }, children: [] },
        'cat-tbl': { type: 'LiveDataTable', props: { ...PRODUCTS_TABLE, maxRows: 15 }, children: [] },
      },
    };
  }
  if (pathname === '/orders') {
    return {
      root: 'ord-root', state: {},
      elements: {
        'ord-root': { type: 'Stack', props: { direction: 'vertical', gap: 'md' }, children: ['ord-h1', 'ord-kpis', 'ord-tbl'] },
        'ord-h1': { type: 'Heading', props: { text: `${meta.vocabulary.orderSingular ?? 'Órdenes'} · ${meta.label}`, level: 'h2' }, children: [] },
        'ord-kpis': { type: 'Grid', props: { columns: 3, gap: 'sm' }, children: ['ok-1', 'ok-2', 'ok-3'] },
        'ok-1': { type: 'LiveKpi', props: { label: 'Total Órdenes', dataSource: 'pos.orders', metricKey: 'total', trend: 'neutral' }, children: [] },
        'ok-2': { type: 'LiveKpi', props: { label: 'Facturación', dataSource: 'pos.orders', metricKey: 'revenueMajor', trend: 'positive' }, children: [] },
        'ok-3': { type: 'LiveKpi', props: { label: partyLabel, dataSource: 'crm.parties', metricKey: 'total', trend: 'neutral' }, children: [] },
        'ord-tbl': { type: 'LiveDataTable', props: { ...ORDERS_TABLE, maxRows: 15 }, children: [] },
      },
    };
  }
  if (pathname === '/wms') {
    return {
      root: 'w-root', state: {},
      elements: {
        'w-root': { type: 'Stack', props: { direction: 'vertical', gap: 'md' }, children: ['w-h1', 'w-kpis', 'w-tbl'] },
        'w-h1': { type: 'Heading', props: { text: `WMS & Inventario FEFO · ${meta.label}`, level: 'h2' }, children: [] },
        'w-kpis': { type: 'Grid', props: { columns: 3, gap: 'sm' }, children: ['wk-1', 'wk-2', 'wk-3'] },
        'wk-1': { type: 'LiveKpi', props: { label: 'Lotes Activos', dataSource: 'wms.balances', metricKey: 'totalLots', trend: 'neutral' }, children: [] },
        'wk-2': { type: 'LiveKpi', props: { label: 'Unidades Disponibles', dataSource: 'wms.balances', metricKey: 'totalUnits', trend: 'positive' }, children: [] },
        'wk-3': { type: 'LiveKpi', props: { label: 'Ubicaciones / Bins', dataSource: 'wms.locations', metricKey: 'total', trend: 'neutral' }, children: [] },
        'w-tbl': { type: 'LiveDataTable', props: { ...WMS_TABLE, maxRows: 15 }, children: [] },
      },
    };
  }
  if (pathname === '/claims') {
    return {
      root: 'c-root', state: { frameZones: { od_lens: 'ok', os_lens: 'ok', bridge: 'ok', left_temple: 'observacion', right_temple: 'ok' } },
      elements: {
        'c-root': { type: 'Stack', props: { direction: 'vertical', gap: 'md' }, children: ['c-h1', 'c-kpis', 'c-split'] },
        'c-h1': { type: 'Heading', props: { text: `Servicios & Diagnóstico · ${meta.label}`, level: 'h2' }, children: [] },
        'c-kpis': { type: 'Grid', props: { columns: 2, gap: 'sm' }, children: ['ck-a', 'ck-b'] },
        'ck-a': { type: 'LiveKpi', props: { label: 'Tickets Totales', dataSource: 'services.claims', metricKey: 'total', trend: 'neutral' }, children: [] },
        'ck-b': { type: 'LiveKpi', props: { label: 'Abiertos', dataSource: 'services.claims', metricKey: 'openCount', trend: 'positive' }, children: [] },
        'c-split': { type: 'Grid', props: { columns: 2, gap: 'md' }, children: ['c-tbl', 'c-cad'] },
        'c-tbl': { type: 'LiveDataTable', props: { ...CLAIMS_TABLE, maxRows: 10 }, children: [] },
        'c-cad': { type: 'InteractiveSvgZoneField', props: { label: 'Inspección Visual CAD', svgAssetId: 'optical-frame-v1', statePath: '/frameZones' }, children: [] },
      },
    };
  }
  if (pathname === '/physical') {
    return {
      root: 'ph-root', state: { vehicleZones: { front_bumper: 'observacion', left_side: 'ok', roof: 'ok', right_side: 'critico', rear_bumper: 'ok' } },
      elements: {
        'ph-root': { type: 'Stack', props: { direction: 'vertical', gap: 'md' }, children: ['ph-h1', 'ph-kpis', 'ph-cad', 'ph-btn'] },
        'ph-h1': { type: 'Heading', props: { text: `Control Garita & Perímetro · ${meta.label}`, level: 'h2' }, children: [] },
        'ph-kpis': { type: 'Grid', props: { columns: 3, gap: 'sm' }, children: ['phk-1', 'phk-2', 'phk-3'] },
        'phk-1': { type: 'LiveKpi', props: { label: 'Estado', dataSource: 'physical.overview', metricKey: 'lockdownStatus', trend: 'positive' }, children: [] },
        'phk-2': { type: 'LiveKpi', props: { label: 'Dispositivos', dataSource: 'physical.overview', metricKey: 'devicesCount', trend: 'neutral' }, children: [] },
        'phk-3': { type: 'LiveKpi', props: { label: 'Pases Activos', dataSource: 'physical.overview', metricKey: 'activePassesCount', trend: 'neutral' }, children: [] },
        'ph-cad': { type: 'InteractiveSvgZoneField', props: { label: 'Inspección Vehicular 360° CAD', svgAssetId: 'vehicle-top-4zones-v1', statePath: '/vehicleZones' }, children: [] },
        'ph-btn': { type: 'Button', props: { label: 'Registrar Inspección · registrar_inspeccion', variant: 'primary' }, on: { press: { action: 'registrar_inspeccion', params: { source: 'physical_pov' } } }, children: [] },
      },
    };
  }
  if (pathname === '/spaces') {
    return {
      root: 'sp-root', state: {},
      elements: {
        'sp-root': { type: 'Stack', props: { direction: 'vertical', gap: 'md' }, children: ['sp-h1', 'sp-kpis', 'sp-tbl'] },
        'sp-h1': { type: 'Heading', props: { text: `${meta.vocabulary.spaceSingular ?? 'Espacios'} & Ocupación · ${meta.label}`, level: 'h2' }, children: [] },
        'sp-kpis': { type: 'Grid', props: { columns: 2, gap: 'sm' }, children: ['spk-1', 'spk-2'] },
        'spk-1': { type: 'LiveKpi', props: { label: 'Unidades / Habitaciones', dataSource: 'hospitality.overview', metricKey: 'roomsCount', trend: 'neutral' }, children: [] },
        'spk-2': { type: 'LiveKpi', props: { label: 'Reservas Activas', dataSource: 'hospitality.overview', metricKey: 'activeBookingsCount', trend: 'positive' }, children: [] },
        'sp-tbl': { type: 'LiveDataTable', props: { ...PARTIES_TABLE, title: `Huéspedes / Residentes (${partyLabel})`, maxRows: 10 }, children: [] },
      },
    };
  }
  return null;
}

export function buildVerticalScreenSpec(povId: VerticalPovId, pathname: string): Spec | null {
  if (!isSupportedA2uiRoute(pathname)) return null;
  if (pathname === '/') return makeDashSpec(povId);
  return makeSubRouteSpec(povId, pathname);
}

export function createEditableBlankSpec(pathname: string, povId: VerticalPovId): Spec {
  const meta = VERTICAL_POV_META[povId];
  return {
    root: 'custom-root',
    state: {},
    elements: {
      'custom-root': { type: 'Stack', props: { direction: 'vertical', gap: 'md' }, children: ['custom-h1', 'custom-sub', 'custom-kpis', 'custom-tbl'] },
      'custom-h1': { type: 'Heading', props: { text: `Pantalla Editable ${pathname} · ${meta.label}`, level: 'h2' }, children: [] },
      'custom-sub': { type: 'Text', props: { text: meta.tagline, variant: 'muted' }, children: [] },
      'custom-kpis': { type: 'Grid', props: { columns: 2, gap: 'sm' }, children: ['ck-a', 'ck-b'] },
      'ck-a': { type: 'LiveKpi', props: { label: 'Cuentas CRM', dataSource: 'crm.parties', metricKey: 'total', trend: 'neutral' }, children: [] },
      'ck-b': { type: 'LiveKpi', props: { label: 'Catálogo', dataSource: 'catalog.products', metricKey: 'total', trend: 'positive' }, children: [] },
      'custom-tbl': { type: 'LiveDataTable', props: { ...PARTIES_TABLE, maxRows: 10 }, children: [] },
    },
  };
}
