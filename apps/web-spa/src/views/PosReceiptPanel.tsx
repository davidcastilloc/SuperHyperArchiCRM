import { useState, type FormEvent } from 'react';
import { CheckCircle2, Clock, History, Keyboard, Minus, Percent, Plus, Printer, ScanBarcode, Tag, Trash2, Wallet, X } from 'lucide-react';
import { ThermalReceiptModal } from '@shac/ui';
import { computeSeniatTaxBreakdownMinor } from '../lib/posTaxAndTender';
import { applyLineDiscountMinor } from '../lib/usePosScanner';
import { formatMinorUnits, usdToVesMinor } from './phase2-format';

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
  const subtotal = cart.reduce(
    (sum, line) => sum + applyLineDiscountMinor(line.unitPriceMinor * line.qty, line.discountBps ?? 0),
    0,
  );
  return applyLineDiscountMinor(subtotal, couponDiscountBps);
}

interface PosReceiptPanelProps {
  cart: PosCartLine[];
  cartTotalMinor: number;
  cartTotalVesMinor: number;
  rateMicros?: number;
  usdInput: string;
  vesInput: string;
  onUsdChange: (value: string) => void;
  onVesChange: (value: string) => void;
  onUpdateQty: (productId: string, delta: number) => void;
  onOpenLineQty?: (line: PosCartLine) => void;
  onRemoveLine?: (productId: string) => void;
  onToggleDiscount?: (productId: string) => void;
  onHoldOrder?: () => void;
  onOpenTender?: () => void;
  onOpenConfirmReceipt?: () => void;
  onPrintLastReceipt?: () => void;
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
}

/** Right-hand 38% GeorginaPOS clean receipt panel with SENIAT multi-rate IVA & 2-step checkout footer. */
export function PosReceiptPanel({
  cart, cartTotalMinor, cartTotalVesMinor, rateMicros = 54_750_000,
  onUpdateQty, onOpenLineQty, onRemoveLine, onToggleDiscount, onHoldOrder, onOpenTender,
  onOpenConfirmReceipt, onPrintLastReceipt, hasLastReceipt = false, paymentProcessed = false,
  customerLabel, onClearCart, onSubmit, submitting, couponCode, couponDiscountBps = 0, onApplyCoupon,
}: PosReceiptPanelProps) {
  const [previewOpen, setPreviewOpen] = useState(false);
  const [couponDraft, setCouponDraft] = useState(couponCode ?? '');

  const itemCount = cart.reduce((acc, line) => acc + line.qty, 0);
  const taxBreakdown = computeSeniatTaxBreakdownMinor(cart, couponDiscountBps);
  const displayTotalUsdMinor = taxBreakdown.totalTaxMinor > 0 ? taxBreakdown.grandTotalMinor : cartTotalMinor;
  const displayTotalVesMinor = taxBreakdown.totalTaxMinor > 0 ? usdToVesMinor(taxBreakdown.grandTotalMinor, rateMicros) : cartTotalVesMinor;

  return (
    <form onSubmit={onSubmit} className="flex min-h-0 flex-col justify-between gap-2 rounded-xl border border-border bg-card p-3 shadow-xs">
      <div className="flex shrink-0 items-center justify-between gap-1.5 border-b border-border pb-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <h2 className="truncate text-sm font-bold tracking-tight text-foreground">Recibo</h2>
          <span className="shrink-0 rounded bg-primary/10 px-1.5 py-0.5 font-mono text-[11px] font-bold text-primary tabular-nums">
            {itemCount} {itemCount === 1 ? 'ítem' : 'ítems'}
          </span>
          <span
            className={`shrink-0 rounded-md border px-1.5 py-0.5 font-mono text-[10px] font-bold ${
              paymentProcessed
                ? 'border-status-success-border bg-status-success-bg text-status-success-text'
                : 'border-status-error-border bg-status-error-bg text-status-error-text'
            }`}
          >
            {paymentProcessed ? 'Pago Procesado ✓' : 'Pendiente de Pago'}
          </span>
        </div>
        {cart.length > 0 ? (
          <button type="button" onClick={onClearCart} className="inline-flex min-h-7 items-center gap-1 rounded-md border border-status-error-border bg-status-error-bg px-2 text-[11px] font-medium text-status-error-text hover:opacity-90">
            <Trash2 className="size-3" /><span>Vaciar</span>
          </button>
        ) : null}
      </div>

      {customerLabel ? (
        <div className="flex shrink-0 items-center justify-between rounded-md border border-border bg-muted/35 px-2.5 py-1 text-[11px]">
          <span className="text-muted-foreground">Cliente:</span>
          <span className="truncate font-mono font-bold text-foreground">{customerLabel}</span>
        </div>
      ) : null}

      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
        {cart.length === 0 ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-1.5 rounded-lg border border-dashed border-border bg-muted/25 p-4 text-center">
            <ScanBarcode className="size-6 text-muted-foreground/70" />
            <p className="text-xs font-semibold text-foreground">Recibo listo para escaneo</p>
            <p className="text-[11px] leading-relaxed text-muted-foreground">
              Escanea un código SKU / GTIN con lector HID [F2] o toca un producto del catálogo izquierdo.
            </p>
          </div>
        ) : (
          <ul className="min-h-0 flex-1 space-y-1.5 overflow-y-auto pr-0.5">
            {cart.map((line) => {
              const lineFinalMinor = applyLineDiscountMinor(line.unitPriceMinor * line.qty, line.discountBps ?? 0);
              const lineVesMinor = usdToVesMinor(lineFinalMinor, rateMicros);
              return (
                <li key={line.productId} className="flex items-center justify-between gap-1.5 rounded-lg border border-border bg-background p-2 text-xs">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <p className="truncate font-semibold text-foreground">{line.name}</p>
                      {line.taxRateBps ? (
                        <span className="shrink-0 rounded bg-muted px-1 py-0.5 font-mono text-[9px] font-bold text-muted-foreground">
                          IVA {Math.round(line.taxRateBps / 100)}%
                        </span>
                      ) : (
                        <span className="shrink-0 rounded bg-muted px-1 py-0.5 font-mono text-[9px] font-bold text-muted-foreground">EXENTO</span>
                      )}
                      {line.discountBps ? (
                        <span className="shrink-0 rounded bg-status-success-bg px-1 py-0.5 font-mono text-[9px] font-bold text-status-success-text">
                          -{Math.round(line.discountBps / 100)}%
                        </span>
                      ) : null}
                    </div>
                    <p className="mt-0.5 font-mono text-[11px] text-muted-foreground tabular-nums">
                      {formatMinorUnits(line.unitPriceMinor, 'USD')} × {line.qty} ={' '}
                      <span className="font-bold text-foreground">{formatMinorUnits(lineFinalMinor, 'USD')}</span>
                      <span className="ml-1 font-semibold text-primary">({formatMinorUnits(lineVesMinor, 'VES')})</span>
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    {onToggleDiscount ? (
                      <button type="button" title="Alternar descuento 10% (F9)" onClick={() => onToggleDiscount(line.productId)} className={`inline-flex size-7 items-center justify-center rounded border text-xs ${line.discountBps ? 'border-primary bg-primary/10 text-primary' : 'border-border bg-card hover:bg-muted'}`}>
                        <Percent className="size-3" />
                      </button>
                    ) : null}
                    {onOpenLineQty ? (
                      <button
                        type="button"
                        onClick={() => onOpenLineQty(line)}
                        title="Modificar cantidad con teclado numérico"
                        className="inline-flex h-7 items-center gap-1 rounded border border-primary/40 bg-primary/10 px-1.5 font-mono text-[11px] font-bold text-primary hover:bg-primary/20 tabular-nums"
                      >
                        <span>Cant: {line.qty}</span>
                        <Keyboard className="size-3" />
                      </button>
                    ) : null}
                    <div className="inline-flex items-center overflow-hidden rounded border border-border bg-card">
                      <button type="button" aria-label={`Restar ${line.name}`} onClick={() => onUpdateQty(line.productId, -1)} className="inline-flex size-7 items-center justify-center hover:bg-muted">
                        <Minus className="size-3" />
                      </button>
                      <button type="button" aria-label={`Sumar ${line.name}`} onClick={() => onUpdateQty(line.productId, 1)} className="inline-flex size-7 items-center justify-center hover:bg-muted">
                        <Plus className="size-3" />
                      </button>
                    </div>
                    {onRemoveLine ? (
                      <button type="button" aria-label={`Quitar ${line.name}`} onClick={() => onRemoveLine(line.productId)} className="inline-flex size-7 items-center justify-center rounded text-muted-foreground hover:bg-status-error-bg hover:text-status-error-text">
                        <X className="size-3.5" />
                      </button>
                    ) : null}
                  </div>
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
              <span className="font-mono font-semibold text-status-success-text">{couponCode || 'PROMO'} · -{Math.round(couponDiscountBps / 100)}% aplicado</span>
              <button type="button" aria-label="Quitar cupón" onClick={() => { setCouponDraft(''); onApplyCoupon(''); }} className="rounded p-0.5 text-status-success-text"><X className="size-3.5" /></button>
            </div>
          ) : (
            <div className="flex items-center gap-1.5">
              <div className="relative flex-1">
                <Tag className="pointer-events-none absolute left-2.5 top-1/2 size-3 -translate-y-1/2 text-muted-foreground" />
                <input type="text" aria-label="Código promocional" value={couponDraft} onChange={(e) => setCouponDraft(e.target.value)} placeholder="Cupón promo (ej: VIP10)" className="h-7 w-full rounded-md border border-input bg-background pl-7 pr-2 font-mono text-xs uppercase focus:border-primary focus:outline-none" />
              </div>
              <button type="button" onClick={() => onApplyCoupon(couponDraft.trim())} className="inline-flex h-7 shrink-0 items-center rounded-md border border-border bg-background px-2 text-xs font-medium hover:bg-muted">Aplicar</button>
            </div>
          )
        ) : null}

        <div className="space-y-1 rounded-xl border border-border bg-muted/40 p-2.5 font-mono text-[11px] tabular-nums">
          {taxBreakdown.generalBaseMinor > 0 ? (
            <>
              <div className="flex justify-between text-muted-foreground"><span>Subtotal General (16%):</span><span>{formatMinorUnits(taxBreakdown.generalBaseMinor, 'USD')} · {formatMinorUnits(usdToVesMinor(taxBreakdown.generalBaseMinor, rateMicros), 'VES')}</span></div>
              <div className="flex justify-between text-muted-foreground"><span>IVA General (16%):</span><span>{formatMinorUnits(taxBreakdown.generalTaxMinor, 'USD')} · {formatMinorUnits(usdToVesMinor(taxBreakdown.generalTaxMinor, rateMicros), 'VES')}</span></div>
            </>
          ) : null}
          {taxBreakdown.reducedBaseMinor > 0 ? (
            <>
              <div className="flex justify-between text-muted-foreground"><span>Subtotal Reducido (8%):</span><span>{formatMinorUnits(taxBreakdown.reducedBaseMinor, 'USD')} · {formatMinorUnits(usdToVesMinor(taxBreakdown.reducedBaseMinor, rateMicros), 'VES')}</span></div>
              <div className="flex justify-between text-muted-foreground"><span>IVA Reducido (8%):</span><span>{formatMinorUnits(taxBreakdown.reducedTaxMinor, 'USD')} · {formatMinorUnits(usdToVesMinor(taxBreakdown.reducedTaxMinor, rateMicros), 'VES')}</span></div>
            </>
          ) : null}
          {taxBreakdown.exemptBaseMinor > 0 ? (
            <div className="flex justify-between text-muted-foreground"><span>Subtotal Exento (0%):</span><span>{formatMinorUnits(taxBreakdown.exemptBaseMinor, 'USD')} · {formatMinorUnits(usdToVesMinor(taxBreakdown.exemptBaseMinor, rateMicros), 'VES')}</span></div>
          ) : null}
          {taxBreakdown.totalTaxMinor > 0 ? (
            <div className="flex justify-between border-t border-border/70 pt-1 font-bold text-foreground">
              <span>Total IVA SENIAT:</span>
              <span>{formatMinorUnits(taxBreakdown.totalTaxMinor, 'USD')} · {formatMinorUnits(usdToVesMinor(taxBreakdown.totalTaxMinor, rateMicros), 'VES')}</span>
            </div>
          ) : null}

          <div className="flex items-baseline justify-between gap-2 border-t border-border pt-1 font-sans">
            <span className="text-xs font-bold uppercase tracking-wider text-muted-foreground">Total a Cobrar</span>
            <span className="whitespace-nowrap font-mono text-2xl font-extrabold leading-none tracking-tight text-foreground tabular-nums">
              {formatMinorUnits(displayTotalUsdMinor, 'USD')}
            </span>
          </div>
          <div className="flex items-center justify-end text-right">
            <span className="whitespace-nowrap font-mono text-xs font-bold text-primary tabular-nums">
              {formatMinorUnits(displayTotalVesMinor, 'VES')}
            </span>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-1.5">
          <button
            type="button"
            onClick={onOpenTender}
            disabled={cart.length === 0 || paymentProcessed}
            className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-lg bg-primary px-2.5 text-xs font-bold text-primary-foreground shadow-xs hover:opacity-95 disabled:opacity-45"
          >
            <Wallet className="size-3.5 shrink-0" />
            <span>1. Registrar Pago</span>
          </button>
          <button
            type="button"
            onClick={() => (onOpenConfirmReceipt ? onOpenConfirmReceipt() : setPreviewOpen(true))}
            disabled={submitting || cart.length === 0 || !paymentProcessed}
            className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-lg bg-checkout px-2.5 text-xs font-bold text-checkout-foreground shadow-xs hover:opacity-95 disabled:opacity-45"
          >
            <CheckCircle2 className="size-3.5 shrink-0" />
            <span>{submitting ? 'Procesando...' : '2. Imprimir Recibo'}</span>
          </button>
        </div>

        <div className="grid grid-cols-3 gap-1.5">
          <button
            type="button"
            onClick={() => (onPrintLastReceipt ? onPrintLastReceipt() : setPreviewOpen(true))}
            disabled={!hasLastReceipt && cart.length === 0}
            className="inline-flex min-h-9 items-center justify-center gap-1 rounded-lg border border-border bg-background px-2 text-[11px] font-semibold hover:bg-muted disabled:opacity-45"
          >
            <History className="size-3.5 text-primary" />
            <span>Último Recibo</span>
          </button>
          {onHoldOrder ? (
            <button type="button" onClick={onHoldOrder} disabled={cart.length === 0} className="inline-flex min-h-9 items-center justify-center gap-1 rounded-lg border border-border bg-background px-2 text-[11px] font-semibold hover:bg-muted disabled:opacity-45">
              <Clock className="size-3.5 text-amber-500" />
              <span>Espera [F8]</span>
            </button>
          ) : null}
          <button type="button" onClick={() => setPreviewOpen(true)} disabled={cart.length === 0} aria-label="Imprimir ticket térmico" className="inline-flex min-h-9 items-center justify-center gap-1 rounded-lg border border-border bg-background px-2 text-[11px] font-semibold hover:bg-muted disabled:opacity-45">
            <Printer className="size-3.5 text-muted-foreground" />
            <span>Vista 80mm</span>
          </button>
        </div>
      </div>

      <ThermalReceiptModal
        open={previewOpen}
        onClose={() => setPreviewOpen(false)}
        receipt={{
          storeName: 'SuperHyperArchiCRM · Sucursal',
          orderNumber: 'BORRADOR-POS',
          cashierName: 'Caja Activa',
          currencyCode: 'USD',
          lines: cart.map((l) => ({ title: l.name, qty: l.qty, lineTotalMinor: applyLineDiscountMinor(l.unitPriceMinor * l.qty, l.discountBps ?? 0) })),
          grandTotalMinor: displayTotalUsdMinor,
          kickCashDrawer: true,
        }}
      />
    </form>
  );
}
