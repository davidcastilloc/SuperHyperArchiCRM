import type { QueryClient } from '@tanstack/react-query';
import type { PosPaymentMethodDraft } from './posTaxAndTender';
import type { PosCartLine } from '../views/PosReceiptPanel';

export const PARTIES_PICKER_QUERY_KEY = ['customers', 'parties'] as const;
export const POS_CUSTOMER_PICKER_STALE_TIME = 0;

export function invalidatePartyQueries(queryClient: QueryClient): void {
  void queryClient.invalidateQueries({ queryKey: PARTIES_PICKER_QUERY_KEY });
  void queryClient.invalidateQueries({ queryKey: ['parties'] });
}

export function withHospitalityRoomCharge(
  methods: PosPaymentMethodDraft[],
  includeRoomCharge: boolean,
  label: string,
  baseCurrency: string,
): PosPaymentMethodDraft[] {
  return !includeRoomCharge || methods.some((m) => m.key === 'ROOM_CHARGE')
    ? methods
    : [...methods, { key: 'ROOM_CHARGE', label, currency: baseCurrency, enabled: false, amountInput: '0.00', reference: '' }];
}

export interface ZeroStockFlaggedLine {
  productId: string;
  sku: string;
  name: string;
  requestedQty: number;
  availableQty: number;
}

export function findZeroStockLines(
  cart: readonly PosCartLine[],
  stockByProduct: ReadonlyMap<string, number>,
  wmsActive: boolean,
): ZeroStockFlaggedLine[] {
  if (!wmsActive) return [];
  const flagged: ZeroStockFlaggedLine[] = [];
  for (const line of cart) {
    const availableQty = stockByProduct.get(line.productId) ?? 0;
    if (availableQty < line.qty) {
      flagged.push({ productId: line.productId, sku: line.sku, name: line.name, requestedQty: line.qty, availableQty });
    }
  }
  return flagged;
}

export function buildCartStockSignature(cart: readonly PosCartLine[]): string {
  return cart.map((l) => `${l.productId}:${l.qty}`).join('|');
}

export function buildStockByProductMap(lots?: ReadonlyArray<{ productId: string; availableQty: number }>): Map<string, number> {
  const map = new Map<string, number>();
  for (const row of lots ?? []) map.set(row.productId, (map.get(row.productId) ?? 0) + row.availableQty);
  return map;
}
