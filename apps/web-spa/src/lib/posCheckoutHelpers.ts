import type { CommerceLocalizationConfig } from '@shac/kernel';
import type { PosPaymentMethodDraft } from './posTaxAndTender';
import { applyLineDiscountMinor } from './usePosScanner';
import { parseMajorToMinor } from '../views/phase2-format';
import type { PosCartLine } from '../views/PosReceiptPanel';

export interface PosSelectedCustomer {
  partyId?: string;
  taxIdType: string;
  taxIdNumber: string;
  displayName: string;
  phone?: string;
}

export interface CheckoutCustomerOverride {
  partyId?: string | null;
  customerSnapshot?: Record<string, unknown>;
}

export function buildDefaultPosCustomer(localization: CommerceLocalizationConfig): PosSelectedCustomer {
  const defaultPrefix = localization.taxIdPrefixes[0] ?? 'V';
  const prefixMatch = /^(VAT|PASSPORT|EIN|SSN|NIT|RFC|RIF|[VEJGP])[-.\s]+(.+)$/i.exec(localization.anonymousTaxId.trim());
  return {
    taxIdType: prefixMatch?.[1]?.toUpperCase() ?? defaultPrefix,
    taxIdNumber: (prefixMatch?.[2] ?? localization.anonymousTaxId).trim(),
    displayName: localization.anonymousCustomerLabel.toUpperCase(),
  };
}

export function resolveCheckoutCustomerOverride(params: {
  basePartyId?: string;
  baseCustomerSnapshot?: Record<string, unknown>;
  override?: CheckoutCustomerOverride;
}): { partyId?: string; customerSnapshot?: Record<string, unknown> } {
  const partyId = params.override?.partyId === null ? undefined : (params.override?.partyId ?? params.basePartyId);
  const customerSnapshot = params.override?.customerSnapshot ?? params.baseCustomerSnapshot;
  return {
    ...(partyId ? { partyId } : {}),
    ...(customerSnapshot ? { customerSnapshot } : {}),
  };
}

export interface PersistedPosState {
  shiftId: string;
  registerId: string;
  cart: PosCartLine[];
}

export interface ZReportSummary {
  expectedBalancesMinor: Record<string, number>;
  actualCountedBalancesMinor?: Record<string, number>;
  discrepancyBalancesMinor: Record<string, number>;
  plainTextReport: string;
}

export interface CompletedPosReceiptSnapshot {
  orderNumber: string;
  cashierName: string;
  customerLabel: string;
  lines: Array<{ title: string; qty: number; lineTotalMinor: number }>;
  grandTotalMinor: number;
}

export interface PosCheckoutPayloadInput {
  shiftId: string;
  orderCurrency: string;
  cart: PosCartLine[];
  usdMinor: number;
  vesMinor: number;
  rateMicros: number;
  usdAccountId: string;
  vesAccountId: string;
  secondaryCurrencyAccountId?: string;
  accountIdsByCurrency?: Record<string, string>;
  usdMethod: 'USD_CASH' | 'ZELLE' | 'POS_DEBIT';
  couponCode?: string;
  clientMutationId?: string;
  partyId?: string;
  customerSnapshot?: Record<string, unknown>;
  methodDrafts?: readonly PosPaymentMethodDraft[];
  tipMinor?: number;
  tenderSurchargeMinor?: number;
  tenderSurchargeLabel?: string;
  isTaxExempt?: boolean;
  taxExemptCertificateRef?: string;
}

const memoryPosState = new Map<string, string>();

export function savePersistedPosState(scopeKey: string, state: PersistedPosState): void {
  const raw = JSON.stringify(state);
  memoryPosState.set(scopeKey, raw);
  try {
    if (typeof window !== 'undefined' && window.localStorage) window.localStorage.setItem(`shac_pos_state:${scopeKey}`, raw);
  } catch { /* ignore storage quota errors */ }
}

export function loadPersistedPosState(scopeKey: string): PersistedPosState | null {
  try {
    const raw = typeof window !== 'undefined' && window.localStorage
      ? window.localStorage.getItem(`shac_pos_state:${scopeKey}`) ?? memoryPosState.get(scopeKey)
      : memoryPosState.get(scopeKey);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PersistedPosState>;
    if (typeof parsed.shiftId !== 'string' || typeof parsed.registerId !== 'string' || !Array.isArray(parsed.cart)) return null;
    return { shiftId: parsed.shiftId, registerId: parsed.registerId, cart: parsed.cart };
  } catch {
    return null;
  }
}

export function buildPosCheckoutPayload(input: PosCheckoutPayloadInput) {
  const clientMutationId = input.clientMutationId ?? crypto.randomUUID();
  const payments: Array<{
    financialAccountId: string;
    currency: string;
    methodCode: string;
    amountMinor: number;
    exchangeRateMicros: number;
    referenceNumber?: string;
  }> = [];

  const secAccId = input.secondaryCurrencyAccountId ?? input.vesAccountId;
  if (input.methodDrafts && input.methodDrafts.length > 0) {
    for (const draft of input.methodDrafts) {
      if (!draft.enabled) continue;
      const amountMinor = parseMajorToMinor(draft.amountInput);
      if (amountMinor <= 0) continue;
      const isBase = draft.currency === input.orderCurrency;
      payments.push({
        financialAccountId: draft.accountId ?? input.accountIdsByCurrency?.[draft.currency] ?? (isBase ? input.usdAccountId : secAccId),
        currency: draft.currency,
        methodCode: draft.key,
        amountMinor,
        exchangeRateMicros: isBase ? 1_000_000 : input.rateMicros,
        ...(draft.reference?.trim() ? { referenceNumber: draft.reference.trim() } : {}),
      });
    }
  }

  if (payments.length === 0) {
    if (input.usdMinor > 0) {
      payments.push({ financialAccountId: input.usdAccountId, currency: input.orderCurrency, methodCode: input.usdMethod, amountMinor: input.usdMinor, exchangeRateMicros: 1_000_000 });
    }
    if (input.vesMinor > 0) {
      payments.push({ financialAccountId: secAccId, currency: 'VES', methodCode: 'PAGO_MOVIL', amountMinor: input.vesMinor, exchangeRateMicros: input.rateMicros });
    }
  }

  return {
    clientMutationId,
    shiftId: input.shiftId.trim(),
    orderCurrency: input.orderCurrency,
    exchangeRateMicros: input.rateMicros,
    ...(input.partyId ? { partyId: input.partyId } : {}),
    ...(input.customerSnapshot ? { customerSnapshot: input.customerSnapshot } : {}),
    items: input.cart.map((line) => ({
      productId: line.productId,
      qty: line.qty,
      manualDiscountBps: line.discountBps ?? 0,
      ...(line.taxRateBps !== undefined ? { taxRateBps: line.taxRateBps } : {}),
      ...(line.trackInventory !== undefined ? { trackInventory: line.trackInventory } : {}),
    })),
    payments,
    ...(input.tipMinor !== undefined && input.tipMinor > 0 ? { tipMinor: input.tipMinor } : {}),
    ...(input.tenderSurchargeMinor !== undefined && input.tenderSurchargeMinor > 0 ? { tenderSurchargeMinor: input.tenderSurchargeMinor } : {}),
    ...(input.tenderSurchargeLabel && (input.tenderSurchargeMinor ?? 0) > 0 ? { tenderSurchargeLabel: input.tenderSurchargeLabel } : {}),
    ...(input.isTaxExempt !== undefined ? { isTaxExempt: input.isTaxExempt } : {}),
    ...(input.isTaxExempt && input.taxExemptCertificateRef?.trim() ? { taxExemptCertificateRef: input.taxExemptCertificateRef.trim() } : {}),
    ...(input.couponCode ? { couponCode: input.couponCode } : {}),
  };
}

export function buildCompletedReceiptSnapshot(params: {
  orderNumber: string;
  cashierName: string;
  customerLabel: string;
  cart: readonly PosCartLine[];
  grandTotalMinor: number;
  taxTotalMinor?: number;
  tipMinor?: number;
  tenderSurchargeMinor?: number;
  tenderSurchargeLabel?: string;
  taxLineLabel?: string;
}): CompletedPosReceiptSnapshot {
  const lines = params.cart.map((l) => ({
    title: l.name,
    qty: l.qty,
    lineTotalMinor: applyLineDiscountMinor(l.unitPriceMinor * l.qty, l.discountBps ?? 0),
  }));
  const subtotal = lines.reduce((acc, l) => acc + l.lineTotalMinor, 0);
  const tip = Math.max(0, Math.trunc(params.tipMinor ?? 0));
  const surcharge = Math.max(0, Math.trunc(params.tenderSurchargeMinor ?? 0));
  const inferredTax = params.taxTotalMinor ?? Math.max(0, params.grandTotalMinor - subtotal - tip - surcharge);
  if (inferredTax > 0) lines.push({ title: params.taxLineLabel ?? 'IVA Fiscal SENIAT', qty: 1, lineTotalMinor: inferredTax });
  if (tip > 0) lines.push({ title: 'Propina / Tip', qty: 1, lineTotalMinor: tip });
  if (surcharge > 0) lines.push({ title: params.tenderSurchargeLabel?.trim() || 'IGTF / Surcharge', qty: 1, lineTotalMinor: surcharge });
  return { orderNumber: params.orderNumber, cashierName: params.cashierName, customerLabel: params.customerLabel, lines, grandTotalMinor: params.grandTotalMinor };
}
