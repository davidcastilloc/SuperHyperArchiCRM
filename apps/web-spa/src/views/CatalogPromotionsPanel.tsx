import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Ticket } from 'lucide-react';
import { StatusBadge } from '@shac/ui';
import { getCatalogStrings } from '../lib/catalogLocale';
import { useLocale } from '../lib/marketProfile';
import { INPUT_CLS, parseNonNegInt, parsePercentToBps, readApiError, type Phase2ViewProps } from './phase2-format';

function parsePromoDiscountBps(benefitsJson: string): number {
  try {
    const parsed = JSON.parse(benefitsJson || '{}') as { discountBps?: number };
    return typeof parsed.discountBps === 'number' ? parsed.discountBps : 0;
  } catch {
    return 0;
  }
}

export function CatalogPromotionsPanel({
  rpc,
  expanded = false,
  formOpen,
  onToggleForm,
}: {
  rpc: Phase2ViewProps['rpc'];
  expanded?: boolean;
  formOpen?: boolean;
  onToggleForm?: (open: boolean) => void;
}) {
  const [locale] = useLocale();
  const s = getCatalogStrings(locale).structure;
  const queryClient = useQueryClient();
  const [internalOpen, setInternalOpen] = useState(expanded);
  const showForm = formOpen ?? internalOpen;
  const setShowForm = onToggleForm ?? setInternalOpen;
  const [name, setName] = useState('Descuento Apertura 15%');
  const [couponCode, setCouponCode] = useState('APERTURA15');
  const [discountPercent, setDiscountPercent] = useState('15');
  const [maxUsesInput, setMaxUsesInput] = useState('200');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const promosQuery = useQuery({
    queryKey: ['catalog', 'promotions'],
    queryFn: async () => {
      const res = await rpc.api.catalog.promotions.$get();
      if (!res.ok) throw await readApiError(res);
      return res.json();
    },
  });

  const createMutation = useMutation({
    mutationFn: async () => {
      const discountBps = Math.max(100, parsePercentToBps(discountPercent));
      const maxUses = Math.max(1, parseNonNegInt(maxUsesInput, 200));
      const res = await rpc.api.catalog.promotions.$post({
        json: {
          name: name.trim(),
          couponCode: couponCode.trim().toUpperCase(),
          discountBps,
          maxUses,
        },
      });
      if (!res.ok) throw await readApiError(res);
      return res.json();
    },
    onSuccess: () => {
      setErrorMsg(null);
      if (!expanded) setShowForm(false);
      void queryClient.invalidateQueries({ queryKey: ['catalog', 'promotions'] });
    },
    onError: (err: Error) => setErrorMsg(err.message),
  });

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!name.trim() || !couponCode.trim() || createMutation.isPending) return;
    createMutation.mutate();
  }

  const items = promosQuery.data?.items ?? [];

  return (
    <div
      data-slot="catalog-promos-panel"
      className="min-w-0 space-y-3 rounded-xl border border-border bg-card p-4 shadow-xs"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-foreground">{s.promosTitle}</h2>
        {!showForm ? (
          <button
            type="button"
            onClick={() => setShowForm(true)}
            className="inline-flex h-8 items-center gap-1 rounded-md border border-border bg-background px-2.5 text-xs font-medium hover:bg-muted"
          >
            <Plus className="size-3.5" />
            <span>{s.createCoupon}</span>
          </button>
        ) : !expanded ? (
          <button
            type="button"
            onClick={() => setShowForm(false)}
            className="inline-flex h-8 items-center rounded-md border border-border bg-background px-2.5 text-xs font-medium text-muted-foreground hover:bg-muted"
          >
            <span>{locale === 'en' ? 'Close' : 'Cerrar'}</span>
          </button>
        ) : null}
      </div>

      {errorMsg ? (
        <div role="alert" className="rounded-md border border-status-error-border bg-status-error-bg px-3 py-2 text-xs text-status-error-text">
          {errorMsg}
        </div>
      ) : null}

      {showForm ? (
        <form onSubmit={handleSubmit} className="grid grid-cols-1 gap-2.5 rounded-lg border border-border bg-muted/30 p-3 sm:grid-cols-2">
          <label className="space-y-1 text-xs sm:col-span-2">
            <span className="font-medium text-muted-foreground">{locale === 'en' ? 'Campaign name' : 'Nombre de campaña'}</span>
            <input value={name} onChange={(e) => setName(e.target.value)} className={`${INPUT_CLS} w-full`} />
          </label>
          <label className="space-y-1 text-xs">
            <span className="font-medium text-muted-foreground">{locale === 'en' ? 'Coupon code' : 'Código cupón'}</span>
            <input value={couponCode} onChange={(e) => setCouponCode(e.target.value)} className={`${INPUT_CLS} w-full font-mono text-xs uppercase`} />
          </label>
          <div className="grid grid-cols-2 gap-2">
            <label className="space-y-1 text-xs">
              <span className="font-medium text-muted-foreground">{locale === 'en' ? 'Discount (%)' : 'Dto (%)'}</span>
              <input value={discountPercent} onChange={(e) => setDiscountPercent(e.target.value)} className={`${INPUT_CLS} w-full font-mono tabular-nums`} />
            </label>
            <label className="space-y-1 text-xs">
              <span className="font-medium text-muted-foreground">{locale === 'en' ? 'Max uses' : 'Máx. usos'}</span>
              <input value={maxUsesInput} onChange={(e) => setMaxUsesInput(e.target.value)} className={`${INPUT_CLS} w-full font-mono tabular-nums`} />
            </label>
          </div>
          <button
            type="submit"
            disabled={createMutation.isPending || !name.trim() || !couponCode.trim()}
            className="inline-flex h-9 items-center justify-center gap-1.5 rounded-md bg-primary px-3 text-xs font-semibold text-primary-foreground sm:col-span-2 disabled:opacity-50"
          >
            <Plus className="size-3.5" />
            <span>{s.createCoupon}</span>
          </button>
        </form>
      ) : null}

      {items.length === 0 ? (
        <p className="rounded-lg border border-dashed border-border py-6 text-center text-xs text-muted-foreground">
          {locale === 'en' ? 'No active promotional coupons yet.' : 'Sin cupones promocionales registrados.'}
        </p>
      ) : (
        <div className={expanded ? 'grid grid-cols-1 gap-3 md:grid-cols-2' : 'space-y-2.5'}>
          {items.map((p) => {
            const bps = parsePromoDiscountBps(p.benefitsJson);
            const pctLabel = `-${(bps / 100).toFixed(1).replace(/\.0$/, '')}%`;
            const maxUses = p.maxUses ?? 100;
            const fillPct = maxUses > 0 ? Math.min(100, Math.round((p.usedCount * 100) / maxUses)) : 0;
            return (
              <div key={p.id} className="space-y-2 rounded-lg border border-border bg-background/60 p-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2">
                    <StatusBadge label={p.couponCode ?? 'AUTO'} tone="info" icon={<Ticket className="size-3" />} />
                    <span className="truncate text-xs font-semibold text-foreground">{p.name}</span>
                  </div>
                  <span className="shrink-0 font-mono text-sm font-bold text-foreground tabular-nums">{pctLabel}</span>
                </div>
                <div className="flex items-center gap-2.5">
                  <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted">
                    <div className="h-full rounded-full bg-primary" style={{ width: `${fillPct}%` }} />
                  </div>
                  <span className="shrink-0 font-mono text-[11px] text-muted-foreground tabular-nums">
                    {p.usedCount} / {p.maxUses ?? '∞'} {s.uses}
                  </span>
                  <StatusBadge label={p.isActive ? s.activeDot : s.pausedDot} tone={p.isActive ? 'success' : 'neutral'} appearance="dot" />
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
