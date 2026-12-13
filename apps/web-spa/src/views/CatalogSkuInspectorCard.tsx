import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Edit3, Minus, PackagePlus, Plus, Printer } from 'lucide-react';
import { BarcodeSvg, SegmentedTabs, StatusBadge } from '@shac/ui';
import {
  classifyMarginTone,
  computeMarginBps,
  formatBpsPercent,
  formatRateMicrosDecimal,
} from '../lib/catalogHelpers';
import { getCatalogStrings } from '../lib/catalogLocale';
import type { UiLocale } from '../lib/posLocale';
import type { CatalogProductItem } from './CatalogProductFormPanel';
import { formatBpsLabel, formatMinorUnits, readApiError, usdToVesMinor, type Phase2ViewProps } from './phase2-format';

type TemplateCode = 'SHELF_DUAL_CURRENCY' | 'THERMAL_28x18' | 'QR_ASSET';

export function CatalogSkuInspectorCard({
  rpc,
  locale,
  product,
  baseCurrency,
  secondaryCurrency,
  isDualCurrency,
  isSeniat,
  rateMicros,
  onEdit,
  onReceiveStock,
  receivePending,
  onStatus,
  onError,
}: {
  rpc: Phase2ViewProps['rpc'];
  locale: UiLocale;
  product: CatalogProductItem;
  baseCurrency: string;
  secondaryCurrency: string;
  isDualCurrency: boolean;
  isSeniat: boolean;
  rateMicros: number;
  onEdit: (p: CatalogProductItem) => void;
  onReceiveStock?: (p: CatalogProductItem) => void;
  receivePending: boolean;
  onStatus: (msg: string) => void;
  onError: (msg: string) => void;
}) {
  const s = getCatalogStrings(locale).catalog;
  const queryClient = useQueryClient();
  const [templateCode, setTemplateCode] = useState<TemplateCode>('SHELF_DUAL_CURRENCY');
  const [copies, setCopies] = useState(12);

  const quoteQuery = useQuery({
    queryKey: ['catalog', 'pricing-quote', product.id, isDualCurrency ? secondaryCurrency : 'none', rateMicros],
    queryFn: async () => {
      const res = await rpc.api.catalog.pricing.quote.$post({
        json: {
          productId: product.id,
          qty: 1,
          ...(isDualCurrency ? { secondaryCurrency } : {}),
        },
      });
      if (!res.ok) return null;
      return res.json();
    },
    staleTime: 15_000,
  });

  const batchMutation = useMutation({
    mutationFn: async () => {
      const res = await rpc.api.catalog.labels.batches.$post({
        json: {
          clientMutationId: crypto.randomUUID(),
          templateCode,
          primaryCurrency: product.primaryCurrency,
          secondaryCurrency: isDualCurrency ? secondaryCurrency : product.primaryCurrency,
          ...(isDualCurrency ? { rateMicros } : {}),
          items: [
            {
              productId: product.id,
              sku: product.sku,
              qtyCopies: copies,
              pricePrimaryMinor: product.basePriceMinor,
            },
          ],
        },
      });
      if (!res.ok) throw await readApiError(res);
      return res.json();
    },
    onSuccess: (data) => {
      void queryClient.invalidateQueries({ queryKey: ['catalog', 'label-batches'] });
      onStatus(
        locale === 'en'
          ? `Label batch ${data.id.slice(0, 8)} (${copies}x ${data.templateCode}) saved.`
          : `Lote de etiquetas ${data.id.slice(0, 8)} (${copies}x ${data.templateCode}) guardado.`,
      );
    },
    onError: (err: Error) => onError(err.message),
  });

  const q = quoteQuery.data;
  const baseMinor = q?.baseReferencePriceMinor ?? product.basePriceMinor;
  const costMinor = q?.unitCostMinor ?? product.costPriceMinor;
  const marginBps = q?.marginBps ?? computeMarginBps(baseMinor, costMinor);
  const marginTone = classifyMarginTone(marginBps);
  const omnibus30dMinor = q?.lowest30dMinor ?? baseMinor;
  const netWithTaxMinor = q?.unitPriceWithTaxMinor ?? product.basePriceMinor;
  const secondaryWithTaxMinor =
    q?.secondaryUnitPriceWithTaxMinor ??
    (isDualCurrency ? usdToVesMinor(netWithTaxMinor, rateMicros) : null);

  const taxBadgeLabel =
    product.taxRateBps === 0
      ? (locale === 'en' ? 'EXEMPT 0%' : 'EXENTO 0%')
      : `${isSeniat ? 'IVA' : 'Tax'} ${formatBpsLabel(product.taxRateBps)}%`;
  const taxTone =
    product.taxRateBps === 0 ? 'success' : product.taxRateBps >= 1600 ? 'info' : 'neutral';
  const isFefo =
    product.trackingMode === 'LOT' ||
    product.trackingMode === 'LOT_EXPIRY' ||
    product.trackingMode === 'SERIAL';
  const marginColor =
    marginTone === 'error'
      ? 'text-status-error-text'
      : marginTone === 'warning'
        ? 'text-status-warning-text'
        : 'text-status-success-text';

  return (
    <aside
      data-slot="catalog-sku-inspector"
      className="min-w-0 space-y-3 rounded-xl border border-border bg-card p-4 shadow-xs"
    >
      <div className="space-y-1.5">
        <p className="text-overline font-semibold uppercase text-muted-foreground">{s.inspectorTitle}</p>
        <h2 className="truncate text-base font-bold text-foreground">{product.name}</h2>
        <p className="font-mono text-xs text-muted-foreground">
          {product.sku}
          {product.gtin && product.gtin !== product.sku ? ` · ${product.gtin}` : ''}
        </p>
        <div className="flex flex-wrap gap-1.5 pt-0.5">
          <StatusBadge
            label={isFefo ? 'FEFO · Lote + Vence' : (locale === 'en' ? 'Standard' : 'Estándar')}
            tone={isFefo ? 'warning' : 'neutral'}
          />
          <StatusBadge label={taxBadgeLabel} tone={taxTone} />
        </div>
      </div>

      <div className="space-y-2 border-t border-border pt-3">
        <h3 className="text-xs font-semibold text-foreground">{s.quoteHeading}</h3>
        <div className="grid grid-cols-2 gap-2 rounded-lg bg-muted/50 p-2.5 text-xs">
          <div>
            <p className="text-[11px] text-muted-foreground">{s.basePrice}</p>
            <p className="font-mono font-semibold tabular-nums">{formatMinorUnits(baseMinor, baseCurrency)}</p>
          </div>
          <div>
            <p className="text-[11px] text-muted-foreground">{s.costPrice}</p>
            <p className="font-mono font-semibold tabular-nums">{formatMinorUnits(costMinor, baseCurrency)}</p>
          </div>
          <div>
            <p className="text-[11px] text-muted-foreground">{s.margin}</p>
            <p className={`font-mono font-semibold tabular-nums ${marginColor}`}>
              {marginBps > 0 ? `+${formatBpsPercent(marginBps)}` : formatBpsPercent(marginBps)}
            </p>
          </div>
          <div>
            <p className="text-[11px] text-muted-foreground">{s.omnibus30d}</p>
            <p className="font-mono font-semibold tabular-nums">{formatMinorUnits(omnibus30dMinor, baseCurrency)}</p>
          </div>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-1 rounded-lg bg-muted/60 px-2.5 py-1.5 text-xs">
          <span className="text-muted-foreground">{s.netPlusTax}:</span>
          <span className="font-mono font-bold tabular-nums">
            {formatMinorUnits(netWithTaxMinor, baseCurrency)}
            {secondaryWithTaxMinor !== null ? ` · ${formatMinorUnits(secondaryWithTaxMinor, secondaryCurrency)}` : ''}
          </span>
        </div>
      </div>

      <div className="space-y-2.5 border-t border-border pt-3">
        <h3 className="text-xs font-semibold text-foreground">{s.labelStudio}</h3>
        <SegmentedTabs
          activeId={templateCode}
          onSelect={(id) => setTemplateCode(id as TemplateCode)}
          className="w-full justify-between"
          tabs={[
            { id: 'SHELF_DUAL_CURRENCY', label: s.tplShelf },
            { id: 'THERMAL_28x18', label: s.tplThermal },
            { id: 'QR_ASSET', label: s.tplQr },
          ]}
        />
        <div
          data-slot="label-preview-card"
          className="space-y-1 rounded-lg border-2 border-dashed border-input bg-muted/30 p-3 text-center"
        >
          <p className="truncate text-xs font-semibold text-foreground">{product.name}</p>
          <p className="font-mono text-xl font-bold tracking-tight text-foreground tabular-nums">
            {formatMinorUnits(netWithTaxMinor, baseCurrency)}
          </p>
          {isDualCurrency && secondaryWithTaxMinor !== null ? (
            <p className="font-mono text-[11px] text-muted-foreground tabular-nums">
              {formatMinorUnits(secondaryWithTaxMinor, secondaryCurrency)} · {s.rateLabel} {formatRateMicrosDecimal(rateMicros)}
            </p>
          ) : (
            <p className="font-mono text-[11px] text-muted-foreground">{templateCode}</p>
          )}
          <BarcodeSvg value={product.sku} height={40} className="mt-1 w-full justify-center" />
        </div>

        <div className="flex items-center gap-2">
          <div className="inline-flex h-9 items-center rounded-md border border-input bg-background px-1">
            <button
              type="button"
              aria-label={locale === 'en' ? 'Decrease copies' : 'Reducir copias'}
              onClick={() => setCopies((prev) => Math.max(1, prev - 1))}
              className="inline-flex size-7 items-center justify-center rounded hover:bg-muted"
            >
              <Minus className="size-3.5" />
            </button>
            <span aria-label={`${copies} ${s.copies}`} className="min-w-10 text-center font-mono text-xs font-medium tabular-nums">
              {copies}x
            </span>
            <button
              type="button"
              aria-label={locale === 'en' ? 'Increase copies' : 'Aumentar copias'}
              onClick={() => setCopies((prev) => Math.min(1000, prev + 1))}
              className="inline-flex size-7 items-center justify-center rounded hover:bg-muted"
            >
              <Plus className="size-3.5" />
            </button>
          </div>
          <button
            type="button"
            disabled={batchMutation.isPending}
            onClick={() => batchMutation.mutate()}
            className="inline-flex h-9 flex-1 items-center justify-center gap-1.5 rounded-md bg-primary px-3 text-xs font-semibold text-primary-foreground shadow-xs hover:bg-primary-hover disabled:opacity-50"
          >
            <Printer className="size-3.5" />
            <span className="truncate">{s.printBatch}</span>
          </button>
        </div>

        <div className={onReceiveStock ? 'grid grid-cols-2 gap-2' : 'grid grid-cols-1 gap-2'}>
          <button
            type="button"
            onClick={() => onEdit(product)}
            className="inline-flex h-8 items-center justify-center gap-1.5 rounded-md border border-border bg-background px-2.5 text-xs font-medium hover:bg-muted"
          >
            <Edit3 className="size-3.5 text-muted-foreground" />
            <span>{s.editSku}</span>
          </button>
          {onReceiveStock ? (
            <button
              type="button"
              disabled={receivePending}
              onClick={() => onReceiveStock(product)}
              className="inline-flex h-8 items-center justify-center gap-1.5 rounded-md border border-border bg-background px-2.5 text-xs font-medium hover:bg-muted disabled:opacity-50"
            >
              <PackagePlus className="size-3.5 text-muted-foreground" />
              <span>{s.receiveFefo}</span>
            </button>
          ) : null}
        </div>
      </div>
    </aside>
  );
}
