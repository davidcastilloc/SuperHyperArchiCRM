import { AlertTriangle } from 'lucide-react';
import type { VarianceChallengeInfo } from '../lib/posCashCount';
import type { PosClosingStrings } from '../lib/posLocaleClosing';

export interface PosVarianceGateCardProps {
  challenge: VarianceChallengeInfo;
  reason: string;
  onChangeReason: (value: string) => void;
  supervisorPin: string;
  onChangeSupervisorPin: (value: string) => void;
  onRecount: () => void;
  onConfirm: () => void;
  submitting: boolean;
  error?: string | null;
  strings: PosClosingStrings['screen4b'];
  locale?: 'es' | 'en';
}

/** Inline Screen 4B amber verification gate rendered when blind close returns 409 variance challenge. */
export function PosVarianceGateCard({
  challenge,
  reason,
  onChangeReason,
  supervisorPin,
  onChangeSupervisorPin,
  onRecount,
  onConfirm,
  submitting,
  error,
  strings,
  locale = 'en',
}: PosVarianceGateCardProps) {
  const missingReason = challenge.requiresReason && reason.trim().length === 0;
  const isValidPin = /^\d{4}(\d{2})?$/.test(supervisorPin.trim());
  const missingPin = challenge.requiresSupervisorPin && !isValidPin;
  const partialPin = supervisorPin.trim().length > 0 && !isValidPin;
  const confirmDisabled = submitting || missingReason || missingPin || partialPin;

  const blindHelper = locale === 'es'
    ? 'El saldo esperado permanece oculto hasta el bloqueo final.'
    : 'Expected drawer total stays hidden until final lock.';
  const reasonSuffix = challenge.requiresReason
    ? (locale === 'es' ? ' (obligatorio)' : ' (required to lock)')
    : (locale === 'es' ? ' (opcional)' : ' (optional)');
  const pinSuffix = challenge.requiresSupervisorPin
    ? (locale === 'es' ? ' (obligatorio)' : ' (required)')
    : (locale === 'es' ? ' (opcional)' : ' (optional)');
  const pinPlaceholder = challenge.requiresSupervisorPin
    ? '••••••'
    : (locale === 'es' ? 'PIN 4–6 dígitos (opcional)' : '4–6 digit PIN (optional)');

  return (
    <section
      aria-label={strings.title}
      className="space-y-3 rounded-xl border border-status-warning-border bg-status-warning-bg p-4 text-status-warning-text"
    >
      <div className="flex items-start gap-2.5">
        <AlertTriangle className="mt-0.5 size-5 shrink-0 text-status-warning-icon" />
        <div className="space-y-1">
          <h3 className="text-sm font-bold text-status-warning-text">{strings.title}</h3>
          <p className="text-xs text-status-warning-text/90">
            {strings.subtitle} {blindHelper}
          </p>
        </div>
      </div>

      {challenge.exceededCurrencies.length > 0 ? (
        <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
          <span className="font-semibold text-status-warning-text">{strings.currenciesLabel}:</span>
          {challenge.exceededCurrencies.map((ccy) => (
            <span
              key={ccy}
              className="inline-flex items-center rounded-md border border-status-warning-border bg-card px-2 py-0.5 font-mono text-[11px] font-bold text-status-warning-text"
            >
              {ccy}
            </span>
          ))}
        </div>
      ) : null}

      <label className="block space-y-1 text-xs">
        <span className="font-semibold text-status-warning-text">
          {strings.reasonLabel}
          {reasonSuffix}
        </span>
        <input
          type="text"
          required={challenge.requiresReason}
          value={reason}
          onChange={(e) => onChangeReason(e.target.value)}
          placeholder={strings.reasonPlaceholder}
          className="h-10 w-full rounded-lg border border-status-warning-border bg-card px-3 text-xs text-foreground placeholder:text-muted-foreground"
        />
      </label>

      <label className="block space-y-1 text-xs">
        <span className="font-semibold text-status-warning-text">
          {strings.supervisorPinLabel}
          {pinSuffix}
        </span>
        <input
          type="password"
          inputMode="numeric"
          maxLength={6}
          required={challenge.requiresSupervisorPin}
          value={supervisorPin}
          onChange={(e) => onChangeSupervisorPin(e.target.value.replace(/\D/g, '').slice(0, 6))}
          placeholder={pinPlaceholder}
          className="h-10 w-full rounded-lg border border-status-warning-border bg-card px-3 font-mono text-xs text-foreground placeholder:text-muted-foreground tabular-nums"
        />
      </label>

      {error ? (
        <div role="alert" className="rounded-lg border border-status-error-border bg-status-error-bg px-3 py-2 text-xs font-semibold text-status-error-text">
          {error}
        </div>
      ) : null}

      <div className="flex gap-2.5 pt-1">
        <button
          type="button"
          disabled={submitting}
          onClick={onRecount}
          className="inline-flex min-h-11 flex-1 items-center justify-center rounded-lg border border-border bg-card px-3 text-xs font-semibold text-foreground hover:bg-muted disabled:opacity-45"
        >
          {strings.recountBtn}
        </button>
        <button
          type="button"
          disabled={confirmDisabled}
          onClick={onConfirm}
          className="inline-flex min-h-11 flex-1 items-center justify-center rounded-lg bg-checkout px-3 text-xs font-semibold text-checkout-foreground shadow-xs hover:opacity-95 disabled:opacity-45"
        >
          {strings.confirmLockBtn}
        </button>
      </div>
    </section>
  );
}
