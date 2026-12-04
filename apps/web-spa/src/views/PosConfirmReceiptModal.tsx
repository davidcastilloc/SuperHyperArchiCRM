import { AlertTriangle, CheckCircle2, Printer, X } from 'lucide-react';
import { useEffect } from 'react';
import { useEffectiveCommerce, useLocale } from '../lib/marketProfile';
import { getPosStrings } from '../lib/posLocale';
import type { DynamicTaxBreakdownMinor, PosPaymentMethodDraft, SeniatTaxBreakdownMinor } from '../lib/posTaxAndTender';
import { applyLineDiscountMinor } from '../lib/usePosScanner';
import { formatCompactMoney, formatMinorUnits, parseMajorToMinor, usdToVesMinor, type Phase2ViewProps } from './phase2-format';
import {
  ANONYMOUS_POS_CUSTOMER,
  buildQuickCustomerPayload,
  PosConfirmCustomerBox,
  type PosSelectedCustomer,
} from './PosConfirmCustomerBox';
import type { PosCartLine } from './PosReceiptPanel';

export { ANONYMOUS_POS_CUSTOMER, buildQuickCustomerPayload, type PosSelectedCustomer };

export interface PosConfirmReceiptModalProps {
  open: boolean;
  onClose: () => void;
  rpc: Phase2ViewProps['rpc'];
  cart: readonly PosCartLine[];
  taxBreakdown: SeniatTaxBreakdownMinor;
  dynamicTaxBreakdown?: DynamicTaxBreakdownMinor;
  rateMicros: number;
  methods: readonly PosPaymentMethodDraft[];
  selectedCustomer: PosSelectedCustomer;
  onSelectCustomer: (customer: PosSelectedCustomer) => void;
  onConfirmAndPrint: () => void;
  submitting: boolean;
  checkoutError?: string | null;
  tipMinor?: number;
  tenderSurchargeMinor?: number;
  tenderSurchargeLabel?: string;
  isTaxExempt?: boolean;
  taxExemptCertRef?: string;
  onToggleTaxExempt?: (next: boolean) => void;
  onChangeTaxExemptCert?: (val: string) => void;
  paymentProcessed?: boolean;
  hasActivePayments?: boolean;
  onReturnToStep1?: () => void;
}

/** Step 2 Adaptive Receipt Confirmation, Customer Lookup/EIN & Tax-Exempt Modal (Stitch 3F). */
export function PosConfirmReceiptModal({
  open, onClose, rpc, cart, taxBreakdown, dynamicTaxBreakdown, rateMicros, methods,
  selectedCustomer, onSelectCustomer, onConfirmAndPrint, submitting, checkoutError,
  tipMinor = 0, tenderSurchargeMinor = 0, tenderSurchargeLabel,
  isTaxExempt = false, taxExemptCertRef = '', onToggleTaxExempt, onChangeTaxExemptCert,
  paymentProcessed = true, hasActivePayments = true, onReturnToStep1,
}: PosConfirmReceiptModalProps) {
  const effective = useEffectiveCommerce();
  const [locale] = useLocale();
  const strings = getPosStrings(locale);
  const c = strings.confirm;
  const r = strings.receipt;

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !submitting) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, submitting, onClose]);

  if (!open) return null;

  const baseCurrency = effective.currency.baseCurrency;
  const secondaryCurrency = effective.secondaryCurrency;
  const showDual = effective.isDualCurrency && Boolean(secondaryCurrency);
  const isSeniat = effective.commerce.localization.fiscalAdapter === 've_seniat_hka';

  const fmtBase = (minor: number) => (showDual ? formatMinorUnits(minor, baseCurrency) : formatCompactMoney(minor, baseCurrency));
  const fmtPair = (minor: number) =>
    showDual && secondaryCurrency
      ? `${formatMinorUnits(minor, baseCurrency)} · ${formatMinorUnits(usdToVesMinor(minor, rateMicros), secondaryCurrency)}`
      : formatCompactMoney(minor, baseCurrency);

  const seniat = dynamicTaxBreakdown?.seniatCompat ?? taxBreakdown;
  const baseGrandTotal = dynamicTaxBreakdown?.grandTotalMinor ?? taxBreakdown.grandTotalMinor;
  const payableGrandTotal = baseGrandTotal + tipMinor + tenderSurchargeMinor;
  const enabledMethods = methods.filter((m) => m.enabled && parseMajorToMinor(m.amountInput) > 0);
  const lineNoun = cart.length === 1 ? (locale === 'en' ? 'line' : 'línea') : (locale === 'en' ? 'lines' : 'líneas');

  return (
    <div role="dialog" aria-modal="true" aria-label={c.stepTitle} className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-3">
      <div className="w-full max-w-3xl rounded-xl border border-border bg-card p-4 shadow-2xl">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-border pb-2.5">
          <div>
            <h3 className="text-sm font-bold text-foreground">{c.stepTitle}</h3>
            <p className="text-[11px] text-muted-foreground">{c.stepSubtitle}</p>
          </div>
          <div className="flex items-center gap-2">
            <span className={`inline-flex items-center gap-1 rounded-md border px-2.5 py-1 font-mono text-xs font-bold tabular-nums ${
              paymentProcessed
                ? 'border-status-success-border bg-status-success-bg text-status-success-text'
                : 'border-status-warning-border bg-status-warning-bg text-status-warning-text'
            }`}>
              {paymentProcessed ? <CheckCircle2 className="size-3.5" /> : <AlertTriangle className="size-3.5" />}
              <span>{paymentProcessed ? (locale === 'en' ? 'Payment Processed' : 'Pago Procesado') : (locale === 'en' ? 'Re-settle Payment' : 'Reconfirmar Pago')} · {fmtBase(payableGrandTotal)}</span>
            </span>
            <button type="button" disabled={submitting} onClick={onClose} aria-label={c.backBtn} className="rounded-md p-1 text-muted-foreground hover:bg-muted"><X className="size-4" /></button>
          </div>
        </div>

        {checkoutError ? (
          <div role="alert" className="mb-3 rounded-lg border border-status-error-border bg-status-error-bg px-3 py-2 text-xs font-semibold text-status-error-text">
            {checkoutError}
          </div>
        ) : null}

        {!paymentProcessed || !hasActivePayments ? (
          <div role="status" className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-status-warning-border bg-status-warning-bg px-3 py-2 text-xs font-semibold text-status-warning-text">
            <span>
              {!paymentProcessed
                ? (locale === 'en' ? 'Total changed after Tax-Exempt toggle — return to Step 1 to settle updated total.' : 'El total cambió al alternar Exonerado — regresa al Paso 1 para confirmar el monto.')
                : (locale === 'en' ? 'At least one active payment is required — return to Step 1.' : 'Se requiere al menos un pago activo — regresa al Paso 1.')}
            </span>
            {onReturnToStep1 ? (
              <button type="button" onClick={onReturnToStep1} className="rounded-md border border-status-warning-border bg-card px-2.5 py-1 font-bold text-foreground hover:bg-muted">
                {locale === 'en' ? 'Back to Step 1 (Updated Total)' : 'Regresar a Paso 1 (Total actualizado)'}
              </button>
            ) : null}
          </div>
        ) : null}

        <div className="grid grid-cols-1 gap-3 md:grid-cols-[1.1fr_1fr]">
          <PosConfirmCustomerBox
            rpc={rpc} locale={locale} strings={c} localization={effective.commerce.localization}
            selectedCustomer={selectedCustomer} onSelectCustomer={onSelectCustomer}
            isTaxExempt={isTaxExempt} taxExemptCertRef={taxExemptCertRef}
            onToggleTaxExempt={onToggleTaxExempt} onChangeTaxExemptCert={onChangeTaxExemptCert}
          />

          <div className="flex flex-col justify-between gap-2.5 rounded-xl border border-border bg-muted/25 p-3 text-xs">
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <p className="font-bold text-foreground">{locale === 'en' ? 'POS RECEIPT PREVIEW' : 'Vista Previa del Recibo'} ({cart.length} {lineNoun})</p>
                <span className="font-mono text-[10px] text-muted-foreground uppercase">{effective.regionPack}</span>
              </div>
              <ul className="max-h-28 space-y-1 overflow-y-auto border-b border-border pb-2 font-mono text-[11px] tabular-nums">
                {cart.map((l) => (
                  <li key={l.productId} className="flex justify-between gap-2">
                    <span className="truncate font-sans">{l.qty}x {l.name}</span>
                    <span className="shrink-0 font-bold">{fmtBase(applyLineDiscountMinor(l.unitPriceMinor * l.qty, l.discountBps ?? 0))}</span>
                  </li>
                ))}
              </ul>

              <div className="space-y-0.5 font-mono text-[11px] tabular-nums">
                {isSeniat ? (
                  <>
                    {seniat.generalBaseMinor > 0 ? (<><div className="flex justify-between text-muted-foreground"><span>Subtotal General (16%):</span><span>{formatMinorUnits(usdToVesMinor(seniat.generalBaseMinor, rateMicros), secondaryCurrency ?? 'VES')}</span></div><div className="flex justify-between text-muted-foreground"><span>IVA General (16%):</span><span>{formatMinorUnits(usdToVesMinor(seniat.generalTaxMinor, rateMicros), secondaryCurrency ?? 'VES')}</span></div></>) : null}
                    {seniat.reducedBaseMinor > 0 ? (<><div className="flex justify-between text-muted-foreground"><span>Subtotal Reducido (8%):</span><span>{formatMinorUnits(usdToVesMinor(seniat.reducedBaseMinor, rateMicros), secondaryCurrency ?? 'VES')}</span></div><div className="flex justify-between text-muted-foreground"><span>IVA Reducido (8%):</span><span>{formatMinorUnits(usdToVesMinor(seniat.reducedTaxMinor, rateMicros), secondaryCurrency ?? 'VES')}</span></div></>) : null}
                    {seniat.exemptBaseMinor > 0 ? <div className="flex justify-between text-muted-foreground"><span>Subtotal Exento (0%):</span><span>{formatMinorUnits(usdToVesMinor(seniat.exemptBaseMinor, rateMicros), secondaryCurrency ?? 'VES')}</span></div> : null}
                    <div className="flex justify-between border-t border-border pt-1 font-bold text-foreground">
                      <span>Total IVA SENIAT:</span><span>{fmtPair(seniat.totalTaxMinor)}</span>
                    </div>
                  </>
                ) : (
                  <>
                    <div className="flex justify-between text-muted-foreground"><span>{r.subtotalExclTax}</span><span>{fmtPair(dynamicTaxBreakdown?.subtotalExclTaxMinor ?? seniat.subtotalExclTaxMinor)}</span></div>
                    {(dynamicTaxBreakdown?.buckets ?? []).filter((b) => b.taxMinor > 0).map((b) => (
                      <div key={b.code} className="flex justify-between text-muted-foreground"><span>{b.label}</span><span>{fmtPair(b.taxMinor)}</span></div>
                    ))}
                    {isTaxExempt ? <div className="flex justify-between text-status-success-text"><span>{r.taxExemptActive}{taxExemptCertRef ? ` (${taxExemptCertRef})` : ''}</span><span>{fmtPair(0)}</span></div> : null}
                  </>
                )}
                {tipMinor > 0 ? (
                  <div className="flex justify-between rounded bg-primary/10 px-1 py-0.5 font-semibold text-primary">
                    <span>{r.tipLabel}</span><span>{fmtPair(tipMinor)}</span>
                  </div>
                ) : null}
                {tenderSurchargeMinor > 0 ? (
                  <div className="flex justify-between text-status-warning-text">
                    <span>{tenderSurchargeLabel || r.surchargeLabel}</span><span>{fmtPair(tenderSurchargeMinor)}</span>
                  </div>
                ) : null}
                <div className="flex justify-between border-t border-border pt-1 text-sm font-extrabold text-primary">
                  <span>{locale === 'en' ? 'TOTAL PAID:' : 'TOTAL RECIBO:'}</span>
                  <span>{fmtPair(payableGrandTotal)}</span>
                </div>
              </div>

              {enabledMethods.length > 0 ? (
                <div className="rounded border border-border bg-background px-2 py-1.5 font-mono text-[10px] text-muted-foreground tabular-nums">
                  {locale === 'en' ? 'Paid via: ' : 'Pagos: '}{enabledMethods.map((m) => `${m.label}: ${m.amountInput}${m.reference ? ` (Ref ${m.reference})` : ''}`).join(' + ')}
                </div>
              ) : null}
            </div>

            <button type="button" disabled={submitting || !paymentProcessed || !hasActivePayments} onClick={onConfirmAndPrint} className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-lg bg-checkout px-4 text-xs font-bold text-checkout-foreground shadow-xs hover:opacity-95 disabled:opacity-45">
              <Printer className="size-4" /><span>{submitting ? c.processingBtn : c.confirmAndPrintBtn}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
