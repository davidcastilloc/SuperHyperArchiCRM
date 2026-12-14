import { useState, type FormEvent } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { formatBpsLabel, formatMinorUnits, INPUT_CLS, parseMajorToMinor, parsePercentToBps, SELECT_CLS } from './phase2-format';

export interface DocBuilderLine {
  productId?: string;
  sku: string;
  name: string;
  qty: number;
  unitPriceMinor: number;
  taxRateBps: number;
}

export function MultiLineDocumentBuilder({
  locale,
  parties,
  products,
  partyLabel,
  submitLabel,
  showPaymentTerms = false,
  pending,
  onSubmitDocument,
}: {
  locale: 'es' | 'en';
  parties: ReadonlyArray<{ id: string; displayName: string; creditLimitMinor?: number }>;
  products: ReadonlyArray<{ id: string; sku: string; name: string; basePriceMinor: number; taxRateBps?: number }>;
  partyLabel: string;
  submitLabel: string;
  showPaymentTerms?: boolean;
  pending: boolean;
  onSubmitDocument: (payload: {
    partyId?: string;
    lines: DocBuilderLine[];
    notes?: string;
    validUntil?: string;
    paymentTerms?: string;
  }) => void;
}) {
  const en = locale === 'en';
  const [partyId, setPartyId] = useState('');
  const [selectedProdId, setSelectedProdId] = useState('');
  const [manualName, setManualName] = useState('');
  const [lineQty, setLineQty] = useState('1');
  const [linePrice, setLinePrice] = useState('100.00');
  const [lineTaxPct, setLineTaxPct] = useState('16');
  const [lines, setLines] = useState<DocBuilderLine[]>([]);
  const [notes, setNotes] = useState('');
  const [validUntil, setValidUntil] = useState('');
  const [paymentTerms, setPaymentTerms] = useState('Contado');

  function pickProduct(prodId: string) {
    setSelectedProdId(prodId);
    const p = products.find((it) => it.id === prodId);
    if (!p) return;
    setManualName(p.name);
    setLinePrice((p.basePriceMinor / 100).toFixed(2));
    setLineTaxPct(formatBpsLabel(p.taxRateBps ?? 0));
  }

  function addLine() {
    const p = products.find((it) => it.id === selectedProdId);
    const qty = Math.max(1, Number.parseInt(lineQty, 10) || 1);
    const unitPriceMinor = Math.max(0, parseMajorToMinor(linePrice));
    const taxRateBps = parsePercentToBps(lineTaxPct);
    const name = manualName.trim() || p?.name || 'Concepto';
    const sku = p?.sku || `ITEM-${lines.length + 1}`;
    setLines((prev) => [...prev, { productId: p?.id, sku, name, qty, unitPriceMinor, taxRateBps }]);
    setSelectedProdId('');
    setManualName('');
    setLineQty('1');
  }

  const singleQty = Number.parseInt(lineQty, 10) || 1;
  const singleSub = parseMajorToMinor(linePrice) * singleQty;
  const singleTax = Math.round((singleSub * parsePercentToBps(lineTaxPct)) / 10_000);
  const subtotalMinor = lines.length > 0 ? lines.reduce((acc, l) => acc + l.unitPriceMinor * l.qty, 0) : singleSub;
  const taxMinor = lines.length > 0 ? lines.reduce((acc, l) => acc + Math.round((l.unitPriceMinor * l.qty * l.taxRateBps) / 10_000), 0) : singleTax;
  const grandTotalMinor = subtotalMinor + taxMinor;

  const activeParty = parties.find((p) => p.id === (partyId || parties[0]?.id));
  const creditLimit = activeParty?.creditLimitMinor ?? 0;
  const availableCredit = Math.max(0, creditLimit - grandTotalMinor);
  const creditExceeded = showPaymentTerms && paymentTerms !== 'Contado' && creditLimit > 0 && grandTotalMinor > creditLimit;

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const effectiveLines = lines.length > 0
      ? lines
      : [{
          productId: products.find((p) => p.id === selectedProdId)?.id,
          sku: products.find((p) => p.id === selectedProdId)?.sku ?? 'ITEM-1',
          name: manualName.trim() || products.find((p) => p.id === selectedProdId)?.name || 'Servicio / Producto',
          qty: singleQty,
          unitPriceMinor: Math.max(1, parseMajorToMinor(linePrice)),
          taxRateBps: parsePercentToBps(lineTaxPct),
        }];
    onSubmitDocument({
      partyId: partyId || parties[0]?.id || undefined,
      lines: effectiveLines,
      notes: notes.trim() || undefined,
      validUntil: validUntil.trim() || undefined,
      paymentTerms: showPaymentTerms ? paymentTerms : undefined,
    });
    setLines([]);
    setNotes('');
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-3 rounded-xl border border-border bg-card p-4 shadow-xs">
      <div className="grid grid-cols-1 gap-2.5 md:grid-cols-4">
        <label className="space-y-1 text-xs">
          <span className="font-medium text-muted-foreground">{partyLabel}</span>
          <select value={partyId || parties[0]?.id || ''} onChange={(e) => setPartyId(e.target.value)} className={`${SELECT_CLS} w-full`}>
            <option value="">General / Mostrador</option>
            {parties.map((p) => <option key={p.id} value={p.id}>{p.displayName}</option>)}
          </select>
          {activeParty ? (
            <span className={`block font-mono text-[10px] ${creditExceeded ? 'font-semibold text-status-error-text' : 'text-muted-foreground'}`}>
              Límite: {formatMinorUnits(creditLimit, 'USD')} · Disp: {formatMinorUnits(availableCredit, 'USD')}
            </span>
          ) : null}
        </label>
        <label className="space-y-1 text-xs">
          <span className="font-medium text-muted-foreground">{showPaymentTerms ? 'Condición de pago' : 'Vigencia'}</span>
          {showPaymentTerms ? (
            <select value={paymentTerms} onChange={(e) => setPaymentTerms(e.target.value)} className={`${SELECT_CLS} w-full`}>
              <option value="Contado">Contado</option>
              <option value="Net 15">Net 15</option>
              <option value="Net 30">Net 30</option>
              <option value="Net 60">Net 60</option>
            </select>
          ) : (
            <input type="date" value={validUntil} onChange={(e) => setValidUntil(e.target.value)} className={`${INPUT_CLS} w-full font-mono text-xs`} />
          )}
        </label>
        <label className="space-y-1 text-xs md:col-span-2">
          <span className="font-medium text-muted-foreground">{en ? 'Notes / Terms' : 'Notas / Observaciones'}</span>
          <input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder={en ? 'Delivery terms, warranty or SLA...' : 'Condiciones de entrega, garantía o notas...'} className={`${INPUT_CLS} w-full`} />
        </label>
      </div>

      {creditExceeded ? (
        <p className="rounded-md border border-status-warning-border bg-status-warning-bg px-3 py-1.5 text-xs font-medium text-status-warning-text">
          Aviso: el total excede el límite de crédito asignado para {paymentTerms}.
        </p>
      ) : null}

      <div className="grid grid-cols-1 items-end gap-2 rounded-lg border border-border bg-muted/25 p-2.5 md:grid-cols-6">
        <label className="space-y-1 text-xs md:col-span-2">
          <span className="font-medium text-muted-foreground">SKU / Catálogo</span>
          <select value={selectedProdId} onChange={(e) => pickProduct(e.target.value)} className={`${SELECT_CLS} w-full`}>
            <option value="">Concepto manual...</option>
            {products.map((p) => <option key={p.id} value={p.id}>{p.sku} · {p.name}</option>)}
          </select>
        </label>
        <label className="space-y-1 text-xs">
          <span className="font-medium text-muted-foreground">Descripción</span>
          <input value={manualName} onChange={(e) => setManualName(e.target.value)} placeholder="Producto o servicio" className={`${INPUT_CLS} w-full`} />
        </label>
        <label className="space-y-1 text-xs">
          <span className="font-medium text-muted-foreground">Cant.</span>
          <input type="number" min={1} value={lineQty} onChange={(e) => setLineQty(e.target.value)} className={`${INPUT_CLS} w-full font-mono tabular-nums`} />
        </label>
        <div className="grid grid-cols-2 gap-1.5">
          <label className="space-y-1 text-xs"><span className="font-medium text-muted-foreground">Precio ($)</span><input value={linePrice} onChange={(e) => setLinePrice(e.target.value)} className={`${INPUT_CLS} w-full font-mono tabular-nums`} /></label>
          <label className="space-y-1 text-xs"><span className="font-medium text-muted-foreground">IVA %</span><input value={lineTaxPct} onChange={(e) => setLineTaxPct(e.target.value)} className={`${INPUT_CLS} w-full font-mono tabular-nums`} /></label>
        </div>
        <button type="button" onClick={addLine} className="inline-flex h-9 items-center justify-center gap-1 rounded-md border border-primary bg-primary/10 px-2.5 text-xs font-semibold text-primary hover:bg-primary/20">
          <Plus className="size-3.5" /><span>Agregar línea</span>
        </button>
      </div>

      {lines.length > 0 ? (
        <ul className="divide-y divide-border rounded-lg border border-border bg-background/60 text-xs">
          {lines.map((l, idx) => (
            <li key={`${l.sku}-${idx}`} className="flex items-center justify-between gap-2 px-3 py-1.5">
              <span className="truncate font-medium"><span className="font-mono text-muted-foreground">{l.sku}</span> · {l.name} ({l.qty} × {formatMinorUnits(l.unitPriceMinor, 'USD')} · IVA {formatBpsLabel(l.taxRateBps)}%)</span>
              <div className="flex shrink-0 items-center gap-2">
                <span className="font-mono font-semibold tabular-nums">{formatMinorUnits(l.unitPriceMinor * l.qty + Math.round((l.unitPriceMinor * l.qty * l.taxRateBps) / 10_000), 'USD')}</span>
                <button type="button" aria-label="Eliminar línea" onClick={() => setLines((prev) => prev.filter((_, i) => i !== idx))} className="text-muted-foreground hover:text-destructive"><Trash2 className="size-3.5" /></button>
              </div>
            </li>
          ))}
        </ul>
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-2 text-xs">
        <div className="flex flex-wrap gap-4 font-mono text-muted-foreground tabular-nums">
          <span>Subtotal: <strong>{formatMinorUnits(subtotalMinor, 'USD')}</strong></span>
          <span>IVA: <strong>{formatMinorUnits(taxMinor, 'USD')}</strong></span>
          <span className="text-foreground">Total: <strong>{formatMinorUnits(grandTotalMinor, 'USD')}</strong></span>
        </div>
        <button type="submit" disabled={pending} className="inline-flex h-9 items-center gap-1.5 rounded-md bg-primary px-4 text-xs font-semibold text-primary-foreground shadow-xs hover:bg-primary-hover">
          <Plus className="size-3.5" /><span>{submitLabel}</span>
        </button>
      </div>
    </form>
  );
}
