import { useQuery } from '@tanstack/react-query';
import { FileText, Wrench, X } from 'lucide-react';
import { formatMinorUnits, type Phase2ViewProps } from './phase2-format';
import type { PosCartLine } from './PosReceiptPanel';

/** Modal to load open Technical Work Orders (WO-...) or Quotes (QT-...) into the POS cart. */
export function PosPendingDocsModal({
  open,
  onClose,
  rpc,
  servicesEnabled,
  onLoadDoc,
}: {
  open: boolean;
  onClose: () => void;
  rpc: Phase2ViewProps['rpc'];
  servicesEnabled: boolean;
  onLoadDoc: (lines: PosCartLine[], label: string) => void;
}) {
  const quotesQuery = useQuery({
    queryKey: ['pos', 'quotes', 'pos-loader'],
    enabled: open,
    queryFn: async () => {
      const res = await rpc.api.pos.orders.$get({ query: { orderKind: 'quote', limit: '20' } });
      return res.ok ? res.json() : { items: [] };
    },
  });

  const woQuery = useQuery({
    queryKey: ['services', 'claims-and-wo', 'pos-loader'],
    enabled: open && servicesEnabled,
    queryFn: async () => {
      const res = await rpc.api.services.claims.$get({ query: { limit: '20' } });
      return res.ok ? res.json() : { claims: [], workOrders: [] };
    },
  });

  if (!open) return null;

  const quotes = quotesQuery.data?.items ?? [];
  const workOrders = (woQuery.data?.workOrders ?? []).filter((w) => w.status !== 'CANCELLED');

  async function pickQuote(q: { id: string; orderNumber: string; grandTotalMinor: number; currency: string }) {
    const res = await rpc.api.pos.orders[':id'].lines.$get({ param: { id: q.id } });
    if (res.ok) {
      const data = await res.json();
      const fetched = (data.lines ?? []) as Array<{ productId: string; sku: string; name: string; qty: number; unitPriceMinor: number; taxRateBps: number }>;
      if (fetched.length > 0) {
        onLoadDoc(
          fetched.map((l) => ({
            productId: l.productId || q.id,
            sku: l.sku,
            name: l.name,
            unitPriceMinor: l.unitPriceMinor,
            qty: l.qty,
            taxRateBps: l.taxRateBps,
          })),
          q.orderNumber,
        );
        onClose();
        return;
      }
    }
    onLoadDoc([{ productId: q.id, sku: q.orderNumber, name: `Cotización ${q.orderNumber}`, unitPriceMinor: q.grandTotalMinor, qty: 1, taxRateBps: 0 }], q.orderNumber);
    onClose();
  }

  function pickWorkOrder(w: { id: string; ticketNumber: string; initialDiagnosis?: string | null; laborCostMinor: number; partsCostMinor: number }) {
    const totalMinor = Math.max(100, (w.laborCostMinor ?? 0) + (w.partsCostMinor ?? 0));
    onLoadDoc([{
      productId: w.id,
      sku: w.ticketNumber,
      name: `Servicio ${w.ticketNumber}${w.initialDiagnosis ? ` · ${w.initialDiagnosis.slice(0, 32)}` : ''}`,
      unitPriceMinor: totalMinor,
      qty: 1,
      taxRateBps: 0,
    }], w.ticketNumber);
    onClose();
  }

  return (
    <div role="dialog" aria-modal="true" aria-label="Cargar Orden Técnica o Cotización" className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4">
      <div className="max-h-[82vh] w-full max-w-lg space-y-3 overflow-y-auto rounded-xl border border-border bg-card p-4 shadow-xl">
        <div className="flex items-center justify-between border-b border-border pb-2">
          <h3 className="text-sm font-bold text-foreground">Cargar Orden Técnica o Cotización a Caja</h3>
          <button type="button" onClick={onClose} aria-label="Cerrar" className="rounded p-1 text-muted-foreground hover:bg-muted"><X className="size-4" /></button>
        </div>

        {servicesEnabled ? (
          <div className="space-y-1.5">
            <p className="inline-flex items-center gap-1.5 text-xs font-semibold text-muted-foreground"><Wrench className="size-3.5 text-primary" /><span>Órdenes Técnicas ({workOrders.length})</span></p>
            {workOrders.length === 0 ? <p className="text-xs text-muted-foreground">Sin órdenes técnicas pendientes.</p> : (
              <div className="space-y-1.5">
                {workOrders.slice(0, 8).map((w) => (
                  <button key={w.id} type="button" onClick={() => pickWorkOrder(w)} className="flex w-full items-center justify-between rounded-lg border border-border bg-background px-3 py-2 text-left text-xs hover:bg-muted">
                    <div><p className="font-mono font-semibold">{w.ticketNumber}</p><p className="truncate text-[11px] text-muted-foreground">{w.initialDiagnosis || w.status}</p></div>
                    <span className="font-mono font-bold text-primary">{formatMinorUnits((w.laborCostMinor ?? 0) + (w.partsCostMinor ?? 0), 'USD')}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        ) : null}

        <div className="space-y-1.5 border-t border-border pt-2">
          <p className="inline-flex items-center gap-1.5 text-xs font-semibold text-muted-foreground"><FileText className="size-3.5 text-primary" /><span>Cotizaciones ({quotes.length})</span></p>
          {quotes.length === 0 ? <p className="text-xs text-muted-foreground">Sin cotizaciones disponibles.</p> : (
            <div className="space-y-1.5">
              {quotes.slice(0, 8).map((q) => (
                <button key={q.id} type="button" onClick={() => void pickQuote(q)} className="flex w-full items-center justify-between rounded-lg border border-border bg-background px-3 py-2 text-left text-xs hover:bg-muted">
                  <div><p className="font-mono font-semibold">{q.orderNumber}</p><p className="truncate text-[11px] text-muted-foreground">{q.partyName ?? 'Cliente'}</p></div>
                  <span className="font-mono font-bold text-primary">{formatMinorUnits(q.grandTotalMinor, q.currency)}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
