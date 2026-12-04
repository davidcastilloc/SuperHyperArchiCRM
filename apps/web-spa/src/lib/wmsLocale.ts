import type { UiLocale } from './posLocale';

export interface WmsStrings {
  locale: UiLocale;
  header: { title: string; subtitle: string; coldChainTag: string };
  tabs: { receive: string; balances: string; picking: string };
  kpis: { activeLots: string; expiringSoon: string; blockedLots: string; availableUnits: string };
  scanner: {
    placeholder: string;
    scanBtn: string;
    invalidCheckDigit: string;
    gs1ParsedBadge: string;
  };
  filters: { all: string; fefoSoon: string; valid: string; blocked: string; coldChain: string };
  table: {
    rank: string; lot: string; product: string; bin: string; available: string; expiry: string; status: string;
    emptyTitle: string;
  };
  receive: {
    product: string; bin: string; defaultBin: string; lotCode: string; qty: string;
    unitCost: string; expiryDate: string; submitBtn: string; submittingBtn: string;
  };
  inspector: {
    title: string; emptyHint: string; gtin: string; lotCode: string; binCode: string;
    expiry: string; available: string; status: string; dispatchBtn: string;
    transferTitle: string; destBin: string; transferQty: string; transferBtn: string;
    sameBinErr: string; insufficientStockErr: string;
    quarantineBtn: string; releaseBtn: string; reasonLabel: string;
    reasonPlaceholder: string; reasonMinErr: string; expiredReleaseErr: string;
  };
  locations: {
    title: string; subtitle: string; badge: string;
    allKinds: string; warehouse: string; zone: string; bin: string; dock: string; asn: string;
    coldChain: string; targetTempC: string; printBinLabelsBtn: string;
    operational: string; blocked: string; toggleStatusBtn: string;
    code: string; name: string; kind: string; status: string;
    createBtn: string; seedStarterBtn: string; emptyTitle: string;
  };
  picking: {
    title: string; outgoingShip: string; internalTransfer: string; incomingReceipt: string;
    source: string; dest: string; addLineBtn: string; removeLineBtn: string;
    demanded: string; done: string; backorderWarning: string;
    processBtn: string; processingBtn: string; emptyTitle: string;
  };
  fleet: {
    scannerTab: string; epodTab: string;
    vehicleCode: string; plate: string; driver: string; maxWeightKg: string; maxPallets: string;
    registerVehicleBtn: string; vehicle: string; order: string; recipient: string;
    weightLoad: string; palletsLoad: string; coldChainBadge: string; ambientBadge: string;
    requiresColdChain: string; gpsVerifiedBadge: string; gpsCaptureBtn: string;
    signatureLabel: string; clearSignatureBtn: string;
    overloadHint: string; coldChainConflictHint: string; err422Hint: string;
    confirmEpodBtn: string; sendingBtn: string; emptyOpsTitle: string;
  };
}

const ES_WMS: WmsStrings = {
  locale: 'es',
  header: { title: 'Consola WMS · Semáforo FEFO', subtitle: 'Recepción GS1-128, trazabilidad por lote y despacho.', coldChainTag: 'Cadena de Frío' },
  tabs: { receive: '1. Recepción GS1', balances: '2. Semáforo FEFO', picking: '3. Picking & Despacho' },
  kpis: { activeLots: 'Lotes Activos', expiringSoon: 'FEFO ≤ 30d', blockedLots: 'Bloqueados', availableUnits: 'Unidades Disp.' },
  scanner: {
    placeholder: 'Escanear GS1-128 (01)(10)(17) o SKU [F2]...',
    scanBtn: 'Aplicar',
    invalidCheckDigit: 'Dígito verificador GS1 Modulo-10 inválido.',
    gs1ParsedBadge: 'GS1-128 válido',
  },
  filters: { all: 'Todos', fefoSoon: 'FEFO <= 30d', valid: 'Vigente', blocked: 'Bloqueado', coldChain: 'Cadena de Frío' },
  table: {
    rank: 'FEFO', lot: 'Lote', product: 'Producto', bin: 'Bin', available: 'Disp.', expiry: 'Vence', status: 'Semáforo FEFO',
    emptyTitle: 'Sin lotes registrados para los filtros actuales',
  },
  receive: {
    product: 'Producto (o escanea SKU / GS1)', bin: 'Ubicación / Bin', defaultBin: 'Bin Principal',
    lotCode: 'Código de Lote', qty: 'Cantidad', unitCost: 'Costo Unitario',
    expiryDate: 'Vencimiento (FEFO)', submitBtn: 'Recibir Lote en Almacén', submittingBtn: 'Registrando...',
  },
  inspector: {
    title: 'Inspector de Lote', emptyHint: 'Selecciona un lote de la tabla FEFO para inspeccionar, transferir o cuarentena.',
    gtin: 'GTIN-14', lotCode: 'Lote', binCode: 'Bin Actual', expiry: 'Vencimiento', available: 'Disponible', status: 'Estado',
    dispatchBtn: 'Usar en Picking',
    transferTitle: 'Transferir Bin', destBin: 'Bin Destino', transferQty: 'Cant. a Transferir', transferBtn: 'Transferir Bin',
    sameBinErr: 'El bin destino debe ser distinto al bin origen.', insufficientStockErr: 'Saldo insuficiente en el bin origen.',
    quarantineBtn: 'Enviar a Cuarentena', releaseBtn: 'Liberar Lote', reasonLabel: 'Motivo auditado (mín. 3 caracteres)',
    reasonPlaceholder: 'Ej. Daño de empaque o verificación QA', reasonMinErr: 'Ingresa un motivo de al menos 3 caracteres.',
    expiredReleaseErr: 'Lote vencido: no se puede liberar de cuarentena.',
  },
  locations: {
    title: 'WMS · Topología, Bins Code128 & ASNs', subtitle: 'Almacenes, zonas frías, estantes Code128 y muelles operativos.',
    badge: 'Topología Física', allKinds: 'Todos', warehouse: 'Almacén', zone: 'Zona', bin: 'Estante / Bin',
    dock: 'Muelle', asn: 'ASN', coldChain: 'Cadena de Frío', targetTempC: 'Temp. °C',
    printBinLabelsBtn: 'Imprimir Etiquetas de Bins', operational: 'Operativa', blocked: 'Bloqueada', toggleStatusBtn: 'Cambiar estado',
    code: 'Código / ID', name: 'Ubicación / Zona', kind: 'Tipo', status: 'Estado',
    createBtn: 'Registrar Ubicación', seedStarterBtn: 'Crear Bin Recepción + Despacho', emptyTitle: 'Sin ubicaciones registradas',
  },
  picking: {
    title: 'Picking Doble Partida Multi-Línea', outgoingShip: 'Salida Despacho', internalTransfer: 'Transferencia', incomingReceipt: 'Recepción ASN',
    source: 'Origen', dest: 'Destino', addLineBtn: 'Agregar Línea', removeLineBtn: 'Quitar',
    demanded: 'Solicitado', done: 'Despachado', backorderWarning: 'Backorder automático por unidades pendientes',
    processBtn: 'Procesar Picking Doble Partida', processingBtn: 'Procesando...', emptyTitle: 'Sin pickings registrados',
  },
  fleet: {
    scannerTab: 'Escáner FEFO', epodTab: 'Entrega Flota e-POD',
    vehicleCode: 'Código Unidad', plate: 'Placa', driver: 'Chofer', maxWeightKg: 'Cap. Máx (kg)', maxPallets: 'Paletas Máx.',
    registerVehicleBtn: 'Registrar Vehículo', vehicle: 'Vehículo', order: 'Orden de Despacho', recipient: 'Receptor e-POD',
    weightLoad: 'Carga Peso', palletsLoad: 'Paletas', coldChainBadge: 'Frío 4°C', ambientBadge: 'Ambiente',
    requiresColdChain: 'Requiere Cadena de Frío', gpsVerifiedBadge: 'GPS verificado', gpsCaptureBtn: 'Capturar GPS',
    signatureLabel: 'Firma Digital en Pantalla (e-POD)', clearSignatureBtn: 'Limpiar trazo',
    overloadHint: 'La carga supera la capacidad máxima de peso o paletas del vehículo.',
    coldChainConflictHint: 'Carga refrigerada requiere unidad con Cadena de Frío activa.',
    err422Hint: 'Bloqueo 422: verifica capacidad del vehículo y cadena de frío antes de confirmar.',
    confirmEpodBtn: 'Confirmar Entrega e-POD', sendingBtn: 'Enviando...', emptyOpsTitle: 'Sin movimientos de flota aún',
  },
};

const EN_WMS: WmsStrings = {
  locale: 'en',
  header: { title: 'WMS Console · FEFO Traffic Light', subtitle: 'GS1-128 receiving, lot traceability and dispatch.', coldChainTag: 'Cold Chain' },
  tabs: { receive: '1. GS1 Receiving', balances: '2. FEFO Traffic Light', picking: '3. Picking & Dispatch' },
  kpis: { activeLots: 'Active Lots', expiringSoon: 'FEFO ≤ 30d', blockedLots: 'Blocked', availableUnits: 'Available Units' },
  scanner: {
    placeholder: 'Scan GS1-128 (01)(10)(17) or SKU [F2]...',
    scanBtn: 'Apply',
    invalidCheckDigit: 'Invalid GS1 Modulo-10 check digit.',
    gs1ParsedBadge: 'Valid GS1-128',
  },
  filters: { all: 'All', fefoSoon: 'FEFO <= 30d', valid: 'Valid', blocked: 'Blocked', coldChain: 'Cold Chain' },
  table: {
    rank: 'FEFO', lot: 'Lot', product: 'Product', bin: 'Bin', available: 'Avail.', expiry: 'Expiry', status: 'FEFO Status',
    emptyTitle: 'No lots found for current filters',
  },
  receive: {
    product: 'Product (or scan SKU / GS1)', bin: 'Location / Bin', defaultBin: 'Main Bin',
    lotCode: 'Lot Code', qty: 'Quantity', unitCost: 'Unit Cost',
    expiryDate: 'Expiry Date (FEFO)', submitBtn: 'Receive Lot into Warehouse', submittingBtn: 'Receiving...',
  },
  inspector: {
    title: 'Lot Inspector', emptyHint: 'Select a lot from the FEFO table to inspect, transfer bin, or quarantine.',
    gtin: 'GTIN-14', lotCode: 'Lot', binCode: 'Current Bin', expiry: 'Expiry', available: 'Available', status: 'Status',
    dispatchBtn: 'Use in Picking',
    transferTitle: 'Transfer Bin', destBin: 'Destination Bin', transferQty: 'Transfer Qty', transferBtn: 'Transfer Bin',
    sameBinErr: 'Destination bin must differ from source bin.', insufficientStockErr: 'Insufficient stock in source bin.',
    quarantineBtn: 'Quarantine Lot', releaseBtn: 'Release Lot', reasonLabel: 'Audit reason (min. 3 chars)',
    reasonPlaceholder: 'e.g. Packaging damage or QA hold', reasonMinErr: 'Enter a reason with at least 3 characters.',
    expiredReleaseErr: 'Expired lot cannot be released from quarantine.',
  },
  locations: {
    title: 'WMS · Topology, Code128 Bins & ASNs', subtitle: 'Warehouses, cold zones, Code128 racks and operational docks.',
    badge: 'Physical Topology', allKinds: 'All', warehouse: 'Warehouse', zone: 'Zone', bin: 'Rack / Bin',
    dock: 'Dock', asn: 'ASN', coldChain: 'Cold Chain', targetTempC: 'Target °C',
    printBinLabelsBtn: 'Print Bin Labels', operational: 'Operational', blocked: 'Blocked', toggleStatusBtn: 'Toggle status',
    code: 'Code / ID', name: 'Location / Zone', kind: 'Kind', status: 'Status',
    createBtn: 'Register Location', seedStarterBtn: 'Seed Inbound + Outbound Bins', emptyTitle: 'No locations registered',
  },
  picking: {
    title: 'Multi-Line Double-Entry Picking', outgoingShip: 'Outgoing Ship', internalTransfer: 'Internal Transfer', incomingReceipt: 'ASN Receipt',
    source: 'Source', dest: 'Destination', addLineBtn: 'Add Line', removeLineBtn: 'Remove',
    demanded: 'Demanded', done: 'Done', backorderWarning: 'Automatic backorder will be created for pending units',
    processBtn: 'Process Double-Entry Picking', processingBtn: 'Processing...', emptyTitle: 'No pickings recorded',
  },
  fleet: {
    scannerTab: 'FEFO Scanner', epodTab: 'Fleet e-POD Delivery',
    vehicleCode: 'Unit Code', plate: 'Plate', driver: 'Driver', maxWeightKg: 'Max Load (kg)', maxPallets: 'Max Pallets',
    registerVehicleBtn: 'Register Vehicle', vehicle: 'Vehicle', order: 'Dispatch Order', recipient: 'e-POD Recipient',
    weightLoad: 'Weight Load', palletsLoad: 'Pallets', coldChainBadge: 'Cold 4°C', ambientBadge: 'Ambient',
    requiresColdChain: 'Requires Cold Chain', gpsVerifiedBadge: 'GPS verified', gpsCaptureBtn: 'Capture GPS',
    signatureLabel: 'On-Screen Digital Signature (e-POD)', clearSignatureBtn: 'Clear signature',
    overloadHint: 'Load exceeds vehicle maximum weight or pallet capacity.',
    coldChainConflictHint: 'Refrigerated load requires an active Cold Chain vehicle.',
    err422Hint: '422 Guard: verify vehicle capacity and cold chain before confirming.',
    confirmEpodBtn: 'Confirm e-POD Delivery', sendingBtn: 'Sending...', emptyOpsTitle: 'No fleet movements yet',
  },
};

export function getWmsStrings(locale: UiLocale): WmsStrings {
  return locale === 'en' ? EN_WMS : ES_WMS;
}
