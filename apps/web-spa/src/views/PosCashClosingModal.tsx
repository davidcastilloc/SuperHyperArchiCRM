import { Lock, Printer, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useEffectiveCommerce, useLocale } from '../lib/marketProfile';
import { getPosStrings } from '../lib/posLocale';
import type { ZReportSummary } from '../lib/usePosShiftAndCheckout';
import { formatCompactMoney, formatMinorUnits, INPUT_CLS, parseMajorToMinor } from './phase2-format';

interface PosCashClosingModalProps {
  open: boolean;
  onClose: () => void;
  registerId: string;
  cashierName: string;
  onConfirmClose: (counted: Record<string, number>) => void;
  submitting: boolean;
  lastClosedReport?: ZReportSummary | null;
  onClearReport?: () => void;
  currencies?: readonly string[];
  baseCurrency?: string;
  secondaryCurrency?: string | null;
  isDualCurrency?: boolean;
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

/** Pure form body for adaptive single-/dual-currency cash closing counts. */
export function PosCashClosingForm({
  activeBase, activeSec, activeDual, baseCounted, secCounted,
  onChangeBase, onChangeSec, onClose, onConfirmClose, submitting,
  locale, fmtAmt, confirmCloseLabel,
}: PosCashClosingFormProps) {
  const baseMinor = parseMajorToMinor(baseCounted);
  const secMinor = activeDual ? parseMajorToMinor(secCounted) : 0;

  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        onConfirmClose({
          [activeBase]: baseMinor,
          ...(activeDual && activeSec ? { [activeSec]: secMinor } : {}),
        });
      }}
    >
      <label className="block space-y-1 text-xs">
        <span className="font-medium text-muted-foreground">
          {locale === 'en' ? `Cash Counted in ${activeBase}` : `Efectivo contado en ${activeBase}`}
        </span>
        <input
          type="text"
          value={baseCounted}
          onChange={(e) => onChangeBase(e.target.value)}
          className={`${INPUT_CLS} w-full font-mono tabular-nums`}
        />
      </label>
      {activeDual && activeSec ? (
        <label className="block space-y-1 text-xs">
          <span className="font-medium text-muted-foreground">
            {locale === 'en' ? `Cash Counted in ${activeSec}` : `Efectivo / Caja contado en ${activeSec}`}
          </span>
          <input
            type="text"
            value={secCounted}
            onChange={(e) => onChangeSec(e.target.value)}
            className={`${INPUT_CLS} w-full font-mono tabular-nums`}
          />
        </label>
      ) : null}
      <div className="rounded-lg border border-border bg-muted/40 p-2.5 font-mono text-[11px] text-muted-foreground tabular-nums">
        {locale === 'en' ? 'Declared closing total' : 'Declaración final'}: {fmtAmt(baseMinor, activeBase)}
        {activeDual && activeSec ? ` + ${fmtAmt(secMinor, activeSec)}` : ''}
      </div>
      <div className="flex gap-2">
        <button
          type="button"
          disabled={submitting}
          onClick={onClose}
          className="inline-flex h-9 flex-1 items-center justify-center rounded-md border border-border bg-background text-xs font-medium hover:bg-muted disabled:opacity-45"
        >
          {locale === 'en' ? 'Cancel' : 'Cancelar'}
        </button>
        <button
          type="submit"
          disabled={submitting}
          className="inline-flex h-9 flex-1 items-center justify-center gap-1.5 rounded-md bg-primary text-xs font-semibold text-primary-foreground hover:opacity-90 disabled:opacity-45"
        >
          <Lock className="size-3.5" />
          <span>{submitting ? (locale === 'en' ? 'Closing...' : 'Cerrando...') : confirmCloseLabel}</span>
        </button>
      </div>
    </form>
  );
}

/** Adaptive single-/dual-currency cash-closing denomination/count & Z-report modal. */
export function PosCashClosingModal({
  open, onClose, registerId, cashierName, onConfirmClose, submitting,
  lastClosedReport, onClearReport, currencies, baseCurrency, secondaryCurrency, isDualCurrency,
}: PosCashClosingModalProps) {
  const effective = useEffectiveCommerce();
  const [locale] = useLocale();
  const z = getPosStrings(locale).zReport;

  const activeBase = baseCurrency ?? effective.currency.baseCurrency;
  const activeSec = secondaryCurrency !== undefined ? secondaryCurrency : effective.secondaryCurrency;
  const activeDual = isDualCurrency ?? Boolean(effective.isDualCurrency && activeSec);
  const activeCurrencies = currencies && currencies.length > 0
    ? currencies
    : activeDual && activeSec
      ? [activeBase, activeSec]
      : [activeBase];

  const [baseCounted, setBaseCounted] = useState('0.00');
  const [secCounted, setSecCounted] = useState('0.00');

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !submitting) {
        onClearReport?.();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, submitting, onClose, onClearReport]);

  if (!open) return null;

  const fmtAmt = (minor: number, cur: string) =>
    activeDual ? formatMinorUnits(minor, cur) : formatCompactMoney(minor, cur);

  return (
    <div role="dialog" aria-modal="true" aria-label={z.closingTitle} className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4">
      <div className="w-full max-w-md rounded-xl border border-border bg-card p-5 shadow-xl">
        <div className="mb-3 flex items-center justify-between border-b border-border pb-2.5">
          <div className="flex items-center gap-2">
            <Lock className="size-4 text-primary" />
            <div>
              <h3 className="text-sm font-semibold">
                {lastClosedReport ? `${z.reportTitle} · ${registerId}` : `${z.closingTitle} · ${registerId}`}
              </h3>
              <p className="text-[11px] text-muted-foreground">{z.cashierLabel}: {cashierName}</p>
            </div>
          </div>
          <button
            type="button"
            disabled={submitting}
            onClick={() => { onClearReport?.(); onClose(); }}
            aria-label={z.closeBtn}
            className="rounded-md p-1 text-muted-foreground hover:bg-muted disabled:opacity-40"
          >
            <X className="size-4" />
          </button>
        </div>

        {lastClosedReport ? (
          <div className="space-y-3">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-border text-left text-[11px] text-muted-foreground">
                  <th className="py-1">{z.currencyCol}</th>
                  <th className="py-1 text-right">{z.expectedCol}</th>
                  <th className="py-1 text-right">{z.countedCol}</th>
                  <th className="py-1 text-right">{z.diffCol}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/60 font-mono tabular-nums">
                {activeCurrencies.map((cur) => {
                  const exp = lastClosedReport.expectedBalancesMinor[cur] ?? 0;
                  const act = lastClosedReport.actualCountedBalancesMinor?.[cur] ?? 0;
                  const diff = lastClosedReport.discrepancyBalancesMinor[cur] ?? act - exp;
                  return (
                    <tr key={cur}>
                      <td className="py-1.5 font-semibold">{cur}</td>
                      <td className="py-1.5 text-right">{fmtAmt(exp, cur)}</td>
                      <td className="py-1.5 text-right">{fmtAmt(act, cur)}</td>
                      <td className={`py-1.5 text-right font-semibold ${diff === 0 ? 'text-status-success-text' : 'text-status-warning-text'}`}>
                        {diff > 0 ? `+${fmtAmt(diff, cur)}` : fmtAmt(diff, cur)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {lastClosedReport.plainTextReport ? (
              <pre className="max-h-48 overflow-auto rounded-lg border border-border bg-muted/40 p-2.5 font-mono text-[11px] leading-relaxed">
                {lastClosedReport.plainTextReport}
              </pre>
            ) : null}
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => window.print()}
                className="inline-flex h-9 flex-1 items-center justify-center gap-1.5 rounded-md border border-border bg-background text-xs font-medium hover:bg-muted"
              >
                <Printer className="size-3.5" />
                <span>{z.printZReportBtn}</span>
              </button>
              <button
                type="button"
                onClick={() => { onClearReport?.(); onClose(); }}
                className="inline-flex h-9 flex-1 items-center justify-center rounded-md bg-primary text-xs font-semibold text-primary-foreground"
              >
                {z.closeBtn}
              </button>
            </div>
          </div>
        ) : (
          <PosCashClosingForm
            activeBase={activeBase}
            activeSec={activeSec ?? null}
            activeDual={activeDual}
            baseCounted={baseCounted}
            secCounted={secCounted}
            onChangeBase={setBaseCounted}
            onChangeSec={setSecCounted}
            onClose={onClose}
            onConfirmClose={onConfirmClose}
            submitting={submitting}
            locale={locale}
            fmtAmt={fmtAmt}
            confirmCloseLabel={z.confirmCloseBtn}
          />
        )}
      </div>
    </div>
  );
}
