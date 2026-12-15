import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { enqueueOfflineMutation, flushOfflineQueue } from './offlineQueue';
import { PosAudio } from './posAudio';
import {
  buildCloseShiftRequestBody,
  buildCompletedReceiptSnapshot,
  buildDefaultPosCustomer,
  buildPosCheckoutPayload,
  ensureOpenShiftForCheckout,
  loadPersistedPosState,
  mapCloseShiftResponseToZReport,
  resolveCheckoutCustomerOverride,
  resolveCloseShiftError,
  savePersistedPosState,
  type CheckoutCustomerOverride,
  type CloseShiftPayload,
  type CompletedPosReceiptSnapshot,
  type PosSelectedCustomer,
  type VarianceChallenge,
  type ZReportSummary,
} from './posCheckoutHelpers';
import type { PosPaymentMethodDraft } from './posTaxAndTender';
import { applyLineDiscountMinor } from './usePosScanner';
import { parseMajorToMinor, readApiError, ShacApiError, type Phase2ViewProps } from '../views/phase2-format';
import type { PosCartLine } from '../views/PosReceiptPanel';

export {
  buildCloseShiftRequestBody,
  buildCompletedReceiptSnapshot,
  buildDefaultPosCustomer,
  buildPosCheckoutPayload,
  ensureOpenShiftForCheckout,
  loadPersistedPosState,
  mapCloseShiftResponseToZReport,
  resolveCheckoutCustomerOverride,
  resolveCloseShiftError,
  savePersistedPosState,
  type CheckoutCustomerOverride,
  type CloseShiftPayload,
  type CompletedPosReceiptSnapshot,
  type PosSelectedCustomer,
  type VarianceChallenge,
  type ZReportSummary,
};

interface UsePosShiftParams {
  rpc: Phase2ViewProps['rpc'];
  registerId: string;
  cashierName: string;
  shiftId: string;
  setShiftId: (id: string) => void;
  setCart: (cart: PosCartLine[]) => void;
  setUsdInput: (val: string) => void;
  setVesInput: (val: string) => void;
  setStatusMsg: (msg: string | null) => void;
  cart: PosCartLine[];
  usdInput: string;
  vesInput: string;
  rateMicros?: number;
  orderCurrency?: string;
  secondaryCurrency?: string | null;
  usdMethod?: 'USD_CASH' | 'ZELLE' | 'POS_DEBIT';
  openingUsdMinor?: number;
  openingVesMinor?: number;
  partyId?: string;
  customerSnapshot?: Record<string, unknown>;
  methodDrafts?: readonly PosPaymentMethodDraft[];
  tipMinor?: number;
  tenderSurchargeMinor?: number;
  tenderSurchargeLabel?: string;
  isTaxExempt?: boolean;
  taxExemptCertificateRef?: string;
  taxLineLabel?: string;
  financeEnabled?: boolean;
  onCheckoutSuccess?: () => void;
}

/** Encapsulates POS shift open/close, offline-queued checkout, Z-report state, and last-receipt memory. */
export function usePosShiftAndCheckout({
  rpc, registerId, cashierName, shiftId, setShiftId, setCart, setUsdInput, setVesInput, setStatusMsg,
  cart, usdInput, vesInput, rateMicros = 54_750_000, orderCurrency = 'USD', secondaryCurrency = 'VES',
  usdMethod = 'USD_CASH', openingUsdMinor = 0, openingVesMinor = 0, partyId, customerSnapshot, methodDrafts,
  tipMinor = 0, tenderSurchargeMinor = 0, tenderSurchargeLabel, isTaxExempt = false, taxExemptCertificateRef,
  taxLineLabel, financeEnabled = false, onCheckoutSuccess,
}: UsePosShiftParams) {
  const queryClient = useQueryClient();
  const [lastClosedReport, setLastClosedReport] = useState<ZReportSummary | null>(null);
  const [lastCompletedReceipt, setLastCompletedReceipt] = useState<CompletedPosReceiptSnapshot | null>(null);
  const [varianceChallenge, setVarianceChallenge] = useState<VarianceChallenge | null>(null);
  const [recountAttempts, setRecountAttempts] = useState(0);
  const [closeError, setCloseError] = useState<string | null>(null);

  const finAccountsQuery = useQuery({
    queryKey: ['pos', 'finAccounts', financeEnabled],
    enabled: financeEnabled,
    queryFn: async () => {
      const res = await rpc.api.finance.overview.$get();
      if (!res.ok) return { accounts: [] as Array<{ id: string; code: string; currency: string }> };
      const data = await res.json();
      return { accounts: (data.accounts ?? []) as Array<{ id: string; code: string; currency: string }> };
    },
    staleTime: 60_000,
  });

  const accounts = finAccountsQuery.data?.accounts ?? [];
  const baseCurr = orderCurrency || 'USD';
  const secCurr = secondaryCurrency ?? 'VES';
  const accountIdsByCurrency = Object.fromEntries(accounts.map((a) => [a.currency, a.id]));
  const usdAccountId = accountIdsByCurrency[baseCurr] ?? 'acc_usd_cash';
  const vesAccountId = accountIdsByCurrency[secCurr] ?? 'acc_ves_pm';

  async function postOpenShift() {
    const res = await rpc.api.pos.shifts.open.$post({
      json: {
        clientMutationId: crypto.randomUUID(),
        registerId: registerId.trim() || 'CAJA-01',
        cashierName: cashierName.trim() || 'Cajero',
        initialBalancesMinor: secondaryCurrency ? { [baseCurr]: openingUsdMinor, [secCurr]: openingVesMinor } : { [baseCurr]: openingUsdMinor },
      },
    });
    if (!res.ok) throw await readApiError(res);
    return res.json();
  }

  const openShiftMutation = useMutation({
    retry: false,
    mutationFn: postOpenShift,
    onSuccess: (data) => {
      setLastClosedReport(null);
      setVarianceChallenge(null);
      setRecountAttempts(0);
      setCloseError(null);
      setShiftId(data.shiftId);
      setStatusMsg(`Caja ${data.registerId} abierta`);
    },
    onError: (err) => {
      if (err instanceof ShacApiError && err.code === 'SHIFT_ALREADY_OPEN') {
        const openId = err.details?.openShiftId;
        if (typeof openId === 'string' && openId.length > 0) {
          setShiftId(openId);
          setStatusMsg(`Sesión activa recuperada en ${registerId}`);
          return;
        }
      }
      setStatusMsg(err.message);
    },
  });

  const closeShiftMutation = useMutation({
    retry: false,
    mutationFn: async (input: CloseShiftPayload | Record<string, number>) => {
      setCloseError(null);
      const json = buildCloseShiftRequestBody(shiftId, input, recountAttempts, registerId);
      const res = await rpc.api.pos.shifts.close.$post({ json });
      if (!res.ok) throw await readApiError(res);
      return res.json();
    },
    onSuccess: (data) => {
      setLastClosedReport(mapCloseShiftResponseToZReport(data, registerId));
      setVarianceChallenge(null);
      setRecountAttempts(0);
      setCloseError(null);
      setShiftId('');
      setCart([]);
      setStatusMsg(`Caja ${registerId} cerrada con arqueo`);
    },
    onError: (err) => {
      const resolved = resolveCloseShiftError(err);
      if (resolved.varianceChallenge) {
        setVarianceChallenge(resolved.varianceChallenge);
        setCloseError(null);
      } else {
        setCloseError(resolved.closeError);
      }
      setStatusMsg(resolved.statusMessage);
    },
  });

  const checkoutMutation = useMutation({
    mutationFn: async (override?: CheckoutCustomerOverride) => {
      const resolvedCustomer = resolveCheckoutCustomerOverride({
        ...(partyId ? { basePartyId: partyId } : {}),
        ...(customerSnapshot ? { baseCustomerSnapshot: customerSnapshot } : {}),
        ...(override ? { override } : {}),
      });
      const buildPayload = (resolvedShiftId: string) =>
        buildPosCheckoutPayload({
          shiftId: resolvedShiftId,
          registerId: registerId.trim() || 'CAJA-01',
          orderCurrency: baseCurr, cart, usdMinor: parseMajorToMinor(usdInput), vesMinor: parseMajorToMinor(vesInput),
          rateMicros, usdAccountId, vesAccountId, secondaryCurrencyAccountId: vesAccountId, accountIdsByCurrency, usdMethod,
          tipMinor, tenderSurchargeMinor, isTaxExempt,
          ...(tenderSurchargeLabel ? { tenderSurchargeLabel } : {}),
          ...(taxExemptCertificateRef ? { taxExemptCertificateRef } : {}),
          ...(resolvedCustomer.partyId ? { partyId: resolvedCustomer.partyId } : {}),
          ...(resolvedCustomer.customerSnapshot ? { customerSnapshot: resolvedCustomer.customerSnapshot } : {}),
          ...(methodDrafts ? { methodDrafts } : {}),
        });
      let activeShiftId = shiftId.trim();
      if (!activeShiftId) {
        try {
          activeShiftId = await ensureOpenShiftForCheckout({ shiftId, openShift: postOpenShift, onShiftResolved: setShiftId });
        } catch (openErr) {
          if (!(openErr instanceof TypeError)) throw openErr;
        }
      }
      let payload = buildPayload(activeShiftId);
      try {
        let res = await rpc.api.pos.sales.checkout.$post({ json: payload });
        if (!res.ok && res.status < 500) {
          const apiErr = await readApiError(res);
          if (apiErr.code !== 'SHIFT_NOT_OPEN') throw apiErr;
          const freshShiftId = await ensureOpenShiftForCheckout({ shiftId: '', openShift: postOpenShift, onShiftResolved: setShiftId });
          payload = buildPayload(freshShiftId);
          res = await rpc.api.pos.sales.checkout.$post({ json: payload });
        }
        if (res.status >= 500) {
          await enqueueOfflineMutation({ clientMutationId: payload.clientMutationId, endpoint: '/api/pos/sales/checkout', kind: 'pos.sales.checkout', payload });
          return { queued: true as const };
        }
        if (!res.ok) throw await readApiError(res);
        return { queued: false as const, sale: await res.json() };
      } catch (err) {
        if (err instanceof TypeError) {
          await enqueueOfflineMutation({ clientMutationId: payload.clientMutationId, endpoint: '/api/pos/sales/checkout', kind: 'pos.sales.checkout', payload });
          return { queued: true as const };
        }
        throw err;
      }
    },
    onSuccess: (res, override) => {
      PosAudio.playPaymentSuccess();
      const resolvedCustomer = resolveCheckoutCustomerOverride({
        ...(customerSnapshot ? { baseCustomerSnapshot: customerSnapshot } : {}),
        ...(override ? { override } : {}),
      });
      const subtotal = cart.reduce((acc, l) => acc + applyLineDiscountMinor(l.unitPriceMinor * l.qty, l.discountBps ?? 0), 0);
      const grandTotalMinor = res.queued ? subtotal + tipMinor + tenderSurchargeMinor : res.sale.grandTotalMinor;
      setLastCompletedReceipt(buildCompletedReceiptSnapshot({
        orderNumber: res.queued ? `OFFLINE-${Date.now().toString(36).toUpperCase()}` : res.sale.orderNumber,
        cashierName, customerLabel: String(resolvedCustomer.customerSnapshot?.displayName ?? 'CONTRIBUYENTE ANÓNIMO'),
        cart, grandTotalMinor, tipMinor, tenderSurchargeMinor,
        ...(res.queued ? {} : { taxTotalMinor: res.sale.taxTotalMinor }),
        ...(tenderSurchargeLabel ? { tenderSurchargeLabel } : {}),
        ...(taxLineLabel ? { taxLineLabel } : {}),
      }));
      void queryClient.invalidateQueries({ queryKey: ['pos', 'offlineQueue'] });
      void queryClient.invalidateQueries({ queryKey: ['wms', 'balances'] });
      setCart([]);
      setUsdInput('0.00');
      setVesInput('0.00');
      onCheckoutSuccess?.();
      setStatusMsg(res.queued ? 'Ticket encolado offline (IndexedDB)' : `Venta #${res.sale.orderNumber} cobrada y emitida`);
    },
    onError: (err) => { PosAudio.playErrorTone(); setStatusMsg(err.message); },
  });

  const syncMutation = useMutation({
    mutationFn: () => flushOfflineQueue((item) => rpc.api.pos.sales.checkout.$post({ json: item.payload as Parameters<typeof rpc.api.pos.sales.checkout.$post>[0]['json'] })),
    onSuccess: (res) => { void queryClient.invalidateQueries({ queryKey: ['pos', 'offlineQueue'] }); setStatusMsg(`Cola sincronizada: ${res.settled} liquidados, ${res.retained} pendientes`); },
    onError: (err) => setStatusMsg(err.message),
  });

  const clearVarianceChallenge = () => {
    setVarianceChallenge(null);
    setCloseError(null);
  };

  const triggerRecount = () => {
    setVarianceChallenge(null);
    setCloseError(null);
    setRecountAttempts((n) => n + 1);
  };

  return {
    openShiftMutation, closeShiftMutation, checkoutMutation, syncMutation,
    lastClosedReport, clearLastClosedReport: () => setLastClosedReport(null), lastCompletedReceipt,
    varianceChallenge, recountAttempts, closeError, clearVarianceChallenge, triggerRecount,
  };
}
