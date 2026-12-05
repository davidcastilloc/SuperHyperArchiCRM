import { useEffect, useState, type FormEvent } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { FileSpreadsheet } from 'lucide-react';
import { parseCatalogCsvText } from '../lib/catalogHelpers';
import type { UiLocale } from '../lib/posLocale';
import { CustomFieldsSection } from './CustomFieldsSection';
import { formatMinorToInput, INPUT_CLS, parseMajorToMinor, parsePercentToBps, readApiError, SELECT_CLS, type Phase2ViewProps } from './phase2-format';

export interface CatalogProductItem {
  id: string;
  sku: string;
  gtin: string | null;
  name: string;
  categoryId: string | null;
  trackingMode: string;
  basePriceMinor: number;
  costPriceMinor: number;
  primaryCurrency: string;
  taxClass: string;
  taxRateBps: number;
  isActive: boolean;
}

export interface CatalogCategoryOption {
  id: string;
  code: string;
  name: string;
  kind: string;
}

const TRACKING_OPTIONS = [
  { value: 'NONE', labelEs: 'Estándar', labelEn: 'Standard' },
  { value: 'LOT_EXPIRY', labelEs: 'FEFO · Lote+Vence', labelEn: 'FEFO · Lot+Expiry' },
  { value: 'LOT', labelEs: 'Solo Lote', labelEn: 'Lot Only' },
  { value: 'SERIAL', labelEs: 'Número Serie', labelEn: 'Serial No.' },
] as const;

export function CatalogProductFormPanel({
  rpc,
  locale,
  baseCurrency,
  isSeniat,
  categories,
  editingProduct,
  onClose,
  onSaved,
}: {
  rpc: Phase2ViewProps['rpc'];
  locale: UiLocale;
  baseCurrency: string;
  isSeniat: boolean;
  categories: readonly CatalogCategoryOption[];
  editingProduct: CatalogProductItem | null;
  onClose: () => void;
  onSaved: (message: string, savedId: string) => void;
}) {
  const en = locale === 'en';
  const queryClient = useQueryClient();
  const [sku, setSku] = useState('');
  const [gtin, setGtin] = useState('');
  const [name, setName] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [basePriceMajor, setBasePriceMajor] = useState('10.00');
  const [costPriceMajor, setCostPriceMajor] = useState('7.00');
  const [taxClass, setTaxClass] = useState<'GENERAL' | 'REDUCED' | 'EXEMPT' | 'CUSTOM'>('GENERAL');
  const [taxPercent, setTaxPercent] = useState(isSeniat ? '16' : '7');
  const [trackingMode, setTrackingMode] = useState<'NONE' | 'LOT' | 'LOT_EXPIRY' | 'SERIAL'>('NONE');
  const [customFields, setCustomFields] = useState<Record<string, string | number | boolean>>({});
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (editingProduct) {
      setSku(editingProduct.sku);
      setGtin(editingProduct.gtin ?? '');
      setName(editingProduct.name);
      setCategoryId(editingProduct.categoryId ?? '');
      setBasePriceMajor(formatMinorToInput(editingProduct.basePriceMinor));
      setCostPriceMajor(formatMinorToInput(editingProduct.costPriceMinor));
      const tc = editingProduct.taxClass;
      setTaxClass(tc === 'REDUCED' || tc === 'EXEMPT' || tc === 'CUSTOM' ? tc : 'GENERAL');
      setTaxPercent(String(Math.round(editingProduct.taxRateBps / 100)));
      const tm = editingProduct.trackingMode;
      setTrackingMode(tm === 'LOT' || tm === 'LOT_EXPIRY' || tm === 'SERIAL' ? tm : 'NONE');
      setCustomFields({});
      setErrorMsg(null);
      return;
    }
    setSku('');
    setGtin('');
    setName('');
    setCategoryId('');
    setBasePriceMajor('10.00');
    setCostPriceMajor('7.00');
    setTaxClass('GENERAL');
    setTaxPercent(isSeniat ? '16' : '7');
    setTrackingMode('NONE');
    setCustomFields({});
    setErrorMsg(null);
  }, [editingProduct, isSeniat]);

  function handleTaxClassChange(nextClass: 'GENERAL' | 'REDUCED' | 'EXEMPT' | 'CUSTOM') {
    setTaxClass(nextClass);
    if (nextClass === 'EXEMPT') setTaxPercent('0');
    else if (nextClass === 'REDUCED') setTaxPercent('8');
    else if (nextClass === 'GENERAL') setTaxPercent(isSeniat ? '16' : '7');
  }

  const saveMutation = useMutation({
    mutationFn: async () => {
      const res = await rpc.api.catalog.products.$post({
        json: {
          clientMutationId: crypto.randomUUID(),
          ...(editingProduct ? { id: editingProduct.id } : {}),
          sku: sku.trim(),
          gtin: gtin.trim() || null,
          name: name.trim(),
          categoryId: categoryId || null,
          basePriceMinor: parseMajorToMinor(basePriceMajor),
          costPriceMinor: parseMajorToMinor(costPriceMajor),
          primaryCurrency: baseCurrency,
          taxClass,
          taxRateBps: taxClass === 'EXEMPT' ? 0 : parsePercentToBps(taxPercent),
          trackingMode,
          ...(Object.keys(customFields).length > 0 ? { customFields } : {}),
        },
      });
      if (!res.ok) throw await readApiError(res);
      return res.json();
    },
    onSuccess: (data) => {
      setErrorMsg(null);
      void queryClient.invalidateQueries({ queryKey: ['catalog'] });
      const actionText = editingProduct
        ? (en ? 'updated' : 'actualizado')
        : (en ? 'created' : 'creado');
      onSaved(`${data.product.sku} ${actionText} (${data.product.id})`, data.product.id);
    },
    onError: (err: Error) => setErrorMsg(err.message),
  });

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!sku.trim() || !name.trim() || saveMutation.isPending) return;
    saveMutation.mutate();
  }

  return (
    <form
      onSubmit={handleSubmit}
      data-slot="catalog-product-form"
      className="space-y-3 rounded-xl border border-border bg-card p-4 shadow-xs"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold">
          {editingProduct ? (en ? `Edit SKU · ${editingProduct.sku}` : `Editar SKU · ${editingProduct.sku}`) : (en ? 'Register New SKU' : 'Registrar Nuevo SKU')}
        </h2>
        <button type="button" onClick={onClose} className="text-xs font-medium text-muted-foreground hover:text-foreground">
          {en ? 'Cancel' : 'Cancelar'}
        </button>
      </div>
      {errorMsg ? <p role="alert" className="rounded-md border border-status-error-border bg-status-error-bg px-3 py-2 text-xs text-status-error-text">{errorMsg}</p> : null}

      <div className="grid grid-cols-1 gap-3 md:grid-cols-6">
        <label className="space-y-1 text-xs">
          <span className="font-medium text-muted-foreground">SKU</span>
          <input type="text" required value={sku} onChange={(e) => setSku(e.target.value)} placeholder="SKU-001" className={`${INPUT_CLS} w-full font-mono`} />
        </label>
        <label className="space-y-1 text-xs">
          <span className="font-medium text-muted-foreground">GTIN / EAN</span>
          <input type="text" value={gtin} onChange={(e) => setGtin(e.target.value)} placeholder="7591234500012" className={`${INPUT_CLS} w-full font-mono`} />
        </label>
        <label className="space-y-1 text-xs md:col-span-2">
          <span className="font-medium text-muted-foreground">{en ? 'Product / Service Name' : 'Nombre del Producto / Servicio'}</span>
          <input type="text" required value={name} onChange={(e) => setName(e.target.value)} placeholder={en ? 'Commercial name' : 'Nombre comercial'} className={`${INPUT_CLS} w-full`} />
        </label>
        <label className="space-y-1 text-xs">
          <span className="font-medium text-muted-foreground">{en ? 'Category' : 'Categoría'}</span>
          <select value={categoryId} onChange={(e) => setCategoryId(e.target.value)} className={`${SELECT_CLS} w-full`}>
            <option value="">{en ? 'General' : 'General'}</option>
            {categories.map((cat) => <option key={cat.id} value={cat.id}>{cat.name}</option>)}
          </select>
        </label>
        <label className="space-y-1 text-xs">
          <span className="font-medium text-muted-foreground">{en ? 'Tracking (FEFO)' : 'Rastreo (FEFO)'}</span>
          <select value={trackingMode} onChange={(e) => setTrackingMode(e.target.value as 'NONE' | 'LOT' | 'LOT_EXPIRY' | 'SERIAL')} className={`${SELECT_CLS} w-full`}>
            {TRACKING_OPTIONS.map((opt) => <option key={opt.value} value={opt.value}>{en ? opt.labelEn : opt.labelEs}</option>)}
          </select>
        </label>
        <label className="space-y-1 text-xs">
          <span className="font-medium text-muted-foreground">{en ? `Base Price (${baseCurrency})` : `Precio Base (${baseCurrency})`}</span>
          <input type="text" value={basePriceMajor} onChange={(e) => setBasePriceMajor(e.target.value)} className={`${INPUT_CLS} w-full font-mono tabular-nums`} />
        </label>
        <label className="space-y-1 text-xs">
          <span className="font-medium text-muted-foreground">{en ? `Cost (${baseCurrency})` : `Costo (${baseCurrency})`}</span>
          <input type="text" value={costPriceMajor} onChange={(e) => setCostPriceMajor(e.target.value)} className={`${INPUT_CLS} w-full font-mono tabular-nums`} />
        </label>
        <label className="space-y-1 text-xs">
          <span className="font-medium text-muted-foreground">{en ? 'Tax Class' : 'Clase Fiscal'}</span>
          <select value={taxClass} onChange={(e) => handleTaxClassChange(e.target.value as 'GENERAL' | 'REDUCED' | 'EXEMPT' | 'CUSTOM')} className={`${SELECT_CLS} w-full`}>
            <option value="GENERAL">{isSeniat ? 'IVA General (16%)' : 'Standard Tax'}</option>
            <option value="REDUCED">{isSeniat ? 'IVA Reducido (8%)' : 'Reduced Tax'}</option>
            <option value="EXEMPT">{en ? 'Exempt (0%)' : 'Exento (0%)'}</option>
            <option value="CUSTOM">{en ? 'Custom' : 'Personalizado'}</option>
          </select>
        </label>
        <label className="space-y-1 text-xs">
          <span className="font-medium text-muted-foreground">{en ? 'Rate (%)' : 'Tasa (%)'}</span>
          <input type="text" value={taxPercent} disabled={taxClass === 'EXEMPT'} onChange={(e) => setTaxPercent(e.target.value)} className={`${INPUT_CLS} w-full font-mono tabular-nums disabled:opacity-60`} />
        </label>
        <div className="flex items-end md:col-span-2">
          <button type="submit" disabled={saveMutation.isPending || !sku.trim() || !name.trim()} className="h-9 w-full rounded-md bg-primary px-4 text-xs font-semibold text-primary-foreground shadow-xs hover:bg-primary-hover disabled:opacity-50">
            {saveMutation.isPending ? (en ? 'Saving...' : 'Guardando...') : (en ? 'Save SKU' : 'Guardar SKU')}
          </button>
        </div>
      </div>

      <CustomFieldsSection rpc={rpc} targetEntity="cat_products" values={customFields} onChange={setCustomFields} />
    </form>
  );
}

export function CatalogCsvImportPanel({
  rpc,
  locale,
  onImported,
  onError,
}: {
  rpc: Phase2ViewProps['rpc'];
  locale: UiLocale;
  onImported: (msg: string) => void;
  onError: (msg: string) => void;
}) {
  const en = locale === 'en';
  const queryClient = useQueryClient();
  const [csvText, setCsvText] = useState('SKU-901,Acetaminofén 500mg Caja x10,4.50\nSKU-902,Vitamina C 1000mg,8.25');

  const csvMutation = useMutation({
    mutationFn: async () => {
      const rows = parseCatalogCsvText(csvText);
      const res = await rpc.api.wms['catalog-csv-import'].$post({ json: { rows } });
      if (!res.ok) throw await readApiError(res);
      return res.json();
    },
    onSuccess: (d) => {
      void queryClient.invalidateQueries({ queryKey: ['catalog'] });
      onImported(en ? `Imported ${d.importedCount} products via CSV.` : `Importados ${d.importedCount} productos por CSV al catálogo.`);
    },
    onError: (err: Error) => onError(err.message),
  });

  return (
    <div data-slot="catalog-csv-panel" className="space-y-3 rounded-xl border border-border bg-card p-4 shadow-xs">
      <label className="block space-y-1 text-xs">
        <span className="font-semibold">{en ? 'Paste CSV rows (SKU,Name,PriceUSD)' : 'Pega filas CSV (SKU,Nombre,PrecioUSD)'}</span>
        <textarea rows={3} value={csvText} onChange={(e) => setCsvText(e.target.value)} className={`${INPUT_CLS} h-auto w-full py-2 font-mono text-xs`} />
      </label>
      <button type="button" disabled={csvMutation.isPending} onClick={() => csvMutation.mutate()} className="inline-flex h-9 items-center gap-1.5 rounded-md bg-primary px-4 text-xs font-semibold text-primary-foreground">
        <FileSpreadsheet className="size-3.5" />
        <span>{csvMutation.isPending ? (en ? 'Importing...' : 'Importando...') : (en ? 'Import CSV to Catalog' : 'Importar CSV al Catálogo')}</span>
      </button>
    </div>
  );
}
