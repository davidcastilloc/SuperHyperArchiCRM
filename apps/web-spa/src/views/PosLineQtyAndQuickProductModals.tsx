import { AlertTriangle, CheckCircle2, Hash, PackagePlus, X } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import type { CommerceTaxRateConfig } from '@shac/kernel';
import { PosVirtualKeypad } from '@shac/ui';
import { useEffectiveCommerce, useLocale } from '../lib/marketProfile';
import { formatMinorUnits, INPUT_CLS, parseMajorToMinor, readApiError, usdToVesMinor, type Phase2ViewProps } from './phase2-format';

export interface PosLineQtyModalProps {
  open: boolean;
  lineName: string;
  initialQty: number;
  onClose: () => void;
  onConfirmQty: (newQty: number) => void;
}

/** Tactile line-item quantity modal with VirtualKeypad and quick box chips. */
export function PosLineQtyModal({ open, lineName, initialQty, onClose, onConfirmQty }: PosLineQtyModalProps) {
  const [locale] = useLocale();
  const [qtyStr, setQtyStr] = useState(() => String(Math.max(1, initialQty)));
  const chips = [
    { label: 'x1', qty: 1 },
    { label: 'x6', qty: 6 },
    { label: 'x12', qty: 12 },
    { label: locale === 'en' ? 'x24 Case' : 'x24 Caja', qty: 24 },
  ] as const;

  useEffect(() => {
    if (open) setQtyStr(String(Math.max(1, initialQty)));
  }, [open, initialQty]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;
  const parsedQty = Math.max(1, Math.min(9999, Number.parseInt(qtyStr.replace(/\D/g, '') || '1', 10)));

  return (
    <div role="dialog" aria-modal="true" aria-label={locale === 'en' ? 'Edit Line Quantity' : 'Modificar Cantidad de Línea'} className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4">
      <div className="w-full max-w-xs rounded-xl border border-border bg-card p-4 shadow-xl">
        <div className="mb-3 flex items-center justify-between border-b border-border pb-2">
          <div className="flex min-w-0 items-center gap-2">
            <Hash className="size-4 shrink-0 text-primary" />
            <div className="min-w-0">
              <h3 className="text-sm font-bold text-foreground">{locale === 'en' ? 'Edit Quantity' : 'Modificar Cantidad'}</h3>
              <p className="truncate text-xs text-muted-foreground">{lineName}</p>
            </div>
          </div>
          <button type="button" onClick={onClose} aria-label={locale === 'en' ? 'Close' : 'Cerrar cantidad'} className="rounded-md p-1 text-muted-foreground hover:bg-muted">
            <X className="size-4" />
          </button>
        </div>

        <div className="mb-2.5 rounded-lg border-2 border-primary bg-muted/40 px-3 py-2 text-center font-mono text-2xl font-extrabold text-foreground tabular-nums">
          {parsedQty} <span className="text-xs font-semibold text-muted-foreground">{locale === 'en' ? 'UNIT' : 'UND'}</span>
        </div>

        <div className="mb-2.5 grid grid-cols-4 gap-1.5">
          {chips.map((chip) => (
            <button
              key={chip.qty}
              type="button"
              onClick={() => setQtyStr(String(chip.qty))}
              className={`min-h-8 rounded-md border px-1.5 font-mono text-[11px] font-bold tabular-nums ${
                parsedQty === chip.qty ? 'border-primary bg-primary text-primary-foreground' : 'border-border bg-background hover:bg-muted'
              }`}
            >
              {chip.label}
            </button>
          ))}
        </div>

        <PosVirtualKeypad
          value={qtyStr}
          replaceOnFirstInput={true}
          submitLabel={locale === 'en' ? 'Apply' : 'Aplicar'}
          onChange={(next) => setQtyStr(next.replace(/\D/g, '').slice(0, 4) || '1')}
          onSubmit={() => { onConfirmQty(parsedQty); onClose(); }}
        />
      </div>
    </div>
  );
}

export interface CreatedQuickProduct {
  id: string;
  sku: string;
  name: string;
  basePriceMinor: number;
  taxRateBps: number;
}

export interface PosQuickProductModalProps {
  open: boolean;
  initialCode: string;
  rateMicros?: number;
  rpc: Phase2ViewProps['rpc'];
  onClose: () => void;
  onProductCreated: (product: CreatedQuickProduct) => void;
  taxRates?: readonly CommerceTaxRateConfig[];
  baseCurrency?: string;
  secondaryCurrency?: string | null;
  isDualCurrency?: boolean;
  fiscalAdapter?: string;
}

export function buildQuickProductPayload(input: {
  sku: string;
  name: string;
  baseUom: string;
  priceUsdMajor: string;
  taxRateBps: number;
  isFixedPrice: boolean;
  primaryCurrency?: string;
}) {
  const cleanSku = input.sku.trim() || `SKU-${Date.now().toString(36).toUpperCase()}`;
  const basePriceMinor = Math.max(1, parseMajorToMinor(input.priceUsdMajor));
  const taxClass: 'GENERAL' | 'REDUCED' | 'EXEMPT' =
    input.taxRateBps === 0 ? 'EXEMPT' : input.taxRateBps === 800 ? 'REDUCED' : 'GENERAL';
  return {
    clientMutationId: crypto.randomUUID(),
    itemKind: 'physical' as const,
    sku: cleanSku,
    gtin: /^\d{8,}$/.test(cleanSku) ? cleanSku : null,
    name: input.name.trim() || `Producto ${cleanSku}`,
    baseUom: input.baseUom || 'UNIT',
    salesUom: input.baseUom || 'UNIT',
    basePriceMinor,
    costPriceMinor: Math.round(basePriceMinor * 0.7),
    primaryCurrency: input.primaryCurrency ?? 'USD',
    taxClass,
    taxRateBps: input.taxRateBps,
    isFixedPrice: input.isFixedPrice,
  };
}

function resolveTaxButtonLabel(rate: CommerceTaxRateConfig, isSeniat: boolean): string {
  if (isSeniat) {
    if (rate.code === 'VAT_16') return 'General 16%';
    if (rate.code === 'VAT_8') return 'Reducido 8%';
    if (rate.code === 'EXEMPT') return 'Exento 0%';
  }
  return rate.label;
}

/** Adaptive quick-product registration modal: register & add unknown scanned barcode on the fly. */
export function PosQuickProductModal({
  open, initialCode, rateMicros = 54_750_000, rpc, onClose, onProductCreated,
  taxRates, baseCurrency, secondaryCurrency, isDualCurrency, fiscalAdapter,
}: PosQuickProductModalProps) {
  const effective = useEffectiveCommerce();
  const [locale] = useLocale();
  const activeRates = (taxRates ?? effective.commerce.taxRates).filter((r) => r.enabled);
  const activeBase = baseCurrency ?? effective.currency.baseCurrency;
  const activeSec = secondaryCurrency !== undefined ? secondaryCurrency : effective.secondaryCurrency;
  const activeDual = isDualCurrency ?? Boolean(effective.isDualCurrency && activeSec);
  const isSeniat = (fiscalAdapter ?? effective.commerce.localization.fiscalAdapter) === 've_seniat_hka';
  const defaultRateBps = activeRates.find((r) => r.isDefault)?.rateBps ?? activeRates[0]?.rateBps ?? 0;

  const [sku, setSku] = useState(initialCode);
  const [name, setName] = useState('');
  const [baseUom, setBaseUom] = useState('UNIT');
  const [priceMajor, setPriceMajor] = useState('1.00');
  const [taxRateBps, setTaxRateBps] = useState<number>(defaultRateBps);
  const [isFixedPrice, setIsFixedPrice] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setSku(initialCode);
      setName('');
      setErrorMsg(null);
      setTaxRateBps(defaultRateBps);
    }
  }, [open, initialCode, defaultRateBps]);

  if (!open) return null;

  const priceMinor = parseMajorToMinor(priceMajor);
  const secEquivMinor = activeDual ? usdToVesMinor(priceMinor, rateMicros) : 0;
  const titleText = locale === 'en' ? 'Register Quick Item' : 'Registrar Producto No Existente';

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    setErrorMsg(null);
    try {
      const payload = buildQuickProductPayload({
        sku, name, baseUom, priceUsdMajor: priceMajor, taxRateBps, isFixedPrice, primaryCurrency: activeBase,
      });
      const res = await rpc.api.catalog.products.$post({ json: payload });
      if (!res.ok) throw await readApiError(res);
      const data = await res.json();
      onProductCreated({
        id: data.product.id, sku: data.product.sku, name: data.product.name,
        basePriceMinor: data.product.basePriceMinor, taxRateBps: data.product.taxRateBps ?? taxRateBps,
      });
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : (locale === 'en' ? 'Could not register item' : 'No se pudo registrar el producto'));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div role="dialog" aria-modal="true" aria-label={titleText} className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4">
      <div className="w-full max-w-md rounded-xl border border-border bg-card p-5 shadow-xl">
        <div className="mb-3 flex items-center justify-between border-b border-border pb-2.5">
          <div className="flex items-center gap-2">
            <PackagePlus className="size-4 text-primary" />
            <h3 className="text-sm font-bold text-foreground">{titleText}</h3>
          </div>
          <button type="button" onClick={onClose} aria-label={locale === 'en' ? 'Close' : 'Cerrar alta rápida'} className="rounded-md p-1 text-muted-foreground hover:bg-muted"><X className="size-4" /></button>
        </div>

        <div className="mb-3 flex items-center gap-2 rounded-lg border border-status-warning-border bg-status-warning-bg px-3 py-2 text-xs text-status-warning-text">
          <AlertTriangle className="size-4 shrink-0" />
          <span>
            {locale === 'en'
              ? <>Barcode <strong>{sku || 'NEW'}</strong> not found. Register it to add to ticket.</>
              : <>Código <strong>{sku || 'NUEVO'}</strong> no encontrado. Regístralo para agregarlo al ticket.</>}
          </span>
        </div>

        {errorMsg ? <div role="alert" className="mb-3 rounded-md border border-status-error-border bg-status-error-bg px-3 py-1.5 text-xs text-status-error-text">{errorMsg}</div> : null}

        <form onSubmit={handleSubmit} className="space-y-3 text-xs">
          <div className="grid grid-cols-[1.5fr_1fr] gap-2">
            <label className="space-y-1">
              <span className="font-semibold text-muted-foreground">{locale === 'en' ? 'SKU / Barcode' : 'SKU / Código de Barras'}</span>
              <input value={sku} onChange={(e) => setSku(e.target.value)} className={`${INPUT_CLS} w-full font-mono`} required />
            </label>
            <label className="space-y-1">
              <span className="font-semibold text-muted-foreground">{locale === 'en' ? 'Unit' : 'Unidad'}</span>
              <select value={baseUom} onChange={(e) => setBaseUom(e.target.value)} className={`${INPUT_CLS} w-full`}>
                <option value="UNIT">{locale === 'en' ? 'UNIT' : 'UNIDAD'}</option>
                <option value="KG">KG</option>
                <option value="BOX">{locale === 'en' ? 'CASE' : 'CAJA'}</option>
              </select>
            </label>
          </div>
          <label className="block space-y-1">
            <span className="font-semibold text-muted-foreground">{locale === 'en' ? 'Item Description' : 'Descripción del Producto'}</span>
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder={locale === 'en' ? 'e.g. USB-C Braided Cable 2m' : 'Ej: Queso Blanco Duro 1kg'} className={`${INPUT_CLS} w-full`} required />
          </label>
          <div className="grid grid-cols-2 gap-2">
            <label className="space-y-1">
              <span className="font-semibold text-muted-foreground">{locale === 'en' ? `Sale Price ($ ${activeBase})` : `Precio Venta ($ ${activeBase})`}</span>
              <input value={priceMajor} onChange={(e) => setPriceMajor(e.target.value)} className={`${INPUT_CLS} w-full font-mono tabular-nums`} required />
              {activeDual && activeSec ? <span className="block font-mono text-[11px] font-semibold text-primary tabular-nums">≈ {formatMinorUnits(secEquivMinor, activeSec)}</span> : null}
            </label>
            <div className="space-y-1">
              <span className="font-semibold text-muted-foreground">{isSeniat ? 'Alícuota IVA SENIAT' : locale === 'en' ? 'Tax Class' : 'Clase de Impuesto'}</span>
              <div className="grid grid-cols-2 gap-1">
                {activeRates.map((opt) => (
                  <button
                    key={opt.code}
                    type="button"
                    onClick={() => setTaxRateBps(opt.rateBps)}
                    className={`min-h-9 rounded-md border px-1.5 text-[11px] font-bold ${
                      taxRateBps === opt.rateBps ? 'border-primary bg-primary text-primary-foreground' : 'border-border bg-background hover:bg-muted'
                    }`}
                  >
                    {resolveTaxButtonLabel(opt, isSeniat)}
                  </button>
                ))}
              </div>
              <label className="mt-1 inline-flex items-center gap-1.5 pt-1 text-[11px] text-muted-foreground">
                <input type="checkbox" checked={isFixedPrice} onChange={(e) => setIsFixedPrice(e.target.checked)} />
                <span>{locale === 'en' ? `Fixed Price in ${activeBase}` : `Precio Fijo en ${activeBase}`}</span>
              </label>
            </div>
          </div>
          <button type="submit" disabled={submitting} className="inline-flex min-h-11 w-full items-center justify-center gap-1.5 rounded-lg bg-checkout px-4 text-xs font-bold text-checkout-foreground shadow-xs hover:opacity-95 disabled:opacity-45">
            <CheckCircle2 className="size-4" />
            <span>{submitting ? (locale === 'en' ? 'Saving...' : 'Guardando...') : (locale === 'en' ? 'Save & Add to Ticket' : 'Guardar y Agregar al Ticket')}</span>
          </button>
        </form>
      </div>
    </div>
  );
}
