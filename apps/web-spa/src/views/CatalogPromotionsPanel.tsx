import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Pencil, Pause, Play, Plus, Ticket, Trash2 } from 'lucide-react';
import { StatusBadge } from '@shac/ui';
import { getCatalogStrings } from '../lib/catalogLocale';
import { useLocale } from '../lib/marketProfile';
import { INPUT_CLS, parseMajorToMinor, parseNonNegInt, parsePercentToBps, readApiError, SELECT_CLS, type Phase2ViewProps } from './phase2-format';

interface ParsedPromoMeta {
  discountType: 'percent' | 'fixed';
  discountBps: number;
  discountFixedMinor: number;
  minPurchaseMinor: number;
  scopeKind: 'all' | 'category' | 'sku';
  scopeValue: string;
}

function parsePromoMeta(benefitsJson: string, rulesTreeJson: string): ParsedPromoMeta {
  try {
    const b = JSON.parse(benefitsJson || '{}') as Record<string, unknown>;
    const r = JSON.parse(rulesTreeJson || '{}') as Record<string, unknown>;
    return {
      discountType: b.discountType === 'fixed' ? 'fixed' : 'percent',
      discountBps: typeof b.discountBps === 'number' ? b.discountBps : 0,
      discountFixedMinor: typeof b.discountFixedMinor === 'number' ? b.discountFixedMinor : 0,
      minPurchaseMinor: typeof r.minPurchaseMinor === 'number' ? r.minPurchaseMinor : 0,
      scopeKind: r.scopeKind === 'category' || r.scopeKind === 'sku' ? r.scopeKind : 'all',
      scopeValue: typeof r.scopeValue === 'string' ? r.scopeValue : '',
    };
  } catch {
    return { discountType: 'percent', discountBps: 0, discountFixedMinor: 0, minPurchaseMinor: 0, scopeKind: 'all', scopeValue: '' };
  }
}

function toEpochSec(dateStr: string): number | null {
  if (!dateStr.trim()) return null;
  const ms = Date.parse(dateStr);
  return Number.isFinite(ms) ? Math.floor(ms / 1000) : null;
}

function toDateInput(sec: number | null): string {
  if (!sec) return '';
  try { return new Date(sec * 1000).toISOString().slice(0, 10); } catch { return ''; }
}

/** Promotions & Coupons CRUD panel with validity window, min purchase, fixed/percent and scope rules. */
export function CatalogPromotionsPanel({
  rpc, expanded = false, formOpen, onToggleForm,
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

  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [couponCode, setCouponCode] = useState('');
  const [discountType, setDiscountType] = useState<'percent' | 'fixed'>('percent');
  const [discountPercent, setDiscountPercent] = useState('15');
  const [fixedMajor, setFixedMajor] = useState('5.00');
  const [maxUsesInput, setMaxUsesInput] = useState('200');
  const [minPurchaseMajor, setMinPurchaseMajor] = useState('0');
  const [startsAtStr, setStartsAtStr] = useState('');
  const [endsAtStr, setEndsAtStr] = useState('');
  const [scopeKind, setScopeKind] = useState<'all' | 'category' | 'sku'>('all');
  const [scopeValue, setScopeValue] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const promosQuery = useQuery({
    queryKey: ['catalog', 'promotions'],
    queryFn: async () => {
      const res = await rpc.api.catalog.promotions.$get();
      if (!res.ok) throw await readApiError(res);
      return res.json();
    },
  });

  function resetForm() {
    setEditingId(null);
    setName('');
    setCouponCode('');
    setDiscountType('percent');
    setDiscountPercent('15');
    setFixedMajor('5.00');
    setMaxUsesInput('200');
    setMinPurchaseMajor('0');
    setStartsAtStr('');
    setEndsAtStr('');
    setScopeKind('all');
    setScopeValue('');
  }

  const saveMutation = useMutation({
    mutationFn: async () => {
      const payload = {
        name: name.trim(),
        couponCode: couponCode.trim().toUpperCase(),
        discountType,
        discountBps: discountType === 'percent' ? Math.max(100, parsePercentToBps(discountPercent)) : 0,
        discountFixedMinor: discountType === 'fixed' ? Math.max(1, parseMajorToMinor(fixedMajor)) : 0,
        minPurchaseMinor: Math.max(0, parseMajorToMinor(minPurchaseMajor)),
        maxUses: Math.max(1, parseNonNegInt(maxUsesInput, 200)),
        startsAt: toEpochSec(startsAtStr),
        endsAt: toEpochSec(endsAtStr),
        scopeKind,
        scopeValue: scopeKind !== 'all' ? scopeValue.trim() || undefined : undefined,
      };
      const res = editingId
        ? await rpc.api.catalog.promotions[':id'].$patch(
          { param: { id: editingId } },
          { init: { body: JSON.stringify(payload), headers: { 'content-type': 'application/json' } } },
        )
        : await rpc.api.catalog.promotions.$post({ json: payload });
      if (!res.ok) throw await readApiError(res);
      return res.json();
    },
    onSuccess: () => {
      setErrorMsg(null);
      resetForm();
      if (!expanded) setShowForm(false);
      void queryClient.invalidateQueries({ queryKey: ['catalog', 'promotions'] });
    },
    onError: (err: Error) => setErrorMsg(err.message),
  });

  const toggleMutation = useMutation({
    mutationFn: async ({ id, isActive }: { id: string; isActive: boolean }) => {
      const res = await rpc.api.catalog.promotions[':id'].$patch(
        { param: { id } },
        { init: { body: JSON.stringify({ isActive }), headers: { 'content-type': 'application/json' } } },
      );
      if (!res.ok) throw await readApiError(res);
      return res.json();
    },
    onSuccess: () => { setErrorMsg(null); void queryClient.invalidateQueries({ queryKey: ['catalog', 'promotions'] }); },
    onError: (err: Error) => setErrorMsg(err.message),
  });

  const deleteMutation = useMutation({
    mutationFn: async (id: string) => {
      const res = await rpc.api.catalog.promotions[':id'].$delete({ param: { id } });
      if (!res.ok) throw await readApiError(res);
      return res.json();
    },
    onSuccess: () => {
      setErrorMsg(null);
      if (editingId) resetForm();
      void queryClient.invalidateQueries({ queryKey: ['catalog', 'promotions'] });
    },
    onError: (err: Error) => setErrorMsg(err.message),
  });

  function startEdit(p: (typeof items)[number]) {
    const meta = parsePromoMeta(p.benefitsJson, p.rulesTreeJson);
    setEditingId(p.id);
    setName(p.name);
    setCouponCode(p.couponCode ?? '');
    setDiscountType(meta.discountType);
    setDiscountPercent(meta.discountBps > 0 ? String(meta.discountBps / 100) : '15');
    setFixedMajor(meta.discountFixedMinor > 0 ? (meta.discountFixedMinor / 100).toFixed(2) : '5.00');
    setMaxUsesInput(String(p.maxUses ?? 200));
    setMinPurchaseMajor(meta.minPurchaseMinor > 0 ? (meta.minPurchaseMinor / 100).toFixed(2) : '0');
    setStartsAtStr(toDateInput(p.startsAt));
    setEndsAtStr(toDateInput(p.endsAt));
    setScopeKind(meta.scopeKind);
    setScopeValue(meta.scopeValue);
    setShowForm(true);
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!name.trim() || !couponCode.trim() || saveMutation.isPending) return;
    saveMutation.mutate();
  }

  const items = promosQuery.data?.items ?? [];

  return (
    <div data-slot="catalog-promos-panel" className="min-w-0 space-y-3 rounded-xl border border-border bg-card p-4 shadow-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-foreground">{s.promosTitle}</h2>
        {!showForm ? (
          <button type="button" onClick={() => setShowForm(true)} className="inline-flex h-8 items-center gap-1 rounded-md border border-border bg-background px-2.5 text-xs font-medium hover:bg-muted">
            <Plus className="size-3.5" /><span>{s.createCoupon}</span>
          </button>
        ) : !expanded || editingId ? (
          <button type="button" onClick={() => { resetForm(); if (!expanded) setShowForm(false); }} className="inline-flex h-8 items-center rounded-md border border-border bg-background px-2.5 text-xs font-medium text-muted-foreground hover:bg-muted">
            <span>{editingId ? (locale === 'en' ? 'Cancel edit' : 'Cancelar edición') : (locale === 'en' ? 'Close' : 'Cerrar')}</span>
          </button>
        ) : null}
      </div>

      {errorMsg ? <div role="alert" className="rounded-md border border-status-error-border bg-status-error-bg px-3 py-2 text-xs text-status-error-text">{errorMsg}</div> : null}

      {showForm ? (
        <form onSubmit={handleSubmit} className="grid grid-cols-1 gap-2.5 rounded-lg border border-border bg-muted/30 p-3 sm:grid-cols-2">
          <label className="space-y-1 text-xs">
            <span className="font-medium text-muted-foreground">{locale === 'en' ? 'Campaign name' : 'Nombre de campaña'}</span>
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Descuento Apertura 15%" className={`${INPUT_CLS} w-full`} />
          </label>
          <label className="space-y-1 text-xs">
            <span className="font-medium text-muted-foreground">{locale === 'en' ? 'Coupon code' : 'Código cupón'}</span>
            <input value={couponCode} onChange={(e) => setCouponCode(e.target.value)} placeholder="APERTURA15" className={`${INPUT_CLS} w-full font-mono text-xs uppercase`} />
          </label>
          <div className="grid grid-cols-2 gap-2">
            <label className="space-y-1 text-xs">
              <span className="font-medium text-muted-foreground">{locale === 'en' ? 'Discount type' : 'Tipo dto.'}</span>
              <select value={discountType} onChange={(e) => setDiscountType(e.target.value as 'percent' | 'fixed')} className={`${SELECT_CLS} w-full`}>
                <option value="percent">{locale === 'en' ? 'Percent (%)' : 'Porcentaje (%)'}</option>
                <option value="fixed">{locale === 'en' ? 'Fixed ($)' : 'Monto fijo ($)'}</option>
              </select>
            </label>
            <label className="space-y-1 text-xs">
              <span className="font-medium text-muted-foreground">{discountType === 'percent' ? (locale === 'en' ? 'Discount (%)' : 'Dto (%)') : (locale === 'en' ? 'Amount ($)' : 'Monto ($)')}</span>
              <input value={discountType === 'percent' ? discountPercent : fixedMajor} onChange={(e) => discountType === 'percent' ? setDiscountPercent(e.target.value) : setFixedMajor(e.target.value)} className={`${INPUT_CLS} w-full font-mono tabular-nums`} />
            </label>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <label className="space-y-1 text-xs">
              <span className="font-medium text-muted-foreground">{locale === 'en' ? 'Min purchase ($)' : 'Compra mín. ($)'}</span>
              <input value={minPurchaseMajor} onChange={(e) => setMinPurchaseMajor(e.target.value)} className={`${INPUT_CLS} w-full font-mono tabular-nums`} />
            </label>
            <label className="space-y-1 text-xs">
              <span className="font-medium text-muted-foreground">{locale === 'en' ? 'Max uses' : 'Máx. usos'}</span>
              <input value={maxUsesInput} onChange={(e) => setMaxUsesInput(e.target.value)} className={`${INPUT_CLS} w-full font-mono tabular-nums`} />
            </label>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <label className="space-y-1 text-xs">
              <span className="font-medium text-muted-foreground">{locale === 'en' ? 'Starts at' : 'Inicio vigencia'}</span>
              <input type="date" value={startsAtStr} onChange={(e) => setStartsAtStr(e.target.value)} className={`${INPUT_CLS} w-full font-mono text-xs`} />
            </label>
            <label className="space-y-1 text-xs">
              <span className="font-medium text-muted-foreground">{locale === 'en' ? 'Expires at' : 'Expira el'}</span>
              <input type="date" value={endsAtStr} onChange={(e) => setEndsAtStr(e.target.value)} className={`${INPUT_CLS} w-full font-mono text-xs`} />
            </label>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <label className="space-y-1 text-xs">
              <span className="font-medium text-muted-foreground">{locale === 'en' ? 'Applies to' : 'Alcance'}</span>
              <select value={scopeKind} onChange={(e) => setScopeKind(e.target.value as 'all' | 'category' | 'sku')} className={`${SELECT_CLS} w-full`}>
                <option value="all">{locale === 'en' ? 'Entire cart' : 'Todo el catálogo'}</option>
                <option value="category">{locale === 'en' ? 'Category' : 'Categoría'}</option>
                <option value="sku">SKU</option>
              </select>
            </label>
            <label className="space-y-1 text-xs">
              <span className="font-medium text-muted-foreground">{locale === 'en' ? 'Category / SKU' : 'Valor alcance'}</span>
              <input value={scopeValue} onChange={(e) => setScopeValue(e.target.value)} disabled={scopeKind === 'all'} placeholder={scopeKind === 'all' ? '—' : 'CAT / SKU'} className={`${INPUT_CLS} w-full font-mono text-xs disabled:opacity-50`} />
            </label>
          </div>
          <button type="submit" disabled={saveMutation.isPending || !name.trim() || !couponCode.trim()} className="inline-flex h-9 items-center justify-center gap-1.5 rounded-md bg-primary px-3 text-xs font-semibold text-primary-foreground sm:col-span-2 disabled:opacity-50">
            <Plus className="size-3.5" />
            <span>{editingId ? (locale === 'en' ? 'Update Coupon' : 'Guardar Cambios') : s.createCoupon}</span>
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
            const meta = parsePromoMeta(p.benefitsJson, p.rulesTreeJson);
            const discLabel = meta.discountType === 'fixed' && meta.discountFixedMinor > 0 ? `-$${(meta.discountFixedMinor / 100).toFixed(2)}` : `-${(meta.discountBps / 100).toFixed(1).replace(/\.0$/, '')}%`;
            const maxUses = p.maxUses ?? 100;
            const fillPct = maxUses > 0 ? Math.min(100, Math.round((p.usedCount * 100) / maxUses)) : 0;
            return (
              <div key={p.id} className="space-y-2 rounded-lg border border-border bg-background/60 p-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2"><StatusBadge label={p.couponCode ?? 'AUTO'} tone="info" icon={<Ticket className="size-3" />} /><span className="truncate text-xs font-semibold text-foreground">{p.name}</span></div>
                  <span className="shrink-0 font-mono text-sm font-bold text-foreground tabular-nums">{discLabel}</span>
                </div>
                {(meta.minPurchaseMinor > 0 || meta.scopeKind !== 'all' || p.endsAt) ? (
                  <p className="truncate text-[11px] text-muted-foreground">
                    {meta.minPurchaseMinor > 0 ? `${locale === 'en' ? 'Min' : 'Mín'} $${(meta.minPurchaseMinor / 100).toFixed(2)} · ` : ''}
                    {meta.scopeKind !== 'all' ? `${meta.scopeKind.toUpperCase()}: ${meta.scopeValue || '—'} · ` : ''}
                    {p.endsAt ? `${locale === 'en' ? 'Exp' : 'Expira'} ${toDateInput(p.endsAt)}` : ''}
                  </p>
                ) : null}
                <div className="flex items-center gap-2">
                  <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted"><div className="h-full rounded-full bg-primary" style={{ width: `${fillPct}%` }} /></div>
                  <span className="shrink-0 font-mono text-[11px] text-muted-foreground tabular-nums">{p.usedCount} / {p.maxUses ?? '∞'} {s.uses}</span>
                  <StatusBadge label={p.isActive ? s.activeDot : s.pausedDot} tone={p.isActive ? 'success' : 'neutral'} appearance="dot" />
                </div>
                <div className="flex flex-wrap items-center justify-end gap-1.5 border-t border-border/60 pt-2">
                  <button type="button" onClick={() => startEdit(p)} className="inline-flex h-7 items-center gap-1 rounded border border-border px-2 text-[11px] hover:bg-muted"><Pencil className="size-3" /><span>{locale === 'en' ? 'Edit' : 'Editar'}</span></button>
                  <button type="button" onClick={() => toggleMutation.mutate({ id: p.id, isActive: !p.isActive })} className="inline-flex h-7 items-center gap-1 rounded border border-border px-2 text-[11px] hover:bg-muted">{p.isActive ? <Pause className="size-3" /> : <Play className="size-3" />}<span>{p.isActive ? (locale === 'en' ? 'Deactivate' : 'Desactivar') : (locale === 'en' ? 'Activate' : 'Activar')}</span></button>
                  <button type="button" onClick={() => deleteMutation.mutate(p.id)} className="inline-flex h-7 items-center gap-1 rounded border border-status-error-border bg-status-error-bg/40 px-2 text-[11px] text-status-error-text hover:bg-status-error-bg"><Trash2 className="size-3" /><span>{locale === 'en' ? 'Delete' : 'Eliminar'}</span></button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
