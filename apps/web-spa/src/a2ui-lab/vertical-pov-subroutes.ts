import type { Spec, UIElement } from '@json-render/core';
import type { LiveDataSourceId } from './live-data-engine';
import { VERTICAL_POV_META, type VerticalPovId } from './vertical-pov-themes';

export interface TableDef {
  title: string;
  description: string;
  dataSource: LiveDataSourceId;
  columns: Array<{ key: string; label: string; format?: 'text' | 'currencyMinor' | 'badge' | 'date' }>;
}

export const DEFAULT_INDUSTRIAL_VEHICLE_ZONES = {
  front_bumper: 'observacion', left_side: 'ok', roof: 'ok', right_side: 'critico', rear_bumper: 'ok',
} as const;

export const DOMAIN_TABLES = {
  partiesCommercial: {
    title: 'Directorio Comercial', description: 'Cuentas activas y límites autorizados', dataSource: 'crm.parties',
    columns: [{ key: 'displayName', label: 'Nombre' }, { key: 'rolesMask', label: 'Rol', format: 'badge' }, { key: 'primaryEmail', label: 'Correo' }, { key: 'creditLimitMinor', label: 'Crédito', format: 'currencyMinor' }],
  } as TableDef,
  partiesTech: {
    title: 'Clientes & Propietarios de Equipos', description: 'Cuentas con órdenes técnicas y garantías', dataSource: 'crm.parties',
    columns: [{ key: 'displayName', label: 'Cliente / Contacto' }, { key: 'rolesMask', label: 'Rol', format: 'badge' }, { key: 'primaryEmail', label: 'Correo' }, { key: 'creditLimitMinor', label: 'Crédito', format: 'currencyMinor' }],
  } as TableDef,
  partiesClinic: {
    title: 'Directorio de Pacientes', description: 'Expedientes y aseguradoras activas', dataSource: 'crm.parties',
    columns: [{ key: 'displayName', label: 'Paciente / Convenio' }, { key: 'rolesMask', label: 'Tipo', format: 'badge' }, { key: 'primaryEmail', label: 'Contacto' }],
  } as TableDef,
  partiesLegal: {
    title: 'Cartera de Representados', description: 'Clientes y contrapartes verificadas', dataSource: 'crm.parties',
    columns: [{ key: 'displayName', label: 'Representado' }, { key: 'rolesMask', label: 'Tipo', format: 'badge' }, { key: 'primaryEmail', label: 'Contacto Legal' }],
  } as TableDef,
  partiesCondo: {
    title: 'Padrón de Residentes', description: 'Propietarios, inquilinos y locales', dataSource: 'crm.parties',
    columns: [{ key: 'displayName', label: 'Unidad · Residente' }, { key: 'rolesMask', label: 'Tipo', format: 'badge' }, { key: 'primaryEmail', label: 'Correo' }],
  } as TableDef,
  partiesGate: {
    title: 'Transportistas & Contratistas', description: 'Flotas y personal autorizado en garita', dataSource: 'crm.parties',
    columns: [{ key: 'displayName', label: 'Empresa / Chofer' }, { key: 'rolesMask', label: 'Categoría', format: 'badge' }, { key: 'primaryEmail', label: 'Despacho' }],
  } as TableDef,
  products: {
    title: 'Catálogo & Tarifas', description: 'SKUs, repuestos y servicios vigentes', dataSource: 'catalog.products',
    columns: [{ key: 'sku', label: 'SKU' }, { key: 'name', label: 'Concepto' }, { key: 'basePriceMinor', label: 'Precio', format: 'currencyMinor' }, { key: 'primaryCurrency', label: 'Moneda', format: 'badge' }],
  } as TableDef,
  productsClinic: {
    title: 'Catálogo & Tarifas', description: 'Arancel de procedimientos, medicamentos y servicios', dataSource: 'catalog.products',
    columns: [{ key: 'sku', label: 'Código' }, { key: 'name', label: 'Procedimiento / Servicio' }, { key: 'basePriceMinor', label: 'Tarifa', format: 'currencyMinor' }, { key: 'primaryCurrency', label: 'Moneda', format: 'badge' }],
  } as TableDef,
  orders: {
    title: 'Órdenes & Tickets', description: 'Transacciones y despachos recientes', dataSource: 'pos.orders',
    columns: [{ key: 'orderNumber', label: 'N° Orden' }, { key: 'partyName', label: 'Cuenta' }, { key: 'grandTotalMinor', label: 'Total', format: 'currencyMinor' }, { key: 'status', label: 'Estado', format: 'badge' }],
  } as TableDef,
  wms: {
    title: 'Inventario & Lotes FEFO', description: 'Stock disponible y alertas de vencimiento', dataSource: 'wms.balances',
    columns: [{ key: 'sku', label: 'SKU' }, { key: 'lotCode', label: 'Lote' }, { key: 'availableUnits', label: 'Disp.' }, { key: 'expiryDate', label: 'Vence', format: 'date' }, { key: 'fefoStatus', label: 'FEFO', format: 'badge' }],
  } as TableDef,
  claims: {
    title: 'Cola de Casos & Órdenes', description: 'Seguimiento operativo en curso', dataSource: 'services.claims',
    columns: [{ key: 'claimNumber', label: 'Ticket' }, { key: 'priority', label: 'Prioridad', format: 'badge' }, { key: 'status', label: 'Estado', format: 'badge' }, { key: 'notes', label: 'Diagnóstico / Detalle' }],
  } as TableDef,
  deals: {
    title: 'Expedientes & Asuntos Activos', description: 'Pipeline jurídico y valor estimado', dataSource: 'crm.deals',
    columns: [{ key: 'title', label: 'Asunto' }, { key: 'stage', label: 'Etapa', format: 'badge' }, { key: 'valueMinor', label: 'Cuantía', format: 'currencyMinor' }],
  } as TableDef,
  financeAr: {
    title: 'Minutas & Facturación CxC', description: 'Cuentas por cobrar y custodia fiduciaria', dataSource: 'finance.ar',
    columns: [{ key: 'invoiceNumber', label: 'Documento' }, { key: 'partyName', label: 'Titular' }, { key: 'amountMinor', label: 'Monto', format: 'currencyMinor' }, { key: 'status', label: 'Estado', format: 'badge' }],
  } as TableDef,
  units: {
    title: 'Rack de Habitaciones & Housekeeping', description: 'Estado físico y tarifa nocturna', dataSource: 'hospitality.units',
    columns: [{ key: 'code', label: 'Habitación' }, { key: 'floorLabel', label: 'Piso / Ala' }, { key: 'status', label: 'Estado', format: 'badge' }, { key: 'rateMinor', label: 'Tarifa', format: 'currencyMinor' }],
  } as TableDef,
  bookings: {
    title: 'Reservas & Check-Ins Activos', description: 'Huéspedes hospedados y próximas llegadas', dataSource: 'hospitality.bookings',
    columns: [{ key: 'confirmationCode', label: 'Código' }, { key: 'guestName', label: 'Huésped' }, { key: 'unitNumber', label: 'Hab.' }, { key: 'status', label: 'Estado', format: 'badge' }],
  } as TableDef,
  passes: {
    title: 'Pases Vehiculares & LPR', description: 'Entradas, salidas y control de garita', dataSource: 'physical.passes',
    columns: [{ key: 'passCode', label: 'Pase' }, { key: 'holderName', label: 'Transportista / Placa' }, { key: 'status', label: 'Estado', format: 'badge' }],
  } as TableDef,
  devices: {
    title: 'Dispositivos LAN & Perímetro', description: 'Barreras, cámaras LPR y básculas', dataSource: 'physical.devices',
    columns: [{ key: 'name', label: 'Dispositivo' }, { key: 'kind', label: 'Tipo' }, { key: 'status', label: 'Estado', format: 'badge' }],
  } as TableDef,
};

interface PartyPovConfig { table: TableDef; kpi3: { label: string; src: LiveDataSourceId; key: string }; formTitle: string; submit: string; nameLabel: string; namePh: string; docLabel: string; docPh: string }

const PARTY_CFG: Record<VerticalPovId, PartyPovConfig> = {
  'clinic-practice': { table: DOMAIN_TABLES.partiesClinic, kpi3: { label: 'Citas / Notas', src: 'crm.interactions', key: 'total' }, formTitle: 'Admisión de Paciente', submit: 'Registrar Paciente', nameLabel: 'Nombre completo del Paciente', namePh: 'Ej. María Fernanda Pérez', docLabel: 'Cédula / N° Historia', docPh: 'V-18450920' },
  'legal-psa': { table: DOMAIN_TABLES.partiesLegal, kpi3: { label: 'Asuntos Abiertos', src: 'crm.deals', key: 'openCount' }, formTitle: 'Alta & Verificación de Conflicto', submit: 'Registrar Representado', nameLabel: 'Representado / Razón Social', namePh: 'Ej. Grupo Financiero Orinoco', docLabel: 'RIF / Contraparte', docPh: 'J-30194822-1' },
  'property-condo': { table: DOMAIN_TABLES.partiesCondo, kpi3: { label: 'Tickets Prediales', src: 'services.claims', key: 'openCount' }, formTitle: 'Registrar Residente o Local', submit: 'Guardar Residente', nameLabel: 'Propietario / Inquilino', namePh: 'Ej. Apto A-12B · Familia Briceño', docLabel: 'Torre / Unidad', docPh: 'Torre A · 12B' },
  'tech-service': { table: DOMAIN_TABLES.partiesTech, kpi3: { label: 'Órdenes Abiertas', src: 'services.claims', key: 'openCount' }, formTitle: 'Nuevo Cliente de Taller', submit: 'Registrar Cliente', nameLabel: 'Cliente / Empresa', namePh: 'Ej. Estudio Creativo Pixel', docLabel: 'Cédula / Teléfono', docPh: '0414-0000000' },
  'industrial-gate': { table: DOMAIN_TABLES.partiesGate, kpi3: { label: 'Pases Activos', src: 'physical.passes', key: 'activePassesCount' }, formTitle: 'Alta de Transportista / Flota', submit: 'Autorizar Transportista', nameLabel: 'Empresa / Chofer', namePh: 'Ej. Transporte Los Llanos · A81AA4K', docLabel: 'Cédula / Licencia', docPh: 'V-16220190' },
  'distro-wms': { table: DOMAIN_TABLES.partiesCommercial, kpi3: { label: 'Línea de Crédito', src: 'crm.parties', key: 'totalCreditMajor' }, formTitle: 'Nuevo Mayorista B2B', submit: 'Crear Mayorista', nameLabel: 'Razón Social', namePh: 'Ej. Distribuidora Centro Occidente', docLabel: 'RIF Fiscal', docPh: 'J-40128910-4' },
  'retail-pos': { table: DOMAIN_TABLES.partiesCommercial, kpi3: { label: 'Crédito Tienda', src: 'crm.parties', key: 'totalCreditMajor' }, formTitle: 'Registro Cliente Mostrador', submit: 'Guardar Cliente', nameLabel: 'Nombre Completo', namePh: 'Ej. Ana Sofía Rodríguez', docLabel: 'Cédula / RIF', docPh: 'V-20445112' },
  'hospitality-pms': { table: DOMAIN_TABLES.partiesCommercial, kpi3: { label: 'Reservas Activas', src: 'hospitality.bookings', key: 'activeBookingsCount' }, formTitle: 'Ficha de Huésped', submit: 'Registrar Huésped', nameLabel: 'Nombre del Huésped', namePh: 'Ej. Pierre Laurent · Suite 402', docLabel: 'Pasaporte / ID', docPh: 'FR-8840129' },
  'omni-enterprise': { table: DOMAIN_TABLES.partiesCommercial, kpi3: { label: 'Crédito Corporativo', src: 'crm.parties', key: 'totalCreditMajor' }, formTitle: 'Nueva Cuenta Corporativa', submit: 'Guardar Cuenta', nameLabel: 'Nombre / Razón Social', namePh: 'Ej. Corporación MultiAndina', docLabel: 'ID Fiscal / RIF', docPh: 'J-00019283-5' },
};

export function buildVerticalSubRouteSpec(povId: VerticalPovId, pathname: string): Spec | null {
  const meta = VERTICAL_POV_META[povId];
  const partyPlural = meta.vocabulary.partyPlural ?? 'Cuentas';

  if (pathname === '/parties') {
    const c = PARTY_CFG[povId];
    return {
      root: 'p-root', state: {},
      elements: {
        'p-root': { type: 'Stack', props: { direction: 'vertical', gap: 'md' }, children: ['p-head', 'p-kpis', 'p-split'] },
        'p-head': { type: 'Stack', props: { direction: 'vertical', gap: 'none' }, children: ['p-h1', 'p-sub'] },
        'p-h1': { type: 'Heading', props: { text: `${partyPlural} · ${meta.label}`, level: 'h2' }, children: [] },
        'p-sub': { type: 'Text', props: { text: meta.tagline, variant: 'muted' }, children: [] },
        'p-kpis': { type: 'Grid', props: { columns: 3, gap: 'sm' }, children: ['pk-1', 'pk-2', 'pk-3'] },
        'pk-1': { type: 'LiveKpi', props: { label: `Total ${partyPlural}`, dataSource: 'crm.parties', metricKey: 'total', delta: 'Directorio activo', trend: 'positive' }, children: [] },
        'pk-2': { type: 'LiveKpi', props: { label: 'Con Contacto', dataSource: 'crm.parties', metricKey: 'withEmail', delta: 'Correo verificado', trend: 'neutral' }, children: [] },
        'pk-3': { type: 'LiveKpi', props: { label: c.kpi3.label, dataSource: c.kpi3.src, metricKey: c.kpi3.key, delta: 'Operación vigente', trend: 'positive' }, children: [] },
        'p-split': { type: 'Grid', props: { columns: 2, gap: 'md' }, children: ['p-tbl', 'p-form'] },
        'p-tbl': { type: 'LiveDataTable', props: { ...c.table, title: `Listado de ${partyPlural}`, maxRows: 12 }, children: [] },
        'p-form': {
          type: 'LiveRecordForm',
          props: {
            title: c.formTitle, description: 'Alta inmediata en el directorio operativo',
            actionId: 'customers.parties.upsert', submitLabel: c.submit,
            fields: [
              { name: 'displayName', label: c.nameLabel, type: 'text', placeholder: c.namePh, required: true },
              { name: 'primaryEmail', label: 'Correo electrónico', type: 'email', placeholder: 'contacto@dominio.com' },
              { name: 'taxIdNumber', label: c.docLabel, type: 'text', placeholder: c.docPh },
            ],
          },
          children: [],
        },
      },
    };
  }

  if (pathname === '/claims') {
    const isCondo = povId === 'property-condo';
    const isTech = povId === 'tech-service';
    const baseElems: Record<string, UIElement> = {
      'c-root': { type: 'Stack', props: { direction: 'vertical', gap: 'md' }, children: ['c-h1', 'c-kpis', 'c-split', ...(isTech ? ['c-matrix'] : [])] },
      'c-h1': { type: 'Heading', props: { text: isCondo ? `Tickets Prediales · ${meta.label}` : isTech ? `Taller & Garantías RMA · ${meta.label}` : `Casos & Devoluciones · ${meta.label}`, level: 'h2' }, children: [] },
      'c-kpis': { type: 'Grid', props: { columns: 2, gap: 'sm' }, children: ['ck-a', 'ck-b'] },
      'ck-a': { type: 'LiveKpi', props: { label: isCondo ? 'Incidencias Totales' : 'Órdenes / Casos', dataSource: 'services.claims', metricKey: 'total', delta: 'Cola de atención', trend: 'neutral' }, children: [] },
      'ck-b': { type: 'LiveKpi', props: { label: 'En Proceso / Abiertos', dataSource: 'services.claims', metricKey: 'openCount', delta: 'Requiere seguimiento', trend: 'positive' }, children: [] },
      'c-split': { type: 'Grid', props: { columns: 2, gap: 'md' }, children: ['c-tbl', 'c-form'] },
      'c-tbl': { type: 'LiveDataTable', props: { ...DOMAIN_TABLES.claims, maxRows: 10 }, children: [] },
      'c-form': {
        type: 'LiveRecordForm',
        props: {
          title: isCondo ? 'Reportar Incidencia Predial' : isTech ? 'Ingreso de Orden Técnica / RMA' : 'Nuevo Reclamo / Nota',
          description: isCondo ? 'Mantenimiento de torres, bombas, ascensores y áreas comunes' : 'Registro rápido de diagnóstico y trazabilidad',
          actionId: 'services.claims.create', submitLabel: isCondo ? 'Crear Ticket Predial' : 'Registrar Orden',
          fields: isCondo
            ? [{ name: 'unit', label: 'Torre / Unidad / Área', type: 'text', placeholder: 'Ej. Torre A · Bomba #2', required: true }, { name: 'category', label: 'Especialidad', type: 'text', placeholder: 'Plomería / Eléctrica / Ascensor' }, { name: 'notes', label: 'Descripción de la falla', type: 'text', placeholder: 'Detalle de la incidencia' }]
            : [{ name: 'device', label: 'Equipo y Marca/Modelo', type: 'text', placeholder: 'Ej. MacBook Pro A2442 / NAS', required: true }, { name: 'serial', label: 'Nº de Serie / IMEI', type: 'text', placeholder: 'SN-00000000' }, { name: 'notes', label: 'Falla reportada y accesorios', type: 'text', placeholder: 'Incluye cargador, sin video' }],
        },
        children: [],
      },
    };
    const state: Record<string, unknown> = {};
    if (isTech) {
      state.hwChecklist = { placa: { entrada: 60, salida: 100 }, energia: { entrada: 25, salida: 100 }, termica: { entrada: 40, salida: 95 } };
      baseElems['c-matrix'] = { type: 'MatrixField', props: { label: 'Checklist Cuantitativo de Banco Técnico (%)', statePath: '/hwChecklist', step: 5, rows: [{ id: 'placa', label: 'Placa / Lógico' }, { id: 'energia', label: 'Fuente / Carga' }, { id: 'termica', label: 'Térmica / GPU' }], columns: [{ id: 'entrada', label: 'Entrada %', step: 5, min: 0, max: 100 }, { id: 'salida', label: 'Salida %', step: 5, min: 0, max: 100 }] }, children: [] };
    }
    return { root: 'c-root', state, elements: baseElems };
  }

  if (pathname === '/spaces') {
    return {
      root: 'sp-root', state: {},
      elements: {
        'sp-root': { type: 'Stack', props: { direction: 'vertical', gap: 'md' }, children: ['sp-h1', 'sp-kpis', 'sp-split', 'sp-checkin'] },
        'sp-h1': { type: 'Heading', props: { text: `${meta.vocabulary.spaceSingular ?? 'Habitaciones'} & Rack PMS · ${meta.label}`, level: 'h2' }, children: [] },
        'sp-kpis': { type: 'Grid', props: { columns: 3, gap: 'sm' }, children: ['spk-1', 'spk-2', 'spk-3'] },
        'spk-1': { type: 'LiveKpi', props: { label: 'Habitaciones', dataSource: 'hospitality.units', metricKey: 'roomsCount', delta: 'Inventario PMS', trend: 'neutral' }, children: [] },
        'spk-2': { type: 'LiveKpi', props: { label: 'Reservas Activas', dataSource: 'hospitality.bookings', metricKey: 'activeBookingsCount', delta: 'Check-In & confirmadas', trend: 'positive' }, children: [] },
        'spk-3': { type: 'LiveKpi', props: { label: 'Limpias Listas', dataSource: 'hospitality.units', metricKey: 'cleanCount', delta: 'Housekeeping al día', trend: 'positive' }, children: [] },
        'sp-split': { type: 'Grid', props: { columns: 2, gap: 'md' }, children: ['sp-units', 'sp-bookings'] },
        'sp-units': { type: 'LiveDataTable', props: { ...DOMAIN_TABLES.units, maxRows: 10 }, children: [] },
        'sp-bookings': { type: 'LiveDataTable', props: { ...DOMAIN_TABLES.bookings, maxRows: 10 }, children: [] },
        'sp-checkin': {
          type: 'LiveRecordForm',
          props: {
            title: 'Quick Check-In / Asignación de Habitación', description: 'Registro inmediato de llegada de huésped y folio',
            actionId: 'spaces.bookings.checkin', submitLabel: 'Confirmar Check-In',
            fields: [{ name: 'guestName', label: 'Huésped Titular', type: 'text', placeholder: 'Ej. Valentina Morales', required: true }, { name: 'unitCode', label: 'Habitación', type: 'text', placeholder: 'HAB-204' }, { name: 'channel', label: 'Canal OTA', type: 'text', placeholder: 'Directo / Booking / Airbnb' }],
          },
          children: [],
        },
      },
    };
  }

  if (pathname === '/physical') {
    return {
      root: 'ph-root', state: { vehicleZones: { ...DEFAULT_INDUSTRIAL_VEHICLE_ZONES } },
      elements: {
        'ph-root': { type: 'Stack', props: { direction: 'vertical', gap: 'md' }, children: ['ph-h1', 'ph-kpis', 'ph-split'] },
        'ph-h1': { type: 'Heading', props: { text: `Control Garita & LPR · ${meta.label}`, level: 'h2' }, children: [] },
        'ph-kpis': { type: 'Grid', props: { columns: 3, gap: 'sm' }, children: ['phk-1', 'phk-2', 'phk-3'] },
        'phk-1': { type: 'LiveKpi', props: { label: 'Estado Perímetro', dataSource: 'physical.passes', metricKey: 'lockdownStatus', delta: 'Seguridad activa', trend: 'positive' }, children: [] },
        'phk-2': { type: 'LiveKpi', props: { label: 'Dispositivos LAN', dataSource: 'physical.devices', metricKey: 'devicesCount', delta: 'LPR y barreras en línea', trend: 'neutral' }, children: [] },
        'phk-3': { type: 'LiveKpi', props: { label: 'Pases Activos', dataSource: 'physical.passes', metricKey: 'activePassesCount', delta: 'Tránsito en patio', trend: 'positive' }, children: [] },
        'ph-split': { type: 'Grid', props: { columns: 2, gap: 'md' }, children: ['ph-passes', 'ph-cad-card'] },
        'ph-passes': { type: 'LiveDataTable', props: { ...DOMAIN_TABLES.passes, maxRows: 10 }, children: [] },
        'ph-cad-card': { type: 'Card', props: { title: 'Inspección Vehicular 360°', description: 'Toca zonas del vehículo o contenedor antes de autorizar salida' }, children: ['ph-cad-st'] },
        'ph-cad-st': { type: 'Stack', props: { direction: 'vertical', gap: 'sm' }, children: ['ph-cad', 'ph-btn'] },
        'ph-cad': { type: 'InteractiveSvgZoneField', props: { label: 'Esquema Superior de Unidad', svgAssetId: 'vehicle-top-4zones-v1', statePath: '/vehicleZones' }, children: [] },
        'ph-btn': { type: 'Button', props: { label: 'Registrar Inspección Vehicular', variant: 'primary' }, on: { press: { action: 'registrar_inspeccion', params: { source: 'garita_pov' } } }, children: [] },
      },
    };
  }

  if (pathname === '/wms') {
    return {
      root: 'w-root', state: {},
      elements: {
        'w-root': { type: 'Stack', props: { direction: 'vertical', gap: 'md' }, children: ['w-h1', 'w-kpis', 'w-split'] },
        'w-h1': { type: 'Heading', props: { text: `WMS & Inventario FEFO · ${meta.label}`, level: 'h2' }, children: [] },
        'w-kpis': { type: 'Grid', props: { columns: 3, gap: 'sm' }, children: ['wk-1', 'wk-2', 'wk-3'] },
        'wk-1': { type: 'LiveKpi', props: { label: 'Lotes Activos', dataSource: 'wms.balances', metricKey: 'totalLots', delta: 'Trazabilidad FEFO', trend: 'neutral' }, children: [] },
        'wk-2': { type: 'LiveKpi', props: { label: 'Unidades Disponibles', dataSource: 'wms.balances', metricKey: 'totalUnits', delta: 'Listas para picking', trend: 'positive' }, children: [] },
        'wk-3': { type: 'LiveKpi', props: { label: 'Ubicaciones / Bins', dataSource: 'wms.locations', metricKey: 'total', delta: 'Pasillos y estanterías', trend: 'neutral' }, children: [] },
        'w-split': { type: 'Grid', props: { columns: 2, gap: 'md' }, children: ['w-tbl', 'w-form'] },
        'w-tbl': { type: 'LiveDataTable', props: { ...DOMAIN_TABLES.wms, maxRows: 15 }, children: [] },
        'w-form': {
          type: 'LiveRecordForm',
          props: {
            title: 'Recepción Rápida de Lote / ASN', description: 'Ingreso de mercancía con código de lote y cantidad',
            actionId: 'wms.receive_lot', submitLabel: 'Registrar Recepción',
            fields: [{ name: 'sku', label: 'SKU / Código', type: 'text', placeholder: 'PAL-ACE-20L', required: true }, { name: 'lotCode', label: 'Lote FEFO', type: 'text', placeholder: 'LOT-26F-FEFO' }, { name: 'qty', label: 'Cantidad Unidades', type: 'number', placeholder: '120' }],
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
        'cat-root': { type: 'Stack', props: { direction: 'vertical', gap: 'md' }, children: ['cat-h1', 'cat-kpis', 'cat-split'] },
        'cat-h1': { type: 'Heading', props: { text: `Catálogo & Tarifas · ${meta.label}`, level: 'h2' }, children: [] },
        'cat-kpis': { type: 'Grid', props: { columns: 3, gap: 'sm' }, children: ['ck-1', 'ck-2', 'ck-3'] },
        'ck-1': { type: 'LiveKpi', props: { label: 'Total SKUs', dataSource: 'catalog.products', metricKey: 'total', delta: 'Catálogo maestro', trend: 'neutral' }, children: [] },
        'ck-2': { type: 'LiveKpi', props: { label: 'Activos', dataSource: 'catalog.products', metricKey: 'activeCount', delta: 'Disponibles a la venta', trend: 'positive' }, children: [] },
        'ck-3': { type: 'LiveKpi', props: { label: 'Unidades WMS', dataSource: 'wms.balances', metricKey: 'totalUnits', delta: 'Existencia consolidada', trend: 'neutral' }, children: [] },
        'cat-split': { type: 'Grid', props: { columns: 2, gap: 'md' }, children: ['cat-tbl', 'cat-form'] },
        'cat-tbl': { type: 'LiveDataTable', props: { ...(povId === 'clinic-practice' ? DOMAIN_TABLES.productsClinic : DOMAIN_TABLES.products), maxRows: 15 }, children: [] },
        'cat-form': {
          type: 'LiveRecordForm',
          props: {
            title: 'Alta Rápida de Producto / Tarifa', description: 'Crea un SKU o servicio sin salir del catálogo',
            actionId: 'catalog.products.upsert', submitLabel: 'Agregar al Catálogo',
            fields: [{ name: 'sku', label: 'SKU', type: 'text', placeholder: 'OMNI-NEW-01', required: true }, { name: 'name', label: 'Nombre Comercial', type: 'text', placeholder: 'Ej. Servicio Corporativo', required: true }, { name: 'price', label: 'Precio Base USD', type: 'number', placeholder: '45.00' }],
          },
          children: [],
        },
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
        'ok-1': { type: 'LiveKpi', props: { label: 'Total Tickets / Órdenes', dataSource: 'pos.orders', metricKey: 'total', delta: 'Turno en curso', trend: 'neutral' }, children: [] },
        'ok-2': { type: 'LiveKpi', props: { label: 'Facturación Total', dataSource: 'pos.orders', metricKey: 'revenueMajor', delta: 'Neto recaudado', trend: 'positive' }, children: [] },
        'ok-3': { type: 'LiveKpi', props: { label: partyPlural, dataSource: 'pos.orders', metricKey: 'uniquePartiesCount', delta: 'Cuentas atendidas', trend: 'neutral' }, children: [] },
        'ord-tbl': { type: 'LiveDataTable', props: { ...DOMAIN_TABLES.orders, maxRows: 15 }, children: [] },
      },
    };
  }

  return null;
}
