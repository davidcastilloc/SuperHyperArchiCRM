import type { UiLocale } from './posLocale';

export interface PosClosingStrings {
  locale: UiLocale;
  settings: {
    sectionTitle: string;
    blindModeLabel: string; blindModeHint: string;
    recountGateLabel: string; recountGateHint: string;
    toleranceLabel: string; toleranceHint: string;
    requireReasonLabel: string;
    requireSupervisorPinLabel: string; requireSupervisorPinHint: string;
    pinLengthLabel: string; pinLengthHint: string;
  };
  screen4a: {
    modalTitle: string; blindBadge: string; standardBadge: string;
    denominationMode: string; lumpSumMode: string;
    billsLabel: string; coinsLabel: string;
    declaredTotalLabel: string; keypadTargetHint: string;
    observationsLabel: string; observationsPlaceholder: string;
    submitBlindBtn: string; submitRevealBtn: string; submittingBtn: string; cancelBtn: string;
  };
  screen4b: {
    title: string; subtitle: string; currenciesLabel: string; recountBtn: string;
    reasonLabel: string; reasonPlaceholder: string; reasonRequiredErr: string;
    supervisorPinLabel: string; invalidPinErr: string; confirmLockBtn: string;
  };
  screen4c: {
    title: string; statusBalanced: string; statusApprovedVariance: string; statusPendingReview: string;
    ticketsLabel: string; durationLabel: string; approvedByLabel: string;
    reconciliationTitle: string;
    colCurrency: string; colOpening: string; colSales: string; colExpenses: string;
    colExpected: string; colCounted: string; colVariance: string;
    methodsTitle: string; denominationsTitle: string; preview80mmTitle: string;
    print80mmBtn: string; usbSerialBtn: string; downloadBinBtn: string; doneCloseBtn: string;
  };
}

const ES_CLOSING: PosClosingStrings = {
  locale: 'es',
  settings: {
    sectionTitle: 'Seguridad de Arqueo Ciego (Cierre Z)',
    blindModeLabel: 'Modo Ciego (Blind Mode)',
    blindModeHint: 'Oculta el saldo esperado hasta confirmar el cierre del turno',
    recountGateLabel: 'Guardia de Reconteo (Recount Gate)',
    recountGateHint: 'Frena el cierre con descuadre (409) y ofrece reconteo antes de bloquear',
    toleranceLabel: 'Tolerancia de Descuadre',
    toleranceHint: 'Margen permitido en moneda base antes de exigir verificación',
    requireReasonLabel: 'Motivo Obligatorio',
    requireSupervisorPinLabel: 'PIN de Supervisor (Require Supervisor PIN)',
    requireSupervisorPinHint: 'Exige PIN de piso o delegación (4–6 dígitos) si el descuadre supera la tolerancia',
    pinLengthLabel: 'Longitud de PIN Operativo',
    pinLengthHint: 'Teclado de acceso por defecto y PIN de piso (4 o 6 dígitos)',
  },
  screen4a: {
    modalTitle: 'Cierre de Turno · Arqueo Ciego',
    blindBadge: 'Modo Ciego · Esperado Oculto', standardBadge: 'Conteo de Caja',
    denominationMode: 'Por Denominación', lumpSumMode: 'Monto Directo',
    billsLabel: 'Billetes', coinsLabel: 'Monedas',
    declaredTotalLabel: 'Total Declarado (Ciego)', keypadTargetHint: 'Toca una denominación para editar con teclado',
    observationsLabel: 'Observaciones de Cierre', observationsPlaceholder: 'Notas del turno, vueltos o gastos menores...',
    submitBlindBtn: 'Cerrar Turno y Revelar Reporte Z', submitRevealBtn: 'Confirmar Cierre',
    submittingBtn: 'Procesando Cierre...', cancelBtn: 'Cancelar',
  },
  screen4b: {
    title: 'Verificación de Descuadre en Caja',
    subtitle: 'Se detectó una diferencia fuera de tolerancia. El turno sigue abierto.',
    currenciesLabel: 'Monedas con diferencia', recountBtn: 'Recontar Caja',
    reasonLabel: 'Motivo del Descuadre', reasonPlaceholder: 'Explica el motivo de la diferencia...',
    reasonRequiredErr: 'Debes ingresar un motivo para confirmar el cierre con descuadre.',
    supervisorPinLabel: 'PIN de Supervisor (4–6 dígitos)',
    invalidPinErr: 'PIN de supervisor inválido o sin permiso en esta sucursal.',
    confirmLockBtn: 'Confirmar y Bloquear Reporte Z',
  },
  screen4c: {
    title: 'Reporte Z · Cierre de Turno',
    statusBalanced: 'Cuadrado ✓', statusApprovedVariance: 'Descuadre Aprobado', statusPendingReview: 'Descuadre · Pendiente Revisión',
    ticketsLabel: 'Tickets', durationLabel: 'Duración', approvedByLabel: 'Autorizado por',
    reconciliationTitle: 'Reconciliación por Moneda',
    colCurrency: 'Moneda', colOpening: 'Fondo', colSales: 'Ventas', colExpenses: 'Gastos',
    colExpected: 'Esperado', colCounted: 'Contado', colVariance: 'Diferencia',
    methodsTitle: 'Desglose por Método de Pago', denominationsTitle: 'Resumen de Denominaciones Contadas',
    preview80mmTitle: 'Vista Previa Térmica 80mm',
    print80mmBtn: 'Imprimir 80mm', usbSerialBtn: 'USB/Serial',
    downloadBinBtn: '.bin', doneCloseBtn: 'Cerrar',
  },
};

const EN_CLOSING: PosClosingStrings = {
  locale: 'en',
  settings: {
    sectionTitle: 'Blind Cash Closing Security (Z-Report)',
    blindModeLabel: 'Blind Mode',
    blindModeHint: 'Hide system expected drawer balance until shift close is locked',
    recountGateLabel: 'Recount Gate on Variance',
    recountGateHint: 'Pause out-of-tolerance closes (409) and offer drawer recount first',
    toleranceLabel: 'Variance Tolerance',
    toleranceHint: 'Allowed base-currency margin before triggering verification',
    requireReasonLabel: 'Require Reason on Variance',
    requireSupervisorPinLabel: 'Require Supervisor PIN',
    requireSupervisorPinHint: 'Require valid 4–6 digit branch supervisor or delegation PIN when variance exceeds tolerance',
    pinLengthLabel: 'Operational PIN Length',
    pinLengthHint: 'Default login keypad and floor PIN length (4 or 6 digits)',
  },
  screen4a: {
    modalTitle: 'Shift Closing · Blind Cash Count',
    blindBadge: 'Blind Mode · Expected Hidden', standardBadge: 'Drawer Count',
    denominationMode: 'By Denomination', lumpSumMode: 'Direct Lump-Sum',
    billsLabel: 'Bills', coinsLabel: 'Coins',
    declaredTotalLabel: 'Declared Total (Blind)', keypadTargetHint: 'Tap a denomination to edit with keypad',
    observationsLabel: 'Closing Observations', observationsPlaceholder: 'Shift notes, change or petty cash...',
    submitBlindBtn: 'Close Shift & Reveal Z-Report', submitRevealBtn: 'Confirm Close',
    submittingBtn: 'Closing Shift...', cancelBtn: 'Cancel',
  },
  screen4b: {
    title: 'Drawer Variance Verification',
    subtitle: 'A variance outside tolerance was detected. Shift remains open.',
    currenciesLabel: 'Affected currencies', recountBtn: 'Recount Drawer',
    reasonLabel: 'Variance Reason', reasonPlaceholder: 'Explain the reason for the variance...',
    reasonRequiredErr: 'A reason is required to confirm closing with variance.',
    supervisorPinLabel: 'Supervisor PIN (4–6 digits)',
    invalidPinErr: 'Invalid supervisor PIN or missing branch permission.',
    confirmLockBtn: 'Confirm & Lock Z-Report',
  },
  screen4c: {
    title: 'Z-Report · Shift Summary',
    statusBalanced: 'Balanced ✓', statusApprovedVariance: 'Approved Variance', statusPendingReview: 'Variance · Pending Review',
    ticketsLabel: 'Tickets', durationLabel: 'Duration', approvedByLabel: 'Approved by',
    reconciliationTitle: 'Currency Reconciliation',
    colCurrency: 'Currency', colOpening: 'Opening', colSales: 'Sales', colExpenses: 'Expenses',
    colExpected: 'Expected', colCounted: 'Counted', colVariance: 'Variance',
    methodsTitle: 'Payment Methods Breakdown', denominationsTitle: 'Counted Denominations Summary',
    preview80mmTitle: '80mm Thermal Preview',
    print80mmBtn: 'Print 80mm', usbSerialBtn: 'USB/Serial',
    downloadBinBtn: '.bin', doneCloseBtn: 'Close',
  },
};

export function getPosClosingStrings(locale: UiLocale): PosClosingStrings {
  return locale === 'en' ? EN_CLOSING : ES_CLOSING;
}
