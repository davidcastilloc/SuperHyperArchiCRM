import { DEFAULT_CASH_CLOSING_CONFIG, type CommerceCashClosingConfig } from '@shac/kernel';
import { PosVirtualKeypad, SegmentedTabs } from '@shac/ui';
import { CheckCircle2, EyeOff, Lock, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useEffectiveCommerce, useLocale } from '../lib/marketProfile';
import {
  applyDenominationDelta,
  applyDenominationValue,
  buildBlindClosePayload,
  computeDeclaredTotalsByCurrency,
  getDenominationsForCurrency,
  type DenomCountsByCurrency,
  type VarianceChallengeInfo,
} from '../lib/posCashCount';
import type { CloseShiftPayload, ZReportSummary } from '../lib/posCheckoutHelpers';
import { getPosStrings } from '../lib/posLocale';
import { getPosClosingStrings } from '../lib/posLocaleClosing';
import { formatCompactMoney, formatMinorUnits, INPUT_CLS, parseMajorToMinor } from './phase2-format';
import { PosBlindDenominationGrid } from './PosBlindDenominationGrid';
import { PosVarianceGateCard } from './PosVarianceGateCard';
import { PosZReportView } from './PosZReportView';

export {
  applyDenominationDelta,
  applyDenominationValue,
  buildBlindClosePayload,
  computeDeclaredTotalsByCurrency,
  type DenomCountsByCurrency,
};

export function resolveClosingActiveTab(activeTab: string, activeCurrencies: readonly string[], activeBase: string): string {
  return activeTab === '__lump_sum__' || activeCurrencies.includes(activeTab) ? activeTab : (activeCurrencies[0] ?? activeBase);
}

export function shouldResetClosingState(wasOpen: boolean, isOpen: boolean): boolean {
  return wasOpen && !isOpen;
}

function appendClosingExtras(
  obs: string,
  extras: { cardTotal: string; transferTotal: string; pettyIn: string; pettyOut: string },
): string | undefined {
  const parts: string[] = [];
  if (obs.trim()) parts.push(obs.trim());
  const nonZero = (v: string) => parseMajorToMinor(v) > 0;
  if (nonZero(extras.cardTotal)) parts.push(`Tarjeta: ${extras.cardTotal}`);
  if (nonZero(extras.transferTotal)) parts.push(`Transf: ${extras.transferTotal}`);
  if (nonZero(extras.pettyIn) || nonZero(extras.pettyOut)) parts.push(`CajaChica: +${extras.pettyIn || '0'} / -${extras.pettyOut || '0'}`);
  return parts.length > 0 ? parts.join(' | ') : undefined;
}

interface PosCashClosingModalProps {
  open: boolean;
  onClose: () => void;
  registerId: string;
  cashierName: string;
  onConfirmClose: ((payload: CloseShiftPayload) => void) | ((counted: Record<string, number>) => void);
  submitting: boolean;
  lastClosedReport?: ZReportSummary | null;
  onClearReport?: () => void;
  currencies?: readonly string[];
  baseCurrency?: string;
  secondaryCurrency?: string | null;
  isDualCurrency?: boolean;
  varianceChallenge?: VarianceChallengeInfo | null;
  onRecount?: () => void;
  closeError?: string | null;
  recountAttempts?: number;
  cashClosingPolicy?: CommerceCashClosingConfig;
  initialDenomCounts?: DenomCountsByCurrency;
}

export interface PosCashClosingFormProps {
  activeBase: string;
  activeSec: string | null;
  activeDual: boolean;
  baseCounted: string;
  secCounted: string;
  onChangeBase: (val: string) => void;
  onChangeSec: (val: string) => void;
  onClose: () => void;
  onConfirmClose: (counted: Record<string, number>) => void;
  submitting: boolean;
  locale: 'es' | 'en';
  fmtAmt: (minor: number, cur: string) => string;
  confirmCloseLabel: string;
}

/** Pure form body for adaptive single-/dual-currency direct lump-sum cash closing counts. */
export function PosCashClosingForm({
  activeBase, activeSec, activeDual, baseCounted, secCounted, onChangeBase, onChangeSec,
  onClose, onConfirmClose, submitting, locale, fmtAmt, confirmCloseLabel,
}: PosCashClosingFormProps) {
  const baseMinor = parseMajorToMinor(baseCounted);
  const secMinor = activeDual ? parseMajorToMinor(secCounted) : 0;
  return (
    <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); onConfirmClose({ [activeBase]: baseMinor, ...(activeDual && activeSec ? { [activeSec]: secMinor } : {}) }); }}>
      <label className="block space-y-1 text-xs">
        <span className="font-medium text-muted-foreground">{locale === 'en' ? `Cash Counted in ${activeBase}` : `Efectivo contado en ${activeBase}`}</span>
        <input type="text" value={baseCounted} onChange={(e) => onChangeBase(e.target.value)} className={`${INPUT_CLS} w-full font-mono tabular-nums`} />
      </label>
      {activeDual && activeSec ? (
        <label className="block space-y-1 text-xs">
          <span className="font-medium text-muted-foreground">{locale === 'en' ? `Cash Counted in ${activeSec}` : `Efectivo / Caja contado en ${activeSec}`}</span>
          <input type="text" value={secCounted} onChange={(e) => onChangeSec(e.target.value)} className={`${INPUT_CLS} w-full font-mono tabular-nums`} />
        </label>
      ) : null}
      <div className="rounded-lg border border-border bg-muted/40 p-2.5 font-mono text-[11px] text-muted-foreground tabular-nums">
        {locale === 'en' ? 'Declared closing total' : 'Declaración final'}: {fmtAmt(baseMinor, activeBase)}
        {activeDual && activeSec ? ` + ${fmtAmt(secMinor, activeSec)}` : ''}
      </div>
      <div className="flex gap-2">
        <button type="button" disabled={submitting} onClick={onClose} className="inline-flex h-10 flex-1 items-center justify-center rounded-lg border border-border bg-background text-xs font-medium hover:bg-muted disabled:opacity-45">{locale === 'en' ? 'Cancel' : 'Cancelar'}</button>
        <button type="submit" disabled={submitting} className="inline-flex h-10 flex-1 items-center justify-center gap-1.5 rounded-lg bg-checkout text-xs font-semibold text-checkout-foreground hover:opacity-90 disabled:opacity-45">
          <Lock className="size-3.5" /><span>{submitting ? (locale === 'en' ? 'Closing...' : 'Cerrando...') : confirmCloseLabel}</span>
        </button>
      </div>
    </form>
  );
}

/** Adaptive single-/dual-currency blind cash-closing modal with non-cash & petty cash totals (Z-Report). */
export function PosCashClosingModal({
  open, onClose, registerId, cashierName, onConfirmClose, submitting, lastClosedReport, onClearReport,
  currencies, baseCurrency, secondaryCurrency, isDualCurrency, varianceChallenge, onRecount, closeError,
  recountAttempts = 0, cashClosingPolicy, initialDenomCounts,
}: PosCashClosingModalProps) {
  const effective = useEffectiveCommerce();
  const [locale] = useLocale();
  const z = getPosStrings(locale).zReport;
  const c = getPosClosingStrings(locale);
  const policy = cashClosingPolicy ?? effective.commerce.cashClosing ?? DEFAULT_CASH_CLOSING_CONFIG;

  const activeBase = baseCurrency ?? effective.currency.baseCurrency;
  const activeSec = secondaryCurrency !== undefined ? secondaryCurrency : effective.secondaryCurrency;
  const activeDual = isDualCurrency ?? Boolean(effective.isDualCurrency && activeSec);
  const activeCurrencies = currencies && currencies.length > 0 ? currencies : activeDual && activeSec ? [activeBase, activeSec] : [activeBase];

  const [activeTab, setActiveTab] = useState<string>(() => activeCurrencies[0] ?? activeBase);
  const [denomCounts, setDenomCounts] = useState<DenomCountsByCurrency>(() => initialDenomCounts ?? {});
  const [selectedDenomByCur, setSelectedDenomByCur] = useState<Record<string, string>>({});
  const [baseCounted, setBaseCounted] = useState('0.00');
  const [secCounted, setSecCounted] = useState('0.00');
  const [cardTotal, setCardTotal] = useState('0.00');
  const [transferTotal, setTransferTotal] = useState('0.00');
  const [pettyIn, setPettyIn] = useState('0.00');
  const [pettyOut, setPettyOut] = useState('0.00');
  const [observations, setObservations] = useState('');
  const [supervisorPin, setSupervisorPin] = useState('');
  const wasOpenRef = useRef(open);

  useEffect(() => {
    if (shouldResetClosingState(wasOpenRef.current, open)) {
      setDenomCounts({}); setSelectedDenomByCur({}); setBaseCounted('0.00'); setSecCounted('0.00');
      setCardTotal('0.00'); setTransferTotal('0.00'); setPettyIn('0.00'); setPettyOut('0.00');
      setObservations(''); setSupervisorPin(''); setActiveTab(activeCurrencies[0] ?? activeBase);
    }
    wasOpenRef.current = open;
  }, [open, activeCurrencies, activeBase]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !submitting) { onClearReport?.(); onClose(); } };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, submitting, onClose, onClearReport]);

  if (!open) return null;

  const effectiveTab = resolveClosingActiveTab(activeTab, activeCurrencies, activeBase);
  const isLumpSum = effectiveTab === '__lump_sum__';
  const currentCur = isLumpSum ? activeBase : effectiveTab;
  const denomsForCur = getDenominationsForCurrency(currentCur);
  const selectedDenomKey = selectedDenomByCur[currentCur] ?? String(denomsForCur[0]?.minor ?? 10000);
  const activeCounts = denomCounts[currentCur] ?? {};
  const declaredTotals = computeDeclaredTotalsByCurrency(denomCounts, activeCurrencies);
  const fmtAmt = (minor: number, cur: string) => (activeDual ? formatMinorUnits(minor, cur) : formatCompactMoney(minor, cur));
  const submitClose = (payload: CloseShiftPayload) => (onConfirmClose as (p: CloseShiftPayload) => void)(payload);
  const gateActive = policy.enableRecountGate || policy.requireSupervisorPinOnVariance || policy.requireReasonOnVariance;
  const tabs = [
    ...activeCurrencies.map((cur) => ({ id: cur, label: locale === 'en' ? `Cash ${cur}` : `Efectivo ${cur}` })),
    { id: '__lump_sum__', label: c.screen4a.lumpSumMode },
  ];
  const mergedObs = appendClosingExtras(observations, { cardTotal, transferTotal, pettyIn, pettyOut });

  const nonCashAndPettyStrip = (
    <div className="grid grid-cols-2 gap-2 rounded-lg border border-border bg-muted/25 p-2.5 sm:grid-cols-4">
      <label className="space-y-0.5 text-[11px]"><span className="font-medium text-muted-foreground">{locale === 'en' ? `Card (${activeBase})` : `Tarjeta (${activeBase})`}</span><input value={cardTotal} onChange={(e) => setCardTotal(e.target.value)} className={`${INPUT_CLS} h-8 w-full font-mono text-xs tabular-nums`} /></label>
      <label className="space-y-0.5 text-[11px]"><span className="font-medium text-muted-foreground">{locale === 'en' ? `Transfer (${activeBase})` : `Transferencia (${activeBase})`}</span><input value={transferTotal} onChange={(e) => setTransferTotal(e.target.value)} className={`${INPUT_CLS} h-8 w-full font-mono text-xs tabular-nums`} /></label>
      <label className="space-y-0.5 text-[11px]"><span className="font-medium text-muted-foreground">{locale === 'en' ? 'Cash In (+)' : 'Entradas Efectivo (+)'}</span><input value={pettyIn} onChange={(e) => setPettyIn(e.target.value)} className={`${INPUT_CLS} h-8 w-full font-mono text-xs tabular-nums`} /></label>
      <label className="space-y-0.5 text-[11px]"><span className="font-medium text-muted-foreground">{locale === 'en' ? 'Cash Out (-)' : 'Salidas Efectivo (-)'}</span><input value={pettyOut} onChange={(e) => setPettyOut(e.target.value)} className={`${INPUT_CLS} h-8 w-full font-mono text-xs tabular-nums`} /></label>
    </div>
  );

  return (
    <div role="dialog" aria-modal="true" aria-label={z.closingTitle} className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4">
      <div className="max-h-[92vh] w-full max-w-[940px] overflow-y-auto rounded-2xl border border-border bg-card p-5 shadow-xl">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
          <div className="flex items-center gap-2.5">
            <span className="inline-flex size-9 items-center justify-center rounded-xl border border-border bg-muted/40 text-primary"><Lock className="size-4" /></span>
            <div>
              <h3 className="text-sm font-bold text-foreground">{lastClosedReport ? `${c.screen4c.title} · ${registerId}` : `${c.screen4a.modalTitle} · ${registerId}`}</h3>
              <p className="text-[11px] text-muted-foreground">{z.cashierLabel}: {cashierName}</p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {!lastClosedReport ? (
              <span className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold ${policy.blindMode ? 'border-status-warning-border bg-status-warning-bg text-status-warning-text' : 'border-border bg-muted text-muted-foreground'}`}>
                {policy.blindMode ? <EyeOff className="size-3.5" /> : null}
                <span>{policy.blindMode ? c.screen4a.blindBadge : c.screen4a.standardBadge}</span>
              </span>
            ) : null}
            <button type="button" disabled={submitting} onClick={() => { onClearReport?.(); onClose(); }} aria-label={z.closeBtn} className="rounded-md p-1.5 text-muted-foreground hover:bg-muted disabled:opacity-40"><X className="size-4" /></button>
          </div>
        </div>

        {lastClosedReport ? (
          <PosZReportView report={lastClosedReport} activeCurrencies={activeCurrencies} locale={locale} isDualCurrency={activeDual} onClose={() => { onClearReport?.(); onClose(); }} />
        ) : (
          <div className="space-y-4">
            <SegmentedTabs tabs={tabs} activeId={effectiveTab} onSelect={(tab) => { if (!varianceChallenge) setActiveTab(tab); }} />
            {nonCashAndPettyStrip}
            {isLumpSum ? (
              <div className="mx-auto max-w-md space-y-3">
                {varianceChallenge ? (
                  <PosVarianceGateCard
                    challenge={varianceChallenge} reason={observations} onChangeReason={setObservations}
                    supervisorPin={supervisorPin} onChangeSupervisorPin={setSupervisorPin}
                    onRecount={() => { setSupervisorPin(''); onRecount?.(); }}
                    onConfirm={() => submitClose({
                      counted: { [activeBase]: parseMajorToMinor(baseCounted), ...(activeDual && activeSec ? { [activeSec]: parseMajorToMinor(secCounted) } : {}) },
                      confirmVariance: true,
                      ...(mergedObs ? { observations: mergedObs } : {}),
                      ...(supervisorPin.trim() ? { supervisorPin: supervisorPin.trim() } : {}),
                      recountAttempts,
                    })}
                    submitting={submitting} error={closeError} strings={c.screen4b} locale={locale}
                  />
                ) : (
                  <>
                    <PosCashClosingForm
                      activeBase={activeBase} activeSec={activeSec ?? null} activeDual={activeDual}
                      baseCounted={baseCounted} secCounted={secCounted} onChangeBase={setBaseCounted} onChangeSec={setSecCounted}
                      onClose={onClose} submitting={submitting} locale={locale} fmtAmt={fmtAmt}
                      confirmCloseLabel={policy.blindMode ? c.screen4a.submitBlindBtn : c.screen4a.submitRevealBtn}
                      onConfirmClose={(counted) => submitClose({ counted, confirmVariance: !gateActive, ...(mergedObs ? { observations: mergedObs } : {}), recountAttempts })}
                    />
                    {closeError ? <div role="alert" className="rounded-lg border border-status-error-border bg-status-error-bg px-3 py-2 text-xs font-semibold text-status-error-text">{closeError}</div> : null}
                  </>
                )}
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-[1.45fr_1fr]">
                <div className="space-y-3">
                  <PosBlindDenominationGrid
                    currency={currentCur} locale={locale} counts={activeCounts} selectedDenomKey={selectedDenomKey}
                    onSelectDenom={(key) => setSelectedDenomByCur((prev) => ({ ...prev, [currentCur]: key }))}
                    onDeltaDenom={(key, delta) => { setSelectedDenomByCur((prev) => ({ ...prev, [currentCur]: key })); setDenomCounts((prev) => applyDenominationDelta(prev, currentCur, key, delta)); }}
                    strings={c.screen4a}
                  />
                  {activeCurrencies.length > 1 ? (
                    <div className="flex flex-wrap gap-2">
                      {activeCurrencies.filter((cur) => cur !== currentCur).map((cur) => (
                        <span key={cur} className="inline-flex items-center gap-1.5 rounded-full border border-status-success-border bg-status-success-bg px-3 py-1 font-mono text-xs font-semibold text-status-success-text tabular-nums">
                          <CheckCircle2 className="size-3.5" /><span>{cur}: {fmtAmt(declaredTotals[cur] ?? 0, cur)}</span>
                        </span>
                      ))}
                    </div>
                  ) : null}
                </div>
                <div className="space-y-3">
                  <div className="rounded-xl border border-border bg-muted/30 p-3">
                    <span className="block text-[11px] font-semibold tracking-wide text-muted-foreground">{(policy.blindMode ? c.screen4a.declaredTotalLabel : (locale === 'en' ? 'Declared Total' : 'Total Declarado')).toUpperCase()}:</span>
                    <div className="mt-1 flex flex-wrap items-baseline justify-between gap-2 font-mono text-lg font-bold text-foreground tabular-nums">
                      {activeCurrencies.map((cur) => <span key={cur}>{fmtAmt(declaredTotals[cur] ?? 0, cur)}</span>)}
                    </div>
                  </div>
                  {varianceChallenge ? (
                    <PosVarianceGateCard
                      challenge={varianceChallenge} reason={observations} onChangeReason={setObservations}
                      supervisorPin={supervisorPin} onChangeSupervisorPin={setSupervisorPin}
                      onRecount={() => { setSupervisorPin(''); onRecount?.(); }}
                      onConfirm={() => submitClose(buildBlindClosePayload({ countsByCurrency: denomCounts, currencies: activeCurrencies, observations: mergedObs ?? '', supervisorPin, policy, recountAttempts, confirmVarianceOverride: true }))}
                      submitting={submitting} error={closeError} strings={c.screen4b} locale={locale}
                    />
                  ) : (
                    <>
                      <PosVirtualKeypad
                        key={`${currentCur}:${selectedDenomKey}`} value={String(activeCounts[selectedDenomKey] ?? 0)}
                        replaceOnFirstInput={true} submitLabel={locale === 'en' ? 'Apply' : 'Aplicar'}
                        onChange={(next) => setDenomCounts((prev) => applyDenominationValue(prev, currentCur, selectedDenomKey, next))}
                        onSubmit={() => {
                          const idx = denomsForCur.findIndex((d) => String(d.minor) === selectedDenomKey);
                          const nextDenom = denomsForCur[(idx + 1) % denomsForCur.length];
                          if (nextDenom) setSelectedDenomByCur((prev) => ({ ...prev, [currentCur]: String(nextDenom.minor) }));
                        }}
                      />
                      <input type="text" value={observations} onChange={(e) => setObservations(e.target.value)} placeholder={c.screen4a.observationsPlaceholder} className={`${INPUT_CLS} h-10 w-full text-xs`} />
                      {closeError ? <div role="alert" className="rounded-lg border border-status-error-border bg-status-error-bg px-3 py-2 text-xs font-semibold text-status-error-text">{closeError}</div> : null}
                      <button type="button" disabled={submitting} onClick={() => submitClose(buildBlindClosePayload({ countsByCurrency: denomCounts, currencies: activeCurrencies, observations: mergedObs ?? '', policy, recountAttempts }))} className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-lg bg-checkout px-4 text-xs font-bold text-checkout-foreground shadow-xs hover:opacity-95 disabled:opacity-45">
                        <Lock className="size-4" /><span>{submitting ? c.screen4a.submittingBtn : (policy.blindMode ? c.screen4a.submitBlindBtn : c.screen4a.submitRevealBtn)}</span>
                      </button>
                      <button type="button" disabled={submitting} onClick={onClose} className="inline-flex min-h-10 w-full items-center justify-center rounded-lg border border-border bg-background text-xs font-medium hover:bg-muted disabled:opacity-45">{c.screen4a.cancelBtn}</button>
                    </>
                  )}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
