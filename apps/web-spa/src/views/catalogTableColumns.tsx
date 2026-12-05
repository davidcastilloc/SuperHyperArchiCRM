import type { DataTableColumn } from '@shac/ui';
import { StatusBadge } from '@shac/ui';
import { classifyMarginTone, computeMarginBps, formatBpsPercent } from '../lib/catalogHelpers';
import { getCatalogStrings } from '../lib/catalogLocale';
import type { UiLocale } from '../lib/posLocale';
import type { CatalogProductItem } from './CatalogProductFormPanel';
import { formatBpsLabel, formatMinorUnits, usdToVesMinor } from './phase2-format';

export function buildCatalogTableColumns(params: {
  locale: UiLocale;
  categoryMap: ReadonlyMap<string, string>;
  isDualCurrency: boolean;
  isSeniat: boolean;
  rateMicros: number;
  secondaryCurrency: string;
}): DataTableColumn<CatalogProductItem>[] {
  const { locale, categoryMap, isDualCurrency, isSeniat, rateMicros, secondaryCurrency } = params;
  const s = getCatalogStrings(locale).catalog;

  return [
    {
      id: 'sku',
      header: s.colSku,
      className: 'px-2 whitespace-nowrap',
      sortValue: (p) => p.sku,
      cell: (p) => <span className="font-mono text-xs font-medium text-foreground">{p.sku}</span>,
    },
    {
      id: 'name',
      header: s.colProduct,
      className: 'px-2',
      sortValue: (p) => p.name,
      cell: (p) => {
        const cat = p.categoryId ? categoryMap.get(p.categoryId) : null;
        const fefo = p.trackingMode === 'LOT' || p.trackingMode === 'LOT_EXPIRY';
        return (
          <div className="min-w-0 max-w-44 space-y-0.5">
            <p className="truncate text-xs font-semibold text-foreground">{p.name}</p>
            <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
              <span className="truncate">{cat ?? 'General'} · {fefo ? 'FEFO' : (locale === 'en' ? 'Std' : 'Estándar')}</span>
              <StatusBadge label="" tone={p.isActive ? 'success' : 'neutral'} appearance="dot" />
            </div>
          </div>
        );
      },
    },
    {
      id: 'tax',
      header: s.colTax,
      className: 'px-2 whitespace-nowrap',
      cell: (p) => (
        <StatusBadge
          className="whitespace-nowrap"
          label={
            p.taxRateBps === 0
              ? (locale === 'en' ? 'EXEMPT' : 'EXENTO 0%')
              : `${isSeniat ? 'IVA' : 'Tax'} ${formatBpsLabel(p.taxRateBps)}%`
          }
          tone={p.taxRateBps === 0 ? 'success' : p.taxRateBps >= 1600 ? 'info' : 'neutral'}
        />
      ),
    },
    {
      id: 'price',
      header: s.colPrice,
      align: 'right',
      className: 'px-2 whitespace-nowrap',
      sortValue: (p) => p.basePriceMinor,
      cell: (p) => (
        <div className="space-y-0.5 text-right font-mono tabular-nums">
          <p className="text-xs font-semibold text-foreground">{formatMinorUnits(p.basePriceMinor, p.primaryCurrency)}</p>
          {isDualCurrency ? (
            <p className="text-[11px] text-muted-foreground">
              {formatMinorUnits(usdToVesMinor(p.basePriceMinor, rateMicros), secondaryCurrency)}
            </p>
          ) : null}
        </div>
      ),
    },
    {
      id: 'margin',
      header: s.colMargin,
      align: 'right',
      className: 'px-2 whitespace-nowrap',
      cell: (p) => {
        const bps = computeMarginBps(p.basePriceMinor, p.costPriceMinor);
        return (
          <StatusBadge
            className="whitespace-nowrap"
            label={bps > 0 ? `+${formatBpsPercent(bps)}` : formatBpsPercent(bps)}
            tone={classifyMarginTone(bps)}
          />
        );
      },
    },
  ];
}
