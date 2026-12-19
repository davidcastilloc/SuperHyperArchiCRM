import { useMutation, useQuery } from '@tanstack/react-query';
import { Camera, FileSpreadsheet, PackagePlus, ScanBarcode, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { ThermalReceiptModal } from '@shac/ui';
import { useAuthSession } from '../lib/authSession';
import { useEffectiveCommerce, useLocale, useMarketProfile } from '../lib/marketProfile';
import { listOfflineQueue } from '../lib/offlineQueue';
import { PosAudio } from '../lib/posAudio';
import { getPosStrings } from '../lib/posLocale';
import { buildCartStockSignature, buildStockByProductMap, findZeroStockLines, withHospitalityRoomCharge } from '../lib/posStockGuard';
import { computeDynamicTaxBreakdownMinor, computePreTaxTipMinor, computeTenderSurchargeMinor, createPaymentMethodDraftsFromConfig, DEMO_POS_SKUS, type PosPaymentMethodDraft } from '../lib/posTaxAndTender';
import { findProductByScanCode, useDebouncedValue, useGlobalBarcodeHid } from '../lib/usePosScanner';
import { buildDefaultPosCustomer, loadPersistedPosState, savePersistedPosState, usePosShiftAndCheckout } from '../lib/usePosShiftAndCheckout';
import { defaultRateInputForCurrency, formatMinorToInput, parseMajorToMinor, parseRateToMicros, readApiError, usdToVesMinor, type Phase2ViewProps } from './phase2-format';
import { PosCameraScannerModal } from './PosCameraScannerModal';
import { PosCashClosingModal } from './PosCashClosingModal';
import { PosConfirmReceiptModal, type PosSelectedCustomer } from './PosConfirmReceiptModal';
import { PosCustomerPickerModal } from './PosCustomerPickerModal';
import { parkOrderToList, PosHoldOrdersModal, PosHoldPromptModal, recallOrderFromList, type HeldPosOrder } from './PosHoldOrdersModal';
import { PosLineQtyModal, PosQuickProductModal } from './PosLineQtyAndQuickProductModals';
import { PosPendingDocsModal } from './PosPendingDocsModal';
import { PosReceiptPanel, type PosCartLine } from './PosReceiptPanel';
import { PosProModals } from './PosProModals';
import { PosTenderModal } from './PosTenderModal';
import { PosZeroStockConfirmModal } from './PosZeroStockConfirmModal';
import { buildPosTaxChips, PosCatalogGrid, PosToolbar } from './PosTipAndHeaderStrip';

/** Adaptive single-/dual-currency 62/38 tactile POS (Stitch 3E) with WO/Quote loader & room folio charge. */
export function PosView({ vocabulary, rpc }: Phase2ViewProps) {
  const profile = useMarketProfile();
  const effective = useEffectiveCommerce();
  const [locale] = useLocale();
  const strings = getPosStrings(locale);
  const session = useAuthSession();
  const scopeKey = `${profile.tenantId}:${session?.actor.orgId ?? 'org_1'}`;
  const initialPersisted = useMemo(() => loadPersistedPosState(scopeKey), [scopeKey]);
  const isSeniat = effective.commerce.localization.fiscalAdapter === 've_seniat_hka';

  const [shiftId, setShiftId] = useState(() => initialPersisted?.shiftId ?? '');
  const [registerId, setRegisterId] = useState(() => initialPersisted?.registerId ?? (effective.regionPack === 'us' ? 'REG-01' : 'CAJA-01'));
  const [cashierName, setCashierName] = useState(() => session?.actor.fullName ?? (locale === 'en' ? 'Lead Cashier' : 'Cajero Principal'));
  const [openingUsdInput, setOpeningUsdInput] = useState('50.00');
  const [openingVesInput, setOpeningVesInput] = useState('1500.00');
  const [search, setSearch] = useState('');
  const debouncedSearch = useDebouncedValue(search, 250);
  const [taxFilterRateBps, setTaxFilterRateBps] = useState<number | 'all'>('all');
  const [isTaxExempt, setIsTaxExempt] = useState(false);
  const [taxExemptCertRef, setTaxExemptCertRef] = useState('');
  const [tipBps, setTipBps] = useState(0);
  const [customTipInput, setCustomTipInput] = useState('');
  const [rateInput, setRateInput] = useState(() => defaultRateInputForCurrency(effective.secondaryCurrency ?? effective.currency.baseCurrency));
  const [rateUnlocked, setRateUnlocked] = useState(false);
  const [cart, setCart] = useState<PosCartLine[]>(() => initialPersisted?.cart ?? []);
  const [usdInput, setUsdInput] = useState('0.00');
  const [vesInput, setVesInput] = useState('0.00');
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [scannerOpen, setScannerOpen] = useState(false);
  const [heldOpen, setHeldOpen] = useState(false);
  const [holdLabelDraft, setHoldLabelDraft] = useState('');
  const [holdPromptOpen, setHoldPromptOpen] = useState(false);
  const [customerPickerOpen, setCustomerPickerOpen] = useState(false);
  const [pendingDocsOpen, setPendingDocsOpen] = useState(false);
  const [zeroStockModalOpen, setZeroStockModalOpen] = useState(false);
  const [overdraftApprovedKey, setOverdraftApprovedKey] = useState('');
  const [tenderOpen, setTenderOpen] = useState(false);
  const [confirmReceiptOpen, setConfirmReceiptOpen] = useState(false);
  const [lastReceiptOpen, setLastReceiptOpen] = useState(false);
  const [paymentProcessed, setPaymentProcessed] = useState(false);
  const includeRoomCharge = profile.editionPreset === 'hospitality-pms' || profile.activeModules.includes('spaces');
  const roomChargeLabel = locale === 'en' ? 'Room / Folio Charge' : 'Cargo a Habitación / Folio';
  const [paymentMethods, setPaymentMethods] = useState<PosPaymentMethodDraft[]>(() =>
    withHospitalityRoomCharge(createPaymentMethodDraftsFromConfig(effective.commerce.paymentMethods), includeRoomCharge, roomChargeLabel, effective.currency.baseCurrency));
  const [selectedCustomer, setSelectedCustomer] = useState<PosSelectedCustomer>(() => buildDefaultPosCustomer(effective.commerce.localization));
  const [editingQtyLine, setEditingQtyLine] = useState<PosCartLine | null>(null);
  const [quickProductCode, setQuickProductCode] = useState<string | null>(null);
  const [closingOpen, setClosingOpen] = useState(false);
  const [pinOpen, setPinOpen] = useState(false);
  const [returnOpen, setReturnOpen] = useState(false);
  const [heldOrders, setHeldOrders] = useState<HeldPosOrder[]>([]);
  const [couponCode, setCouponCode] = useState('');
  const [couponDiscountBps, setCouponDiscountBps] = useState(0);
  const [usdMethod, setUsdMethod] = useState<'USD_CASH' | 'ZELLE' | 'POS_DEBIT'>('USD_CASH');
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const focusScannerInput = useCallback(() => { setTimeout(() => searchInputRef.current?.focus(), 0); }, []);
  const activeBranchId = profile.orgId ?? profile.activeOrgId ?? session?.actor.orgId ?? 'org_1';
  useEffect(() => { savePersistedPosState(scopeKey, { shiftId, registerId, cart }); }, [scopeKey, shiftId, registerId, cart]);
  useEffect(() => {
    setPaymentMethods(withHospitalityRoomCharge(createPaymentMethodDraftsFromConfig(effective.commerce.paymentMethods), includeRoomCharge, roomChargeLabel, effective.currency.baseCurrency));
    setPaymentProcessed(false); setTipBps(0); setCustomTipInput(''); setTaxFilterRateBps('all');
    setIsTaxExempt(false); setTaxExemptCertRef(''); setSelectedCustomer(buildDefaultPosCustomer(effective.commerce.localization));
  }, [effective.regionPack, activeBranchId, effective.commerce.paymentMethods, effective.commerce.localization, includeRoomCharge, roomChargeLabel, effective.currency.baseCurrency]);

  const latestRateQuery = useQuery({
    queryKey: ['catalog', 'rate-latest', 'pos', effective.currency.baseCurrency, effective.secondaryCurrency ?? ''],
    enabled: Boolean(effective.isDualCurrency && effective.secondaryCurrency),
    queryFn: async () => {
      const res = await rpc.api.catalog.rates.latest.$get({ query: { from: effective.currency.baseCurrency, to: effective.secondaryCurrency ?? 'EUR' } });
      return res.ok ? res.json() : { rate: null };
    },
  });

  useEffect(() => {
    const micros = latestRateQuery.data?.rate?.rateMicros;
    if (micros && micros > 0 && !rateUnlocked) setRateInput((micros / 1_000_000).toFixed(4).replace(/\.?0+$/, ''));
  }, [latestRateQuery.data?.rate?.rateMicros, rateUnlocked]);

  const productsQuery = useQuery({
    queryKey: ['catalog', 'products', 'pos'],
    queryFn: async () => {
      const res = await rpc.api.catalog.products.$get({ query: { limit: '48', offset: '0' } });
      if (!res.ok) throw await readApiError(res);
      return res.json();
    },
  });

  const seedCatalogMutation = useMutation({
    mutationFn: async () => {
      for (const item of DEMO_POS_SKUS) {
        const res = await rpc.api.catalog.products.$post({ json: { clientMutationId: crypto.randomUUID(), itemKind: 'physical', ...item, primaryCurrency: effective.currency.baseCurrency } });
        if (!res.ok) throw await readApiError(res);
      }
    },
    onSuccess: () => { setStatusMsg(locale === 'en' ? 'Demo POS catalog loaded.' : 'Catálogo demo POS cargado.'); void productsQuery.refetch(); },
    onError: (err: Error) => setStatusMsg(err.message),
  });

  const balancesQuery = useQuery({
    queryKey: ['wms', 'balances', 'pos'],
    enabled: profile.activeModules.includes('wms'),
    queryFn: async () => {
      const res = await rpc.api.branch.inventory.balances.$get({ query: {} });
      return res.ok ? res.json() : { lots: [] as Array<{ productId: string; availableQty: number }> };
    },
  });

  const stockByProduct = useMemo(() => buildStockByProductMap(balancesQuery.data?.lots), [balancesQuery.data]);

  const queueQuery = useQuery({ queryKey: ['pos', 'offlineQueue'], queryFn: () => listOfflineQueue(), refetchInterval: 3000 });
  const rateMicros = effective.isDualCurrency ? parseRateToMicros(rateInput) : 1_000_000;
  const taxBreakdown = useMemo(() => computeDynamicTaxBreakdownMinor(cart, effective.commerce.taxRates, couponDiscountBps, isTaxExempt), [cart, effective.commerce.taxRates, couponDiscountBps, isTaxExempt]);
  const tipMinor = effective.commerce.tipping.enabled ? computePreTaxTipMinor(taxBreakdown.subtotalExclTaxMinor, tipBps, customTipInput.trim() ? parseMajorToMinor(customTipInput) : undefined) : 0;
  const surchargeResult = useMemo(() => computeTenderSurchargeMinor(paymentMethods, rateMicros, effective.currency.baseCurrency), [paymentMethods, rateMicros, effective.currency.baseCurrency]);
  const surchargeLabel = surchargeResult.byMethod.map((b) => b.label).join(' + ') || (isSeniat ? 'IGTF 3%' : 'Surcharge');
  const cartTotalMinor = taxBreakdown.grandTotalMinor;
  const cartTotalVesMinor = effective.isDualCurrency ? usdToVesMinor(cartTotalMinor + tipMinor + surchargeResult.totalSurchargeBaseMinor, rateMicros) : 0;
  const checkoutCart = useMemo(() => cart.map((l) => ({ ...l, trackInventory: (stockByProduct.get(l.productId) ?? 0) >= l.qty })), [cart, stockByProduct]);

  const addToCart = useCallback((p: { id: string; sku: string; name: string; basePriceMinor: number; taxRateBps?: number }) => {
    PosAudio.playScanBeep();
    setPaymentProcessed(false);
    setCart((prev) => {
      const hit = prev.find((l) => l.productId === p.id);
      return hit ? prev.map((l) => (l.productId === p.id ? { ...l, qty: l.qty + 1 } : l)) : [...prev, { productId: p.id, sku: p.sku, name: p.name, unitPriceMinor: p.basePriceMinor, qty: 1, taxRateBps: p.taxRateBps ?? 0 }];
    });
    focusScannerInput();
  }, [focusScannerInput]);

  const handleScanCode = useCallback((code: string) => {
    const clean = code.trim();
    if (!clean) return;
    const matched = findProductByScanCode(productsQuery.data?.items ?? [], clean);
    if (matched) { addToCart(matched); setSearch(''); setStatusMsg(`${matched.sku} · ${matched.name}`); }
    else { PosAudio.playErrorTone(); setQuickProductCode(clean); setStatusMsg(locale === 'en' ? `Barcode not found: ${clean}` : `Código no encontrado: ${clean}`); }
  }, [productsQuery.data?.items, addToCart, locale]);

  const wmsActive = profile.activeModules.includes('wms');
  const zeroStockLines = useMemo(() => findZeroStockLines(cart, stockByProduct, wmsActive), [cart, stockByProduct, wmsActive]);
  const cartKey = useMemo(() => buildCartStockSignature(cart), [cart]);
  const openTenderWithStockGuard = useCallback(() => {
    if (zeroStockLines.length > 0 && overdraftApprovedKey !== cartKey) { setZeroStockModalOpen(true); return; }
    setTenderOpen(true);
  }, [zeroStockLines.length, overdraftApprovedKey, cartKey]);
  useGlobalBarcodeHid(handleScanCode, !scannerOpen && !tenderOpen && !confirmReceiptOpen && !closingOpen && !pinOpen && !returnOpen && !quickProductCode && !customerPickerOpen && !pendingDocsOpen && !zeroStockModalOpen);

  const { openShiftMutation, closeShiftMutation, checkoutMutation, syncMutation, lastClosedReport, clearLastClosedReport, lastCompletedReceipt, varianceChallenge, recountAttempts, closeError, clearVarianceChallenge, triggerRecount } = usePosShiftAndCheckout({
      rpc, registerId, cashierName, shiftId, setShiftId, setCart, setUsdInput, setVesInput, setStatusMsg,
      cart: checkoutCart, usdInput, vesInput, rateMicros, orderCurrency: effective.currency.baseCurrency, secondaryCurrency: effective.secondaryCurrency, usdMethod,
      openingUsdMinor: parseMajorToMinor(openingUsdInput),
      openingVesMinor: effective.isDualCurrency ? parseMajorToMinor(openingVesInput) : 0,
      ...(selectedCustomer.partyId ? { partyId: selectedCustomer.partyId } : {}),
      customerSnapshot: {
        taxId: selectedCustomer.partyId ? `${selectedCustomer.taxIdType}-${selectedCustomer.taxIdNumber}` : effective.commerce.localization.anonymousTaxId,
        displayName: selectedCustomer.partyId ? selectedCustomer.displayName : effective.commerce.localization.anonymousCustomerLabel,
        ...(isTaxExempt && taxExemptCertRef ? { taxExemptCertRef } : {}),
      },
      methodDrafts: paymentMethods, tipMinor, tenderSurchargeMinor: surchargeResult.totalSurchargeBaseMinor,
      tenderSurchargeLabel: surchargeLabel, isTaxExempt, taxExemptCertificateRef: taxExemptCertRef,
      taxLineLabel: isSeniat ? 'IVA Fiscal SENIAT' : 'Sales Tax', financeEnabled: profile.activeModules.includes('finance'),
      onCheckoutSuccess: () => {
        setPaymentProcessed(false); setIsTaxExempt(false); setTaxExemptCertRef(''); setTipBps(0); setCustomTipInput('');
        setCouponCode(''); setCouponDiscountBps(0);
        setPaymentMethods(createPaymentMethodDraftsFromConfig(effective.commerce.paymentMethods));
        setSelectedCustomer(buildDefaultPosCustomer(effective.commerce.localization)); setConfirmReceiptOpen(false); setTenderOpen(false); focusScannerInput();
      },
    });

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'F2') { e.preventDefault(); searchInputRef.current?.focus(); }
      else if (e.key === 'F8' && cart.length > 0) { e.preventDefault(); setHoldPromptOpen(true); }
      else if (e.key === 'F9' && cart.length > 0) {
        e.preventDefault();
        const lastId = cart[cart.length - 1]!.productId;
        setPaymentProcessed(false);
        setCart((prev) => prev.map((l) => (l.productId === lastId ? { ...l, discountBps: l.discountBps ? 0 : 1000 } : l)));
      } else if (e.key === 'F10' && cart.length > 0) { e.preventDefault(); openTenderWithStockGuard(); }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [cart, openTenderWithStockGuard]);

  function updateQty(productId: string, delta: number) {
    setPaymentProcessed(false);
    setCart((prev) => prev.map((l) => (l.productId === productId ? { ...l, qty: l.qty + delta } : l)).filter((l) => l.qty > 0));
  }

  function fillRestanteVes() {
    setVesInput(formatMinorToInput(usdToVesMinor(Math.max(0, cartTotalMinor - parseMajorToMinor(usdInput)), rateMicros)));
  }

  function handleCheckout(e: FormEvent) {
    e.preventDefault();
    if (!paymentProcessed) openTenderWithStockGuard();
    else setConfirmReceiptOpen(true);
  }

  const allItems = productsQuery.data?.items ?? [];
  const taxFilterChips = useMemo(() => buildPosTaxChips(effective.commerce.taxRates, allItems, isSeniat, locale), [effective.commerce.taxRates, allItems, isSeniat, locale]);
  const filteredProducts = allItems.filter((p) => {
    const q = debouncedSearch.trim().toLowerCase();
    if (q && !p.name.toLowerCase().includes(q) && !p.sku.toLowerCase().includes(q)) return false;
    return taxFilterRateBps === 'all' ? true : (p.taxRateBps ?? 0) === taxFilterRateBps;
  });
  const activeEnabledMethods = paymentMethods.filter((m) => m.enabled && parseMajorToMinor(m.amountInput) > 0);
  const queueItems = queueQuery.data ?? [];
  const anonLabel = effective.commerce.localization.anonymousCustomerLabel;
  const localizedAnon = locale === 'es' && anonLabel === 'Walk-in Customer' ? 'Cliente Mostrador' : anonLabel;
  const customerLabel = selectedCustomer.partyId ? `${selectedCustomer.taxIdType}-${selectedCustomer.taxIdNumber} · ${selectedCustomer.displayName}` : localizedAnon;
  const activeCurrencies = effective.isDualCurrency && effective.secondaryCurrency ? [effective.currency.baseCurrency, effective.secondaryCurrency] : [effective.currency.baseCurrency];

  return (
    <div className="flex h-[calc(100vh-3.75rem)] flex-col gap-2 overflow-hidden">
      <PosToolbar
        orderLabel={vocabulary.orderSingular} shiftId={shiftId} registerId={registerId} onChangeRegisterId={setRegisterId}
        openingUsdInput={openingUsdInput} onChangeOpeningUsd={setOpeningUsdInput} openingVesInput={openingVesInput} onChangeOpeningVes={setOpeningVesInput}
        onOpenShift={() => openShiftMutation.mutate()} openShiftPending={openShiftMutation.isPending} onOpenClosing={() => { clearVarianceChallenge(); setClosingOpen(true); }} closeShiftPending={closeShiftMutation.isPending}
        baseCurrency={effective.currency.baseCurrency} secondaryCurrency={effective.secondaryCurrency} isDualCurrency={effective.isDualCurrency} rateSource={effective.currency.rateSource}
        rateInput={rateInput} onChangeRateInput={setRateInput} rateUnlocked={rateUnlocked} onToggleRateLock={() => setRateUnlocked((v) => !v)}
        heldCount={heldOrders.length} onOpenHeld={() => setHeldOpen(true)} onOpenPin={() => setPinOpen(true)} onOpenReturn={() => setReturnOpen(true)}
        queueCount={queueItems.length} onSyncQueue={() => syncMutation.mutate()} syncPending={syncMutation.isPending}
      />
      {statusMsg ? (
        <div role="status" className="flex shrink-0 items-center justify-between rounded-lg border border-primary/40 bg-primary/10 px-3 py-1 text-xs font-semibold text-foreground">
          <span>{statusMsg}</span><button type="button" onClick={() => setStatusMsg(null)} className="font-mono text-xs underline">OK</button>
        </div>
      ) : null}
      <div className="grid min-h-0 flex-1 grid-cols-1 gap-2.5 lg:grid-cols-[62fr_38fr]">
        <div className="flex min-h-0 flex-col gap-2 rounded-xl border border-border bg-card p-3 shadow-xs">
          <div className="flex shrink-0 items-center gap-2">
            <div className="relative min-w-0 flex-1">
              <ScanBarcode className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-primary" />
              <input id="pos-sku-input" aria-label={strings.toolbar.searchPlaceholder} ref={searchInputRef} type="text" value={search} onChange={(e) => setSearch(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && search.trim()) { e.preventDefault(); handleScanCode(search); } }} placeholder={strings.toolbar.searchPlaceholder} className="h-11 w-full rounded-lg border-2 border-primary/40 bg-background pl-8 pr-7 text-xs font-medium focus:border-primary focus:outline-none sm:text-sm" />
              {search ? <button type="button" aria-label={strings.receipt.clearBtn} onClick={() => { setSearch(''); focusScannerInput(); }} className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-1 text-muted-foreground hover:bg-muted"><X className="size-3.5" /></button> : null}
            </div>
            <button type="button" onClick={() => setQuickProductCode(search.trim() || '')} title={strings.toolbar.quickProductBtn} className="inline-flex h-11 shrink-0 items-center gap-1.5 rounded-lg border border-border bg-background px-2.5 text-xs font-semibold hover:bg-muted"><PackagePlus className="size-4 text-primary" /><span>+ SKU</span></button>
            <button type="button" onClick={() => setPendingDocsOpen(true)} className="inline-flex h-11 shrink-0 items-center gap-1.5 rounded-lg border border-border bg-background px-2.5 text-xs font-semibold hover:bg-muted"><FileSpreadsheet className="size-4 text-primary" /><span>WO / Cotiz.</span></button>
            <button type="button" onClick={() => setScannerOpen(true)} className="inline-flex h-11 shrink-0 items-center gap-1.5 rounded-lg border border-border bg-background px-2.5 text-xs font-semibold hover:bg-muted"><Camera className="size-4 text-primary" /><span>{strings.toolbar.cameraBtn}</span></button>
          </div>
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-1.5 border-b border-border pb-2">
            <div className="flex flex-wrap items-center gap-1">
              <button type="button" onClick={() => setTaxFilterRateBps('all')} className={`inline-flex h-7 items-center rounded-md px-2.5 text-xs font-semibold transition-colors ${taxFilterRateBps === 'all' ? 'bg-primary text-primary-foreground shadow-2xs' : 'border border-border bg-muted/40 text-muted-foreground hover:text-foreground'}`}>{strings.filters.all} ({allItems.length})</button>
              {taxFilterChips.map((rate) => (<button key={rate.code} type="button" onClick={() => setTaxFilterRateBps(rate.rateBps)} className={`inline-flex h-7 items-center rounded-md px-2.5 text-xs font-semibold transition-colors ${taxFilterRateBps === rate.rateBps ? 'bg-primary text-primary-foreground shadow-2xs' : 'border border-border bg-muted/40 text-muted-foreground hover:text-foreground'}`}>{rate.label}</button>))}
            </div>
            {effective.isDualCurrency && effective.secondaryCurrency ? (
              <span className="font-mono text-[11px] text-muted-foreground tabular-nums">{effective.currency.rateSource === 'bcv' ? 'Tasa oficial BCV' : strings.toolbar.rateLabel}: {rateInput} {effective.secondaryCurrency}/{effective.currency.baseCurrency}</span>
            ) : null}
          </div>
          <PosCatalogGrid products={filteredProducts} totalCount={allItems.length} searchQuery={search.trim()} stockByProduct={stockByProduct} baseCurrency={effective.currency.baseCurrency} secondaryCurrency={effective.secondaryCurrency} isDualCurrency={effective.isDualCurrency} isSeniat={isSeniat} rateMicros={rateMicros} seedPending={seedCatalogMutation.isPending} onAddToCart={addToCart} onSeedDemo={() => seedCatalogMutation.mutate()} onQuickCreate={() => setQuickProductCode(search.trim())} seedLabel={strings.filters.seedDemoBtn} />
        </div>

        <PosReceiptPanel
          cart={cart} cartTotalMinor={cartTotalMinor} cartTotalVesMinor={cartTotalVesMinor} rateMicros={rateMicros}
          usdInput={usdInput} vesInput={vesInput} onUsdChange={setUsdInput} onVesChange={setVesInput} onUpdateQty={updateQty}
          onOpenLineQty={(line) => setEditingQtyLine(line)} onRemoveLine={(id) => { setPaymentProcessed(false); setCart((prev) => prev.filter((l) => l.productId !== id)); }}
          onToggleDiscount={(id) => { setPaymentProcessed(false); setCart((prev) => prev.map((l) => (l.productId === id ? { ...l, discountBps: l.discountBps ? 0 : 1000 } : l))); }}
          onSetLineDiscount={(id, bps) => { setPaymentProcessed(false); setCart((prev) => prev.map((l) => (l.productId === id ? { ...l, discountBps: bps } : l))); }}
          onHoldOrder={() => setHoldPromptOpen(true)} onOpenTender={openTenderWithStockGuard} onOpenConfirmReceipt={() => setConfirmReceiptOpen(true)} stockByProduct={stockByProduct} wmsActive={wmsActive}
          onPrintLastReceipt={() => setLastReceiptOpen(true)} onSelectCustomerClick={() => setCustomerPickerOpen(true)}
          hasLastReceipt={Boolean(lastCompletedReceipt)} paymentProcessed={paymentProcessed} customerLabel={customerLabel}
          onClearCart={() => { setPaymentProcessed(false); setCart([]); setCouponCode(''); setCouponDiscountBps(0); focusScannerInput(); }}
          onFillRestante={fillRestanteVes} onSubmit={handleCheckout} submitting={checkoutMutation.isPending}
          couponCode={couponCode} couponDiscountBps={couponDiscountBps} taxRates={effective.commerce.taxRates} isTaxExempt={isTaxExempt}
          onToggleTaxExempt={() => { setPaymentProcessed(false); setIsTaxExempt((v) => !v); }} tipMinor={tipMinor} tenderSurchargeMinor={surchargeResult.totalSurchargeBaseMinor}
          baseCurrency={effective.currency.baseCurrency} secondaryCurrency={effective.secondaryCurrency} isDualCurrency={effective.isDualCurrency}
          onApplyCoupon={(code) => {
            const upper = code.toUpperCase();
            if (!upper) { setCouponCode(''); setCouponDiscountBps(0); return; }
            setCouponCode(upper); setCouponDiscountBps(upper.includes('20') ? 2000 : upper.includes('15') ? 1500 : 1000);
            setStatusMsg(locale === 'en' ? `Promo ${upper} applied` : `Cupón ${upper} aplicado al ticket`);
          }}
        />
      </div>
      <PosCameraScannerModal open={scannerOpen} onClose={() => setScannerOpen(false)} onDetected={handleScanCode} />
      <PosCustomerPickerModal open={customerPickerOpen} onClose={() => setCustomerPickerOpen(false)} rpc={rpc} locale={locale} localization={effective.commerce.localization} selectedCustomer={selectedCustomer} onSelectCustomer={setSelectedCustomer} />
      <PosPendingDocsModal open={pendingDocsOpen} onClose={() => setPendingDocsOpen(false)} rpc={rpc} servicesEnabled={profile.activeModules.includes('services')} onLoadDoc={(docLines, label) => { setPaymentProcessed(false); setCart((prev) => [...prev, ...docLines]); setStatusMsg(`Documento ${label} cargado a caja.`); }} />
      <PosHoldPromptModal open={holdPromptOpen} label={holdLabelDraft} onLabelChange={setHoldLabelDraft} onClose={() => setHoldPromptOpen(false)} onConfirm={() => { setHeldOrders((prev) => parkOrderToList(prev, { customerName: holdLabelDraft.trim() || `#${prev.length + 1}`, items: cart, totalMinor: cartTotalMinor, couponCode, couponDiscountBps })); setCart([]); setCouponCode(''); setCouponDiscountBps(0); setPaymentProcessed(false); setHoldLabelDraft(''); setHoldPromptOpen(false); setStatusMsg(locale === 'en' ? 'Order placed on hold' : 'Orden aparcada en Espera'); }} />
      <PosHoldOrdersModal open={heldOpen} onClose={() => setHeldOpen(false)} heldOrders={heldOrders} onRecall={(id) => { const { recalled, remaining } = recallOrderFromList(heldOrders, id); if (recalled) { setCart(recalled.items); setCouponCode(recalled.couponCode ?? ''); setCouponDiscountBps(recalled.couponDiscountBps ?? 0); setPaymentProcessed(false); setHeldOrders(remaining); setHeldOpen(false); } }} onDelete={(id: string) => setHeldOrders((prev) => prev.filter((o) => o.id !== id))} />
      <PosLineQtyModal open={Boolean(editingQtyLine)} lineName={editingQtyLine?.name ?? ''} initialQty={editingQtyLine?.qty ?? 1} onClose={() => { setEditingQtyLine(null); focusScannerInput(); }} onConfirmQty={(newQty) => { if (!editingQtyLine) return; setPaymentProcessed(false); setCart((prev) => prev.map((l) => (l.productId === editingQtyLine.productId ? { ...l, qty: newQty } : l))); }} />
      <PosQuickProductModal open={quickProductCode !== null} initialCode={quickProductCode ?? ''} rateMicros={rateMicros} rpc={rpc} taxRates={effective.commerce.taxRates} baseCurrency={effective.currency.baseCurrency} secondaryCurrency={effective.secondaryCurrency} isDualCurrency={effective.isDualCurrency} fiscalAdapter={effective.commerce.localization.fiscalAdapter} onClose={() => { setQuickProductCode(null); focusScannerInput(); }} onProductCreated={(prod) => { addToCart(prod); setSearch(''); void productsQuery.refetch(); }} />
      <PosZeroStockConfirmModal open={zeroStockModalOpen} locale={locale} flaggedLines={zeroStockLines} onCancel={() => setZeroStockModalOpen(false)} onConfirmOverdraft={() => { setOverdraftApprovedKey(cartKey); setZeroStockModalOpen(false); setTenderOpen(true); }} />
      <PosTenderModal open={tenderOpen} onClose={() => setTenderOpen(false)} totalUsdMinor={cartTotalMinor} subtotalExclTaxMinor={taxBreakdown.subtotalExclTaxMinor} taxTotalMinor={taxBreakdown.totalTaxMinor} tipMinor={tipMinor} tipBps={tipBps} customTipInput={customTipInput} onSelectTipBps={(bps) => { setPaymentProcessed(false); setTipBps(bps); }} onChangeCustomTip={(val) => { setPaymentProcessed(false); setCustomTipInput(val); }} rateMicros={rateMicros} usdInput={usdInput} vesInput={vesInput} onUsdChange={setUsdInput} onVesChange={setVesInput} onFillRestante={fillRestanteVes} usdMethod={usdMethod} onChangeUsdMethod={setUsdMethod} submitting={checkoutMutation.isPending} methods={paymentMethods} onChangeMethods={setPaymentMethods} onConfirmPaymentStep={() => { checkoutMutation.reset(); setPaymentProcessed(true); setTenderOpen(false); setConfirmReceiptOpen(true); }} onConfirmCheckout={() => { if (activeEnabledMethods.length === 0) return; setTenderOpen(false); checkoutMutation.mutate(undefined); }} />
      <PosConfirmReceiptModal open={confirmReceiptOpen} onClose={() => setConfirmReceiptOpen(false)} rpc={rpc} cart={cart} taxBreakdown={taxBreakdown.seniatCompat} dynamicTaxBreakdown={taxBreakdown} rateMicros={rateMicros} methods={paymentMethods} selectedCustomer={selectedCustomer} onSelectCustomer={setSelectedCustomer} submitting={checkoutMutation.isPending} checkoutError={checkoutMutation.error?.message ?? null} tipMinor={tipMinor} tenderSurchargeMinor={surchargeResult.totalSurchargeBaseMinor} tenderSurchargeLabel={surchargeLabel} isTaxExempt={isTaxExempt} taxExemptCertRef={taxExemptCertRef} onToggleTaxExempt={(next) => { checkoutMutation.reset(); setPaymentProcessed(false); setIsTaxExempt(next); }} onChangeTaxExemptCert={setTaxExemptCertRef} paymentProcessed={paymentProcessed} hasActivePayments={activeEnabledMethods.length > 0} onReturnToStep1={() => { checkoutMutation.reset(); setConfirmReceiptOpen(false); setTenderOpen(true); }} onConfirmAndPrint={() => { if (!paymentProcessed || activeEnabledMethods.length === 0) return; checkoutMutation.mutate(undefined); }} />
      <PosCashClosingModal open={closingOpen || Boolean(lastClosedReport)} onClose={() => { clearVarianceChallenge(); setClosingOpen(false); }} registerId={registerId} cashierName={cashierName} submitting={closeShiftMutation.isPending} lastClosedReport={lastClosedReport} onClearReport={() => { clearVarianceChallenge(); clearLastClosedReport(); }} currencies={activeCurrencies} baseCurrency={effective.currency.baseCurrency} secondaryCurrency={effective.secondaryCurrency} isDualCurrency={effective.isDualCurrency} varianceChallenge={varianceChallenge} recountAttempts={recountAttempts} closeError={closeError} onRecount={triggerRecount} {...(effective.commerce.cashClosing ? { cashClosingPolicy: effective.commerce.cashClosing } : {})} onConfirmClose={closeShiftMutation.mutate} />
      <PosProModals rpc={rpc} branchId={session?.actor.orgId ?? 'org_1'} pinOpen={pinOpen} onClosePin={() => setPinOpen(false)} onSwitchCashier={(name) => { setCashierName(name); setStatusMsg(`${strings.zReport.cashierLabel}: ${name}`); }} returnOpen={returnOpen} onCloseReturn={() => setReturnOpen(false)} onReturnSuccess={(msg) => setStatusMsg(msg)} />
      {lastCompletedReceipt ? <ThermalReceiptModal open={lastReceiptOpen} onClose={() => setLastReceiptOpen(false)} locale={locale} receipt={{ storeName: locale === 'en' ? 'SuperHyperArchiCRM · Branch' : 'SuperHyperArchiCRM · Sucursal', orderNumber: lastCompletedReceipt.orderNumber, cashierName: `${lastCompletedReceipt.cashierName} · ${lastCompletedReceipt.customerLabel}`, currencyCode: effective.currency.baseCurrency, lines: lastCompletedReceipt.lines, grandTotalMinor: lastCompletedReceipt.grandTotalMinor, kickCashDrawer: false }} /> : null}
    </div>
  );
}
