import { useState, type FormEvent } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ArrowRightLeft, FileCheck2 } from 'lucide-react';
import { StatusBadge } from '@shac/ui';
import { formatB2bDecisionCopy } from '../lib/b2bMeshHelpers';
import { getB2bMeshStrings } from '../lib/b2bMeshLocale';
import type { UiLocale } from '../lib/posLocale';
import { INPUT_CLS, parseNonNegInt, readApiError, type Phase2ViewProps } from './phase2-format';

export interface AsnReceiptSummary {
  id: string;
  pickingNumber: string;
  status: string;
  createdAt: number;
}

export function B2bReorderEvaluatorCard({
  rpc,
  locale,
  defaultWindowHours,
  asnReceipts,
  onEnqueued,
  onError,
}: {
  rpc: Phase2ViewProps['rpc'];
  locale: UiLocale;
  defaultWindowHours: number;
  asnReceipts: readonly AsnReceiptSummary[];
  onEnqueued: (msg: string) => void;
  onError: (msg: string) => void;
}) {
  const s = getB2bMeshStrings(locale).mesh;
  const queryClient = useQueryClient();
  const [supplierDid, setSupplierDid] = useState('did:shac:dist-farma');
  const [gtin, setGtin] = useState('07501234567893');
  const [availableInput, setAvailableInput] = useState('4');
  const [reorderInput, setReorderInput] = useState('10');
  const [qtyInput, setQtyInput] = useState('25');
  const [windowInput, setWindowInput] = useState(String(defaultWindowHours || 24));
  const [urgent, setUrgent] = useState(false);
  const [showAsn, setShowAsn] = useState(false);

  const availableQty = parseNonNegInt(availableInput, 0);
  const reorderPoint = parseNonNegInt(reorderInput, 10);
  const requestedQty = Math.max(1, parseNonNegInt(qtyInput, 25));
  const windowHours = parseNonNegInt(windowInput, 24);

  const previewAction =
    availableQty > reorderPoint
      ? 'NONE'
      : (availableQty <= 0 && urgent) || windowHours === 0
        ? 'DISPATCH_IMMEDIATE'
        : 'BUFFER_FOR_CONSOLIDATION';

  const enqueueMutation = useMutation({
    mutationFn: async () => {
      const res = await rpc.api.federation.b2b['buffer-enqueue'].$post({
        json: {
          supplierDid: supplierDid.trim(),
          gtin: gtin.trim(),
          requestedQty,
          availableQty,
          reorderPoint,
          urgent,
          consolidateLowStockHours: windowHours,
        },
      });
      if (!res.ok) throw await readApiError(res);
      return res.json();
    },
    onSuccess: (data) => {
      void queryClient.invalidateQueries({ queryKey: ['federation', 'b2b-state'] });
      onEnqueued(`${data.decision.action} (${data.status}) · ${supplierDid.trim()}`);
    },
    onError: (err: Error) => onError(err.message),
  });

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!supplierDid.trim() || !gtin.trim() || enqueueMutation.isPending) return;
    enqueueMutation.mutate();
  }

  const boxStyle =
    previewAction === 'DISPATCH_IMMEDIATE'
      ? 'border-status-error-border bg-status-error-bg text-status-error-text'
      : previewAction === 'BUFFER_FOR_CONSOLIDATION'
        ? 'border-status-info-border bg-status-info-bg text-status-info-text'
        : 'border-status-success-border bg-status-success-bg text-status-success-text';

  return (
    <form
      onSubmit={handleSubmit}
      data-slot="b2b-reorder-evaluator"
      className="min-w-0 space-y-3 rounded-xl border border-border bg-card p-4 shadow-xs"
    >
      <h2 className="text-sm font-semibold text-foreground">{s.evalTitle}</h2>

      <label className="block space-y-1 text-xs">
        <span className="font-medium text-muted-foreground">{s.supplierDid}</span>
        <input value={supplierDid} onChange={(e) => setSupplierDid(e.target.value)} className={`${INPUT_CLS} w-full font-mono text-xs`} />
      </label>

      <label className="block space-y-1 text-xs">
        <span className="font-medium text-muted-foreground">{s.gtinSku}</span>
        <input value={gtin} onChange={(e) => setGtin(e.target.value)} className={`${INPUT_CLS} w-full font-mono text-xs`} />
      </label>

      <div className="grid grid-cols-2 gap-2">
        <label className="space-y-1 text-xs">
          <span className="font-medium text-muted-foreground">{s.stockNow}</span>
          <input type="number" min={0} value={availableInput} onChange={(e) => setAvailableInput(e.target.value)} className={`${INPUT_CLS} w-full font-mono tabular-nums`} />
        </label>
        <label className="space-y-1 text-xs">
          <span className="font-medium text-muted-foreground">{s.reorderPoint}</span>
          <input type="number" min={0} value={reorderInput} onChange={(e) => setReorderInput(e.target.value)} className={`${INPUT_CLS} w-full font-mono tabular-nums`} />
        </label>
        <label className="space-y-1 text-xs">
          <span className="font-medium text-muted-foreground">{s.qtyRequest}</span>
          <input type="number" min={1} value={qtyInput} onChange={(e) => setQtyInput(e.target.value)} className={`${INPUT_CLS} w-full font-mono tabular-nums`} />
        </label>
        <label className="space-y-1 text-xs">
          <span className="font-medium text-muted-foreground">{s.windowHours}</span>
          <input type="number" min={0} max={168} value={windowInput} onChange={(e) => setWindowInput(e.target.value)} className={`${INPUT_CLS} w-full font-mono tabular-nums`} />
        </label>
      </div>

      <label className="flex items-center gap-2 text-xs font-medium text-foreground">
        <input type="checkbox" checked={urgent} onChange={(e) => setUrgent(e.target.checked)} />
        <span>{s.urgentCheck}</span>
      </label>

      <div className={`space-y-1 rounded-lg border p-3 text-xs ${boxStyle}`}>
        <StatusBadge
          label={locale === 'en' ? previewAction : (previewAction === 'BUFFER_FOR_CONSOLIDATION' ? 'En espera de consolidación' : previewAction === 'DISPATCH_IMMEDIATE' ? 'Despacho inmediato' : previewAction)}
          tone={previewAction === 'DISPATCH_IMMEDIATE' ? 'error' : previewAction === 'BUFFER_FOR_CONSOLIDATION' ? 'info' : 'success'}
        />
        <p className="font-medium">{formatB2bDecisionCopy(previewAction, windowHours, locale)}</p>
      </div>

      <button
        type="submit"
        disabled={enqueueMutation.isPending || !supplierDid.trim() || !gtin.trim()}
        className="inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-md bg-primary px-3 text-xs font-semibold text-primary-foreground shadow-xs hover:bg-primary-hover disabled:opacity-50"
      >
        <ArrowRightLeft className="size-3.5" />
        <span>{s.enqueueBtn}</span>
      </button>

      <button
        type="button"
        onClick={() => setShowAsn((v) => !v)}
        className="inline-flex h-8 w-full items-center justify-center gap-1.5 rounded-md border border-border bg-background px-3 text-xs font-medium hover:bg-muted"
      >
        <FileCheck2 className="size-3.5 text-muted-foreground" />
        <span>{s.asnBtn} ({asnReceipts.length})</span>
      </button>

      {showAsn ? (
        <div className="space-y-1 rounded-lg border border-border bg-muted/30 p-2.5 text-xs">
          {asnReceipts.length === 0 ? (
            <p className="text-muted-foreground">Sin sobres ASN Ed25519 registrados aún.</p>
          ) : (
            asnReceipts.slice(0, 5).map((r) => (
              <div key={r.id} className="flex items-center justify-between font-mono text-[11px]">
                <span>{r.pickingNumber}</span>
                <StatusBadge label={r.status} tone="success" />
              </div>
            ))
          )}
        </div>
      ) : null}
    </form>
  );
}
