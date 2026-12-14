import { useQuery } from '@tanstack/react-query';
import { Percent } from 'lucide-react';
import { KpiCard, PageHeader, StatusBadge } from '@shac/ui';
import { useLocale } from '../lib/marketProfile';
import { CatalogPromotionsPanel } from './CatalogPromotionsPanel';
import { readApiError, type Phase2ViewProps } from './phase2-format';

/** Stitch 2B Promotions & Coupon Codes management route (/promotions). */
export function PromotionsView({ rpc }: Phase2ViewProps) {
  const [locale] = useLocale();
  const en = locale === 'en';
  const promosQuery = useQuery({
    queryKey: ['catalog', 'promotions'],
    queryFn: async () => {
      const res = await rpc.api.catalog.promotions.$get();
      if (!res.ok) throw await readApiError(res);
      return res.json();
    },
  });

  const items = promosQuery.data?.items ?? [];
  const activeCount = items.filter((p) => p.isActive).length;
  const totalUses = items.reduce((acc, p) => acc + p.usedCount, 0);

  return (
    <section className="min-w-0 space-y-4" data-slot="promotions-view">
      <PageHeader
        title={en ? 'Promotions & Coupons' : 'Promociones & Cupones'}
        description={
          en
            ? 'Commercial discount rules, coupon codes & redemption limits.'
            : 'Reglas comerciales, códigos promocionales y límites de redención.'
        }
        actions={<StatusBadge label={en ? '5-Layer Pricing' : 'Motor 5-Capas'} tone="info" icon={<Percent className="size-3" />} />}
      />
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <KpiCard title={en ? 'Active Coupons' : 'Cupones Activos'} value={activeCount} />
        <KpiCard title={en ? 'Total Redemptions' : 'Redenciones Totales'} value={totalUses} />
        <KpiCard
          title={en ? 'Discount Application' : 'Aplicación de Descuentos'}
          value={en ? 'Automatic' : 'Automática'}
          comparisonLabel={en ? 'Applied at checkout & quotes' : 'Aplicado en caja y cotizaciones'}
        />
      </div>
      <CatalogPromotionsPanel rpc={rpc} expanded />
    </section>
  );
}
