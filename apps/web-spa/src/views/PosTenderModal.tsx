import { ArrowRight, Calculator, CheckCircle2, Wallet, X, Zap } from 'lucide-react';
import { useEffect, useState } from 'react';
import { PosVirtualKeypad } from '@shac/ui';
import {
  computeMethodRemainingMinor,
  computeMultiMethodSummaryMinor,
  createDefaultPaymentMethods,
  type PosPaymentMethodDraft,
  type PosPaymentMethodKey,
} from '../lib/posTaxAndTender';
import { formatMinorToInput, formatMinorUnits, INPUT_CLS, parseMajorToMinor, usdToVesMinor } from './phase2-format';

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
}

const QUICK_USD_BILLS = [100, 500, 1000, 2000, 5000, 10000] as const;

/** Step 1 GeorginaPOS Multi-Method Tender Modal with per-method Checkbox + 'Restante' auto-fill & VirtualKeypad. */
export function PosTenderModal({
  open,
  onClose,
  totalUsdMinor,
  rateMicros,
  onUsdChange,
  onVesChange,
  onConfirmCheckout,
  submitting,
  methods: controlledMethods,
  onChangeMethods,
  onConfirmPaymentStep,
}: PosTenderModalProps) {
  const [localMethods, setLocalMethods] = useState<PosPaymentMethodDraft[]>(() => createDefaultPaymentMethods());
  const methods = controlledMethods ?? localMethods;
  const [activeKey, setActiveKey] = useState<PosPaymentMethodKey>('USD_CASH');

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !submitting) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, submitting, onClose]);

  if (!open) return null;

  function syncLegacyAndSet(next: PosPaymentMethodDraft[]) {
    if (onChangeMethods) onChangeMethods(next);
    else setLocalMethods(next);
    const sumUsd = next
      .filter((m) => m.enabled && m.currency === 'USD')
      .reduce((acc, m) => acc + parseMajorToMinor(m.amountInput), 0);
    const sumVes = next
      .filter((m) => m.enabled && m.currency === 'VES')
      .reduce((acc, m) => acc + parseMajorToMinor(m.amountInput), 0);
    onUsdChange(formatMinorToInput(sumUsd));
    onVesChange(formatMinorToInput(sumVes));
  }

  function toggleMethod(key: PosPaymentMethodKey) {
    const next = methods.map((m) => {
      if (m.key !== key) return m;
      const nextEnabled = !m.enabled;
      return { ...m, enabled: nextEnabled, amountInput: nextEnabled ? m.amountInput : '0.00' };
    });
    setActiveKey(key);
    syncLegacyAndSet(next);
  }

  function updateMethodAmount(key: PosPaymentMethodKey, amountInput: string) {
    const next = methods.map((m) => (m.key === key ? { ...m, enabled: true, amountInput } : m));
    setActiveKey(key);
    syncLegacyAndSet(next);
  }

  function updateMethodRef(key: PosPaymentMethodKey, reference: string) {
    const next = methods.map((m) => (m.key === key ? { ...m, reference } : m));
    syncLegacyAndSet(next);
  }

  function fillMethodRestante(key: PosPaymentMethodKey) {
    const fill = computeMethodRemainingMinor(methods, key, totalUsdMinor, rateMicros);
    const next = methods.map((m) => (m.key === key ? { ...m, enabled: true, amountInput: fill.formattedInput } : m));
    setActiveKey(key);
    syncLegacyAndSet(next);
  }

  const summary = computeMultiMethodSummaryMinor(methods, totalUsdMinor, rateMicros);
  const activeMethod = methods.find((m) => m.key === activeKey) ?? methods[0]!;
  const totalVesMinor = usdToVesMinor(totalUsdMinor, rateMicros);

  return (
    <div role="dialog" aria-modal="true" aria-label="Paso 1: Registrar Detalles de Pago" className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-3">
      <div className="w-full max-w-3xl rounded-xl border border-border bg-card p-4 shadow-2xl">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-border pb-2.5">
          <div className="flex items-center gap-2">
            <Wallet className="size-4 text-primary" />
            <div>
              <h3 className="text-sm font-bold text-foreground">Paso 1 de 2 · Registrar Detalles de Pago Multi-Método</h3>
              <p className="text-[11px] text-muted-foreground">Marca cada método utilizado o presiona Restante para autocompletar el saldo exacto</p>
            </div>
          </div>
          <div className="flex items-center gap-3">
            <div className="rounded-lg border border-border bg-muted/40 px-2.5 py-1 text-right font-mono tabular-nums">
              <span className="block text-[10px] font-bold uppercase text-muted-foreground">Total a Cobrar</span>
              <span className="text-sm font-extrabold text-foreground">{formatMinorUnits(totalUsdMinor, 'USD')}</span>
              <span className="ml-1.5 text-xs font-bold text-primary">· {formatMinorUnits(totalVesMinor, 'VES')}</span>
            </div>
            <button type="button" disabled={submitting} onClick={onClose} aria-label="Cerrar cobro" className="rounded-md p-1 text-muted-foreground hover:bg-muted disabled:opacity-40">
              <X className="size-4" />
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 md:grid-cols-[1.35fr_1fr]">
          <div className="flex flex-col justify-between gap-2">
            <div className="space-y-1.5">
              {methods.map((m) => {
                const isFocused = activeKey === m.key;
                const minorVal = parseMajorToMinor(m.amountInput);
                const vesEquiv = m.currency === 'USD' ? usdToVesMinor(minorVal, rateMicros) : 0;
                return (
                  <div
                    key={m.key}
                    className={`rounded-lg border p-2 transition-colors ${
                      isFocused ? 'border-primary bg-primary/5' : m.enabled ? 'border-border bg-background' : 'border-border/70 bg-muted/20'
                    }`}
                  >
                    <div className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        aria-label={`Activar ${m.label}`}
                        checked={m.enabled}
                        onChange={() => toggleMethod(m.key)}
                        className="size-4 accent-primary"
                      />
                      <button
                        type="button"
                        onClick={() => setActiveKey(m.key)}
                        className="min-w-0 flex-1 text-left text-xs font-bold text-foreground"
                      >
                        {m.label}
                        {m.currency === 'USD' && minorVal > 0 ? (
                          <span className="ml-1.5 font-mono text-[10px] font-semibold text-primary tabular-nums">
                            (≈ {formatMinorUnits(vesEquiv, 'VES')})
                          </span>
                        ) : null}
                      </button>
                      {m.reference !== undefined && m.enabled ? (
                        <input
                          type="text"
                          value={m.reference}
                          onChange={(e) => updateMethodRef(m.key, e.target.value)}
                          placeholder="Ref #1234"
                          aria-label={`Referencia ${m.label}`}
                          className="h-8 w-20 rounded border border-input bg-background px-1.5 font-mono text-[11px]"
                        />
                      ) : null}
                      <input
                        type="text"
                        aria-label={`Monto ${m.label}`}
                        value={m.amountInput}
                        onFocus={() => setActiveKey(m.key)}
                        onChange={(e) => updateMethodAmount(m.key, e.target.value)}
                        className={`${INPUT_CLS} h-8 w-24 text-right font-mono text-xs font-bold tabular-nums`}
                      />
                      <button
                        type="button"
                        onClick={() => fillMethodRestante(m.key)}
                        className="inline-flex h-8 shrink-0 items-center gap-1 rounded-md border border-primary/40 bg-primary/10 px-2 font-mono text-[11px] font-bold text-primary hover:bg-primary/20"
                      >
                        <Calculator className="size-3" />
                        <span>Restante</span>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="grid grid-cols-3 gap-2 rounded-lg border border-border bg-muted/40 p-2.5 font-mono text-xs tabular-nums">
              <div>
                <span className="block text-[10px] text-muted-foreground">Pagado</span>
                <span className="font-bold text-foreground">{formatMinorUnits(summary.totalPaidUsdEquivMinor, 'USD')}</span>
                <span className="block text-[10px] text-muted-foreground">{formatMinorUnits(summary.totalPaidVesEquivMinor, 'VES')}</span>
              </div>
              <div>
                <span className="block text-[10px] text-muted-foreground">Restante</span>
                <span className={`font-bold ${summary.remainingUsdMinor > 0 ? 'text-status-warning-text' : 'text-status-success-text'}`}>
                  {formatMinorUnits(summary.remainingUsdMinor, 'USD')}
                </span>
                <span className="block text-[10px] text-muted-foreground">{formatMinorUnits(summary.remainingVesMinor, 'VES')}</span>
              </div>
              <div>
                <span className="block text-[10px] text-muted-foreground">Vuelto</span>
                <span className="font-bold text-status-success-text">{formatMinorUnits(summary.changeUsdMinor, 'USD')}</span>
                <span className="block text-[10px] text-status-success-text">{formatMinorUnits(summary.changeVesMinor, 'VES')}</span>
              </div>
            </div>
          </div>

          <div className="flex flex-col justify-between gap-2.5">
            <div className="flex flex-wrap gap-1">
              <button
                type="button"
                onClick={() => fillMethodRestante(activeMethod.key)}
                className="min-h-8 rounded-md border border-primary/40 bg-primary/10 px-2 font-mono text-[11px] font-bold text-primary hover:bg-primary/15"
              >
                Exacto ({activeMethod.currency})
              </button>
              {QUICK_USD_BILLS.map((minor) => (
                <button
                  key={minor}
                  type="button"
                  onClick={() => updateMethodAmount('USD_CASH', formatMinorToInput(minor))}
                  className="min-h-8 rounded-md border border-border bg-background px-2 font-mono text-[11px] font-semibold hover:bg-muted"
                >
                  ${minor / 100}
                </button>
              ))}
            </div>

            <PosVirtualKeypad
              value={activeMethod.amountInput}
              replaceOnFirstInput={true}
              onChange={(next) => updateMethodAmount(activeMethod.key, next)}
              onSubmit={() => {
                if (summary.isSettled && !submitting) {
                  if (onConfirmPaymentStep) onConfirmPaymentStep();
                  else onConfirmCheckout();
                }
              }}
            />

            <div className="space-y-1.5">
              <button
                type="button"
                disabled={submitting || !summary.isSettled}
                onClick={() => {
                  if (onConfirmPaymentStep) onConfirmPaymentStep();
                  else onConfirmCheckout();
                }}
                className="inline-flex min-h-11 w-full items-center justify-center gap-1.5 rounded-lg bg-checkout px-3 text-xs font-bold text-checkout-foreground shadow-xs hover:opacity-95 disabled:opacity-45"
              >
                <CheckCircle2 className="size-4" />
                <span>Confirmar Pago → Paso 2: Recibo y Cliente</span>
                <ArrowRight className="size-3.5" />
              </button>
              <button
                type="button"
                disabled={submitting || !summary.isSettled}
                onClick={onConfirmCheckout}
                className="inline-flex min-h-9 w-full items-center justify-center gap-1.5 rounded-lg border border-primary/40 bg-primary/10 px-3 text-xs font-bold text-primary hover:bg-primary/20 disabled:opacity-45"
              >
                <Zap className="size-3.5" />
                <span>{submitting ? 'Procesando...' : 'Cobro Express (Contribuyente Anónimo)'}</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
