import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, PackageCheck, Plus, Ship } from 'lucide-react';
import { DataTable, StatusBadge, type DataTableColumn } from '@shac/ui';
import { INPUT_CLS, parseNonNegInt, readApiError, type Phase2ViewProps } from './phase2-format';

interface AsnRow {
  id: string;
  asnCode: string;
  supplierName: string;
  blOrAwb: string;
  etaDate: string;
  asnStatus: 'in_transit' | 'arrived' | 'received';
  expectedItems: Array<{ sku: string; name: string; expectedQty: number; receivedQty: number }>;
}

const STATUS_META: Record<AsnRow['asnStatus'], { label: string; tone: 'info' | 'warning' | 'success' }> = {
  in_transit: { label: 'En tránsito', tone: 'info' },
  arrived: { label: 'Arribado', tone: 'warning' },
  received: { label: 'Recibido', tone: 'success' },
};

/** Real ASNs (Advance Shipping Notices) workflow backed by /api/wms/asns. */
export function WmsAsnPanel({ rpc }: { rpc: Phase2ViewProps['rpc'] }) {
  const qc = useQueryClient();
  const [asnCode, setAsnCode] = useState(`ASN-${String(Date.now()).slice(-4)}`);
  const [supplierName, setSupplierName] = useState('');
  const [blOrAwb, setBlOrAwb] = useState('');
  const [etaDate, setEtaDate] = useState('');
  const [sku, setSku] = useState('');
  const [expectedQty, setExpectedQty] = useState('25');
  const [err, setErr] = useState<string | null>(null);

  const asnQuery = useQuery({
    queryKey: ['wms', 'asns'],
    queryFn: async () => {
      const res = await rpc.api.wms.asns.$get();
      if (!res.ok) throw await readApiError(res);
      return res.json();
    },
  });

  const createMutation = useMutation({
    mutationFn: async () => {
      const res = await rpc.api.wms.asns.$post({
        json: {
          asnCode: asnCode.trim(),
          supplierName: supplierName.trim(),
          blOrAwb: blOrAwb.trim(),
          etaDate: etaDate.trim() || undefined,
          expectedItems: sku.trim() ? [{ sku: sku.trim(), name: sku.trim(), expectedQty: Math.max(1, parseNonNegInt(expectedQty, 1)), receivedQty: 0 }] : [],
        },
      });
      if (!res.ok) throw await readApiError(res);
      return res.json();
    },
    onSuccess: () => {
      setErr(null);
      setAsnCode(`ASN-${String(Date.now()).slice(-4)}`);
      setSupplierName('');
      setBlOrAwb('');
      setSku('');
      void qc.invalidateQueries({ queryKey: ['wms', 'asns'] });
    },
    onError: (e: Error) => setErr(e.message),
  });

  const transitionMutation = useMutation({
    mutationFn: async ({ id, asnStatus }: { id: string; asnStatus: AsnRow['asnStatus'] }) => {
      const res = await rpc.api.wms.asns[':id'].$patch(
        { param: { id } },
        { init: { body: JSON.stringify({ asnStatus }), headers: { 'content-type': 'application/json' } } },
      );
      if (!res.ok) throw await readApiError(res);
      return res.json();
    },
    onSuccess: () => { setErr(null); void qc.invalidateQueries({ queryKey: ['wms', 'asns'] }); },
    onError: (e: Error) => setErr(e.message),
  });

  const items = (asnQuery.data?.items ?? []) as AsnRow[];

  const cols: DataTableColumn<AsnRow>[] = [
    { id: 'code', header: 'ASN / BL-AWB', cell: (r) => <div><p className="font-mono text-xs font-semibold">{r.asnCode}</p><p className="font-mono text-[11px] text-muted-foreground">{r.blOrAwb}</p></div> },
    { id: 'sup', header: 'Proveedor & ETA', cell: (r) => <div><p className="text-xs font-medium">{r.supplierName}</p><p className="font-mono text-[11px] text-muted-foreground">ETA: {r.etaDate || 'Pendiente'}</p></div> },
    {
      id: 'skus',
      header: 'SKUs Esperados vs Recibidos',
      cell: (r) => {
        const exp = r.expectedItems.reduce((a, b) => a + b.expectedQty, 0);
        const rec = r.asnStatus === 'received' ? exp : r.expectedItems.reduce((a, b) => a + b.receivedQty, 0);
        return <span className="font-mono text-xs tabular-nums">{r.expectedItems.map((i) => i.sku).join(', ') || 'General'} · {rec}/{exp} u</span>;
      },
    },
    { id: 'status', header: 'Estado', cell: (r) => <StatusBadge label={STATUS_META[r.asnStatus].label} tone={STATUS_META[r.asnStatus].tone} appearance="dot" /> },
    {
      id: 'act',
      header: 'Acción',
      align: 'right',
      cell: (r) => (
        <div className="flex justify-end gap-1">
          {r.asnStatus === 'in_transit' ? (
            <button type="button" onClick={() => transitionMutation.mutate({ id: r.id, asnStatus: 'arrived' })} className="inline-flex h-7 items-center gap-1 rounded border border-border px-2 text-[11px] hover:bg-muted">
              <Ship className="size-3" /><span>Marcar Arribado</span>
            </button>
          ) : null}
          {r.asnStatus !== 'received' ? (
            <button type="button" onClick={() => transitionMutation.mutate({ id: r.id, asnStatus: 'received' })} className="inline-flex h-7 items-center gap-1 rounded bg-primary px-2 text-[11px] font-medium text-primary-foreground">
              <PackageCheck className="size-3" /><span>Recibido</span>
            </button>
          ) : (
            <span className="inline-flex items-center gap-1 text-[11px] text-status-success-text"><CheckCircle2 className="size-3.5" />Cerrado</span>
          )}
        </div>
      ),
    },
  ];

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (!asnCode.trim() || !supplierName.trim() || !blOrAwb.trim()) return;
    createMutation.mutate();
  }

  return (
    <div className="space-y-4" data-slot="wms-asn-panel">
      {err ? <p role="alert" className="rounded-lg border border-status-error-border bg-status-error-bg px-3 py-2 text-xs text-status-error-text">{err}</p> : null}
      <form onSubmit={onSubmit} className="grid grid-cols-1 items-end gap-3 rounded-xl border border-border bg-card p-4 shadow-xs md:grid-cols-6">
        <label className="space-y-1 text-xs"><span className="font-medium text-muted-foreground">Código ASN</span><input value={asnCode} onChange={(e) => setAsnCode(e.target.value)} className={`${INPUT_CLS} w-full font-mono text-xs`} required /></label>
        <label className="space-y-1 text-xs"><span className="font-medium text-muted-foreground">Proveedor</span><input value={supplierName} onChange={(e) => setSupplierName(e.target.value)} placeholder="Proveedor CEDI" className={`${INPUT_CLS} w-full`} required /></label>
        <label className="space-y-1 text-xs"><span className="font-medium text-muted-foreground">N° BL / AWB</span><input value={blOrAwb} onChange={(e) => setBlOrAwb(e.target.value)} placeholder="BL-99201" className={`${INPUT_CLS} w-full font-mono text-xs`} required /></label>
        <label className="space-y-1 text-xs"><span className="font-medium text-muted-foreground">ETA Arribada</span><input type="date" value={etaDate} onChange={(e) => setEtaDate(e.target.value)} className={`${INPUT_CLS} w-full font-mono text-xs`} /></label>
        <div className="grid grid-cols-2 gap-1.5">
          <label className="space-y-1 text-xs"><span className="font-medium text-muted-foreground">SKU</span><input value={sku} onChange={(e) => setSku(e.target.value)} placeholder="SKU-..." className={`${INPUT_CLS} w-full font-mono text-xs`} /></label>
          <label className="space-y-1 text-xs"><span className="font-medium text-muted-foreground">Cant.</span><input type="number" min={1} value={expectedQty} onChange={(e) => setExpectedQty(e.target.value)} className={`${INPUT_CLS} w-full font-mono tabular-nums`} /></label>
        </div>
        <button type="submit" disabled={createMutation.isPending} className="inline-flex h-9 items-center justify-center gap-1 rounded-md bg-primary px-3 text-xs font-semibold text-primary-foreground"><Plus className="size-3.5" /><span>Registrar ASN</span></button>
      </form>
      <DataTable columns={cols} data={items} getRowId={(r) => r.id} loading={asnQuery.isLoading} emptyTitle="Sin avisos de embarque (ASN) registrados" />
    </div>
  );
}
