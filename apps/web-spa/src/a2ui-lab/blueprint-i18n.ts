import type { Spec, UIElement } from '@json-render/core';
import type { UiLocale } from '../lib/posLocale';

const EN_MAP: Record<string, string> = {
  // Vertical labels & taglines
  'Distribución & WMS': 'Distribution & WMS',
  'Logística B2B · CEDI, lotes FEFO y despacho mayorista': 'B2B Logistics · DC, FEFO lots & wholesale dispatch',
  'Retail & POS Rápido': 'Retail & Fast POS',
  'Taller & Servicio Técnico': 'Repair Shop & Tech Service',
  'Diagnóstico RMA · Órdenes de taller, series y garantías': 'RMA Diagnostics · Service orders, serials & warranties',
  'Hospitality PMS & KDS': 'Hospitality PMS & KDS',
  'Alojamiento & sala · Recepción, folios y comandas': 'Lodging & dining · Front desk, folios & orders',
  'Clínica & Consultorio': 'Clinic & Medical Practice',
  'Atención asistencial · Pacientes, triaje y agenda médica': 'Patient care · Triage vitals & medical schedule',
  'Firma Legal & PSA': 'Law Firm & PSA',
  'Práctica jurídica · Conflictos, expedientes y trust IOLTA': 'Legal practice · Conflicts, matters & IOLTA trust',
  'Condominio & Bienes Raíces': 'Property & Condo Management',
  'Administración predial · Residentes, alícuotas y tickets': 'Property ops · Residents, assessments & tickets',
  'Garita Industrial & Flota': 'Industrial Gate & Fleet',
  'Control perimetral · Transportistas, accesos y bitácora': 'Perimeter control · Carriers, gate passes & log',
  'Omni Enterprise': 'Omni Enterprise',
  'Consola ejecutiva unificada · Todos los dominios activos': 'Unified executive console · All modules active',
  // Dashboard headers & actions
  'Torre Logística CEDI & Distribución B2B': 'DC Logistics Tower & B2B Distribution',
  'Control de stock FEFO, pedidos mayoristas y despacho por ruta': 'FEFO inventory control, wholesale orders & route dispatch',
  'Abrir WMS (F6)': 'Open WMS (F6)', 'Mayoristas': 'Wholesalers', 'Pedidos B2B': 'B2B Orders',
  'Operación Comercial Retail & Caja Rápida': 'Retail Store Ops & Fast Checkout',
  'Piso de venta táctil: tickets del turno, productos y compradores': 'Touch sales floor: shift tickets, products & shoppers',
  'Abrir Caja POS (F2)': 'Open POS (F2)', 'Tickets': 'Tickets', 'Productos': 'Products',
  'Mesa de Servicio Técnico & Laboratorio RMA': 'Tech Service Desk & RMA Lab',
  'Recepción de equipos, diagnóstico de fallas y control de garantías': 'Device intake, fault diagnostics & warranty tracking',
  'Nueva Orden Técnica': 'New Service Order', 'Repuestos': 'Spare Parts', 'Clientes': 'Customers',
  'Recepción Hotelera PMS, Habitaciones & KDS': 'Hotel PMS Front Desk, Rooms & KDS',
  'Rack de ocupación en vivo, check-ins y consumos de huéspedes': 'Live occupancy rack, check-ins & guest charges',
  'Rack Habitaciones': 'Room Rack', 'Huéspedes': 'Guests', 'Consumos POS': 'POS Charges',
  'Consola Asistencial & Consultorio Clínico': 'Clinical Care & Medical Office Console',
  'Pacientes, signos vitales de triaje y arancel de procedimientos': 'Patients, triage vital signs & procedure fee schedule',
  'Historia Clínica': 'Clinical EHR', 'Pacientes': 'Patients', 'Agenda Médica': 'Medical Schedule',
  'Práctica Jurídica, Expedientes & Trust IOLTA': 'Legal Practice, Matters & IOLTA Trust',
  'Representados verificados, asuntos activos y minutas fiduciarias': 'Verified clients, active matters & trust billing',
  'Legal Hub': 'Legal Hub', 'Representados': 'Clients', 'Trust / IOLTA': 'Trust / IOLTA',
  'Administración Predial, Condominio & Alícuotas': 'Property, Condo & Assessments Management',
  'Padrón de residentes, mantenimiento predial y recaudación HOA': 'Resident directory, building maintenance & HOA billing',
  'Unidades & Leases': 'Units & Leases', 'Residentes': 'Residents', 'Tickets Mant.': 'Maint. Tickets',
  'Centro de Garita Industrial, Flota & Perímetro': 'Industrial Gate, Fleet & Perimeter Center',
  'Control de accesos LPR, inspección 360° CAD y transportistas': 'LPR gate access, 360° CAD inspection & carriers',
  'Consola Garita': 'Gate Console', 'Transportistas': 'Carriers', 'Incidentes': 'Incidents',
  'Consola Ejecutiva Multi-Vertical · SHAC': 'Multi-Vertical Executive Console · SHAC',
  'Visión consolidada de cuentas, inventario, ventas y cobranza': 'Consolidated view of accounts, inventory, sales & AR',
  'Catálogo': 'Catalog', 'WMS (F6)': 'WMS (F6)',
  // KPIs & deltas
  'SKUs Activos': 'Active SKUs', 'Catálogo maestro': 'Master catalog',
  'Unidades CEDI': 'DC Units', 'Stock disponible': 'Available stock',
  'Órdenes emitidas': 'Issued orders', 'Cuentas activas': 'Active accounts',
  'Tickets Emitidos': 'Tickets Issued', 'Caja activa': 'Active register',
  'Volumen Ventas': 'Sales Volume', 'Turno en curso': 'Active shift',
  'Productos PVP': 'Retail Products', 'SKUs en góndola': 'Shelf SKUs',
  'Compradores': 'Shoppers', 'Club fidelización': 'Loyalty club',
  'Tickets / RMAs': 'Tickets / RMAs', 'Cola técnica': 'Tech queue',
  'En Diagnóstico': 'In Diagnostics', 'Bancos activos': 'Active benches',
  'Partes y servicios': 'Parts & services', 'Propietarios': 'Device owners',
  'Habitaciones': 'Rooms', 'Inventario rack': 'Rack inventory',
  'Reservas Activas': 'Active Bookings', 'Ocupación en curso': 'Current occupancy',
  'Directorio PMS': 'PMS directory', 'Cargos & Folios': 'Charges & Folios',
  'Consumos de estadía': 'Stay charges', 'Expedientes activos': 'Active charts',
  'Citas & Notas': 'Appointments & Notes', 'Agenda asistencial': 'Care schedule',
  'Procedimientos': 'Procedures', 'Arancel clínico': 'Clinical fee schedule',
  'Facturación CxC': 'AR Billing', 'Seguros y copagos': 'Insurance & copays',
  'Sin conflicto': 'Conflict-clear', 'Expedientes': 'Matters',
  'Asuntos en curso': 'Active matters', 'Minutas CxC': 'AR Invoices',
  'Honorarios vigentes': 'Current retainers', 'Actuaciones': 'Filings',
  'Plazos procesales': 'Procedural deadlines', 'Copropietarios': 'Unit owners',
  'Solicitudes abiertas': 'Open requests', 'Recibos CxC': 'HOA Invoices',
  'Recaudación HOA': 'HOA collections', 'Cuentas Pagar': 'Accounts Payable',
  'Proveedores predio': 'Property vendors', 'Perímetro': 'Perimeter',
  'Seguridad física': 'Physical security', 'Equipos LAN': 'LAN Devices',
  'Barreras & LPR': 'Gates & LPR', 'Pases Patio': 'Yard Passes',
  'Tránsito vehicular': 'Vehicle traffic', 'Flotas': 'Fleets',
  'Choferes activos': 'Active drivers', 'Cuentas': 'Accounts',
  'Directorio global': 'Global directory', 'Órdenes': 'Orders',
  'Multi-sucursal': 'Multi-branch', 'Ventas': 'Sales',
  'Facturación acumulada': 'Cumulative revenue', 'Con Contacto': 'With Contact',
  'Correo verificado': 'Verified email', 'Operación vigente': 'Active ops',
  'Directorio activo': 'Active directory', 'Citas / Notas': 'Visits / Notes',
  'Asuntos Abiertos': 'Open Matters', 'Tickets Prediales': 'Property Tickets',
  'Órdenes Abiertas': 'Open Orders', 'Pases Activos': 'Active Passes',
  'Línea de Crédito': 'Credit Line', 'Crédito Tienda': 'Store Credit',
  'Crédito Corporativo': 'Corporate Credit',
  // Tables & columns
  'Directorio Comercial': 'Commercial Directory', 'Cuentas activas y límites autorizados': 'Active accounts & credit limits',
  'Nombre': 'Name', 'Rol': 'Role', 'Correo': 'Email', 'Crédito': 'Credit',
  'Clientes & Propietarios de Equipos': 'Customers & Equipment Owners',
  'Cuentas con órdenes técnicas y garantías': 'Accounts with service orders & warranties',
  'Cliente / Contacto': 'Customer / Contact',
  'Directorio de Pacientes': 'Patient Directory', 'Expedientes y aseguradoras activas': 'Active charts & insurers',
  'Paciente / Convenio': 'Patient / Plan', 'Tipo': 'Type', 'Contacto': 'Contact',
  'Cartera de Representados': 'Client Roster', 'Clientes y contrapartes verificadas': 'Verified clients & counterparties',
  'Representado': 'Client', 'Contacto Legal': 'Legal Contact',
  'Padrón de Residentes': 'Resident Roster', 'Propietarios, inquilinos y locales': 'Owners, tenants & commercial units',
  'Unidad · Residente': 'Unit · Resident',
  'Transportistas & Contratistas': 'Carriers & Contractors', 'Flotas y personal autorizado en garita': 'Authorized fleets & gate personnel',
  'Empresa / Chofer': 'Company / Driver', 'Categoría': 'Category', 'Despacho': 'Dispatch',
  'Catálogo & Tarifas': 'Catalog & Rates', 'SKUs, repuestos y servicios vigentes': 'Active SKUs, parts & services',
  'Arancel de procedimientos, medicamentos y servicios': 'Schedule of procedures, medications & services',
  'Concepto': 'Description', 'Precio': 'Price', 'Moneda': 'Currency',
  'Código': 'Code', 'Procedimiento / Servicio': 'Procedure / Service', 'Tarifa': 'Rate',
  'Órdenes & Tickets': 'Orders & Tickets', 'Transacciones y despachos recientes': 'Recent transactions & dispatches',
  'N° Orden': 'Order #', 'Cuenta': 'Account', 'Estado': 'Status',
  'Inventario & Lotes FEFO': 'Inventory & FEFO Lots', 'Stock disponible y alertas de vencimiento': 'Available stock & expiry alerts',
  'Lote': 'Lot', 'Disp.': 'Avail.', 'Vence': 'Expires',
  'Cola de Casos & Órdenes': 'Cases & Orders Queue', 'Seguimiento operativo en curso': 'Ongoing operational tracking',
  'Prioridad': 'Priority', 'Diagnóstico / Detalle': 'Diagnosis / Notes',
  'Expedientes & Asuntos Activos': 'Active Matters & Cases', 'Pipeline jurídico y valor estimado': 'Legal pipeline & estimated value',
  'Asunto': 'Matter', 'Etapa': 'Stage', 'Cuantía': 'Value',
  'Minutas & Facturación CxC': 'AR Billing & Invoices', 'Cuentas por cobrar y custodia fiduciaria': 'Accounts receivable & trust billing',
  'Documento': 'Document', 'Titular': 'Account Holder', 'Monto': 'Amount',
  'Rack de Habitaciones & Housekeeping': 'Room Rack & Housekeeping', 'Estado físico y tarifa nocturna': 'Physical status & nightly rate',
  'Habitación': 'Room', 'Piso / Ala': 'Floor / Wing',
  'Reservas & Check-Ins Activos': 'Active Bookings & Check-Ins', 'Huéspedes hospedados y próximas llegadas': 'Checked-in guests & upcoming arrivals',
  'Huésped': 'Guest', 'Hab.': 'Room',
  'Pases Vehiculares & LPR': 'Vehicle Passes & LPR', 'Entradas, salidas y control de garita': 'Gate entries, exits & access control',
  'Pase': 'Pass', 'Transportista / Placa': 'Carrier / Plate',
  'Dispositivos LAN & Perímetro': 'LAN & Perimeter Devices', 'Barreras, cámaras LPR y básculas': 'Gates, LPR cameras & weighbridges',
  'Dispositivo': 'Device',
  // Subroutes & forms
  'Alta inmediata en el directorio operativo': 'Quick entry in the operational directory',
  'Correo electrónico': 'Email address',
  'Admisión de Paciente': 'Patient Intake', 'Registrar Paciente': 'Register Patient',
  'Nombre completo del Paciente': 'Patient Full Name', 'Cédula / N° Historia': 'National ID / Chart #',
  'Alta & Verificación de Conflicto': 'Intake & Conflict Check', 'Registrar Representado': 'Register Client',
  'Representado / Razón Social': 'Client / Legal Name', 'RIF / Contraparte': 'Tax ID / Counterparty',
  'Registrar Residente o Local': 'Register Resident or Unit', 'Guardar Residente': 'Save Resident',
  'Propietario / Inquilino': 'Owner / Tenant', 'Torre / Unidad': 'Tower / Unit',
  'Nuevo Cliente de Taller': 'New Workshop Customer', 'Registrar Cliente': 'Register Customer',
  'Cliente / Empresa': 'Customer / Company', 'Cédula / Teléfono': 'ID / Phone',
  'Alta de Transportista / Flota': 'Carrier / Fleet Intake', 'Autorizar Transportista': 'Authorize Carrier',
  'Cédula / Licencia': 'ID / License',
  'Nuevo Mayorista B2B': 'New B2B Wholesaler', 'Crear Mayorista': 'Create Wholesaler',
  'Razón Social': 'Legal Name', 'RIF Fiscal': 'Tax ID',
  'Registro Cliente Mostrador': 'Walk-In Customer Signup', 'Guardar Cliente': 'Save Customer',
  'Nombre Completo': 'Full Name', 'Cédula / RIF': 'Tax ID',
  'Ficha de Huésped': 'Guest Registration', 'Registrar Huésped': 'Register Guest',
  'Nombre del Huésped': 'Guest Name', 'Pasaporte / ID': 'Passport / ID',
  'Nueva Cuenta Corporativa': 'New Corporate Account', 'Guardar Cuenta': 'Save Account',
  'Nombre / Razón Social': 'Name / Legal Name', 'ID Fiscal / RIF': 'Tax ID',
  'Incidencias Totales': 'Total Incidents', 'Cola de atención': 'Service queue',
  'En Proceso / Abiertos': 'In Progress / Open', 'Requiere seguimiento': 'Needs follow-up',
  'Órdenes / Casos': 'Orders / Cases', 'Reportar Incidencia Predial': 'Report Property Issue',
  'Ingreso de Orden Técnica / RMA': 'New Tech Order / RMA', 'Nuevo Reclamo / Nota': 'New Claim / Note',
  'Mantenimiento de torres, bombas, ascensores y áreas comunes': 'Towers, pumps, elevators & common-area maintenance',
  'Registro rápido de diagnóstico y trazabilidad': 'Fast diagnostic & traceability entry',
  'Crear Ticket Predial': 'Create Property Ticket', 'Registrar Orden': 'Register Order',
  'Torre / Unidad / Área': 'Tower / Unit / Area', 'Especialidad': 'Category', 'Descripción de la falla': 'Issue description',
  'Equipo y Marca/Modelo': 'Device & Make/Model', 'Nº de Serie / IMEI': 'Serial # / IMEI', 'Falla reportada y accesorios': 'Reported fault & accessories',
  'Checklist Cuantitativo de Banco Técnico (%)': 'Tech Bench Quantitative Checklist (%)',
  'Placa / Lógico': 'Board / Logic', 'Fuente / Carga': 'Power / Charging', 'Térmica / GPU': 'Thermal / GPU',
  'Entrada %': 'Intake %', 'Salida %': 'Exit %',
  'Limpias Listas': 'Clean Ready', 'Housekeeping al día': 'Housekeeping ready', 'Check-In & confirmadas': 'Checked-in & confirmed',
  'Inventario PMS': 'PMS inventory', 'Quick Check-In / Asignación de Habitación': 'Quick Check-In / Room Assignment',
  'Registro inmediato de llegada de huésped y folio': 'Immediate guest arrival & folio registration',
  'Confirmar Check-In': 'Confirm Check-In', 'Huésped Titular': 'Primary Guest', 'Canal OTA': 'OTA Channel',
  'Estado Perímetro': 'Perimeter Status', 'Seguridad activa': 'Active security',
  'Dispositivos LAN': 'LAN Devices', 'LPR y barreras en línea': 'LPR & gates online',
  'Tránsito en patio': 'Yard traffic', 'Inspección Vehicular 360°': '360° Vehicle Inspection',
  'Toca zonas del vehículo o contenedor antes de autorizar salida': 'Tap vehicle or container zones before clearing exit',
  'Esquema Superior de Unidad': 'Top Unit Schematic', 'Registrar Inspección Vehicular': 'Record Vehicle Inspection',
  'Inspección Rápida de Garita (CAD)': 'Quick Gate Inspection (CAD)',
  'Triaje & Signos Vitales de Consulta': 'Triage & Consultation Vital Signs',
  'Actual': 'Current', 'Basal': 'Baseline', 'FC lpm': 'HR bpm',
  'Lotes Activos': 'Active Lots', 'Trazabilidad FEFO': 'FEFO traceability',
  'Unidades Disponibles': 'Available Units', 'Listas para picking': 'Ready for picking',
  'Ubicaciones / Bins': 'Locations / Bins', 'Pasillos y estanterías': 'Aisles & racks',
  'Recepción Rápida de Lote / ASN': 'Quick Lot / ASN Receiving',
  'Ingreso de mercancía con código de lote y cantidad': 'Receive stock with lot code & quantity',
  'Registrar Recepción': 'Record Receipt', 'SKU / Código': 'SKU / Code', 'Lote FEFO': 'FEFO Lot', 'Cantidad Unidades': 'Unit Quantity',
  'Total SKUs': 'Total SKUs', 'Activos': 'Active', 'Disponibles a la venta': 'Available for sale',
  'Unidades WMS': 'WMS Units', 'Existencia consolidada': 'Consolidated stock',
  'Alta Rápida de Producto / Tarifa': 'Quick Product / Rate Entry', 'Crea un SKU o servicio sin salir del catálogo': 'Create an SKU or service without leaving catalog',
  'Agregar al Catálogo': 'Add to Catalog', 'Nombre Comercial': 'Display Name', 'Precio Base USD': 'Base Price USD',
  'Total Tickets / Órdenes': 'Total Tickets / Orders', 'Facturación Total': 'Total Revenue',
  'Neto recaudado': 'Net collected', 'Cuentas atendidas': 'Accounts served',
  'Abrir POS (F2)': 'Open POS (F2)',
  'Corporación MultiAndina': 'MultiAndina Corp',
  'Distribuidora Centro Occidente': 'Centro Occidente Wholesale',
  'Estudio Creativo Pixel': 'Pixel Creative Studio',
  'Grupo Financiero Orinoco': 'Orinoco Financial Group',
  'Transporte Los Llanos · A81AA4K': 'Los Llanos Freight · A81AA4K',
  'Apto A-12B · Familia Briceño': 'Apt A-12B · Briceño Family',
  'Servicio Corporativo': 'Corporate Service',
  'Torre A · Bomba #2': 'Tower A · Pump #2',
  'Plomería / Eléctrica / Ascensor': 'Plumbing / Electrical / Elevator',
  'Detalle de la incidencia': 'Incident details',
  'Incluye cargador, sin video': 'Includes charger, no display',
  'Directo / Booking / Airbnb': 'Direct / Booking / Airbnb',
  'contacto@dominio.com': 'contact@domain.com',
};

function tr(text: string | undefined): string {
  if (!text) return '';
  const direct = EN_MAP[text];
  if (direct) return direct;
  if (text.startsWith('Total ')) return `Total ${tr(text.slice(6))}`;
  if (text.startsWith('Listado de ')) return `${tr(text.slice(11))} Directory`;
  if (text.startsWith('Ej. ')) return `e.g. ${tr(text.slice(4))}`;
  if (text.startsWith('Vista ')) return `View ${text.slice(6)}`;
  if (text.includes(' · ')) {
    const idx = text.indexOf(' · ');
    const left = text.slice(0, idx);
    const right = text.slice(idx + 3);
    const mappedLeft = left.startsWith('Habitaciones & Rack PMS')
      ? 'Rooms & PMS Rack'
      : left === 'Tickets Prediales'
        ? 'Property Tickets'
        : left === 'Taller & Garantías RMA'
          ? 'Workshop & RMA Warranties'
          : left === 'Casos & Devoluciones'
            ? 'Cases & Returns'
            : left === 'Control Garita & LPR'
              ? 'Gate & LPR Control'
              : left === 'WMS & Inventario FEFO'
                ? 'WMS & FEFO Inventory'
                : tr(left);
    return `${mappedLeft} · ${tr(right)}`;
  }
  return text;
}

function localizeProps(type: string, props: Record<string, unknown>): Record<string, unknown> {
  const next = { ...props };
  if (type === 'Heading' || type === 'Text' || type === 'Badge') {
    if (typeof next.text === 'string') next.text = tr(next.text);
  } else if (type === 'Button' || type === 'InteractiveSvgZoneField') {
    if (typeof next.label === 'string') next.label = tr(next.label);
  } else if (type === 'Card') {
    if (typeof next.title === 'string') next.title = tr(next.title);
    if (typeof next.description === 'string') next.description = tr(next.description);
  } else if (type === 'NavActionBar' && Array.isArray(next.items)) {
    next.items = next.items.map((item) => {
      const rec = item as { label?: string; href?: string; variant?: string };
      return { ...rec, label: typeof rec.label === 'string' ? tr(rec.label) : rec.label };
    });
  } else if (type === 'LiveKpi') {
    if (typeof next.label === 'string') next.label = tr(next.label);
    if (typeof next.delta === 'string') next.delta = tr(next.delta);
  } else if (type === 'LiveDataTable') {
    if (typeof next.title === 'string') next.title = tr(next.title);
    if (typeof next.description === 'string') next.description = tr(next.description);
    if (Array.isArray(next.columns)) {
      next.columns = next.columns.map((c) => {
        const col = c as { key: string; label: string; format?: string };
        return { ...col, label: tr(col.label) };
      });
    }
  } else if (type === 'LiveRecordForm') {
    if (typeof next.title === 'string') next.title = tr(next.title);
    if (typeof next.description === 'string') next.description = tr(next.description);
    if (typeof next.submitLabel === 'string') next.submitLabel = tr(next.submitLabel);
    if (Array.isArray(next.fields)) {
      next.fields = next.fields.map((f) => {
        const fld = f as { name: string; label: string; type: string; placeholder?: string; required?: boolean };
        return { ...fld, label: tr(fld.label), ...(typeof fld.placeholder === 'string' ? { placeholder: tr(fld.placeholder) } : {}) };
      });
    }
  } else if (type === 'MatrixField') {
    if (typeof next.label === 'string') next.label = tr(next.label);
    if (Array.isArray(next.rows)) {
      next.rows = next.rows.map((r) => {
        const row = r as { id: string; label: string };
        return { ...row, label: tr(row.label) };
      });
    }
    if (Array.isArray(next.columns)) {
      next.columns = next.columns.map((c) => {
        const col = c as { id: string; label: string };
        return { ...col, label: tr(col.label) };
      });
    }
  }
  return next;
}

/** Localizes static blueprint headings, KPIs, columns, and form labels for ES | EN mode. */
export function localizeBlueprintSpec(spec: Spec, locale: UiLocale): Spec {
  if (locale === 'es') return spec;
  const elements: Record<string, UIElement> = {};
  for (const [key, el] of Object.entries(spec.elements)) {
    elements[key] = {
      ...el,
      props: localizeProps(el.type, (el.props ?? {}) as Record<string, unknown>),
    };
  }
  return { ...spec, elements };
}
