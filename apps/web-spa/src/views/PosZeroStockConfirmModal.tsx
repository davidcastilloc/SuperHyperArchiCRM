import { AlertTriangle, X } from 'lucide-react';
import type { UiLocale } from '../lib/posLocale';
import type { ZeroStockFlaggedLine } from '../lib/posStockGuard';

export function PosZeroStockConfirmModal({
  open,
  locale,
  flaggedLines,
  onCancel,
  onConfirmOverdraft,
}: {
  open: boolean;
  locale: UiLocale;
  flaggedLines: readonly ZeroStockFlaggedLine[];
  onCancel: () => void;
  onConfirmOverdraft: () => void;
}) {
  if (!open || flaggedLines.length === 0) return null;
  const en = locale === 'en';
  return (
    <div role="dialog" aria-modal="true" aria-label={en ? 'Zero Stock Warning' : 'Advertencia de Inventario'} className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4">
      <div className="w-full max-w-md space-y-3 rounded-xl border border-status-warning-border bg-card p-4 shadow-xl">
        <div className="flex items-center justify-between border-b border-border pb-2">
          <div className="flex items-center gap-2 text-status-warning-text">
            <AlertTriangle className="size-4" />
            <h3 className="text-sm font-semibold">{en ? 'Zero Inventory Alert' : 'Advertencia de Stock Insuficiente'}</h3>
          </div>
          <button type="button" onClick={onCancel} aria-label="Cerrar" className="rounded p-1 text-muted-foreground hover:bg-muted"><X className="size-4" /></button>
        </div>
        <p className="text-xs text-muted-foreground">
          {en
            ? 'One or more SKUs have 0 units (or less than requested) in WMS inventory. Allow overdraft sale without deducting stock?'
            : 'Este SKU tiene 0 unidades (o stock insuficiente) en inventario WMS. ¿Permitir venta en descubierto sin descontar existencia?'}
        </p>
        <ul className="max-h-40 space-y-1.5 overflow-y-auto rounded-lg border border-border bg-muted/30 p-2 text-xs">
          {flaggedLines.map((l) => (
            <li key={l.productId} className="flex items-center justify-between gap-2">
              <span className="truncate font-medium text-foreground">{l.sku} · {l.name}</span>
              <span className="shrink-0 rounded bg-status-error-bg px-1.5 py-0.5 font-mono text-[11px] font-bold text-status-error-text tabular-nums">{l.availableQty} u / {l.requestedQty} req.</span>
            </li>
          ))}
        </ul>
        <div className="flex justify-end gap-2 pt-1">
          <button type="button" onClick={onCancel} className="h-9 rounded-md border border-border bg-background px-3 text-xs font-medium hover:bg-muted">{en ? 'Cancel' : 'Cancelar'}</button>
          <button type="button" onClick={onConfirmOverdraft} className="h-9 rounded-md bg-primary px-3 text-xs font-semibold text-primary-foreground hover:opacity-90">{en ? 'Allow Overdraft Sale' : 'Permitir venta en descubierto'}</button>
        </div>
      </div>
    </div>
  );
}
