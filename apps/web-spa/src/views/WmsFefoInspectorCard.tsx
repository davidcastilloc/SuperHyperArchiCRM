import { useEffect, useState, type FormEvent } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ArrowLeftRight, Ban, CheckCircle2, PackageCheck, Truck } from 'lucide-react';
import { BarcodeSvg, StatusBadge } from '@shac/ui';
import { useLocale } from '../lib/marketProfile';
import type { RankedFefoLot } from '../lib/wmsHelpers';
import { getWmsStrings } from '../lib/wmsLocale';
import { formatMinorUnits, INPUT_CLS, parseNonNegInt, readApiError, ShacApiError, type Phase2ViewProps } from './phase2-format';

export interface WmsLotItem {
  id?: string; lotId?: string; lotCode: string; productId: string; variantId?: string;
  binCode?: string | null; availableQty: number; onHandQty?: number; reservedQty?: number;
  unitCostMinor?: number; expiryEpochMs?: number | null; quarantineStatus?: string; serialNumber?: string | null;
}

export interface WmsFefoInspectorCardProps {
  lot: RankedFefoLot<WmsLotItem> | null;
  productName?: string;
  productSku?: string;
  locations: ReadonlyArray<{ id: string; code: string; name: string; isColdChain?: boolean }>;
  rpc: Phase2ViewProps['rpc'];
  onDispatchLot: (lot: RankedFefoLot<WmsLotItem>) => void;
  onStatus: (msg: string) => void;
  currency?: string;
}

function formatExpiryIso(epochMs: number | null | undefined): string {
  return epochMs != null && Number.isFinite(epochMs) ? new Date(epochMs).toISOString().slice(0, 10) : '—';
}

/** Sticky Stitch 5A Lot Inspector with BarcodeSvg, bin transfer and quarantine/release actions. */
export function WmsFefoInspectorCard({
  lot, productName, productSku, locations, rpc, onDispatchLot, onStatus, currency = 'USD',
}: WmsFefoInspectorCardProps) {
  const [locale] = useLocale();
  const s = getWmsStrings(locale);
  const queryClient = useQueryClient();
  const [mode, setMode] = useState<'none' | 'transfer' | 'quarantine'>('none');
  const [destBinCode, setDestBinCode] = useState('');
  const [transferQty, setTransferQty] = useState('1');
  const [reason, setReason] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const lotKey = lot ? `${lot.lotId ?? lot.id ?? lot.lotCode}:${lot.binCode ?? 'MAIN'}` : '';
  const sourceBin = lot?.binCode?.trim() || 'MAIN';
  const otherBins = locations.filter((l) => l.code !== sourceBin);
  const activeDestBin = otherBins.length > 0
    ? ((destBinCode && otherBins.some((b) => b.code === destBinCode) ? destBinCode : otherBins[0]?.code) ?? '')
    : destBinCode;

  useEffect(() => {
    setMode('none');
    setErrorMsg(null);
    setReason('');
    setTransferQty('1');
    setDestBinCode('');
  }, [lotKey]);

  const transferMutation = useMutation({
    mutationFn: async () => {
      if (!lot) throw new Error('No lot selected');
      const targetBin = activeDestBin.trim();
      if (!targetBin || targetBin === sourceBin) throw new Error(s.inspector.sameBinErr);
      const qty = Math.min(Math.max(1, lot.availableQty), Math.max(1, parseNonNegInt(transferQty, 1)));
      const res = await rpc.api.branch.inventory['transfer-lot'].$post({
        json: {
          clientMutationId: crypto.randomUUID(),
          lotId: lot.lotId ?? lot.id ?? lot.lotCode,
          productId: lot.productId, variantId: lot.variantId,
          sourceBinCode: sourceBin, destBinCode: targetBin, qty,
        },
      });
      if (!res.ok) throw await readApiError(res);
      return res.json();
    },
    onSuccess: (data) => {
      setErrorMsg(null);
      setMode('none');
      void queryClient.invalidateQueries({ queryKey: ['wms', 'balances'] });
      onStatus(`${data.lotCode}: ${data.qtyTransferred}u ${data.sourceBinCode} -> ${data.destBinCode}`);
    },
    onError: (err) => setErrorMsg(err instanceof Error ? err.message : String(err)),
  });

  const quarantineMutation = useMutation({
    mutationFn: async (targetStatus: 'QUARANTINE' | 'RELEASED') => {
      if (!lot) throw new Error('No lot selected');
      if (reason.trim().length < 3) throw new Error(s.inspector.reasonMinErr);
      const res = await rpc.api.branch.inventory['quarantine-lot'].$post({
        json: {
          clientMutationId: crypto.randomUUID(),
          lotId: lot.lotId ?? lot.id ?? lot.lotCode,
          targetStatus, reason: reason.trim(),
        },
      });
      if (!res.ok) throw await readApiError(res);
      return res.json();
    },
    onSuccess: (data) => {
      setErrorMsg(null);
      setMode('none');
      setReason('');
      void queryClient.invalidateQueries({ queryKey: ['wms', 'balances'] });
      onStatus(`${data.lotCode}: ${data.quarantineStatus}`);
    },
    onError: (err) => {
      const expired = err instanceof ShacApiError && err.code === 'EXPIRED_LOT_CANNOT_RELEASE';
      setErrorMsg(expired ? s.inspector.expiredReleaseErr : err instanceof Error ? err.message : String(err));
    },
  });

  if (!lot) {
    return (
      <aside className="rounded-xl border border-border bg-card p-4 shadow-xs lg:sticky lg:top-4" data-slot="wms-lot-inspector">
        <h2 className="text-sm font-semibold text-foreground">{s.inspector.title}</h2>
        <div className="mt-3 flex min-h-48 items-center justify-center rounded-lg border border-dashed border-border bg-muted/20 p-4 text-center text-xs text-muted-foreground">
          {s.inspector.emptyHint}
        </div>
      </aside>
    );
  }

  const isQuarantined = (lot.quarantineStatus ?? '').toUpperCase() === 'QUARANTINE';
  const fefoBadgeLabel = lot.fefoRank ? `FEFO #${lot.fefoRank} · ${lot.status.label}` : lot.status.label;
  const metaCells: Array<[string, string, boolean]> = [
    [s.inspector.binCode, sourceBin, false],
    [s.inspector.available, `${lot.availableQty} u`, true],
    [locale === 'en' ? 'Unit Cost' : 'Costo Unitario', formatMinorUnits(lot.unitCostMinor ?? 0, currency), true],
    [s.inspector.expiry, `${formatExpiryIso(lot.expiryEpochMs)} · ${lot.daysLeft != null ? `${lot.daysLeft}d` : '—'}`, true],
  ];

  return (
    <aside className="space-y-3 rounded-xl border border-border bg-card p-4 shadow-xs lg:sticky lg:top-4" data-slot="wms-lot-inspector">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-xs font-semibold text-muted-foreground">{s.inspector.title}</p>
          <h2 className="truncate font-mono text-sm font-bold text-foreground">· {lot.lotCode}</h2>
          <p className="truncate text-xs text-foreground">{productName ?? lot.productId}</p>
          {productSku ? <p className="font-mono text-[11px] text-muted-foreground">{productSku}</p> : null}
        </div>
        <StatusBadge label={fefoBadgeLabel} tone={lot.status.tone} />
      </div>

      <div className="grid grid-cols-2 gap-2">
        {metaCells.map(([label, val, tabular]) => (
          <div key={label} className="rounded-lg border border-border bg-muted/30 p-2.5">
            <p className="text-[11px] text-muted-foreground">{label}</p>
            <p className={`mt-0.5 font-mono text-xs font-semibold text-foreground ${tabular ? 'tabular-nums' : ''}`}>{val}</p>
          </div>
        ))}
      </div>

      <div className="flex justify-center rounded-lg border border-border bg-background p-2">
        <BarcodeSvg value={lot.lotCode} height={44} className="border-0 shadow-none" />
      </div>

      {errorMsg ? (
        <div role="alert" className="rounded-lg border border-status-error-border bg-status-error-bg px-3 py-2 text-xs font-medium text-status-error-text">{errorMsg}</div>
      ) : null}

      <div className="space-y-2">
        <button type="button" disabled={!lot.status.selectable || lot.availableQty <= 0} onClick={() => onDispatchLot(lot)} className="inline-flex min-h-10 w-full items-center justify-center gap-2 rounded-lg bg-primary px-3 text-xs font-semibold text-primary-foreground shadow-xs hover:opacity-95 disabled:opacity-45">
          <Truck className="size-3.5" /><span>{s.inspector.dispatchBtn}</span>
        </button>
        <button type="button" disabled={lot.availableQty <= 0} onClick={() => { setErrorMsg(null); setMode(mode === 'transfer' ? 'none' : 'transfer'); }} className="inline-flex min-h-10 w-full items-center justify-center gap-2 rounded-lg border border-border bg-background px-3 text-xs font-medium text-foreground hover:bg-muted disabled:opacity-45">
          <ArrowLeftRight className="size-3.5" /><span>{locale === 'en' ? 'Transfer Bin' : 'Transferir de Bin'}</span>
        </button>
        <button type="button" onClick={() => { setErrorMsg(null); setMode(mode === 'quarantine' ? 'none' : 'quarantine'); }} className="inline-flex min-h-10 w-full items-center justify-center gap-2 rounded-lg border border-status-error-border bg-status-error-bg px-3 text-xs font-semibold text-status-error-text hover:opacity-90">
          {isQuarantined ? <CheckCircle2 className="size-3.5" /> : <Ban className="size-3.5" />}
          <span>{isQuarantined ? s.inspector.releaseBtn : s.inspector.quarantineBtn}</span>
        </button>
      </div>

      {mode === 'transfer' ? (
        <form onSubmit={(e: FormEvent) => { e.preventDefault(); transferMutation.mutate(); }} className="space-y-2 rounded-lg border border-border bg-muted/30 p-3">
          <label className="block space-y-1 text-xs">
            <span className="font-medium text-muted-foreground">{s.inspector.destBin}</span>
            {otherBins.length > 0 ? (
              <select value={activeDestBin} onChange={(e) => setDestBinCode(e.target.value)} className={`${INPUT_CLS} w-full font-mono text-xs`}>
                {otherBins.map((loc) => <option key={loc.id} value={loc.code}>{loc.code} · {loc.name}</option>)}
              </select>
            ) : (
              <input value={activeDestBin} onChange={(e) => setDestBinCode(e.target.value)} placeholder="BIN-DESP-01" className={`${INPUT_CLS} w-full font-mono text-xs`} />
            )}
          </label>
          <label className="block space-y-1 text-xs">
            <span className="font-medium text-muted-foreground">{s.inspector.transferQty} (1..{lot.availableQty})</span>
            <input type="number" min={1} max={Math.max(1, lot.availableQty)} value={transferQty} onChange={(e) => setTransferQty(e.target.value)} className={`${INPUT_CLS} w-full font-mono tabular-nums`} />
          </label>
          <button type="submit" disabled={transferMutation.isPending} className="inline-flex min-h-9 w-full items-center justify-center gap-1.5 rounded-md bg-primary px-3 text-xs font-semibold text-primary-foreground">
            <PackageCheck className="size-3.5" /><span>{s.inspector.transferBtn}</span>
          </button>
        </form>
      ) : null}

      {mode === 'quarantine' ? (
        <form onSubmit={(e: FormEvent) => { e.preventDefault(); quarantineMutation.mutate(isQuarantined ? 'RELEASED' : 'QUARANTINE'); }} className="space-y-2 rounded-lg border border-status-warning-border bg-status-warning-bg p-3">
          <label className="block space-y-1 text-xs">
            <span className="font-medium text-status-warning-text">{s.inspector.reasonLabel}</span>
            <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder={s.inspector.reasonPlaceholder} className={`${INPUT_CLS} w-full`} />
          </label>
          <button type="submit" disabled={quarantineMutation.isPending} className="inline-flex min-h-9 w-full items-center justify-center rounded-md bg-destructive px-3 text-xs font-semibold text-destructive-foreground">
            {isQuarantined ? s.inspector.releaseBtn : s.inspector.quarantineBtn}
          </button>
        </form>
      ) : null}
    </aside>
  );
}
