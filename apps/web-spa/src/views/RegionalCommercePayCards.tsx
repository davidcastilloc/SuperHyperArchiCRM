import { Info, Plus, ShieldCheck } from 'lucide-react';
import {
  DEFAULT_CASH_CLOSING_CONFIG,
  DEFAULT_PIN_LENGTH,
  type CommerceCashClosingConfig,
  type CommerceLocalizationConfig,
  type CommercePaymentMethodConfig,
  type CommerceTippingConfig,
  type OperationalPinLength,
} from '@shac/kernel';
import { getPosClosingStrings } from '../lib/posLocaleClosing';
import { formatMinorToInput, parseMajorToMinor, parsePercentToBps } from './phase2-format';
import {
  CARD_CLS,
  FIELD_CLS,
  formatBpsPercent,
  LABEL_UPPER,
  SwitchToggle,
} from './RegionalCommerceCards';

export function PaymentMethodsCard({
  methods,
  onChangeMethods,
  onToggleIgtf,
}: {
  methods: CommercePaymentMethodConfig[];
  onChangeMethods: (next: CommercePaymentMethodConfig[]) => void;
  onToggleIgtf: () => void;
}) {
  const igtfActive = methods.some((m) => m.currency !== 'VES' && (m.tenderTaxBps ?? 0) === 300);
  const updateMethod = (idx: number, patch: Partial<CommercePaymentMethodConfig>) =>
    onChangeMethods(methods.map((m, i) => (i === idx ? { ...m, ...patch } : m)));
  const addMethod = () =>
    onChangeMethods([
      ...methods,
      { key: `METHOD_${methods.length + 1}`, label: 'Custom Method', currency: 'USD', enabled: true, tenderTaxBps: 0 },
    ]);

  return (
    <div className={CARD_CLS}>
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">3. Métodos de Pago en Caja (POS)</h3>
        <button type="button" onClick={addMethod} className="inline-flex h-7 items-center gap-1 rounded-md border border-border bg-background px-2.5 text-xs font-medium text-primary hover:bg-muted">
          <Plus className="size-3" /><span>Add Payment Method</span>
        </button>
      </div>
      <div className="space-y-2">
        {methods.map((m, idx) => (
          <div key={`${m.key}-${idx}`} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-background px-3 py-2">
            <div className="flex min-w-0 flex-1 items-center gap-2">
              <input aria-label={`Method label ${idx + 1}`} value={m.label} onChange={(e) => updateMethod(idx, { label: e.target.value || m.key })} className="h-7 min-w-28 flex-1 rounded border border-input bg-background px-2 text-xs font-medium" />
              <select aria-label={`Method currency ${idx + 1}`} value={m.currency} onChange={(e) => updateMethod(idx, { currency: e.target.value })} className="h-7 rounded border border-input bg-background px-1.5 font-mono text-[11px]">
                {['USD', 'VES', 'EUR', 'COP', 'MXN'].map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
            </div>
            <div className="flex items-center gap-2">
              <button type="button" onClick={() => updateMethod(idx, { requiresReference: !m.requiresReference })} className={`rounded px-1.5 py-0.5 text-[11px] font-medium ${m.requiresReference ? 'bg-status-info-bg text-status-info-text' : 'bg-muted text-muted-foreground'}`}>
                Ref req.
              </button>
              <label className="inline-flex items-center gap-1 text-[11px] text-muted-foreground">
                <input aria-label={`Method fee ${idx + 1}`} defaultValue={formatBpsPercent(m.tenderTaxBps ?? 0, 0)} key={`${idx}-${m.tenderTaxBps ?? 0}`} onBlur={(e) => { const bps = parsePercentToBps(e.target.value); updateMethod(idx, { tenderTaxBps: bps, tenderTaxLabel: bps > 0 ? (m.tenderTaxLabel ?? 'Fee') : undefined }); }} className="h-6 w-12 rounded border border-input bg-background px-1 text-right font-mono text-[11px] tabular-nums" />
                <span>% fee</span>
              </label>
              <SwitchToggle checked={m.enabled} label={`Enable ${m.label}`} onChange={(enabled) => updateMethod(idx, { enabled })} />
            </div>
          </div>
        ))}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-status-info-border bg-status-info-bg px-3 py-2 text-xs text-status-info-text">
        <span className="inline-flex items-center gap-1.5"><Info className="size-3.5 shrink-0" /><span>Optional Fee / IGTF % (0% default; 1-click IGTF 3% for VE)</span></span>
        <button type="button" onClick={onToggleIgtf} aria-pressed={igtfActive} className={`rounded-md border px-2.5 py-1 text-[11px] font-semibold transition-colors ${igtfActive ? 'border-primary bg-primary text-primary-foreground' : 'border-status-info-border bg-background text-status-info-text hover:bg-muted'}`}>
          IGTF 3% (VE)
        </button>
      </div>
    </div>
  );
}

export function TippingLocalizationCard({
  tipping,
  localization,
  cashClosing = DEFAULT_CASH_CLOSING_CONFIG,
  pinLength = DEFAULT_PIN_LENGTH,
  baseCurrency = 'USD',
  onChangeTipping,
  onChangeLocalization,
  onChangeCashClosing,
  onChangePinLength,
}: {
  tipping: CommerceTippingConfig;
  localization: CommerceLocalizationConfig;
  cashClosing?: CommerceCashClosingConfig;
  pinLength?: OperationalPinLength;
  baseCurrency?: string;
  onChangeTipping: (next: CommerceTippingConfig) => void;
  onChangeLocalization: (next: CommerceLocalizationConfig) => void;
  onChangeCashClosing?: (next: CommerceCashClosingConfig) => void;
  onChangePinLength?: (next: OperationalPinLength) => void;
}) {
  const presetsText = tipping.presetsBps.map((b) => formatBpsPercent(b, 0)).join(', ');
  const closingStrings = getPosClosingStrings(localization.locale);
  const updateCash = (patch: Partial<CommerceCashClosingConfig>) =>
    onChangeCashClosing?.({ ...cashClosing, ...patch });
  const handlePresetsBlur = (raw: string) => {
    const parsed = raw.split(',').map((s) => parsePercentToBps(s)).filter((b) => b > 0);
    onChangeTipping({ ...tipping, presetsBps: parsed.length > 0 ? parsed : [1000, 1500, 2000] });
  };
  return (
    <div className={CARD_CLS}>
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">4. Propinas Globales (Opcional) &amp; Localización</h3>
        <span className={`rounded-md px-2 py-0.5 font-mono text-[11px] font-semibold ${tipping.enabled ? 'bg-status-success-bg text-status-success-text' : 'bg-muted text-muted-foreground'}`}>
          {tipping.enabled ? 'TIPS ON' : 'TIPS OFF'}
        </span>
      </div>
      <div className="flex items-center justify-between gap-3 rounded-lg border border-border bg-muted/35 p-3">
        <div>
          <p className="text-xs font-semibold">Enable Tips / Propinas (Global Optional)</p>
          <p className="text-[11px] text-muted-foreground">Calculated on pre-tax subtotal (untaxed)</p>
        </div>
        <SwitchToggle checked={tipping.enabled} label="Enable Tips / Propinas (Global Optional)" onChange={(enabled) => onChangeTipping({ ...tipping, enabled })} />
      </div>
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <span className={LABEL_UPPER}>Tip Presets</span>
          <label className="inline-flex items-center gap-1.5 text-[11px] text-muted-foreground cursor-pointer">
            <input type="checkbox" checked={tipping.allowCustom} onChange={(e) => onChangeTipping({ ...tipping, allowCustom: e.target.checked })} className="size-3.5 rounded border-border" />
            <span>Allow Custom Tip</span>
          </label>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {tipping.presetsBps.map((bps, idx) => (
            <span key={`${bps}-${idx}`} className="rounded-md border border-status-info-border bg-status-info-bg px-2.5 py-1 font-mono text-xs font-semibold text-status-info-text tabular-nums">
              {formatBpsPercent(bps, 0)}%
            </span>
          ))}
          <input aria-label="Tip presets %" defaultValue={presetsText} key={presetsText} onBlur={(e) => handlePresetsBlur(e.target.value)} placeholder="15, 18, 20" className="h-7 w-28 rounded-md border border-dashed border-input bg-background px-2 font-mono text-xs tabular-nums" />
        </div>
      </div>
      <div className="grid gap-3 pt-1 sm:grid-cols-3">
        <label className="space-y-1">
          <span className={LABEL_UPPER}>Default Language</span>
          <select value={localization.locale} onChange={(e) => onChangeLocalization({ ...localization, locale: e.target.value as 'es' | 'en' })} className={FIELD_CLS}>
            <option value="es">ES · Español</option>
            <option value="en">EN · English</option>
          </select>
        </label>
        <label className="space-y-1">
          <span className={LABEL_UPPER}>Customer ID Field</span>
          <input value={localization.taxIdLabel} onChange={(e) => onChangeLocalization({ ...localization, taxIdLabel: e.target.value || 'Tax ID' })} className={FIELD_CLS} />
        </label>
        <label className="space-y-1">
          <span className={LABEL_UPPER}>Walk-in Label</span>
          <input value={localization.anonymousCustomerLabel} onChange={(e) => onChangeLocalization({ ...localization, anonymousCustomerLabel: e.target.value || 'Walk-in' })} className={FIELD_CLS} />
        </label>
      </div>
      <div className="space-y-2.5 border-t border-border pt-3">
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-foreground">
            <ShieldCheck className="size-3.5 text-primary shrink-0" />
            <span>{closingStrings.settings.sectionTitle}</span>
          </span>
          <span className={`rounded-md px-2 py-0.5 font-mono text-[11px] font-semibold ${cashClosing.blindMode ? 'bg-status-info-bg text-status-info-text' : 'bg-muted text-muted-foreground'}`}>
            {cashClosing.blindMode ? 'BLIND ON' : 'OPEN COUNT'}
          </span>
        </div>
        <div className="grid gap-2 sm:grid-cols-2">
          <div className="flex items-center justify-between gap-2 rounded-lg border border-border bg-muted/35 px-3 py-2">
            <div className="min-w-0">
              <p className="text-xs font-medium text-foreground">{closingStrings.settings.blindModeLabel}</p>
              <p className="text-[11px] text-muted-foreground truncate">{closingStrings.settings.blindModeHint}</p>
            </div>
            <SwitchToggle checked={cashClosing.blindMode} label={closingStrings.settings.blindModeLabel} onChange={(blindMode) => updateCash({ blindMode })} />
          </div>
          <div className="flex items-center justify-between gap-2 rounded-lg border border-border bg-muted/35 px-3 py-2">
            <div className="min-w-0">
              <p className="text-xs font-medium text-foreground">{closingStrings.settings.recountGateLabel}</p>
              <p className="text-[11px] text-muted-foreground truncate">{closingStrings.settings.recountGateHint}</p>
            </div>
            <SwitchToggle checked={cashClosing.enableRecountGate} label={closingStrings.settings.recountGateLabel} onChange={(enableRecountGate) => updateCash({ enableRecountGate })} />
          </div>
        </div>
        <div className="grid gap-2 sm:grid-cols-3 items-center">
          <label className="space-y-1">
            <span className={LABEL_UPPER}>{closingStrings.settings.toleranceLabel} ({baseCurrency})</span>
            <input
              aria-label={`${closingStrings.settings.toleranceLabel} (${baseCurrency})`}
              defaultValue={formatMinorToInput(cashClosing.varianceToleranceMinor)}
              key={cashClosing.varianceToleranceMinor}
              onBlur={(e) => updateCash({ varianceToleranceMinor: parseMajorToMinor(e.target.value) })}
              className={`${FIELD_CLS} font-mono tabular-nums`}
            />
          </label>
          <div className="flex items-center justify-between gap-2 rounded-lg border border-border bg-background px-2.5 py-2 sm:mt-4">
            <span className="text-[11px] font-medium text-foreground">{closingStrings.settings.requireReasonLabel}</span>
            <SwitchToggle checked={cashClosing.requireReasonOnVariance} label={closingStrings.settings.requireReasonLabel} onChange={(requireReasonOnVariance) => updateCash({ requireReasonOnVariance })} />
          </div>
          <div className="flex items-center justify-between gap-2 rounded-lg border border-border bg-background px-2.5 py-2 sm:mt-4">
            <span className="text-[11px] font-medium text-foreground">{closingStrings.settings.requireSupervisorPinLabel}</span>
            <SwitchToggle checked={cashClosing.requireSupervisorPinOnVariance} label={closingStrings.settings.requireSupervisorPinLabel} onChange={(requireSupervisorPinOnVariance) => updateCash({ requireSupervisorPinOnVariance })} />
          </div>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-muted/35 px-3 py-2">
          <div className="min-w-0">
            <p className="text-xs font-medium text-foreground">{closingStrings.settings.pinLengthLabel}</p>
            <p className="text-[11px] text-muted-foreground">{closingStrings.settings.pinLengthHint}</p>
          </div>
          <div data-slot="pin-length-selector" className="inline-flex items-center rounded-md border border-border bg-background p-0.5">
            {([4, 6] as const).map((len) => (
              <button
                key={len}
                type="button"
                aria-pressed={pinLength === len}
                onClick={() => onChangePinLength?.(len)}
                className={`rounded px-2.5 py-1 font-mono text-xs font-medium transition-colors ${
                  pinLength === len ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                {len} {localization.locale === 'en' ? 'digits' : 'dígitos'}
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
