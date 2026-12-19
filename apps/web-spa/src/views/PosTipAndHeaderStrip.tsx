import { Clock, KeyRound, Lock, PackagePlus, Play, RefreshCw, RotateCcw, Unlock } from 'lucide-react';
import type { CommerceTaxRateConfig, CommerceTippingConfig } from '@shac/kernel';
import { StatusBadge } from '@shac/ui';
import { useLocale } from '../lib/marketProfile';
import { getPosStrings, type PosStrings } from '../lib/posLocale';
import { computePreTaxTipMinor } from '../lib/posTaxAndTender';
import { formatBpsLabel, formatCompactMoney, formatMinorUnits, INPUT_CLS, usdToVesMinor } from './phase2-format';

export interface PosToolbarProps {
  orderLabel: string; shiftId: string; registerId: string; onChangeRegisterId: (val: string) => void;
  openingUsdInput: string; onChangeOpeningUsd: (val: string) => void; openingVesInput: string; onChangeOpeningVes: (val: string) => void;
  onOpenShift: () => void; openShiftPending: boolean; onOpenClosing: () => void; closeShiftPending: boolean;
  baseCurrency: string; secondaryCurrency: string | null; isDualCurrency: boolean; rateSource?: string;
  rateInput: string; onChangeRateInput: (val: string) => void; rateUnlocked: boolean; onToggleRateLock: () => void;
  heldCount: number; onOpenHeld: () => void; onOpenPin: () => void; onOpenReturn: () => void;
  queueCount: number; onSyncQueue: () => void; syncPending: boolean;
}

/** Merges configured tax rates with distinct product taxRateBps so POS tax filter chips reflect real SKUs. */
export function buildPosTaxChips(
  configuredRates: readonly CommerceTaxRateConfig[],
  products: ReadonlyArray<{ taxRateBps?: number }>,
  isSeniat: boolean,
  locale: 'es' | 'en' = 'es',
): Array<{ code: string; rateBps: number; label: string }> {
  const taxWord = isSeniat || locale !== 'en' ? 'IVA' : 'Tax';
  const byBps = new Map<number, { code: string; rateBps: number; label: string }>();
  for (const r of configuredRates) {
    if (!r.enabled) continue;
    byBps.set(r.rateBps, {
      code: r.code,
      rateBps: r.rateBps,
      label: r.rateBps === 0 ? (isSeniat ? 'Exento (0%)' : 'Exento 0%') : `${taxWord} ${formatBpsLabel(r.rateBps)}%`,
    });
  }
  for (const p of products) {
    const bps = p.taxRateBps ?? 0;
    if (!byBps.has(bps)) {
      byBps.set(bps, {
        code: `TAX_${bps}`,
        rateBps: bps,
        label: bps === 0 ? (isSeniat ? 'Exento (0%)' : 'Exento 0%') : `${taxWord} ${formatBpsLabel(bps)}%`,
      });
    }
  }
  return Array.from(byBps.values()).sort((a, b) => a.rateBps - b.rateBps);
}

/** Adaptive single-/dual-currency top POS shift, FX & utility toolbar matching Stitch 3E. */
export function PosToolbar({
  orderLabel, shiftId, registerId, onChangeRegisterId, openingUsdInput, onChangeOpeningUsd,
  openingVesInput, onChangeOpeningVes, onOpenShift, openShiftPending, onOpenClosing, closeShiftPending,
  baseCurrency, secondaryCurrency, isDualCurrency, rateSource, rateInput, onChangeRateInput,
  rateUnlocked, onToggleRateLock, heldCount, onOpenHeld, onOpenPin, onOpenReturn,
  queueCount, onSyncQueue, syncPending,
}: PosToolbarProps) {
  const [locale] = useLocale();
  const t = getPosStrings(locale).toolbar;
  const showDual = isDualCurrency && Boolean(secondaryCurrency);
  const ratePrefix = rateSource === 'bcv' ? 'BCV:' : 'FX:';

  return (
    <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-card px-3 py-2 shadow-xs">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-bold tracking-tight text-foreground">POS · {orderLabel}</span>
        <StatusBadge tone={shiftId ? 'success' : 'warning'} label={shiftId ? `${t.shiftOpenBadge} · ${registerId}` : t.shiftClosedBadge} />
        <input aria-label={t.registerLabel} value={registerId} onChange={(e) => onChangeRegisterId(e.target.value)} className={`${INPUT_CLS} h-8 w-28 font-mono text-xs font-semibold`} />
        {!shiftId ? (
          <div className="flex flex-wrap items-center gap-1.5">
            <label className="inline-flex items-center gap-1 text-[11px] font-medium text-muted-foreground">
              <span>{locale === 'en' ? 'Float' : 'Fondo'} {baseCurrency}</span>
              <input aria-label={`${t.openingBaseLabel} ${baseCurrency}`} value={openingUsdInput} onChange={(e) => onChangeOpeningUsd(e.target.value)} placeholder={`${baseCurrency} 0.00`} title={`${t.openingBaseLabel} (${baseCurrency})`} className={`${INPUT_CLS} h-8 w-20 font-mono text-xs tabular-nums`} />
            </label>
            {showDual ? (
              <label className="inline-flex items-center gap-1 text-[11px] font-medium text-muted-foreground">
                <span>{locale === 'en' ? 'Float' : 'Fondo'} {secondaryCurrency}</span>
                <input aria-label={`${t.openingBaseLabel} ${secondaryCurrency}`} value={openingVesInput} onChange={(e) => onChangeOpeningVes(e.target.value)} placeholder={`${secondaryCurrency} 0.00`} title={`${t.openingBaseLabel} (${secondaryCurrency})`} className={`${INPUT_CLS} h-8 w-24 font-mono text-xs tabular-nums`} />
              </label>
            ) : null}
            <button type="button" disabled={openShiftPending} onClick={onOpenShift} className="inline-flex h-8 items-center gap-1 rounded-md bg-checkout px-2.5 text-xs font-bold text-checkout-foreground hover:opacity-90 disabled:opacity-50">
              <Play className="size-3.5" /><span>{t.openShiftBtn}</span>
            </button>
          </div>
        ) : (
          <button type="button" disabled={closeShiftPending} onClick={onOpenClosing} className="inline-flex h-8 items-center gap-1 rounded-md border border-status-error-border bg-status-error-bg px-2.5 text-xs font-semibold text-status-error-text hover:opacity-90">
            <Lock className="size-3.5" /><span>{t.closeShiftBtn}</span>
          </button>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        {showDual ? (
          <div className="inline-flex h-8 items-center gap-1 rounded-lg border border-border bg-muted/45 px-2 text-xs">
            <span className="font-mono text-[11px] font-semibold text-muted-foreground">{ratePrefix}</span>
            <input aria-label={`${t.rateLabel} ${baseCurrency}/${secondaryCurrency}`} value={rateInput} readOnly={!rateUnlocked} onChange={(e) => onChangeRateInput(e.target.value)} className="w-14 bg-transparent font-mono text-xs font-bold text-primary tabular-nums focus:outline-none" />
            <button type="button" onClick={onToggleRateLock} title={rateUnlocked ? t.lockRate : t.unlockRate} className="rounded p-0.5 text-muted-foreground hover:text-foreground">
              {rateUnlocked ? <Unlock className="size-3.5 text-status-warning-text" /> : <Lock className="size-3.5" />}
            </button>
          </div>
        ) : null}
        <button type="button" onClick={onOpenHeld} className="inline-flex h-8 items-center gap-1 rounded-md border border-border bg-background px-2 text-xs font-medium hover:bg-muted">
          <Clock className="size-3.5 text-status-warning-text" /><span className="font-mono tabular-nums">{t.holdOrdersBtn} ({heldCount})</span>
        </button>
        <button type="button" onClick={onOpenPin} title={locale === 'en' ? 'Cashier PIN Switch' : 'Relevo de Cajero'} className="inline-flex h-8 items-center gap-1 rounded-md border border-border bg-background px-2 text-xs font-medium hover:bg-muted">
          <KeyRound className="size-3.5 text-primary" /><span>PIN</span>
        </button>
        <button type="button" onClick={onOpenReturn} title={locale === 'en' ? 'Quick Return' : 'Devolución Rápida'} className="inline-flex h-8 items-center gap-1 rounded-md border border-border bg-background px-2 text-xs font-medium hover:bg-muted">
          <RotateCcw className="size-3.5 text-status-warning-text" /><span>{locale === 'en' ? 'Return' : 'Devolución'}</span>
        </button>
        {queueCount > 0 ? (
          <button type="button" disabled={syncPending} onClick={onSyncQueue} className="inline-flex h-8 items-center gap-1 rounded-md border border-status-warning-border bg-status-warning-bg px-2 text-xs font-semibold text-status-warning-text">
            <RefreshCw className={`size-3.5 ${syncPending ? 'animate-spin' : ''}`} /><span className="tabular-nums">{locale === 'en' ? 'Queue' : 'Cola'} ({queueCount})</span>
          </button>
        ) : null}
      </div>
    </div>
  );
}

export interface PosTipSelectorStripProps {
  tipping: CommerceTippingConfig; baseCurrency: string; subtotalExclTaxMinor: number;
  selectedTipBps: number; customTipInput: string; onSelectTipBps: (bps: number) => void;
  onChangeCustomTip: (val: string) => void; strings: PosStrings['tender'];
}

/** Optional pre-tax hospitality/salon tip strip (strictly hidden when tipping.enabled = false). */
export function PosTipSelectorStrip({
  tipping, baseCurrency, subtotalExclTaxMinor, selectedTipBps, customTipInput,
  onSelectTipBps, onChangeCustomTip, strings,
}: PosTipSelectorStripProps) {
  if (!tipping.enabled) return null;
  const hasCustom = customTipInput.trim().length > 0;

  return (
    <div className="space-y-1.5 rounded-xl border border-border bg-muted/35 p-2.5">
      <div className="flex items-center justify-between text-xs">
        <span className="font-semibold text-foreground">{strings.tipSectionTitle}</span>
        <span className="font-mono text-[11px] text-muted-foreground tabular-nums">{formatCompactMoney(subtotalExclTaxMinor, baseCurrency)}</span>
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        <button type="button" onClick={() => { onSelectTipBps(0); onChangeCustomTip(''); }} className={`min-h-9 rounded-lg border px-2.5 text-xs font-semibold transition-colors ${selectedTipBps === 0 && !hasCustom ? 'border-primary bg-primary text-primary-foreground' : 'border-border bg-background text-foreground hover:bg-muted'}`}>
          {strings.tipNone}
        </button>
        {tipping.presetsBps.map((bps) => {
          const tipMinor = computePreTaxTipMinor(subtotalExclTaxMinor, bps);
          const active = selectedTipBps === bps && !hasCustom;
          return (
            <button key={bps} type="button" onClick={() => { onSelectTipBps(bps); onChangeCustomTip(''); }} className={`min-h-9 rounded-lg border px-2.5 font-mono text-xs font-semibold tabular-nums transition-colors ${active ? 'border-primary bg-primary text-primary-foreground' : 'border-border bg-background text-foreground hover:bg-muted'}`}>
              {formatBpsLabel(bps)}% ({formatCompactMoney(tipMinor, baseCurrency)})
            </button>
          );
        })}
        {tipping.allowCustom ? (
          <input type="text" aria-label={strings.tipCustom} placeholder={strings.tipCustom} value={customTipInput} onChange={(e) => onChangeCustomTip(e.target.value)} className={`${INPUT_CLS} h-9 w-24 font-mono text-xs tabular-nums`} />
        ) : null}
      </div>
    </div>
  );
}

export interface PosCatalogProduct {
  id: string; sku: string; name: string; basePriceMinor: number; taxRateBps?: number;
}

export function PosCatalogGrid({
  products, totalCount, searchQuery, stockByProduct, baseCurrency, secondaryCurrency,
  isDualCurrency, isSeniat, rateMicros, seedPending, onAddToCart, onSeedDemo, onQuickCreate, seedLabel,
}: {
  products: readonly PosCatalogProduct[]; totalCount: number; searchQuery: string;
  stockByProduct: ReadonlyMap<string, number>; baseCurrency: string; secondaryCurrency: string | null;
  isDualCurrency: boolean; isSeniat: boolean; rateMicros: number; seedPending: boolean;
  onAddToCart: (p: PosCatalogProduct) => void; onSeedDemo: () => void; onQuickCreate: () => void; seedLabel: string;
}) {
  const [locale] = useLocale();
  if (products.length === 0) {
    return (
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 rounded-xl border border-dashed border-border bg-muted/20 p-6 text-center">
        <PackagePlus className="size-6 text-primary" />
        <div className="max-w-sm space-y-1">
          <h3 className="text-sm font-bold text-foreground">{totalCount === 0 ? (locale === 'en' ? 'POS catalog has no items' : 'Catálogo POS sin artículos') : (locale === 'en' ? 'No items match this filter' : 'Sin coincidencias para este filtro')}</h3>
          <p className="text-xs text-muted-foreground">{locale === 'en' ? 'Load the demo catalog or scan any barcode to quick-add an item.' : 'Carga el lote demo o registra el código escaneado al vuelo.'}</p>
        </div>
        {totalCount === 0 ? (
          <button type="button" disabled={seedPending} onClick={onSeedDemo} className="inline-flex min-h-10 items-center gap-1.5 rounded-lg bg-primary px-3.5 text-xs font-bold text-primary-foreground"><PackagePlus className="size-4" /><span>{seedPending ? (locale === 'en' ? 'Loading...' : 'Cargando...') : seedLabel}</span></button>
        ) : (
          <button type="button" onClick={onQuickCreate} className="inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-primary px-3 text-xs font-bold text-primary-foreground"><PackagePlus className="size-3.5" /><span>{locale === 'en' ? `Register "${searchQuery}"` : `Registrar "${searchQuery}"`}</span></button>
        )}
      </div>
    );
  }
  const hasRealInventory = stockByProduct.size > 0;
  return (
    <div className="grid min-h-0 flex-1 grid-cols-2 content-start gap-2 overflow-y-auto pr-0.5 sm:grid-cols-3">
      {products.map((p) => {
        const avail = stockByProduct.get(p.id) ?? (hasRealInventory ? 0 : undefined);
        const rateBps = p.taxRateBps ?? 0;
        const isEs = locale !== 'en';
        const badgeText = rateBps > 0 ? `${isSeniat || isEs ? 'IVA' : 'TAX'} ${formatBpsLabel(rateBps)}%` : (isSeniat ? 'EXENTO 0%' : (isEs ? 'EXENTO' : 'EXEMPT'));
        return (
          <button key={p.id} type="button" onClick={() => onAddToCart(p)} className="group flex h-auto min-h-28 flex-col items-stretch justify-between overflow-hidden rounded-xl border border-border bg-background p-2.5 text-left transition-all hover:border-primary hover:bg-primary/5 active:scale-[0.99]">
            <div className="w-full min-w-0">
              <div className="flex min-w-0 items-center justify-between gap-1">
                <div className="flex shrink-0 items-center gap-1">
                  <span className={`shrink-0 rounded px-1.5 py-0.5 font-mono text-[11px] font-bold tabular-nums ${rateBps > 0 ? 'bg-primary/10 text-primary' : 'bg-status-success-bg text-status-success-text'}`}>{badgeText}</span>
                  {avail !== undefined ? <span className="shrink-0 rounded bg-muted/70 px-1.5 py-0.5 font-mono text-[11px] font-medium text-muted-foreground tabular-nums">Disp:{avail}</span> : null}
                </div>
              </div>
              <div className="mt-1">
                <span title={p.sku} className="inline-block whitespace-nowrap rounded bg-muted px-1.5 py-0.5 font-mono text-[10px] font-semibold text-muted-foreground">{p.sku}</span>
              </div>
              <div className="mt-1.5 line-clamp-2 text-xs font-bold leading-snug text-foreground">{p.name}</div>
            </div>
            <div className="mt-2 flex w-full items-baseline justify-between gap-2 border-t border-border/60 pt-1.5">
              <span className="whitespace-nowrap font-mono text-sm font-extrabold text-foreground tabular-nums">{isDualCurrency ? formatMinorUnits(p.basePriceMinor, baseCurrency) : formatCompactMoney(p.basePriceMinor, baseCurrency)}</span>
              {isDualCurrency && secondaryCurrency ? (
                <span className="whitespace-nowrap font-mono text-[11px] font-semibold text-primary tabular-nums">{formatMinorUnits(usdToVesMinor(p.basePriceMinor, rateMicros), secondaryCurrency)}</span>
              ) : null}
            </div>
          </button>
        );
      })}
    </div>
  );
}
