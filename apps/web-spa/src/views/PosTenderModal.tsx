import { ArrowRight, Calculator, CheckCircle2, Wallet, X, Zap } from 'lucide-react';
import { useEffect, useState } from 'react';
import { PosVirtualKeypad } from '@shac/ui';
import { useEffectiveCommerce, useLocale } from '../lib/marketProfile';
import { getPosStrings } from '../lib/posLocale';
import {
  computeMethodRemainingMinor,
  computeMultiMethodSummaryMinor,
  computePreTaxTipMinor,
  computeTenderSurchargeMinor,
  createDefaultPaymentMethods,
  type PosPaymentMethodDraft,
  type PosPaymentMethodKey,
} from '../lib/posTaxAndTender';
import { formatBpsLabel, formatCompactMoney, formatMinorToInput, formatMinorUnits, INPUT_CLS, parseMajorToMinor, usdToVesMinor } from './phase2-format';
import { PosTipSelectorStrip } from './PosTipAndHeaderStrip';

export interface PosTenderModalProps {
  open: boolean;
  onClose: () => void;
  totalUsdMinor: number;
  rateMicros: number;
  usdInput: string;
  vesInput: string;
  onUsdChange: (next: string) => void;
  onVesChange: (next: string) => void;
  onFillRestante: () => void;
  onConfirmCheckout: () => void;
  submitting: boolean;
  usdMethod?: 'USD_CASH' | 'ZELLE' | 'POS_DEBIT';
  onChangeUsdMethod?: (method: 'USD_CASH' | 'ZELLE' | 'POS_DEBIT') => void;
  methods?: PosPaymentMethodDraft[];
  onChangeMethods?: (next: PosPaymentMethodDraft[]) => void;
  onConfirmPaymentStep?: () => void;
  subtotalExclTaxMinor?: number;
  taxTotalMinor?: number;
  tipMinor?: number;
  tipBps?: number;
  customTipInput?: string;
  onSelectTipBps?: (bps: number) => void;
  onChangeCustomTip?: (val: string) => void;
}

const QUICK_BILLS_MINOR = [100, 500, 1000, 2000, 5000, 10000] as const;

/** Step 1 Adaptive Multi-Method Tender Modal with Optional Pre-Tax Tips & Per-Method Surcharges (Stitch 3F). */
export function PosTenderModal({
  open, onClose, totalUsdMinor, rateMicros, onUsdChange, onVesChange, onConfirmCheckout, submitting,
  methods: controlledMethods, onChangeMethods, onConfirmPaymentStep,
  subtotalExclTaxMinor, taxTotalMinor, tipMinor, tipBps, customTipInput, onSelectTipBps, onChangeCustomTip,
}: PosTenderModalProps) {
  const effective = useEffectiveCommerce();
  const [locale] = useLocale();
  const strings = getPosStrings(locale);
  const t = strings.tender;

  const [localMethods, setLocalMethods] = useState<PosPaymentMethodDraft[]>(() => createDefaultPaymentMethods());
  const methods = controlledMethods ?? localMethods;
  const [activeKey, setActiveKey] = useState<PosPaymentMethodKey>(() => methods[0]?.key ?? 'USD_CASH');
  const [localTipBps, setLocalTipBps] = useState(0);
  const [localCustomTip, setLocalCustomTip] = useState('');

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
  const fmtBase = (minor: number) => (showDual ? formatMinorUnits(minor, baseCurrency) : formatCompactMoney(minor, baseCurrency));

  const resolvedSubtotalExclTax = subtotalExclTaxMinor ?? totalUsdMinor;
  const activeTipBps = tipBps ?? localTipBps;
  const activeCustomTip = customTipInput ?? localCustomTip;
  const handleSelectTipBps = onSelectTipBps ?? setLocalTipBps;
  const handleChangeCustomTip = onChangeCustomTip ?? setLocalCustomTip;
  const resolvedTipMinor = effective.commerce.tipping.enabled
    ? (tipMinor ?? computePreTaxTipMinor(resolvedSubtotalExclTax, activeTipBps, activeCustomTip.trim() ? parseMajorToMinor(activeCustomTip) : undefined))
    : 0;

  const surcharge = computeTenderSurchargeMinor(methods, rateMicros, baseCurrency);
  const payableBaseMinor = totalUsdMinor + resolvedTipMinor + surcharge.totalSurchargeBaseMinor;
  const payableSecMinor = showDual && secondaryCurrency ? usdToVesMinor(payableBaseMinor, rateMicros) : 0;

  function syncLegacyAndSet(next: PosPaymentMethodDraft[]) {
    if (onChangeMethods) onChangeMethods(next);
    else setLocalMethods(next);
    const sumBase = next.filter((m) => m.enabled && m.currency === baseCurrency).reduce((acc, m) => acc + parseMajorToMinor(m.amountInput), 0);
    const sumSec = next.filter((m) => m.enabled && m.currency !== baseCurrency).reduce((acc, m) => acc + parseMajorToMinor(m.amountInput), 0);
    onUsdChange(formatMinorToInput(sumBase));
    onVesChange(formatMinorToInput(sumSec));
  }

  function toggleMethod(key: PosPaymentMethodKey) {
    const next = methods.map((m) => (m.key === key ? { ...m, enabled: !m.enabled, amountInput: !m.enabled ? m.amountInput : '0.00' } : m));
    setActiveKey(key);
    syncLegacyAndSet(next);
  }

  function updateMethodAmount(key: PosPaymentMethodKey, amountInput: string) {
    const next = methods.map((m) => (m.key === key ? { ...m, enabled: true, amountInput } : m));
    setActiveKey(key);
    syncLegacyAndSet(next);
  }

  function updateMethodRef(key: PosPaymentMethodKey, reference: string) {
    syncLegacyAndSet(methods.map((m) => (m.key === key ? { ...m, reference } : m)));
  }

  function fillMethodRestante(key: PosPaymentMethodKey) {
    const fill = computeMethodRemainingMinor(methods, key, payableBaseMinor, rateMicros, baseCurrency);
    const next = methods.map((m) => (m.key === key ? { ...m, enabled: true, amountInput: fill.formattedInput } : m));
    setActiveKey(key);
    syncLegacyAndSet(next);
  }

  const summary = computeMultiMethodSummaryMinor(methods, payableBaseMinor, rateMicros, baseCurrency);
  const safeMethods = methods.length > 0 ? methods : createDefaultPaymentMethods();
  const activeMethod = safeMethods.find((m) => m.key === activeKey) ?? safeMethods[0]!;
  const hasPositivePayment = methods.some((m) => m.enabled && parseMajorToMinor(m.amountInput) > 0);
  const canConfirmTender = summary.isSettled && hasPositivePayment;
  const quickBillTarget =
    (activeMethod.currency === baseCurrency && (activeMethod.key.includes('CASH') || activeMethod.key === 'EFECTIVO')
      ? activeMethod
      : safeMethods.find((m) => m.currency === baseCurrency && (m.key.includes('CASH') || m.key === 'EFECTIVO'))) ?? activeMethod;

  return (
    <div role="dialog" aria-modal="true" aria-label={t.stepTitle} className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-3">
      <div className="w-full max-w-3xl rounded-xl border border-border bg-card p-4 shadow-2xl">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-border pb-2.5">
          <div className="flex items-center gap-2">
            <Wallet className="size-4 text-primary" />
            <div>
              <h3 className="text-sm font-bold text-foreground">{t.stepTitle}</h3>
              <p className="text-[11px] text-muted-foreground">{t.stepSubtitle}</p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {subtotalExclTaxMinor !== undefined || taxTotalMinor !== undefined ? (
              <span className="rounded-full border border-primary/25 bg-primary/5 px-2.5 py-0.5 font-mono text-[11px] font-semibold text-primary tabular-nums">
                Subtotal {fmtBase(resolvedSubtotalExclTax)} · {locale === 'en' ? 'Tax' : 'IVA'} {fmtBase(taxTotalMinor ?? 0)}
              </span>
            ) : null}
            <button type="button" disabled={submitting} onClick={onClose} aria-label={t.cancelBtn} className="rounded-md p-1 text-muted-foreground hover:bg-muted disabled:opacity-40">
              <X className="size-4" />
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 md:grid-cols-[1.35fr_1fr]">
          <div className="flex flex-col justify-between gap-2">
            {effective.commerce.tipping.enabled ? (
              <PosTipSelectorStrip
                tipping={effective.commerce.tipping}
                subtotalExclTaxMinor={resolvedSubtotalExclTax}
                baseCurrency={baseCurrency}
                selectedTipBps={activeTipBps}
                customTipInput={activeCustomTip}
                onSelectTipBps={handleSelectTipBps}
                onChangeCustomTip={handleChangeCustomTip}
                strings={t}
              />
            ) : null}

            <div className="flex items-center justify-between rounded-lg border border-border bg-muted/40 px-3 py-1.5 font-mono tabular-nums">
              <span className="text-[11px] font-bold uppercase text-muted-foreground">{t.amountDue}</span>
              <div className="text-right">
                <span className="text-base font-extrabold text-foreground">{showDual ? formatMinorUnits(payableBaseMinor, baseCurrency) : `${formatCompactMoney(payableBaseMinor, baseCurrency)} ${baseCurrency}`}</span>
                {showDual && secondaryCurrency ? <span className="ml-1.5 text-xs font-bold text-primary">· {formatMinorUnits(payableSecMinor, secondaryCurrency)}</span> : null}
              </div>
            </div>

            <div className="space-y-1.5">
              {methods.map((m) => {
                const isFocused = activeKey === m.key;
                const minorVal = parseMajorToMinor(m.amountInput);
                const secEquiv = showDual && m.currency === baseCurrency ? usdToVesMinor(minorVal, rateMicros) : 0;
                return (
                  <div key={m.key} className={`rounded-lg border p-2 transition-colors ${isFocused ? 'border-primary bg-primary/5' : m.enabled ? 'border-border bg-background' : 'border-border/70 bg-muted/20'}`}>
                    <div className="flex items-center gap-2">
                      <input type="checkbox" aria-label={m.label} checked={m.enabled} onChange={() => toggleMethod(m.key)} className="size-4 accent-primary" />
                      <button type="button" onClick={() => setActiveKey(m.key)} className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5 text-left text-xs font-bold text-foreground">
                        <span className="truncate">{m.label}</span>
                        {(m.tenderTaxBps ?? 0) > 0 ? (
                          <span className="rounded border border-status-warning-border bg-status-warning-bg px-1.5 py-0.5 font-mono text-[11px] font-bold text-status-warning-text tabular-nums">
                            {m.tenderTaxLabel ?? `+${formatBpsLabel(m.tenderTaxBps!)}%`}
                          </span>
                        ) : null}
                        {showDual && secondaryCurrency && m.currency === baseCurrency && minorVal > 0 ? (
                          <span className="font-mono text-[11px] font-semibold text-primary tabular-nums">(≈ {formatMinorUnits(secEquiv, secondaryCurrency)})</span>
                        ) : null}
                      </button>
                      {(m.reference !== undefined || m.requiresReference) && m.enabled ? (
                        <input type="text" value={m.reference ?? ''} onChange={(e) => updateMethodRef(m.key, e.target.value)} placeholder={t.referencePlaceholder} aria-label={`${t.referencePlaceholder} ${m.label}`} className="h-8 w-20 rounded border border-input bg-background px-1.5 font-mono text-[11px]" />
                      ) : null}
                      <input type="text" aria-label={m.label} value={m.amountInput} onFocus={() => setActiveKey(m.key)} onChange={(e) => updateMethodAmount(m.key, e.target.value)} className={`${INPUT_CLS} h-8 w-24 text-right font-mono text-xs font-bold tabular-nums`} />
                      <button type="button" onClick={() => fillMethodRestante(m.key)} className="inline-flex h-8 shrink-0 items-center gap-1 rounded-md border border-primary/40 bg-primary/10 px-2 font-mono text-[11px] font-bold text-primary hover:bg-primary/20">
                        <Calculator className="size-3" /><span>{t.restanteBtn}</span>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>

            {surcharge.totalSurchargeBaseMinor > 0 ? (
              <div className="flex items-center justify-between rounded-lg border border-status-warning-border bg-status-warning-bg px-2.5 py-1 font-mono text-[11px] font-bold text-status-warning-text tabular-nums">
                <span>{t.surchargeSummaryTitle} ({surcharge.byMethod.map((b) => b.label).join(', ')})</span>
                <span>+{formatMinorUnits(surcharge.totalSurchargeBaseMinor, baseCurrency)}</span>
              </div>
            ) : null}

            <div className="grid grid-cols-3 gap-2 rounded-lg border border-border bg-muted/40 p-2.5 font-mono text-xs tabular-nums">
              <div>
                <span className="block text-[11px] text-muted-foreground">{t.paidLabel}</span>
                <span className="font-bold text-foreground">{fmtBase(summary.totalPaidUsdEquivMinor)}</span>
                {showDual && secondaryCurrency ? <span className="block text-[11px] text-muted-foreground">{formatMinorUnits(summary.totalPaidVesEquivMinor, secondaryCurrency)}</span> : null}
              </div>
              <div>
                <span className="block text-[11px] text-muted-foreground">{t.remainingLabel}</span>
                <span className={`font-bold ${summary.remainingUsdMinor > 0 ? 'text-status-warning-text' : 'text-status-success-text'}`}>{fmtBase(summary.remainingUsdMinor)}</span>
                {showDual && secondaryCurrency ? <span className="block text-[11px] text-muted-foreground">{formatMinorUnits(summary.remainingVesMinor, secondaryCurrency)}</span> : null}
              </div>
              <div>
                <span className="block text-[11px] text-muted-foreground">{t.changeLabel}</span>
                <span className="font-bold text-status-success-text">{fmtBase(summary.changeUsdMinor)}</span>
                {showDual && secondaryCurrency ? <span className="block text-[11px] text-status-success-text">{formatMinorUnits(summary.changeVesMinor, secondaryCurrency)}</span> : null}
              </div>
            </div>
          </div>

          <div className="flex flex-col justify-between gap-2.5">
            <div className="flex flex-wrap gap-1">
              <button type="button" onClick={() => fillMethodRestante(activeMethod.key)} className="min-h-8 rounded-md border border-primary/40 bg-primary/10 px-2 font-mono text-[11px] font-bold text-primary hover:bg-primary/15">
                {locale === 'en' ? `Exact (${activeMethod.currency})` : `Exacto (${activeMethod.currency})`}
              </button>
              {QUICK_BILLS_MINOR.map((minor) => (
                <button key={minor} type="button" onClick={() => updateMethodAmount(quickBillTarget.key, formatMinorToInput(minor))} className="min-h-8 rounded-md border border-border bg-background px-2 font-mono text-[11px] font-semibold hover:bg-muted">
                  {baseCurrency === 'USD' ? `$${minor / 100}` : `${baseCurrency} ${minor / 100}`}
                </button>
              ))}
            </div>

            <PosVirtualKeypad
              value={activeMethod.amountInput}
              replaceOnFirstInput={true}
              submitLabel={locale === 'en' ? 'Apply' : 'Aplicar'}
              onChange={(next) => updateMethodAmount(activeMethod.key, next)}
              onSubmit={() => {
                if (canConfirmTender && !submitting) {
                  if (onConfirmPaymentStep) onConfirmPaymentStep();
                  else onConfirmCheckout();
                }
              }}
            />

            <div className="space-y-1.5">
              <button type="button" disabled={submitting || !canConfirmTender} onClick={() => (onConfirmPaymentStep ? onConfirmPaymentStep() : onConfirmCheckout())} className="inline-flex min-h-11 w-full items-center justify-center gap-1.5 rounded-lg bg-checkout px-3 text-xs font-bold text-checkout-foreground shadow-xs hover:opacity-95 disabled:opacity-45">
                <CheckCircle2 className="size-4" /><span>{t.confirmStep1Btn}</span><ArrowRight className="size-3.5" />
              </button>
              <button type="button" disabled={submitting || !canConfirmTender} onClick={onConfirmCheckout} className="inline-flex min-h-9 w-full items-center justify-center gap-1.5 rounded-lg border border-primary/40 bg-primary/10 px-3 text-xs font-bold text-primary hover:bg-primary/20 disabled:opacity-45">
                <Zap className="size-3.5" />
                <span>{submitting ? strings.confirm.processingBtn : `${t.expressCheckoutBtn} (${effective.commerce.localization.anonymousCustomerLabel})`}</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
