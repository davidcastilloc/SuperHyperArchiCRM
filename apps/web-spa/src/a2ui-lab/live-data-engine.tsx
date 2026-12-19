import { createContext, useContext, useEffect, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { createRpcClient } from '../lib/rpc';
import type { VerticalPovId } from './vertical-pov-themes';

export type RpcClient = ReturnType<typeof createRpcClient>;

export const LIVE_DATA_SOURCE_OPTIONS = [
  'crm.parties',
  'crm.deals',
  'crm.interactions',
  'catalog.products',
  'pos.orders',
  'wms.balances',
  'wms.locations',
  'services.claims',
  'finance.overview',
  'finance.ar',
  'hospitality.overview',
  'hospitality.units',
  'hospitality.bookings',
  'physical.overview',
  'physical.passes',
  'physical.devices',
] as const;

export type LiveDataSourceId = (typeof LIVE_DATA_SOURCE_OPTIONS)[number];

export interface LiveDatasetSnapshot {
  items: Array<Record<string, unknown>>;
  metrics: Record<string, string | number>;
  isLoading: boolean;
  error: string | null;
  refetch: () => void;
}

export interface LiveStudioContextValue {
  rpc?: RpcClient;
  pathname: string;
  povId?: VerticalPovId;
  editorOpen: boolean;
  liveMutationsEnabled: boolean;
  selectedKey: string;
  onSelectKey?: (key: string) => void;
  onNavigate?: (href: string) => void;
  onRecordAction?: (action: string, mode: 'dry-run' | 'live', params: Record<string, unknown>, result?: unknown) => void;
  onSnapshot?: (sourceId: LiveDataSourceId, snap: { count: number; metrics: Record<string, string | number>; error: string | null }) => void;
}

const LiveStudioContext = createContext<LiveStudioContextValue>({
  pathname: '/', editorOpen: false, liveMutationsEnabled: false, selectedKey: '',
});

export function LiveDataProvider({ children, value }: { children: ReactNode; value: LiveStudioContextValue }) {
  return <LiveStudioContext.Provider value={value}>{children}</LiveStudioContext.Provider>;
}

export function useLiveStudioContext(): LiveStudioContextValue {
  return useContext(LiveStudioContext);
}

function asRecords(val: unknown): Array<Record<string, unknown>> {
  return Array.isArray(val) ? (val as Array<Record<string, unknown>>) : [];
}

function toExpiryEpochMs(val: unknown): number | null {
  if (typeof val === 'number' && Number.isFinite(val) && val > 0) {
    return val < 10_000_000_000 ? val * 1000 : val;
  }
  if (typeof val === 'string' && val.trim()) {
    const num = Number(val);
    if (Number.isFinite(num) && num > 10_000) return num < 10_000_000_000 ? num * 1000 : num;
    const ts = Date.parse(val);
    return Number.isFinite(ts) ? ts : null;
  }
  return null;
}

function formatExpiryIsoDate(val: unknown): string | null {
  if (typeof val === 'string' && /^\d{4}-\d{2}-\d{2}/.test(val.trim())) return val.trim().slice(0, 10);
  const ms = toExpiryEpochMs(val);
  return ms !== null ? new Date(ms).toISOString().slice(0, 10) : null;
}

function isExpiringSoon(expiry: unknown): boolean {
  const ts = toExpiryEpochMs(expiry);
  return ts !== null && ts - Date.now() <= 30 * 86_400_000;
}

export function normalizeDataset(sourceId: LiveDataSourceId, raw: Record<string, unknown> | undefined): {
  items: Array<Record<string, unknown>>;
  metrics: Record<string, string | number>;
} {
  if (!raw) return { items: [], metrics: { total: 0 } };
  switch (sourceId) {
    case 'crm.parties': {
      const items = asRecords(raw.items);
      const withEmail = items.filter((p) => Boolean(p.primaryEmail)).length;
      const totalCreditMinor = items.reduce((s, p) => s + Number(p.creditLimitMinor ?? 0), 0);
      return { items, metrics: { total: items.length, withEmail, totalCreditMajor: `$${(totalCreditMinor / 100).toFixed(2)}` } };
    }
    case 'crm.deals': {
      const items = asRecords(raw.items);
      const openCount = items.filter((d) => String(d.stage ?? '').toLowerCase() !== 'closed_lost').length;
      return { items, metrics: { total: items.length, openCount } };
    }
    case 'crm.interactions': {
      const items = asRecords(raw.items);
      return { items, metrics: { total: items.length } };
    }
    case 'catalog.products': {
      const items = asRecords(raw.items);
      const activeCount = items.filter((p) => p.isActive !== false).length;
      return { items, metrics: { total: items.length, activeCount } };
    }
    case 'pos.orders': {
      const items = asRecords(raw.items);
      const totalMinor = items.reduce((s, o) => s + Number(o.grandTotalMinor ?? 0), 0);
      const uniquePartiesCount = new Set(items.map((o) => o.partyId).filter((id): id is string => typeof id === 'string' && id.trim().length > 0)).size;
      return { items, metrics: { total: items.length, revenueMajor: `$${(totalMinor / 100).toFixed(2)}`, uniquePartiesCount } };
    }
    case 'wms.balances': {
      const skuMap = (raw.productSkuById as Record<string, string> | undefined) ?? {};
      const items: Array<Record<string, unknown>> = asRecords(raw.lots).map((lot) => {
        const rawExpiry = lot.expiryDate ?? lot.expiresAt ?? lot.expiryEpochMs;
        const availableUnits = Number(lot.availableQty ?? lot.qtyAvailable ?? lot.availableUnits ?? lot.onHandQty ?? lot.quantity ?? 0);
        const productId = String(lot.productId ?? '');
        const sku = lot.sku ?? lot.productSku ?? lot.productCode ?? (productId ? skuMap[productId] : undefined) ?? (productId || null);
        return {
          ...lot,
          sku,
          lotCode: lot.lotCode ?? lot.lotNumber ?? lot.code,
          availableUnits,
          expiryDate: formatExpiryIsoDate(rawExpiry),
          fefoStatus: isExpiringSoon(rawExpiry) ? 'VENCE <30D' : 'OK',
        };
      });
      const totalUnits = items.reduce((s, l) => s + Number(l.availableUnits ?? 0), 0);
      return { items, metrics: { total: items.length, totalLots: items.length, totalUnits } };
    }
    case 'wms.locations': {
      const items = asRecords(raw.items);
      return { items, metrics: { total: items.length } };
    }
    case 'services.claims': {
      const claims = asRecords(raw.claims);
      const workOrders = asRecords(raw.workOrders);
      const items = claims.length ? claims : workOrders;
      const openCount = items.filter((c) => !['CLOSED', 'COMPLETED', 'CANCELLED'].includes(String(c.status ?? '').toUpperCase())).length;
      return { items, metrics: { total: items.length, openCount, workOrders: workOrders.length } };
    }
    case 'finance.overview':
    case 'finance.ar': {
      const arInvoices = asRecords(raw.arInvoices).map((r) => ({
        ...r,
        invoiceNumber: r.invoiceNumber ?? r.documentNumber ?? r.invoice_no ?? r.document_no ?? r.id,
        partyName: r.partyName ?? r.customerName ?? r.party_name ?? r.customer_name ?? 'General',
        amountMinor: Number(r.balance_due_minor ?? r.balanceMinor ?? r.total_minor ?? r.amountMinor ?? r.totalMinor ?? 0),
        status: String(r.status ?? 'OPEN'),
      }));
      const apBills = asRecords(raw.apBills);
      const accounts = asRecords(raw.accounts);
      const arMinor = arInvoices.reduce((s, r) => s + Number(r.amountMinor ?? 0), 0);
      return {
        items: arInvoices,
        metrics: { total: arInvoices.length, arCount: arInvoices.length, apCount: apBills.length, accountsCount: accounts.length, arTotalMajor: `$${(arMinor / 100).toFixed(2)}` },
      };
    }
    case 'hospitality.overview':
    case 'hospitality.units': {
      const units = asRecords(raw.units);
      const bookings = asRecords(raw.bookings);
      const activeBookingsCount = bookings.filter((b) => ['CONFIRMED', 'CHECKED_IN'].includes(String(b.status ?? ''))).length;
      const cleanCount = units.filter((u) => String(u.current_status ?? u.status ?? '') === 'CLEAN').length;
      return { items: units, metrics: { total: units.length, roomsCount: units.length, cleanCount, activeBookingsCount } };
    }
    case 'hospitality.bookings': {
      const bookings = asRecords(raw.bookings);
      const activeBookingsCount = bookings.filter((b) => ['CONFIRMED', 'CHECKED_IN'].includes(String(b.status ?? ''))).length;
      return { items: bookings, metrics: { total: bookings.length, activeBookingsCount } };
    }
    case 'physical.overview':
    case 'physical.passes': {
      const devices = asRecords(raw.devices);
      const passes = asRecords(raw.passes);
      const lockdown = raw.lockdownState as { isLockdownActive?: boolean } | undefined;
      return {
        items: passes,
        metrics: { total: passes.length, devicesCount: devices.length, activePassesCount: passes.length, lockdownStatus: lockdown?.isLockdownActive ? 'LOCKDOWN' : 'NORMAL' },
      };
    }
    case 'physical.devices': {
      const devices = asRecords(raw.devices);
      return { items: devices, metrics: { total: devices.length, devicesCount: devices.length } };
    }
  }
}

export function countLiveDatasetRecords(sourceId: string, raw: Record<string, unknown> | undefined): number {
  if (!raw) return 0;
  if ((LIVE_DATA_SOURCE_OPTIONS as readonly string[]).includes(sourceId)) {
    return normalizeDataset(sourceId as LiveDataSourceId, raw).items.length;
  }
  return asRecords(raw.items).length;
}

interface MinimalJsonResponse { ok: boolean; status: number; json: () => Promise<unknown> }

async function fetchDataset(rpc: RpcClient, sourceId: LiveDataSourceId): Promise<Record<string, unknown>> {
  let res: MinimalJsonResponse;
  switch (sourceId) {
    case 'crm.parties': res = await rpc.api.customers.parties.$get({ query: { limit: '50' } }); break;
    case 'crm.deals': res = await rpc.api.customers.deals.$get({ query: { limit: '50' } }); break;
    case 'crm.interactions': res = await rpc.api.customers.interactions.$get({ query: { limit: '25' } }); break;
    case 'catalog.products': res = await rpc.api.catalog.products.$get({ query: { limit: '100' } }); break;
    case 'pos.orders': res = await rpc.api.pos.orders.$get({ query: { limit: '50' } }); break;
    case 'wms.balances': {
      const [balRes, prodRes] = await Promise.all([
        rpc.api.branch.inventory.balances.$get({ query: {} }),
        rpc.api.catalog.products.$get({ query: { limit: '100' } }).catch(() => null),
      ]);
      if (!balRes.ok) throw new Error(`HTTP ${balRes.status}`);
      const balJson = (await balRes.json()) as Record<string, unknown>;
      const prodJson = prodRes && prodRes.ok ? ((await prodRes.json()) as { items?: Array<{ id?: string; sku?: string }> }) : null;
      const productSkuById: Record<string, string> = {};
      for (const p of prodJson?.items ?? []) {
        if (p.id && p.sku) productSkuById[p.id] = p.sku;
      }
      return { ...balJson, productSkuById };
    }
    case 'wms.locations': res = await rpc.api.wms.locations.$get(); break;
    case 'services.claims': res = await rpc.api.services.claims.$get({ query: { limit: '50' } }); break;
    case 'finance.overview':
    case 'finance.ar': res = await rpc.api.finance.overview.$get(); break;
    case 'hospitality.overview':
    case 'hospitality.units':
    case 'hospitality.bookings': res = await rpc.api.hospitality.overview.$get(); break;
    case 'physical.overview':
    case 'physical.passes':
    case 'physical.devices': res = await rpc.api.physical.overview.$get(); break;
  }
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.json()) as Record<string, unknown>;
}

export function useLiveDataset(sourceId: LiveDataSourceId): LiveDatasetSnapshot {
  const ctx = useLiveStudioContext();
  const query = useQuery({
    queryKey: ['a2ui-live', sourceId],
    enabled: Boolean(ctx.rpc),
    staleTime: 15_000,
    retry: false,
    queryFn: async () => fetchDataset(ctx.rpc!, sourceId),
  });
  const normalized = normalizeDataset(sourceId, query.data);
  const errMsg = query.error instanceof Error ? query.error.message : null;

  useEffect(() => {
    ctx.onSnapshot?.(sourceId, { count: normalized.items.length, metrics: normalized.metrics, error: errMsg });
  }, [ctx, errMsg, normalized.items.length, normalized.metrics, sourceId]);

  return {
    items: normalized.items, metrics: normalized.metrics,
    isLoading: Boolean(ctx.rpc) && query.isLoading, error: errMsg,
    refetch: () => { void query.refetch(); },
  };
}

export function useExecuteLiveAction() {
  const ctx = useLiveStudioContext();
  const queryClient = useQueryClient();

  return async function executeAction(actionId: string, values: Record<string, unknown>): Promise<{ ok: boolean; mode: 'dry-run' | 'live'; message: string; result?: unknown }> {
    if (!ctx.liveMutationsEnabled || !ctx.rpc) {
      const res = { ok: true, mode: 'dry-run' as const, message: 'Simulación registrada en Consola', result: values };
      ctx.onRecordAction?.(actionId, 'dry-run', values, res.result);
      return res;
    }
    if (actionId === 'customers.parties.upsert') {
      const r = await ctx.rpc.api.customers.parties.$post({
        json: {
          clientMutationId: crypto.randomUUID(),
          rolesMask: ['customer'],
          displayName: String(values.displayName ?? '').trim(),
          ...(values.primaryEmail ? { primaryEmail: String(values.primaryEmail).trim() } : {}),
          ...(values.taxIdNumber ? { taxIdNumber: String(values.taxIdNumber).trim() } : {}),
          creditLimitMinor: 0,
          customFields: {},
        },
      });
      const body = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      await queryClient.invalidateQueries({ queryKey: ['a2ui-live', 'crm.parties'] });
      await queryClient.invalidateQueries({ queryKey: ['customers', 'parties'] });
      ctx.onRecordAction?.(actionId, 'live', values, body);
      return { ok: true, mode: 'live', message: 'Registro guardado correctamente', result: body };
    }
    ctx.onRecordAction?.(actionId, 'dry-run', values, { note: 'Simulación capturada' });
    return { ok: true, mode: 'dry-run', message: 'Simulación registrada en Consola' };
  };
}
