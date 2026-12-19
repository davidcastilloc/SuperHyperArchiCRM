import { useEffect, useState, type FormEvent } from 'react';
import type { CommerceTaxRateConfig } from '@shac/kernel';
import { CheckCircle2, Clock, History, Keyboard, Minus, Percent, Plus, Printer, ScanBarcode, Tag, Trash2, User, Wallet, X } from 'lucide-react';
import { ThermalReceiptModal } from '@shac/ui';
import { useEffectiveCommerce, useLocale } from '../lib/marketProfile';
import { getPosStrings } from '../lib/posLocale';
import { buildCompletedReceiptSnapshot } from '../lib/posCheckoutHelpers';
import { computeDynamicTaxBreakdownMinor } from '../lib/posTaxAndTender';
import { applyLineDiscountMinor } from '../lib/usePosScanner';
import { formatBpsLabel, formatCompactMoney, formatMinorUnits, parseMajorToMinor, parsePercentToBps, usdToVesMinor } from './phase2-format';

export interface PosCartLine {
  productId: string;
  sku: string;
  name: string;
  unitPriceMinor: number;
  qty: number;
  discountBps?: number;
  taxRateBps?: number;
  trackInventory?: boolean;
}

export function computeCartTotalWithCouponMinor(cart: readonly PosCartLine[], couponDiscountBps = 0): number {
  const subtotal = cart.reduce((sum, line) => sum + applyLineDiscountMinor(line.unitPriceMinor * line.qty, line.discountBps ?? 0), 0);
  if (couponDiscountBps <= 0) return subtotal;
  return applyLineDiscountMinor(subtotal, couponDiscountBps);
}

export interface PosReceiptPanelProps {
  cart: readonly PosCartLine[];
  cartTotalMinor: number;
  cartTotalVesMinor: number;
  rateMicros?: number;
  usdInput: string;
  vesInput: string;
  onUsdChange: (val: string) => void;
  onVesChange: (val: string) => void;
  onUpdateQty: (productId: string, delta: number) => void;
  onOpenLineQty?: (line: PosCartLine) => void;
  onRemoveLine?: (productId: string) => void;
  onToggleDiscount?: (productId: string) => void;
  onSetLineDiscount?: (productId: string, discountBps: number) => void;
  onHoldOrder?: () => void;
  onOpenTender?: () => void;
  onOpenConfirmReceipt?: () => void;
  onPrintLastReceipt?: () => void;
  onSelectCustomerClick?: () => void;
  hasLastReceipt?: boolean;
  paymentProcessed?: boolean;
  customerLabel?: string;
  onClearCart: () => void;
  onFillRestante: () => void;
  onSubmit: (e: FormEvent) => void;
  submitting: boolean;
  couponCode?: string;
  couponDiscountBps?: number;
  onApplyCoupon?: (code: string) => void;
  taxRates?: readonly CommerceTaxRateConfig[];
  isTaxExempt?: boolean;
  onToggleTaxExempt?: () => void;
  tipMinor?: number;
  tenderSurchargeMinor?: number;
  baseCurrency?: string;
  secondaryCurrency?: string | null;
  isDualCurrency?: boolean;
  stockByProduct?: ReadonlyMap<string, number>;
  wmsActive?: boolean;
}

/** Right-hand 38% adaptive single-/dual-currency receipt panel with custom %/$ line discounts & 2-step checkout. */
export function PosReceiptPanel({
  cart, cartTotalMinor, cartTotalVesMinor, rateMicros = 54_750_000,
  onUpdateQty, onOpenLineQty, onRemoveLine, onToggleDiscount, onSetLineDiscount, onHoldOrder, onOpenTender,
  onOpenConfirmReceipt, onPrintLastReceipt, onSelectCustomerClick, hasLastReceipt = false, paymentProcessed = false,
  customerLabel, onClearCart, onSubmit, submitting, couponCode, couponDiscountBps = 0, onApplyCoupon,
  taxRates, isTaxExempt = false, onToggleTaxExempt, tipMinor = 0, tenderSurchargeMinor = 0,
  baseCurrency, secondaryCurrency, isDualCurrency, stockByProduct, wmsActive = false,
}: PosReceiptPanelProps) {
  const effective = useEffectiveCommerce();
  const [locale] = useLocale();
  const r = getPosStrings(locale).receipt;
  const activeBase = baseCurrency ?? effective.currency.baseCurrency;
  const activeSec = secondaryCurrency !== undefined ? secondaryCurrency : effective.secondaryCurrency;
  const activeDual = isDualCurrency ?? Boolean(effective.isDualCurrency && activeSec);
  const fiscalAdapter = effective.commerce.localization.fiscalAdapter;
  const isSeniat = fiscalAdapter === 've_seniat_hka';

  const [previewOpen, setPreviewOpen] = useState(false);
  const [couponDraft, setCouponDraft] = useState(couponCode ?? '');
  const [discEditId, setDiscEditId] = useState<string | null>(null);
  const [discMode, setDiscMode] = useState<'pct' | 'amt'>('pct');
  const [discValue, setDiscValue] = useState('10');

  useEffect(() => { setCouponDraft(couponCode ?? ''); }, [couponCode]);

  const itemCount = cart.reduce((acc, line) => acc + line.qty, 0);
  const taxBreakdown = computeDynamicTaxBreakdownMinor(cart, taxRates ?? effective.commerce.taxRates, couponDiscountBps, isTaxExempt);
  const computedBase = taxBreakdown.grandTotalMinor + tipMinor + tenderSurchargeMinor;
  const displayTotalMinor = taxBreakdown.totalTaxMinor > 0 || isTaxExempt || tipMinor > 0 || tenderSurchargeMinor > 0 ? computedBase : cartTotalMinor;
  const displayTotalSecMinor = activeDual && activeSec
    ? (taxBreakdown.totalTaxMinor > 0 || tipMinor > 0 || tenderSurchargeMinor > 0 ? usdToVesMinor(displayTotalMinor, rateMicros) : cartTotalVesMinor)
    : 0;

  const fmtPrimary = (minor: number) => (activeDual ? formatMinorUnits(minor, activeBase) : formatCompactMoney(minor, activeBase));
  const fmtPair = (minor: number) =>
    activeDual && activeSec
      ? `${formatMinorUnits(minor, activeBase)} · ${formatMinorUnits(usdToVesMinor(minor, rateMicros), activeSec)}`
      : formatCompactMoney(minor, activeBase);
  const resolvedCustomer = customerLabel || effective.commerce.localization.anonymousCustomerLabel;
  const showExemptToggle = effective.commerce.localization.allowTaxExemptToggle && Boolean(onToggleTaxExempt);

  function applyCustomLineDiscount(line: PosCartLine) {
    if (!onSetLineDiscount) {
      onToggleDiscount?.(line.productId);
      setDiscEditId(null);
      return;
    }
    const gross = Math.max(1, line.unitPriceMinor * line.qty);
    const bps = discMode === 'pct'
      ? Math.min(10_000, Math.max(0, parsePercentToBps(discValue)))
      : Math.min(10_000, Math.round((Math.max(0, parseMajorToMinor(discValue)) * 10_000) / gross));
    onSetLineDiscount(line.productId, bps);
    setDiscEditId(null);
  }

  return (
    <form onSubmit={onSubmit} className="flex min-h-0 flex-col justify-between gap-2 rounded-xl border border-border bg-card p-3 shadow-xs">
      <div className="flex shrink-0 items-center justify-between gap-1.5 border-b border-border pb-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <h2 className="truncate text-sm font-bold tracking-tight text-foreground">{r.title}</h2>
          <span className="shrink-0 rounded bg-primary/10 px-1.5 py-0.5 font-mono text-[11px] font-bold text-primary tabular-nums">{itemCount} {itemCount === 1 ? r.itemSingular : r.itemPlural}</span>
          <span className={`shrink-0 rounded-md border px-1.5 py-0.5 font-mono text-[11px] font-bold ${paymentProcessed ? 'border-status-success-border bg-status-success-bg text-status-success-text' : 'border-status-error-border bg-status-error-bg text-status-error-text'}`}>
            {paymentProcessed ? r.paidBadge : r.pendingBadge}
          </span>
        </div>
        {cart.length > 0 ? (
          <button type="button" onClick={onClearCart} className="inline-flex min-h-7 items-center gap-1 rounded-md border border-status-error-border bg-status-error-bg px-2 text-[11px] font-medium text-status-error-text hover:opacity-90">
            <Trash2 className="size-3" /><span>{r.clearBtn}</span>
          </button>
        ) : null}
      </div>

      <div className="flex shrink-0 items-center justify-between gap-2 rounded-md border border-border bg-muted/35 px-2.5 py-1 text-[11px]">
        <button type="button" onClick={onSelectCustomerClick} className="flex min-w-0 items-center gap-1.5 rounded px-1 py-0.5 text-left transition-colors hover:bg-muted" title={locale === 'en' ? 'Change customer' : 'Cambiar cliente'}>
          <User className="size-3.5 shrink-0 text-primary" />
          <span className="text-muted-foreground">{r.customerLabel}:</span>
          <span className="truncate font-semibold text-foreground underline decoration-dotted underline-offset-2">{resolvedCustomer}</span>
        </button>
        {showExemptToggle ? (
          <button type="button" aria-pressed={isTaxExempt} onClick={onToggleTaxExempt} className={`shrink-0 rounded-md border px-2 py-0.5 font-mono text-[11px] font-bold transition-colors ${isTaxExempt ? 'border-status-success-border bg-status-success-bg text-status-success-text' : 'border-status-warning-border bg-status-warning-bg text-status-warning-text'}`}>
            {locale === 'en' ? `Tax-Exempt: ${isTaxExempt ? 'ON' : 'OFF'}` : `Exonerado: ${isTaxExempt ? 'SÍ' : 'NO'}`}
          </button>
        ) : null}
      </div>

      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
        {cart.length === 0 ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-1.5 rounded-lg border border-dashed border-border bg-muted/25 p-4 text-center">
            <ScanBarcode className="size-6 text-muted-foreground/70" />
            <p className="text-xs font-semibold text-foreground">{r.emptyTitle}</p>
            <p className="text-[11px] leading-relaxed text-muted-foreground">{r.emptyHint}</p>
          </div>
        ) : (
          <ul className="min-h-0 flex-1 space-y-1.5 overflow-y-auto pr-0.5">
            {cart.map((line) => {
              const lineFinalMinor = applyLineDiscountMinor(line.unitPriceMinor * line.qty, line.discountBps ?? 0);
              const isEs = locale !== 'en';
              const lineTaxBadge = isTaxExempt || !line.taxRateBps ? (isSeniat || isEs ? 'EXENTO' : 'EXEMPT') : `${isSeniat || isEs ? 'IVA' : 'TAX'} ${formatBpsLabel(line.taxRateBps)}%`;
              const availQty = stockByProduct?.get(line.productId) ?? 0;
              const zeroStockWarn = wmsActive && Boolean(stockByProduct) && availQty < line.qty;
              return (
                <li key={line.productId} className="space-y-1.5 rounded-lg border border-border bg-background p-2 text-xs">
                  <div className="flex items-center justify-between gap-1.5">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <p className="truncate font-semibold text-foreground">{line.name}</p>
                        <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] font-bold text-muted-foreground">{lineTaxBadge}</span>
                        {line.discountBps ? <span className="shrink-0 rounded bg-status-success-bg px-1.5 py-0.5 font-mono text-[11px] font-bold text-status-success-text">-{formatBpsLabel(line.discountBps)}%</span> : null}
                        {zeroStockWarn ? <span className="shrink-0 rounded border border-status-error-border bg-status-error-bg px-1.5 py-0.5 font-mono text-[10px] font-bold text-status-error-text">{availQty <= 0 ? (locale === 'en' ? 'Out of stock (0 u)' : 'Sin stock (0 u)') : `Stock: ${availQty} u`}</span> : null}
                      </div>
                      <p className="mt-0.5 font-mono text-[11px] text-muted-foreground tabular-nums">
                        {fmtPrimary(line.unitPriceMinor)} × {line.qty} = <span className="font-bold text-foreground">{fmtPrimary(lineFinalMinor)}</span>
                        {activeDual && activeSec ? <span className="ml-1 font-semibold text-primary">({formatMinorUnits(usdToVesMinor(lineFinalMinor, rateMicros), activeSec)})</span> : null}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      {(onToggleDiscount || onSetLineDiscount) ? (
                        <button type="button" title={locale === 'en' ? 'Line discount (% or $)' : 'Descuento por línea (% o $)'} onClick={() => { if (onSetLineDiscount) { setDiscEditId(discEditId === line.productId ? null : line.productId); setDiscValue(line.discountBps ? formatBpsLabel(line.discountBps) : '10'); setDiscMode('pct'); } else { onToggleDiscount?.(line.productId); } }} className={`inline-flex size-7 items-center justify-center rounded border text-xs ${line.discountBps ? 'border-primary bg-primary/10 text-primary' : 'border-border bg-card hover:bg-muted'}`}><Percent className="size-3" /></button>
                      ) : null}
                      {onOpenLineQty ? (
                        <button type="button" onClick={() => onOpenLineQty(line)} title={locale === 'en' ? 'Edit quantity with keypad' : 'Modificar cantidad con teclado'} className="inline-flex h-7 items-center gap-1 rounded border border-primary/40 bg-primary/10 px-1.5 font-mono text-[11px] font-bold text-primary hover:bg-primary/20 tabular-nums"><span>{locale === 'en' ? 'Qty' : 'Cant'}: {line.qty}</span><Keyboard className="size-3" /></button>
                      ) : null}
                      <div className="inline-flex items-center overflow-hidden rounded border border-border bg-card">
                        <button type="button" aria-label={`- ${line.name}`} onClick={() => onUpdateQty(line.productId, -1)} className="inline-flex size-7 items-center justify-center hover:bg-muted"><Minus className="size-3" /></button>
                        <button type="button" aria-label={`+ ${line.name}`} onClick={() => onUpdateQty(line.productId, 1)} className="inline-flex size-7 items-center justify-center hover:bg-muted"><Plus className="size-3" /></button>
                      </div>
                      {onRemoveLine ? <button type="button" aria-label={`${r.clearBtn} ${line.name}`} onClick={() => onRemoveLine(line.productId)} className="inline-flex size-7 items-center justify-center rounded text-muted-foreground hover:bg-status-error-bg hover:text-status-error-text"><X className="size-3.5" /></button> : null}
                    </div>
                  </div>
                  {discEditId === line.productId ? (
                    <div className="flex items-center gap-1.5 rounded border border-border bg-muted/35 p-1.5 text-[11px]">
                      <select value={discMode} onChange={(e) => setDiscMode(e.target.value as 'pct' | 'amt')} className="h-7 rounded border border-input bg-background px-1 font-mono text-[11px]">
                        <option value="pct">%</option>
                        <option value="amt">$</option>
                      </select>
                      <input type="text" value={discValue} onChange={(e) => setDiscValue(e.target.value)} className="h-7 w-16 rounded border border-input bg-background px-1.5 font-mono text-xs tabular-nums" />
                      <button type="button" onClick={() => applyCustomLineDiscount(line)} className="h-7 rounded bg-primary px-2 font-semibold text-primary-foreground">OK</button>
                      <button type="button" onClick={() => { onSetLineDiscount?.(line.productId, 0); setDiscEditId(null); }} className="h-7 rounded border border-border px-1.5 text-muted-foreground">0%</button>
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <div className="shrink-0 space-y-2">
        {onApplyCoupon ? (
          couponDiscountBps > 0 ? (
            <div className="flex items-center justify-between rounded-lg border border-status-success-border bg-status-success-bg px-2.5 py-1 text-xs">
              <span className="font-mono font-semibold text-status-success-text">{couponCode || 'PROMO'} · -{formatBpsLabel(couponDiscountBps)}%</span>
              <button type="button" aria-label={r.clearBtn} onClick={() => { setCouponDraft(''); onApplyCoupon(''); }} className="rounded p-0.5 text-status-success-text"><X className="size-3.5" /></button>
            </div>
          ) : (
            <div className="flex items-center gap-1.5">
              <div className="relative flex-1"><Tag className="pointer-events-none absolute left-2.5 top-1/2 size-3 -translate-y-1/2 text-muted-foreground" /><input type="text" aria-label={r.couponPlaceholder} value={couponDraft} onChange={(e) => setCouponDraft(e.target.value)} placeholder={r.couponPlaceholder} className="h-7 w-full rounded-md border border-input bg-background pl-7 pr-2 font-mono text-xs uppercase focus:border-primary focus:outline-none" /></div>
              <button type="button" onClick={() => onApplyCoupon(couponDraft.trim())} className="inline-flex h-7 shrink-0 items-center rounded-md border border-border bg-background px-2 text-xs font-medium hover:bg-muted">{r.applyCouponBtn}</button>
            </div>
          )
        ) : null}

        <div className="space-y-1 rounded-xl border border-border bg-muted/40 p-2.5 font-mono text-[11px] tabular-nums">
          {isSeniat ? (
            <>
              {taxBreakdown.seniatCompat.generalBaseMinor > 0 ? (<><div className="flex justify-between text-muted-foreground"><span>Subtotal General (16%):</span><span>{fmtPair(taxBreakdown.seniatCompat.generalBaseMinor)}</span></div><div className="flex justify-between text-muted-foreground"><span>IVA General (16%):</span><span>{fmtPair(taxBreakdown.seniatCompat.generalTaxMinor)}</span></div></>) : null}
              {taxBreakdown.seniatCompat.reducedBaseMinor > 0 ? (<><div className="flex justify-between text-muted-foreground"><span>Subtotal Reducido (8%):</span><span>{fmtPair(taxBreakdown.seniatCompat.reducedBaseMinor)}</span></div><div className="flex justify-between text-muted-foreground"><span>IVA Reducido (8%):</span><span>{fmtPair(taxBreakdown.seniatCompat.reducedTaxMinor)}</span></div></>) : null}
              {taxBreakdown.seniatCompat.exemptBaseMinor > 0 ? <div className="flex justify-between text-muted-foreground"><span>Subtotal Exento (0%):</span><span>{fmtPair(taxBreakdown.seniatCompat.exemptBaseMinor)}</span></div> : null}
              {taxBreakdown.totalTaxMinor > 0 ? <div className="flex justify-between border-t border-border/70 pt-1 font-bold text-foreground"><span>Total IVA SENIAT:</span><span>{fmtPair(taxBreakdown.totalTaxMinor)}</span></div> : null}
            </>
          ) : (
            <>
              <div className="flex justify-between text-muted-foreground"><span>{locale === 'en' ? 'Subtotal (Pre-tax):' : `${r.subtotalExclTax}:`}</span><span>{fmtPair(taxBreakdown.subtotalExclTaxMinor)}</span></div>
              {taxBreakdown.buckets.filter((b) => b.taxMinor > 0).map((b) => <div key={b.code} className="flex justify-between text-muted-foreground"><span>{b.label}:</span><span>{fmtPair(b.taxMinor)}</span></div>)}
              {isTaxExempt ? <div className="flex justify-between text-status-success-text"><span>{r.taxExemptActive}:</span><span>{fmtPair(0)}</span></div> : null}
            </>
          )}
          {tipMinor > 0 ? <div className="flex justify-between text-muted-foreground"><span>{r.tipLabel}:</span><span>{fmtPair(tipMinor)}</span></div> : null}
          {tenderSurchargeMinor > 0 ? <div className="flex justify-between text-muted-foreground"><span>{r.surchargeLabel}:</span><span>{fmtPair(tenderSurchargeMinor)}</span></div> : null}
          <div className="flex items-baseline justify-between gap-2 border-t border-border pt-1 font-sans">
            <span className="text-xs font-bold uppercase tracking-wider text-muted-foreground">{r.grandTotal}</span>
            <span className="whitespace-nowrap font-mono text-2xl font-extrabold leading-none tracking-tight text-foreground tabular-nums">{fmtPrimary(displayTotalMinor)}</span>
          </div>
          {activeDual && activeSec ? <div className="flex items-center justify-end text-right"><span className="whitespace-nowrap font-mono text-xs font-bold text-primary tabular-nums">{formatMinorUnits(displayTotalSecMinor, activeSec)}</span></div> : null}
        </div>

        <div className="grid grid-cols-2 gap-1.5">
          <button type="button" onClick={onOpenTender} disabled={cart.length === 0 || paymentProcessed} className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-lg bg-primary px-2.5 text-xs font-bold text-primary-foreground shadow-xs hover:opacity-95 disabled:opacity-45"><Wallet className="size-3.5 shrink-0" /><span>{r.step1PayBtn}</span></button>
          <button type="button" onClick={() => (onOpenConfirmReceipt ? onOpenConfirmReceipt() : setPreviewOpen(true))} disabled={submitting || cart.length === 0 || !paymentProcessed} className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-lg bg-checkout px-2.5 text-xs font-bold text-checkout-foreground shadow-xs hover:opacity-95 disabled:opacity-45"><CheckCircle2 className="size-3.5 shrink-0" /><span>{submitting ? (locale === 'en' ? 'Processing...' : 'Procesando...') : r.step2ReceiptBtn}</span></button>
        </div>

        <div className="grid grid-cols-3 gap-1.5">
          <button type="button" onClick={() => (onPrintLastReceipt ? onPrintLastReceipt() : setPreviewOpen(true))} disabled={!hasLastReceipt && cart.length === 0} className="inline-flex min-h-9 items-center justify-center gap-1 rounded-lg border border-border bg-background px-2 text-[11px] font-semibold hover:bg-muted disabled:opacity-45"><History className="size-3.5 text-primary" /><span>{r.lastReceiptBtn}</span></button>
          {onHoldOrder ? <button type="button" onClick={onHoldOrder} disabled={cart.length === 0} className="inline-flex min-h-9 items-center justify-center gap-1 rounded-lg border border-border bg-background px-2 text-[11px] font-semibold hover:bg-muted disabled:opacity-45"><Clock className="size-3.5 text-status-warning-text" /><span>{r.holdBtn} [F8]</span></button> : null}
          <button type="button" onClick={() => setPreviewOpen(true)} disabled={cart.length === 0} aria-label={locale === 'en' ? '80mm thermal preview' : 'Imprimir ticket térmico'} className="inline-flex min-h-9 items-center justify-center gap-1 rounded-lg border border-border bg-background px-2 text-[11px] font-semibold hover:bg-muted disabled:opacity-45"><Printer className="size-3.5 text-muted-foreground" /><span>{locale === 'en' ? '80mm Preview' : 'Vista 80mm'}</span></button>
        </div>
      </div>

      <ThermalReceiptModal
        open={previewOpen} onClose={() => setPreviewOpen(false)} locale={locale}
        receipt={{
          storeName: locale === 'en' ? 'SuperHyperArchiCRM · Branch' : 'SuperHyperArchiCRM · Sucursal',
          orderNumber: locale === 'en' ? 'DRAFT-POS' : 'BORRADOR-POS', cashierName: locale === 'en' ? 'Active Register' : 'Caja Activa',
          currencyCode: activeBase,
          lines: buildCompletedReceiptSnapshot({ orderNumber: 'DRAFT', cashierName: '', customerLabel: '', cart, grandTotalMinor: displayTotalMinor, taxTotalMinor: taxBreakdown.totalTaxMinor, tipMinor, tenderSurchargeMinor, taxLineLabel: isSeniat ? 'IVA Fiscal SENIAT' : 'Sales Tax' }).lines,
          grandTotalMinor: displayTotalMinor, kickCashDrawer: true,
        }}
      />
    </form>
  );
}
