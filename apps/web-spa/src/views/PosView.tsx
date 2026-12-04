import { useMutation, useQuery } from '@tanstack/react-query';
import { Camera, Clock, KeyRound, Lock, PackagePlus, Play, RefreshCw, RotateCcw, ScanBarcode, Unlock, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { StatusBadge, ThermalReceiptModal } from '@shac/ui';
import { useAuthSession } from '../lib/authSession';
import { useMarketProfile } from '../lib/marketProfile';
import { listOfflineQueue } from '../lib/offlineQueue';
import { PosAudio } from '../lib/posAudio';
import { computeSeniatTaxBreakdownMinor, createDefaultPaymentMethods, DEMO_POS_SKUS, type PosPaymentMethodDraft } from '../lib/posTaxAndTender';
import { findProductByScanCode, useDebouncedValue, useGlobalBarcodeHid } from '../lib/usePosScanner';
import { loadPersistedPosState, savePersistedPosState, usePosShiftAndCheckout } from '../lib/usePosShiftAndCheckout';
import { formatMinorToInput, formatMinorUnits, INPUT_CLS, parseMajorToMinor, parseRateToMicros, readApiError, usdToVesMinor, type Phase2ViewProps } from './phase2-format';
import { PosCameraScannerModal } from './PosCameraScannerModal';
import { PosCashClosingModal } from './PosCashClosingModal';
import { ANONYMOUS_POS_CUSTOMER, PosConfirmReceiptModal, type PosSelectedCustomer } from './PosConfirmReceiptModal';
import { parkOrderToList, PosHoldOrdersModal, PosHoldPromptModal, recallOrderFromList, type HeldPosOrder } from './PosHoldOrdersModal';
import { PosLineQtyModal, PosQuickProductModal } from './PosLineQtyAndQuickProductModals';
import { computeCartTotalWithCouponMinor, PosReceiptPanel, type PosCartLine } from './PosReceiptPanel';
import { PosProModals } from './PosProModals';
import { PosTenderModal } from './PosTenderModal';

type TaxFilter = 'all' | 'exempt' | 'general16' | 'reduced8';

/** Dual-currency 62/38 tactile POS (1024x768 zero-scroll, GeorginaPOS 2-Step UX + Stitch Industrial Tactile Precision v2.3). */
export function PosView({ vocabulary, rpc }: Phase2ViewProps) {
  const profile = useMarketProfile();
  const session = useAuthSession();
  const scopeKey = `${profile.tenantId}:${session?.actor.orgId ?? 'org_1'}`;
  const initialPersisted = useMemo(() => loadPersistedPosState(scopeKey), [scopeKey]);

  const [shiftId, setShiftId] = useState(() => initialPersisted?.shiftId ?? '');
  const [registerId, setRegisterId] = useState(() => initialPersisted?.registerId ?? 'CAJA-01');
  const [cashierName, setCashierName] = useState(() => session?.actor.fullName ?? 'Cajero Principal');
  const [openingUsdInput, setOpeningUsdInput] = useState('50.00');
  const [openingVesInput, setOpeningVesInput] = useState('1500.00');
  const [search, setSearch] = useState('');
  const debouncedSearch = useDebouncedValue(search, 250);
  const [taxFilter, setTaxFilter] = useState<TaxFilter>('all');
  const [rateInput, setRateInput] = useState('54.75');
  const [rateUnlocked, setRateUnlocked] = useState(false);
  const [cart, setCart] = useState<PosCartLine[]>(() => initialPersisted?.cart ?? []);
  const [usdInput, setUsdInput] = useState('0.00');
  const [vesInput, setVesInput] = useState('0.00');
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [scannerOpen, setScannerOpen] = useState(false);
  const [heldOpen, setHeldOpen] = useState(false);
  const [holdLabelDraft, setHoldLabelDraft] = useState('');
  const [holdPromptOpen, setHoldPromptOpen] = useState(false);
  const [tenderOpen, setTenderOpen] = useState(false);
  const [confirmReceiptOpen, setConfirmReceiptOpen] = useState(false);
  const [lastReceiptOpen, setLastReceiptOpen] = useState(false);
  const [paymentProcessed, setPaymentProcessed] = useState(false);
  const [paymentMethods, setPaymentMethods] = useState<PosPaymentMethodDraft[]>(() => createDefaultPaymentMethods());
  const [selectedCustomer, setSelectedCustomer] = useState<PosSelectedCustomer>(ANONYMOUS_POS_CUSTOMER);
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

  useEffect(() => { savePersistedPosState(scopeKey, { shiftId, registerId, cart }); }, [scopeKey, shiftId, registerId, cart]);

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
        const res = await rpc.api.catalog.products.$post({ json: { clientMutationId: crypto.randomUUID(), itemKind: 'physical', ...item, primaryCurrency: 'USD' } });
        if (!res.ok) throw await readApiError(res);
      }
    },
    onSuccess: () => { setStatusMsg('Catálogo demo POS con alícuotas SENIAT (16%/8%/0%) cargado.'); void productsQuery.refetch(); },
    onError: (err: Error) => setStatusMsg(err.message),
  });

  const balancesQuery = useQuery({
    queryKey: ['wms', 'balances', 'pos'],
    queryFn: async () => {
      const res = await rpc.api.branch.inventory.balances.$get({ query: {} });
      return res.ok ? res.json() : { lots: [] as Array<{ productId: string; availableQty: number }> };
    },
  });

  const stockByProduct = useMemo(() => {
    const map = new Map<string, number>();
    for (const row of balancesQuery.data?.lots ?? []) map.set(row.productId, (map.get(row.productId) ?? 0) + row.availableQty);
    return map;
  }, [balancesQuery.data]);

  const queueQuery = useQuery({ queryKey: ['pos', 'offlineQueue'], queryFn: () => listOfflineQueue(), refetchInterval: 3000 });
  const rateMicros = parseRateToMicros(rateInput);
  const taxBreakdown = useMemo(() => computeSeniatTaxBreakdownMinor(cart, couponDiscountBps), [cart, couponDiscountBps]);
  const cartTotalMinor = taxBreakdown.totalTaxMinor > 0 ? taxBreakdown.grandTotalMinor : computeCartTotalWithCouponMinor(cart, couponDiscountBps);
  const cartTotalVesMinor = usdToVesMinor(cartTotalMinor, rateMicros);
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
    if (matched) { addToCart(matched); setSearch(''); setStatusMsg(`Escaneado: ${matched.sku} · ${matched.name}`); }
    else { PosAudio.playErrorTone(); setQuickProductCode(clean); setStatusMsg(`Código no encontrado: ${clean} — Regístralo al vuelo`); }
  }, [productsQuery.data?.items, addToCart]);

  useGlobalBarcodeHid(handleScanCode, !scannerOpen && !tenderOpen && !confirmReceiptOpen && !closingOpen && !pinOpen && !returnOpen && !quickProductCode);

  const { openShiftMutation, closeShiftMutation, checkoutMutation, syncMutation, lastClosedReport, clearLastClosedReport, lastCompletedReceipt } =
    usePosShiftAndCheckout({
      rpc, registerId, cashierName, shiftId, setShiftId, setCart, setUsdInput, setVesInput, setStatusMsg,
      cart: checkoutCart, usdInput, vesInput, rateMicros, usdMethod,
      openingUsdMinor: parseMajorToMinor(openingUsdInput),
      openingVesMinor: parseMajorToMinor(openingVesInput),
      ...(selectedCustomer.partyId ? { partyId: selectedCustomer.partyId } : {}),
      customerSnapshot: { taxId: `${selectedCustomer.taxIdType}-${selectedCustomer.taxIdNumber}`, displayName: selectedCustomer.displayName },
      methodDrafts: paymentMethods,
      financeEnabled: profile.activeModules.includes('finance'),
      onCheckoutSuccess: () => {
        setPaymentProcessed(false); setPaymentMethods(createDefaultPaymentMethods()); setSelectedCustomer(ANONYMOUS_POS_CUSTOMER);
        setConfirmReceiptOpen(false); setTenderOpen(false); focusScannerInput();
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
      } else if (e.key === 'F10' && cart.length > 0) { e.preventDefault(); setTenderOpen(true); }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [cart]);

  function updateQty(productId: string, delta: number) {
    setPaymentProcessed(false);
    setCart((prev) => prev.map((l) => (l.productId === productId ? { ...l, qty: l.qty + delta } : l)).filter((l) => l.qty > 0));
  }

  function fillRestanteVes() {
    setVesInput(formatMinorToInput(usdToVesMinor(Math.max(0, cartTotalMinor - parseMajorToMinor(usdInput)), rateMicros)));
  }

  function handleCheckout(e: FormEvent) {
    e.preventDefault();
    if (!paymentProcessed) setTenderOpen(true);
    else setConfirmReceiptOpen(true);
  }

  const allItems = productsQuery.data?.items ?? [];
  const filteredProducts = allItems.filter((p) => {
    const q = debouncedSearch.trim().toLowerCase();
    if (q && !p.name.toLowerCase().includes(q) && !p.sku.toLowerCase().includes(q)) return false;
    const rate = p.taxRateBps ?? 0;
    return taxFilter === 'exempt' ? rate === 0 : taxFilter === 'general16' ? rate >= 1200 : taxFilter === 'reduced8' ? rate > 0 && rate < 1200 : true;
  });
  const queueItems = queueQuery.data ?? [];

  return (
    <div className="flex h-[calc(100vh-3.75rem)] flex-col gap-2 overflow-hidden">
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-card px-3 py-2 shadow-xs">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm font-bold tracking-tight text-foreground">POS · {vocabulary.orderSingular}</span>
          <StatusBadge tone={shiftId ? 'success' : 'warning'} label={shiftId ? `SESIÓN ACTIVA · ${registerId}` : 'SESIÓN CERRADA'} />
          <input aria-label="Caja" value={registerId} onChange={(e) => setRegisterId(e.target.value)} className={`${INPUT_CLS} h-8 w-24 font-mono text-xs font-semibold`} />
          {!shiftId ? (
            <div className="flex items-center gap-1">
              <input aria-label="Fondo Inicial USD ($)" value={openingUsdInput} onChange={(e) => setOpeningUsdInput(e.target.value)} placeholder="USD 0.00" title="Fondo Inicial USD" className={`${INPUT_CLS} h-8 w-20 font-mono text-xs tabular-nums`} />
              <input aria-label="Fondo Inicial Bs (VES)" value={openingVesInput} onChange={(e) => setOpeningVesInput(e.target.value)} placeholder="Bs 0.00" title="Fondo Inicial Bs" className={`${INPUT_CLS} h-8 w-24 font-mono text-xs tabular-nums`} />
              <button type="button" disabled={openShiftMutation.isPending} onClick={() => openShiftMutation.mutate()} className="inline-flex h-8 items-center gap-1 rounded-md bg-checkout px-2.5 text-xs font-bold text-checkout-foreground hover:opacity-90 disabled:opacity-50"><Play className="size-3.5" /><span>Abrir Caja</span></button>
            </div>
          ) : (
            <button type="button" disabled={closeShiftMutation.isPending} onClick={() => setClosingOpen(true)} className="inline-flex h-8 items-center gap-1 rounded-md border border-status-error-border bg-status-error-bg px-2.5 text-xs font-semibold text-status-error-text hover:opacity-90"><Lock className="size-3.5" /><span>Cerrar Caja</span></button>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <div className="inline-flex h-8 items-center gap-1 rounded-lg border border-border bg-muted/45 px-2 text-xs">
            <span className="font-mono text-[11px] font-semibold text-muted-foreground">BCV:</span>
            <input aria-label="Tasa USD a VES" value={rateInput} readOnly={!rateUnlocked} onChange={(e) => setRateInput(e.target.value)} className="w-14 bg-transparent font-mono text-xs font-bold text-primary tabular-nums focus:outline-none" />
            <button type="button" onClick={() => setRateUnlocked((v) => !v)} title={rateUnlocked ? 'Bloquear tasa' : 'Editar tasa manual'} className="rounded p-0.5 text-muted-foreground hover:text-foreground">{rateUnlocked ? <Unlock className="size-3.5 text-amber-500" /> : <Lock className="size-3.5" />}</button>
          </div>
          <button type="button" onClick={() => setHeldOpen(true)} className="inline-flex h-8 items-center gap-1 rounded-md border border-border bg-background px-2 text-xs font-medium hover:bg-muted"><Clock className="size-3.5 text-amber-500" /><span className="font-mono tabular-nums">Espera ({heldOrders.length})</span></button>
          <button type="button" onClick={() => setPinOpen(true)} title="Relevo de Cajero" className="inline-flex h-8 items-center gap-1 rounded-md border border-border bg-background px-2 text-xs font-medium hover:bg-muted"><KeyRound className="size-3.5 text-primary" /><span>PIN</span></button>
          <button type="button" onClick={() => setReturnOpen(true)} title="Devolución Rápida" className="inline-flex h-8 items-center gap-1 rounded-md border border-border bg-background px-2 text-xs font-medium hover:bg-muted"><RotateCcw className="size-3.5 text-amber-500" /><span>Devolución</span></button>
          {queueItems.length > 0 ? (
            <button type="button" disabled={syncMutation.isPending} onClick={() => syncMutation.mutate()} className="inline-flex h-8 items-center gap-1 rounded-md border border-status-warning-border bg-status-warning-bg px-2 text-xs font-semibold text-status-warning-text"><RefreshCw className={`size-3.5 ${syncMutation.isPending ? 'animate-spin' : ''}`} /><span>Cola ({queueItems.length})</span></button>
          ) : null}
        </div>
      </div>

      {statusMsg ? (
        <div role="status" className="flex shrink-0 items-center justify-between rounded-lg border border-primary/40 bg-primary/10 px-3 py-1 text-xs font-semibold text-foreground">
          <span>{statusMsg}</span><button type="button" onClick={() => setStatusMsg(null)} className="font-mono text-xs underline">OK</button>
        </div>
      ) : null}

      <div className="grid min-h-0 flex-1 grid-cols-1 gap-2.5 lg:grid-cols-[62fr_38fr]">
        <div className="flex min-h-0 flex-col gap-2 rounded-xl border border-border bg-card p-3 shadow-xs">
          <div className="flex shrink-0 items-center gap-2">
            <div className="relative flex-1">
              <ScanBarcode className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-primary" />
              <input id="pos-sku-input" aria-label="Buscar por SKU o código de barras" ref={searchInputRef} type="text" value={search} onChange={(e) => setSearch(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && search.trim()) { e.preventDefault(); handleScanCode(search); } }} placeholder="SKU o código [F2] + Enter..." className="h-11 w-full rounded-lg border-2 border-primary/40 bg-background pl-9 pr-8 text-sm font-medium focus:border-primary focus:outline-none" />
              {search ? <button type="button" aria-label="Limpiar búsqueda" onClick={() => { setSearch(''); focusScannerInput(); }} className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-1 text-muted-foreground hover:bg-muted"><X className="size-3.5" /></button> : null}
            </div>
            <button type="button" onClick={() => setQuickProductCode(search.trim() || '')} title="Registrar producto no existente" className="inline-flex h-11 shrink-0 items-center gap-1.5 rounded-lg border border-border bg-background px-2.5 text-xs font-semibold hover:bg-muted"><PackagePlus className="size-4 text-primary" /><span>+ SKU</span></button>
            <button type="button" onClick={() => setScannerOpen(true)} className="inline-flex h-11 shrink-0 items-center gap-1.5 rounded-lg border border-border bg-background px-2.5 text-xs font-semibold hover:bg-muted"><Camera className="size-4 text-primary" /><span>Cámara</span></button>
          </div>

          <div className="flex shrink-0 flex-wrap items-center justify-between gap-1.5 border-b border-border pb-2">
            <div className="flex flex-wrap items-center gap-1">
              {([{ id: 'all', label: `Todos (${allItems.length})` }, { id: 'exempt', label: 'Exentos 0%' }, { id: 'general16', label: 'General 16%' }, { id: 'reduced8', label: 'Reducido 8%' }] as const).map((tab) => (
                <button key={tab.id} type="button" onClick={() => setTaxFilter(tab.id)} className={`inline-flex h-7 items-center rounded-md px-2.5 text-xs font-semibold transition-colors ${taxFilter === tab.id ? 'bg-primary text-primary-foreground shadow-2xs' : 'border border-border bg-muted/40 text-muted-foreground hover:text-foreground'}`}>{tab.label}</button>
              ))}
            </div>
            <span className="font-mono text-[11px] text-muted-foreground tabular-nums">Tasa oficial BCV: {rateInput} Bs/USD</span>
          </div>

          {filteredProducts.length === 0 ? (
            <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 rounded-xl border border-dashed border-border bg-muted/20 p-6 text-center">
              <PackagePlus className="size-6 text-primary" />
              <div className="max-w-sm space-y-1">
                <h3 className="text-sm font-bold text-foreground">{allItems.length === 0 ? 'Catálogo POS sin artículos' : 'Sin coincidencias para este filtro'}</h3>
                <p className="text-xs text-muted-foreground">Carga el lote demo con alícuotas SENIAT (16%/8%/0%) o registra el código escaneado al vuelo.</p>
              </div>
              {allItems.length === 0 ? (
                <button type="button" disabled={seedCatalogMutation.isPending} onClick={() => seedCatalogMutation.mutate()} className="inline-flex min-h-10 items-center gap-1.5 rounded-lg bg-primary px-3.5 text-xs font-bold text-primary-foreground"><PackagePlus className="size-4" /><span>{seedCatalogMutation.isPending ? 'Cargando...' : 'Cargar 6 SKUs Demo SENIAT'}</span></button>
              ) : (
                <button type="button" onClick={() => setQuickProductCode(search.trim())} className="inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-primary px-3 text-xs font-bold text-primary-foreground"><PackagePlus className="size-3.5" /><span>Registrar "{search.trim()}" como Nuevo Producto</span></button>
              )}
            </div>
          ) : (
            <div className="grid min-h-0 flex-1 grid-cols-2 content-start gap-2 overflow-y-auto pr-0.5 sm:grid-cols-3">
              {filteredProducts.map((p) => {
                const vesPrice = usdToVesMinor(p.basePriceMinor, rateMicros);
                const avail = stockByProduct.get(p.id);
                const rateBps = p.taxRateBps ?? 0;
                return (
                  <button key={p.id} type="button" onClick={() => addToCart(p)} className="group flex min-h-24 flex-col justify-between rounded-xl border border-border bg-background p-2.5 text-left transition-all hover:border-primary hover:bg-primary/5 active:scale-[0.99]">
                    <div className="w-full">
                      <div className="flex items-center justify-between gap-1">
                        <span className="truncate rounded bg-muted px-1.5 py-0.5 font-mono text-[10px] font-semibold text-muted-foreground">{p.sku}</span>
                        <span className="shrink-0 rounded bg-primary/10 px-1.5 py-0.5 font-mono text-[10px] font-bold text-primary tabular-nums">{rateBps > 0 ? `IVA ${Math.round(rateBps / 100)}%` : 'EXENTO 0%'}</span>
                      </div>
                      <div className="mt-1.5 line-clamp-2 text-xs font-bold leading-snug text-foreground">{p.name}</div>
                    </div>
                    <div className="mt-2 flex w-full items-baseline justify-between border-t border-border/60 pt-1.5">
                      <span className="font-mono text-sm font-extrabold text-foreground tabular-nums">{formatMinorUnits(p.basePriceMinor, 'USD')}</span>
                      <span className="font-mono text-[11px] font-semibold text-primary tabular-nums">{avail !== undefined ? `Disp:${avail} · ` : ''}{formatMinorUnits(vesPrice, 'VES')}</span>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <PosReceiptPanel
          cart={cart} cartTotalMinor={cartTotalMinor} cartTotalVesMinor={cartTotalVesMinor} rateMicros={rateMicros}
          usdInput={usdInput} vesInput={vesInput} onUsdChange={setUsdInput} onVesChange={setVesInput}
          onUpdateQty={updateQty} onOpenLineQty={(line) => setEditingQtyLine(line)}
          onRemoveLine={(productId) => { setPaymentProcessed(false); setCart((prev) => prev.filter((l) => l.productId !== productId)); }}
          onToggleDiscount={(productId) => { setPaymentProcessed(false); setCart((prev) => prev.map((l) => (l.productId === productId ? { ...l, discountBps: l.discountBps ? 0 : 1000 } : l))); }}
          onHoldOrder={() => setHoldPromptOpen(true)} onOpenTender={() => setTenderOpen(true)}
          onOpenConfirmReceipt={() => setConfirmReceiptOpen(true)} onPrintLastReceipt={() => setLastReceiptOpen(true)}
          hasLastReceipt={Boolean(lastCompletedReceipt)} paymentProcessed={paymentProcessed}
          customerLabel={`${selectedCustomer.taxIdType}-${selectedCustomer.taxIdNumber} · ${selectedCustomer.displayName}`}
          onClearCart={() => { setPaymentProcessed(false); setCart([]); focusScannerInput(); }}
          onFillRestante={fillRestanteVes} onSubmit={handleCheckout} submitting={checkoutMutation.isPending}
          couponCode={couponCode} couponDiscountBps={couponDiscountBps}
          onApplyCoupon={(code) => {
            const upper = code.toUpperCase();
            if (!upper) { setCouponCode(''); setCouponDiscountBps(0); return; }
            setCouponCode(upper); setCouponDiscountBps(upper.includes('20') ? 2000 : upper.includes('15') ? 1500 : 1000);
            setStatusMsg(`Cupón ${upper} aplicado al ticket`);
          }}
        />
      </div>

      <PosCameraScannerModal open={scannerOpen} onClose={() => setScannerOpen(false)} onDetected={handleScanCode} />
      <PosHoldPromptModal open={holdPromptOpen} label={holdLabelDraft} onLabelChange={setHoldLabelDraft} onClose={() => setHoldPromptOpen(false)} onConfirm={() => { setHeldOrders((prev) => parkOrderToList(prev, { customerName: holdLabelDraft.trim() || `Cliente #${prev.length + 1}`, items: cart, totalMinor: cartTotalMinor })); setCart([]); setPaymentProcessed(false); setHoldLabelDraft(''); setHoldPromptOpen(false); setStatusMsg('Orden aparcada en Espera'); }} />
      <PosHoldOrdersModal open={heldOpen} onClose={() => setHeldOpen(false)} heldOrders={heldOrders} onRecall={(id) => { const { recalled, remaining } = recallOrderFromList(heldOrders, id); if (recalled) { setCart(recalled.items); setPaymentProcessed(false); setHeldOrders(remaining); setHeldOpen(false); } }} onDelete={(id: string) => setHeldOrders((prev) => prev.filter((o) => o.id !== id))} />
      <PosLineQtyModal open={Boolean(editingQtyLine)} lineName={editingQtyLine?.name ?? ''} initialQty={editingQtyLine?.qty ?? 1} onClose={() => { setEditingQtyLine(null); focusScannerInput(); }} onConfirmQty={(newQty) => { if (!editingQtyLine) return; setPaymentProcessed(false); setCart((prev) => prev.map((l) => (l.productId === editingQtyLine.productId ? { ...l, qty: newQty } : l))); }} />
      <PosQuickProductModal open={quickProductCode !== null} initialCode={quickProductCode ?? ''} rateMicros={rateMicros} rpc={rpc} onClose={() => { setQuickProductCode(null); focusScannerInput(); }} onProductCreated={(prod) => { addToCart(prod); setSearch(''); void productsQuery.refetch(); }} />
      <PosTenderModal open={tenderOpen} onClose={() => setTenderOpen(false)} totalUsdMinor={cartTotalMinor} rateMicros={rateMicros} usdInput={usdInput} vesInput={vesInput} onUsdChange={setUsdInput} onVesChange={setVesInput} onFillRestante={fillRestanteVes} usdMethod={usdMethod} onChangeUsdMethod={setUsdMethod} submitting={checkoutMutation.isPending} methods={paymentMethods} onChangeMethods={setPaymentMethods} onConfirmPaymentStep={() => { setPaymentProcessed(true); setTenderOpen(false); setConfirmReceiptOpen(true); }} onConfirmCheckout={() => { setSelectedCustomer(ANONYMOUS_POS_CUSTOMER); setTenderOpen(false); checkoutMutation.mutate(); }} />
      <PosConfirmReceiptModal open={confirmReceiptOpen} onClose={() => setConfirmReceiptOpen(false)} rpc={rpc} cart={cart} taxBreakdown={taxBreakdown} rateMicros={rateMicros} methods={paymentMethods} selectedCustomer={selectedCustomer} onSelectCustomer={setSelectedCustomer} submitting={checkoutMutation.isPending} checkoutError={checkoutMutation.error?.message ?? null} onConfirmAndPrint={() => checkoutMutation.mutate()} />
      <PosCashClosingModal open={closingOpen || Boolean(lastClosedReport)} onClose={() => setClosingOpen(false)} registerId={registerId} cashierName={cashierName} submitting={closeShiftMutation.isPending} lastClosedReport={lastClosedReport} onClearReport={clearLastClosedReport} onConfirmClose={(counted) => closeShiftMutation.mutate(counted)} />
      <PosProModals rpc={rpc} branchId={session?.actor.orgId ?? 'org_1'} pinOpen={pinOpen} onClosePin={() => setPinOpen(false)} onSwitchCashier={(name) => { setCashierName(name); setStatusMsg(`Cajero activo: ${name}`); }} returnOpen={returnOpen} onCloseReturn={() => setReturnOpen(false)} onReturnSuccess={(msg) => setStatusMsg(msg)} />
      {lastCompletedReceipt ? <ThermalReceiptModal open={lastReceiptOpen} onClose={() => setLastReceiptOpen(false)} receipt={{ storeName: 'SuperHyperArchiCRM · Sucursal', orderNumber: lastCompletedReceipt.orderNumber, cashierName: `${lastCompletedReceipt.cashierName} · ${lastCompletedReceipt.customerLabel}`, currencyCode: 'USD', lines: lastCompletedReceipt.lines, grandTotalMinor: lastCompletedReceipt.grandTotalMinor, kickCashDrawer: false }} /> : null}
    </div>
  );
}
