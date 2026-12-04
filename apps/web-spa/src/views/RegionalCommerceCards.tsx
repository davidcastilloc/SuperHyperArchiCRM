import { Plus, Trash2 } from 'lucide-react';
import type { CommerceTaxRateConfig, CurrencyProfile } from '@shac/kernel';
import { parsePercentToBps } from './phase2-format';

export const CARD_CLS = 'rounded-xl border border-border bg-card p-5 shadow-xs space-y-4';
export const FIELD_CLS = 'h-8 w-full rounded-md border border-input bg-background px-2.5 text-xs text-foreground';
export const LABEL_UPPER = 'text-[11px] font-semibold uppercase tracking-wider text-muted-foreground';
const TAX_GRID_CLS = 'grid grid-cols-[minmax(0,1.25fr)_minmax(0,1.4fr)_56px_54px_auto] items-center gap-1.5';

const BASE_CURRENCIES = [
  { code: 'USD', label: 'USD - US Dollar ($)' },
  { code: 'EUR', label: 'EUR - Euro (€)' },
  { code: 'COP', label: 'COP - Peso Colombiano ($)' },
  { code: 'MXN', label: 'MXN - Peso Mexicano ($)' },
  { code: 'VES', label: 'VES - Bolívar Digital (Bs)' },
];

const SECONDARY_CURRENCIES = [
  { code: '', label: 'None (Single)' },
  { code: 'VES', label: 'VES - Bolívar Digital (Bs)' },
  { code: 'USD', label: 'USD - US Dollar ($)' },
  { code: 'EUR', label: 'EUR - Euro (€)' },
];

export function formatBpsPercent(bps: number, decimals = 2): string {
  const safe = Math.max(0, Math.min(10_000, Math.trunc(bps)));
  const whole = Math.floor(safe / 100);
  if (decimals === 0 && safe % 100 === 0) return String(whole);
  const frac = String(safe % 100).padStart(2, '0');
  return `${whole}.${frac}`;
}

export function SwitchToggle({
  checked,
  label,
  onChange,
}: {
  checked: boolean;
  label: string;
  onChange: (next: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition-colors ${
        checked ? 'border-transparent bg-checkout' : 'border-border bg-input'
      }`}
    >
      <span
        className={`inline-block size-4 rounded-full bg-card shadow-xs transition-transform ${
          checked ? 'translate-x-4' : 'translate-x-0.5'
        }`}
      />
    </button>
  );
}

export function CurrencyPricingCard({
  currency,
  taxInclusivePrices,
  onChangeCurrency,
  onToggleTaxInclusive,
}: {
  currency: CurrencyProfile;
  taxInclusivePrices: boolean;
  onChangeCurrency: (next: CurrencyProfile) => void;
  onToggleTaxInclusive: (nextInclusive: boolean) => void;
}) {
  const secondary = currency.operatingCurrencies.find((c) => c !== currency.baseCurrency) ?? '';
  const updateCurrencies = (base: string, sec: string) => {
    const operating = sec && sec !== base ? [base, sec] : [base];
    onChangeCurrency({ ...currency, baseCurrency: base, operatingCurrencies: operating });
  };
  return (
    <div className={CARD_CLS}>
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">1. Monedas y Precios</h3>
        <span className="rounded-md bg-status-info-bg px-2 py-0.5 font-mono text-[11px] font-semibold text-status-info-text tabular-nums">
          {currency.baseCurrency} BASE
        </span>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="space-y-1">
          <span className={LABEL_UPPER}>Base Currency</span>
          <select value={currency.baseCurrency} onChange={(e) => updateCurrencies(e.target.value, secondary)} className={`${FIELD_CLS} pr-6`}>
            {BASE_CURRENCIES.map((c) => <option key={c.code} value={c.code}>{c.label}</option>)}
          </select>
        </label>
        <label className="space-y-1">
          <span className={LABEL_UPPER}>Secondary Currency</span>
          <select value={secondary} onChange={(e) => updateCurrencies(currency.baseCurrency, e.target.value)} className={`${FIELD_CLS} pr-6`}>
            {SECONDARY_CURRENCIES.map((c) => <option key={c.code || 'none'} value={c.code}>{c.label}</option>)}
          </select>
        </label>
      </div>
      <div className="flex items-center justify-between gap-3 rounded-lg border border-border bg-muted/35 p-3">
        <div>
          <p className="text-xs font-semibold">Tax-Exclusive Prices</p>
          <p className="text-[11px] text-muted-foreground">Catalog prices exclude sales tax until checkout</p>
        </div>
        <SwitchToggle checked={!taxInclusivePrices} label="Tax-Exclusive Prices" onChange={(exclusive) => onToggleTaxInclusive(!exclusive)} />
      </div>
      <div className="flex items-center justify-between gap-3 pt-1">
        <span className="text-xs text-muted-foreground">FX Source</span>
        <div className="flex items-center gap-2">
          <select
            aria-label="FX Source"
            value={currency.rateSource}
            onChange={(e) => onChangeCurrency({ ...currency, rateSource: e.target.value as CurrencyProfile['rateSource'] })}
            className="h-7 rounded-md border border-input bg-background px-2 text-xs font-medium"
          >
            <option value="manual">Manual</option>
            <option value="bcv">BCV</option>
            <option value="central_bank">Central Bank</option>
          </select>
          <span className="font-mono text-xs text-muted-foreground tabular-nums">1.0000 {currency.baseCurrency}</span>
        </div>
      </div>
    </div>
  );
}

export function TaxRatesCard({
  taxRates,
  allowTaxExemptToggle,
  onChangeRates,
  onToggleAllowExempt,
}: {
  taxRates: CommerceTaxRateConfig[];
  allowTaxExemptToggle: boolean;
  onChangeRates: (next: CommerceTaxRateConfig[]) => void;
  onToggleAllowExempt: (next: boolean) => void;
}) {
  const updateRow = (idx: number, patch: Partial<CommerceTaxRateConfig>) =>
    onChangeRates(taxRates.map((r, i) => (i === idx ? { ...r, ...patch } : r)));
  const setDefaultRow = (idx: number) =>
    onChangeRates(taxRates.map((r, i) => ({ ...r, isDefault: i === idx })));
  const addRow = () =>
    onChangeRates([
      ...taxRates,
      { code: `TAX_${taxRates.length + 1}`, label: 'Custom Tax', rateBps: 0, taxClass: 'CUSTOM', enabled: true },
    ]);

  return (
    <div className={CARD_CLS}>
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">2. Clases de Impuesto Editables</h3>
        <button type="button" onClick={addRow} className="inline-flex h-7 items-center gap-1 rounded-md border border-border bg-background px-2.5 text-xs font-medium text-primary hover:bg-muted">
          <Plus className="size-3" /><span>Add Tax Rate</span>
        </button>
      </div>
      <div className="space-y-1.5">
        <div className={`${TAX_GRID_CLS} px-2 ${LABEL_UPPER}`}>
          <span>Code</span><span>Label</span><span>Rate %</span><span className="text-center">Role</span><span className="text-right">Status</span>
        </div>
        {taxRates.map((rate, idx) => (
          <div key={`${rate.code}-${idx}`} className={`${TAX_GRID_CLS} rounded-lg border border-border bg-background px-2 py-1.5`}>
            <input aria-label={`Tax code ${idx + 1}`} value={rate.code} onChange={(e) => updateRow(idx, { code: e.target.value || `TAX_${idx + 1}` })} className="h-7 min-w-0 w-full rounded border border-input bg-background px-1.5 font-mono text-[11px]" />
            <input aria-label={`Tax label ${idx + 1}`} value={rate.label} onChange={(e) => updateRow(idx, { label: e.target.value || 'Tax' })} className="h-7 min-w-0 w-full rounded border border-input bg-background px-1.5 text-xs" />
            <input aria-label={`Tax rate ${idx + 1}`} defaultValue={formatBpsPercent(rate.rateBps)} key={`${idx}-${rate.rateBps}`} onBlur={(e) => updateRow(idx, { rateBps: parsePercentToBps(e.target.value) })} className="h-7 min-w-0 w-full rounded border border-input bg-background px-1.5 font-mono text-xs tabular-nums" />
            <button type="button" onClick={() => setDefaultRow(idx)} className={`shrink-0 rounded px-1.5 py-0.5 text-[11px] font-medium ${rate.isDefault ? 'bg-status-info-bg text-status-info-text' : 'text-muted-foreground hover:bg-muted'}`}>
              {rate.isDefault ? 'Default' : 'Set'}
            </button>
            <div className="flex shrink-0 items-center justify-end gap-1">
              <button type="button" onClick={() => updateRow(idx, { enabled: !rate.enabled })} className={`shrink-0 rounded-full border px-1.5 py-0.5 text-[11px] font-medium ${rate.enabled ? 'border-status-success-border bg-status-success-bg text-status-success-text' : 'border-border bg-muted text-muted-foreground'}`}>
                {rate.enabled ? 'Active' : 'Off'}
              </button>
              {taxRates.length > 1 ? (
                <button type="button" aria-label={`Remove tax ${rate.code}`} onClick={() => onChangeRates(taxRates.filter((_, i) => i !== idx))} className="shrink-0 text-muted-foreground hover:text-destructive">
                  <Trash2 className="size-3.5" />
                </button>
              ) : null}
            </div>
          </div>
        ))}
      </div>
      <div className="flex items-center justify-between gap-3 rounded-lg border border-border bg-muted/35 p-3">
        <div>
          <p className="text-xs font-semibold">Allow Tax-Exempt Toggle at POS</p>
          <p className="text-[11px] text-muted-foreground">Cashier can apply EXEMPT with supervisor PIN or certificate</p>
        </div>
        <SwitchToggle checked={allowTaxExemptToggle} label="Allow Tax-Exempt Toggle at POS" onChange={onToggleAllowExempt} />
      </div>
    </div>
  );
}
