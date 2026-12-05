import type { UiLocale } from './posLocale';

export function getB2bMeshStrings(locale: UiLocale) {
  const en = locale === 'en';
  return {
    mesh: {
      title: en ? 'B2B Mesh, 24h Buffer & Connectors' : 'Malla B2B, Buffer 24h & Conectores',
      subtitle: en
        ? 'Federated replenishment consolidation (did:shac:*), Ed25519/ASN envelopes & satellite gateways.'
        : 'Consolidación de reabastecimiento federado (did:shac:*), sobres Ed25519/ASN y conectores satélite.',
      tabMesh: en ? 'B2B Mesh' : 'Malla B2B',
      tabConnectors: en ? 'Connectors' : 'Conectores',
      kpiNodes: en ? 'B2B Nodes (did:shac)' : 'Nodos B2B (did:shac)',
      kpiBuffer: en ? '24h Buffer Queue' : 'Buffer 24h en Cola',
      kpiUrgent: en ? 'Urgent Dispatches' : 'Despachos Urgentes',
      kpiConnectors: en ? 'Active Connectors' : 'Conectores Activos',
      queueTitle: en ? '24h Consolidation Queue by Supplier & GTIN' : 'Cola de Consolidación Buffer 24h por Proveedor & GTIN',
      colSupplier: en ? 'Supplier (DID)' : 'Proveedor (DID)',
      colGtin: 'GTIN / SKU',
      colConsolidated: en ? 'Consolidated' : 'Consolidado',
      colWindowAction: en ? 'Window / Action' : 'Ventana / Acción',
      dispatchPo: en ? 'Dispatch PO' : 'Despachar PO',
      dispatchNow: en ? 'Dispatch Now' : 'Despachar Ya',
      gatewaysTitle: en ? 'Connected Gateways & Webhooks' : 'Gateways & Webhooks Conectados',
      evalTitle: en ? 'B2B Reorder & 24h Buffer Evaluator' : 'Evaluador de Reorden B2B & Buffer 24h',
      supplierDid: en ? 'Supplier DID' : 'Proveedor DID',
      gtinSku: 'GTIN / SKU',
      stockNow: en ? 'Current Stock' : 'Stock Actual',
      reorderPoint: en ? 'Reorder Point' : 'Punto Reorden',
      qtyRequest: en ? 'Request Qty' : 'Cant. Solicitar',
      windowHours: en ? 'Window (h)' : 'Ventana (h)',
      urgentCheck: en ? 'Critical Stockout (Urgent · Bypass 24h)' : 'Stockout Crítico (Urgente · Bypass 24h)',
      enqueueBtn: en ? 'Evaluate & Enqueue in 24h Buffer' : 'Evaluar y Encolar en Buffer 24h',
      asnBtn: en ? 'View Received ASN Envelopes' : 'Ver Sobres ASN Recibidos',
      emptyQueue: en ? 'No items in 24h consolidation buffer' : 'Sin ítems en el buffer 24h',
      emptyQueueDesc: en ? 'Simulate or enqueue a low-stock B2B trigger on the right panel.' : 'Evalúa y encola una reposición B2B desde el panel derecho.',
    },
    quotes: {
      title: en ? 'B2B Quotes & Commercial Docs' : 'Cotizaciones B2B & Documentos Comerciales',
      subtitle: en
        ? 'Formal quotes, public /quote/[no] link, 1-click B2B order conversion & PDF print.'
        : 'Presupuestos formales, enlace público /quote/[nro], conversión a Orden B2B e impresión PDF.',
      printPdf: en ? 'Print PDF' : 'Imprimir PDF',
      kpiActive: en ? 'Active Quotes' : 'Cotizaciones Vigentes',
      kpiAmount: en ? 'Quoted Amount' : 'Monto en Cotización',
      kpiConversion: en ? 'Conversion Rate' : 'Tasa de Conversión',
      kpiApproved: en ? 'B2B Approved' : 'Aprobadas B2B',
      issueQuote: en ? 'Issue Quote' : 'Emitir Cotización',
      inspectorTitle: en ? 'QUOTE & PDF INSPECTOR' : 'INSPECTOR DE COTIZACIÓN & PDF',
      convertBtn: en ? 'Convert to B2B Order' : 'Convertir a Orden B2B',
      copyLink: en ? 'Copy Link' : 'Copiar Enlace',
      copied: en ? 'Copied' : 'Copiado',
    },
    orders: {
      title: en ? 'Sales & B2B Dispatch Orders' : 'Órdenes de Venta & Despacho B2B',
      subtitle: en
        ? 'Multi-channel B2B/POS document tracking, net/gross totals & direct WMS picking.'
        : 'Seguimiento de documentos B2B/POS, totales neto/bruto y enlace directo a picking WMS.',
      newB2b: en ? 'New B2B Order' : 'Nueva Orden B2B',
      kpiDocs: en ? 'Documents' : 'Documentos',
      kpiGross: en ? 'Gross Billing' : 'Facturación Bruta',
      kpiFulfilled: en ? 'Dispatched' : 'Despachadas',
      kpiPending: en ? 'Pending' : 'Pendientes',
      allChannels: en ? 'All' : 'Todos',
      inspectorTitle: en ? 'ORDER & FULFILLMENT INSPECTOR' : 'INSPECTOR DE ORDEN & CUMPLIMIENTO',
      netSubtotal: en ? 'Net Subtotal' : 'Subtotal Neto',
      taxes: en ? 'Taxes' : 'Impuestos',
      grossTotal: en ? 'Gross Total' : 'Total Bruto',
      paid: en ? 'Paid' : 'Pagado',
      step1: en ? '1. Created' : '1. Creada',
      step2: en ? '2. Ready' : '2. Lista',
      step3: en ? '3. WMS' : '3. En WMS',
      openWms: en ? 'Open WMS Picking' : 'Abrir Picking en WMS',
      markFulfilled: en ? 'Dispatch' : 'Despachar',
      newPosSale: en ? 'POS Sale' : 'Venta POS',
    },
  };
}
