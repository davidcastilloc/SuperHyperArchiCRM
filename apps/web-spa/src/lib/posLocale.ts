export type UiLocale = 'es' | 'en';

export interface PosStrings {
  locale: UiLocale;
  header: {
    languageLabel: string;
    switchToEs: string;
    switchToEn: string;
    regionBadgeLabel: string;
    appStoreNavLabel: string;
  };
  toolbar: {
    openShiftTitle: string;
    registerLabel: string;
    cashierLabel: string;
    openingBaseLabel: string;
    openShiftBtn: string;
    searchPlaceholder: string;
    scanBtn: string;
    cameraBtn: string;
    quickProductBtn: string;
    holdOrdersBtn: string;
    closeShiftBtn: string;
    rateLabel: string;
    lockRate: string;
    unlockRate: string;
    shiftOpenBadge: string;
    shiftClosedBadge: string;
  };
  filters: {
    all: string;
    taxable: string;
    reduced: string;
    exempt: string;
    seedDemoBtn: string;
  };
  receipt: {
    title: string;
    itemSingular: string;
    itemPlural: string;
    paidBadge: string;
    pendingBadge: string;
    clearBtn: string;
    customerLabel: string;
    emptyTitle: string;
    emptyHint: string;
    couponPlaceholder: string;
    applyCouponBtn: string;
    taxExemptToggle: string;
    taxExemptActive: string;
    subtotalExclTax: string;
    totalTax: string;
    tipLabel: string;
    surchargeLabel: string;
    grandTotal: string;
    step1PayBtn: string;
    step2ReceiptBtn: string;
    lastReceiptBtn: string;
    holdBtn: string;
  };
  tender: {
    stepTitle: string;
    stepSubtitle: string;
    amountDue: string;
    restanteBtn: string;
    referencePlaceholder: string;
    quickBillsTitle: string;
    tipSectionTitle: string;
    tipNone: string;
    tipCustom: string;
    surchargeSummaryTitle: string;
    paidLabel: string;
    remainingLabel: string;
    changeLabel: string;
    expressCheckoutBtn: string;
    confirmStep1Btn: string;
    cancelBtn: string;
  };
  confirm: {
    stepTitle: string;
    stepSubtitle: string;
    anonymousBtn: string;
    searchCustomerPlaceholder: string;
    searchBtn: string;
    createCustomerBtn: string;
    taxIdLabel: string;
    firstNameLabel: string;
    lastNameLabel: string;
    phoneLabel: string;
    confirmAndPrintBtn: string;
    processingBtn: string;
    backBtn: string;
  };
  zReport: {
    closingTitle: string;
    reportTitle: string;
    cashierLabel: string;
    currencyCol: string;
    expectedCol: string;
    countedCol: string;
    diffCol: string;
    confirmCloseBtn: string;
    printZReportBtn: string;
    closeBtn: string;
  };
}

const ES_STRINGS: PosStrings = {
  locale: 'es',
  header: { languageLabel: 'Idioma', switchToEs: 'ES', switchToEn: 'EN', regionBadgeLabel: 'Región', appStoreNavLabel: 'App Store & Región' },
  toolbar: {
    openShiftTitle: 'Apertura de Turno POS', registerLabel: 'Caja', cashierLabel: 'Cajero', openingBaseLabel: 'Fondo Inicial',
    openShiftBtn: 'Abrir Turno', searchPlaceholder: 'Buscar producto, SKU o escanear código [F2]...',
    scanBtn: 'Escanear', cameraBtn: 'Cámara', quickProductBtn: 'Producto Rápido', holdOrdersBtn: 'En Espera',
    closeShiftBtn: 'Cierre Z', rateLabel: 'Tasa', lockRate: 'Bloquear tasa', unlockRate: 'Desbloquear tasa',
    shiftOpenBadge: 'Turno Abierto', shiftClosedBadge: 'Turno Cerrado',
  },
  filters: { all: 'Todos', taxable: 'Gravado', reduced: 'Reducido', exempt: 'Exento 0%', seedDemoBtn: 'Cargar Catálogo Demo' },
  receipt: {
    title: 'Recibo', itemSingular: 'ítem', itemPlural: 'ítems', paidBadge: 'Pago Procesado ✓', pendingBadge: 'Pendiente de Pago',
    clearBtn: 'Vaciar', customerLabel: 'Cliente', emptyTitle: 'Recibo listo para escaneo',
    emptyHint: 'Escanea un código SKU / GTIN con lector HID [F2] o toca un producto del catálogo izquierdo.',
    couponPlaceholder: 'Cupón %', applyCouponBtn: 'Aplicar', taxExemptToggle: 'Exonerado de Impuesto',
    taxExemptActive: 'Exento Aplicado (0%)', subtotalExclTax: 'Subtotal Neto', totalTax: 'Total Impuestos',
    tipLabel: 'Propina', surchargeLabel: 'Recargo / IGTF', grandTotal: 'Total a Pagar',
    step1PayBtn: '1. Registrar Pago', step2ReceiptBtn: '2. Imprimir Recibo', lastReceiptBtn: 'Último Recibo', holdBtn: 'Espera',
  },
  tender: {
    stepTitle: 'Paso 1 de 2 · Registrar Detalles de Pago Multi-Método',
    stepSubtitle: 'Marca cada método utilizado o presiona Restante para autocompletar el saldo exacto',
    amountDue: 'Total a Cobrar', restanteBtn: 'Restante', referencePlaceholder: 'Ref / Últ. 4 dígitos',
    quickBillsTitle: 'Billetes Rápidos', tipSectionTitle: 'Propina', tipNone: 'Sin Propina', tipCustom: 'Personalizada',
    surchargeSummaryTitle: 'Recargo por Método (IGTF)', paidLabel: 'Pagado', remainingLabel: 'Restante', changeLabel: 'Vuelto',
    expressCheckoutBtn: 'Cobro Express', confirmStep1Btn: 'Confirmar Pago → Paso 2: Recibo y Cliente', cancelBtn: 'Cancelar',
  },
  confirm: {
    stepTitle: 'Paso 2 de 2 · Confirmar Recibo y Cliente',
    stepSubtitle: 'Verifica el resumen fiscal, asigna cliente o cobra como anónimo',
    anonymousBtn: 'Anónimo', searchCustomerPlaceholder: 'Buscar por documento o nombre...', searchBtn: 'Buscar',
    createCustomerBtn: 'Nuevo Cliente', taxIdLabel: 'Documento Fiscal', firstNameLabel: 'Nombre',
    lastNameLabel: 'Apellido', phoneLabel: 'Teléfono', confirmAndPrintBtn: 'Confirmar e Imprimir Recibo',
    processingBtn: 'Procesando...', backBtn: 'Volver',
  },
  zReport: {
    closingTitle: 'Arqueo de Cierre', reportTitle: 'Reporte Z', cashierLabel: 'Cajero', currencyCol: 'Moneda',
    expectedCol: 'Esperado', countedCol: 'Contado', diffCol: 'Diferencia', confirmCloseBtn: 'Confirmar Cierre Z',
    printZReportBtn: 'Imprimir Reporte Z', closeBtn: 'Cerrar',
  },
};

const EN_STRINGS: PosStrings = {
  locale: 'en',
  header: { languageLabel: 'Language', switchToEs: 'ES', switchToEn: 'EN', regionBadgeLabel: 'Region', appStoreNavLabel: 'App Store & Region' },
  toolbar: {
    openShiftTitle: 'Open POS Shift', registerLabel: 'Register', cashierLabel: 'Cashier', openingBaseLabel: 'Opening Cash',
    openShiftBtn: 'Open Shift', searchPlaceholder: 'Search product, SKU or scan barcode [F2]...',
    scanBtn: 'Scan', cameraBtn: 'Camera', quickProductBtn: 'Quick Item', holdOrdersBtn: 'On Hold',
    closeShiftBtn: 'Z-Report', rateLabel: 'FX Rate', lockRate: 'Lock rate', unlockRate: 'Unlock rate',
    shiftOpenBadge: 'Shift Open', shiftClosedBadge: 'Shift Closed',
  },
  filters: { all: 'All', taxable: 'Taxable', reduced: 'Reduced', exempt: 'Exempt 0%', seedDemoBtn: 'Load Demo Catalog' },
  receipt: {
    title: 'Receipt', itemSingular: 'item', itemPlural: 'items', paidBadge: 'Payment Processed ✓', pendingBadge: 'Payment Pending',
    clearBtn: 'Clear', customerLabel: 'Customer', emptyTitle: 'Receipt ready to scan',
    emptyHint: 'Scan an SKU / GTIN with your HID scanner [F2] or tap any product on the left catalog.',
    couponPlaceholder: 'Coupon %', applyCouponBtn: 'Apply', taxExemptToggle: 'Tax-Exempt',
    taxExemptActive: 'Tax-Exempt Applied (0%)', subtotalExclTax: 'Subtotal', totalTax: 'Tax',
    tipLabel: 'Tip', surchargeLabel: 'Surcharge', grandTotal: 'Total Due',
    step1PayBtn: '1. Tender Payment', step2ReceiptBtn: '2. Print Receipt', lastReceiptBtn: 'Last Receipt', holdBtn: 'Hold',
  },
  tender: {
    stepTitle: 'Step 1 of 2 · Multi-Method Payment Tender',
    stepSubtitle: 'Select each payment method used or tap Remaining to auto-fill exact balance',
    amountDue: 'Amount Due', restanteBtn: 'Remaining', referencePlaceholder: 'Ref / Last 4 digits',
    quickBillsTitle: 'Quick Bills', tipSectionTitle: 'Tip', tipNone: 'No Tip', tipCustom: 'Custom',
    surchargeSummaryTitle: 'Method Surcharge', paidLabel: 'Paid', remainingLabel: 'Remaining', changeLabel: 'Change',
    expressCheckoutBtn: 'Express Checkout', confirmStep1Btn: 'Confirm Payment → Step 2: Receipt & Customer', cancelBtn: 'Cancel',
  },
  confirm: {
    stepTitle: 'Step 2 of 2 · Confirm Receipt & Customer',
    stepSubtitle: 'Verify tax summary, assign a customer or complete as walk-in',
    anonymousBtn: 'Walk-in', searchCustomerPlaceholder: 'Search by Tax ID, phone or name...', searchBtn: 'Search',
    createCustomerBtn: 'New Customer', taxIdLabel: 'Tax ID', firstNameLabel: 'First Name',
    lastNameLabel: 'Last Name', phoneLabel: 'Phone', confirmAndPrintBtn: 'Confirm & Print Receipt',
    processingBtn: 'Processing...', backBtn: 'Back',
  },
  zReport: {
    closingTitle: 'Cash Closing Count', reportTitle: 'Z-Report', cashierLabel: 'Cashier', currencyCol: 'Currency',
    expectedCol: 'Expected', countedCol: 'Counted', diffCol: 'Variance', confirmCloseBtn: 'Confirm Z-Close',
    printZReportBtn: 'Print Z-Report', closeBtn: 'Close',
  },
};

export function getPosStrings(locale: UiLocale): PosStrings {
  return locale === 'en' ? EN_STRINGS : ES_STRINGS;
}
