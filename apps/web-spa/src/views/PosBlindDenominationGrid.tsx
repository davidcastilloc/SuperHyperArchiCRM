import { computeDenominationsTotalMinor, getDenominationsForCurrency, type DenominationDef } from '../lib/posCashCount';
import type { PosClosingStrings } from '../lib/posLocaleClosing';
import { formatCompactMoney } from './phase2-format';

export interface PosBlindDenominationGridProps {
  currency: string;
  locale: 'es' | 'en';
  counts: Record<string, number>;
  selectedDenomKey: string | null;
  onSelectDenom: (denomKey: string) => void;
  onDeltaDenom: (denomKey: string, delta: number) => void;
  strings: PosClosingStrings['screen4a'];
}

const USD_COIN_NAMES: Record<number, string> = {
  25: '25¢ Quarters',
  10: '10¢ Dimes',
  5: '5¢ Nickels',
  1: '1¢ Pennies',
};

function getDisplayDenomLabel(denom: DenominationDef, currencyCode: string, locale: 'es' | 'en'): string {
  if (currencyCode === 'USD' && denom.kind === 'coin' && locale === 'en') {
    return USD_COIN_NAMES[denom.minor] ?? denom.label;
  }
  return denom.label;
}

function sumGroupMinor(items: readonly DenominationDef[], counts: Record<string, number>): number {
  const subset: Record<string, number> = {};
  for (const item of items) {
    const key = String(item.minor);
    subset[key] = counts[key] ?? 0;
  }
  return computeDenominationsTotalMinor(subset);
}

interface DenomGroupSectionProps {
  title?: string;
  subtotalMinor?: number;
  items: readonly DenominationDef[];
  currencyCode: string;
  locale: 'es' | 'en';
  counts: Record<string, number>;
  selectedDenomKey: string | null;
  onSelectDenom: (denomKey: string) => void;
  onDeltaDenom: (denomKey: string, delta: number) => void;
}

function DenomGroupSection({
  title,
  subtotalMinor,
  items,
  currencyCode,
  locale,
  counts,
  selectedDenomKey,
  onSelectDenom,
  onDeltaDenom,
}: DenomGroupSectionProps) {
  return (
    <div className="space-y-2 rounded-xl border border-border bg-muted/20 p-3">
      {title !== undefined && subtotalMinor !== undefined ? (
        <div className="flex items-center justify-between gap-2 text-[11px] font-semibold tracking-wide text-muted-foreground">
          <span>{title}</span>
          <span className="font-mono text-xs font-bold text-foreground tabular-nums">
            Subtotal: {formatCompactMoney(subtotalMinor, currencyCode)}
          </span>
        </div>
      ) : null}
      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
        {items.map((denom) => {
          const denomKey = String(denom.minor);
          const rawCount = counts[denomKey] ?? 0;
          const count = Number.isSafeInteger(Math.trunc(rawCount)) ? Math.max(0, Math.trunc(rawCount)) : 0;
          const rowSubtotalMinor = computeDenominationsTotalMinor({ [denomKey]: count });
          const isSelected = selectedDenomKey === denomKey;
          const displayLabel = getDisplayDenomLabel(denom, currencyCode, locale);

          return (
            <div
              key={denomKey}
              className={`flex min-h-12 items-center justify-between gap-2 rounded-xl border px-3 py-2 transition-colors ${
                isSelected ? 'border-primary bg-primary/5' : 'border-border bg-card hover:bg-muted/40'
              }`}
            >
              <button
                type="button"
                data-denom-select={denomKey}
                onClick={() => onSelectDenom(denomKey)}
                className="flex min-h-12 flex-1 flex-col items-start justify-center text-left focus:outline-none"
              >
                <span className="text-sm font-bold text-foreground">{displayLabel}</span>
                <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
                  {count} × {denom.label} ={' '}
                  <strong className={isSelected ? 'text-primary' : 'text-foreground'}>
                    {formatCompactMoney(rowSubtotalMinor, currencyCode)}
                  </strong>
                </span>
              </button>

              <div className="flex shrink-0 items-center gap-1">
                <button
                  type="button"
                  data-denom-delta={`${denomKey}:-1`}
                  aria-label={`Decrease ${displayLabel}`}
                  disabled={count <= 0}
                  onClick={(e) => {
                    e.stopPropagation();
                    onDeltaDenom(denomKey, -1);
                  }}
                  className="inline-flex min-h-12 min-w-10 items-center justify-center rounded-lg border border-border bg-background text-sm font-bold text-foreground hover:bg-muted disabled:opacity-40"
                >
                  −
                </button>
                <span className="min-w-8 text-center font-mono text-sm font-bold text-foreground tabular-nums">
                  {count}
                </span>
                <button
                  type="button"
                  data-denom-delta={`${denomKey}:+1`}
                  aria-label={`Increase ${displayLabel}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    onDeltaDenom(denomKey, 1);
                  }}
                  className="inline-flex min-h-12 min-w-10 items-center justify-center rounded-lg border border-border bg-background text-sm font-bold text-foreground hover:bg-muted"
                >
                  +
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** Tactile blind cash denomination grid supporting grouped Bills/Coins or single-group layouts. */
export function PosBlindDenominationGrid({
  currency,
  locale,
  counts,
  selectedDenomKey,
  onSelectDenom,
  onDeltaDenom,
  strings,
}: PosBlindDenominationGridProps) {
  const currencyCode = currency.trim().toUpperCase() || 'USD';
  const denoms = getDenominationsForCurrency(currencyCode);
  const bills = denoms.filter((d) => d.kind === 'bill');
  const coins = denoms.filter((d) => d.kind === 'coin');

  if (bills.length > 0 && coins.length > 0) {
    return (
      <div className="space-y-3" data-testid="blind-denomination-grid">
        <DenomGroupSection
          title={`${strings.billsLabel.toUpperCase()} (${currencyCode})`}
          subtotalMinor={sumGroupMinor(bills, counts)}
          items={bills}
          currencyCode={currencyCode}
          locale={locale}
          counts={counts}
          selectedDenomKey={selectedDenomKey}
          onSelectDenom={onSelectDenom}
          onDeltaDenom={onDeltaDenom}
        />
        <DenomGroupSection
          title={strings.coinsLabel.toUpperCase()}
          subtotalMinor={sumGroupMinor(coins, counts)}
          items={coins}
          currencyCode={currencyCode}
          locale={locale}
          counts={counts}
          selectedDenomKey={selectedDenomKey}
          onSelectDenom={onSelectDenom}
          onDeltaDenom={onDeltaDenom}
        />
      </div>
    );
  }

  return (
    <div data-testid="blind-denomination-grid">
      <DenomGroupSection
        items={denoms}
        currencyCode={currencyCode}
        locale={locale}
        counts={counts}
        selectedDenomKey={selectedDenomKey}
        onSelectDenom={onSelectDenom}
        onDeltaDenom={onDeltaDenom}
      />
    </div>
  );
}
