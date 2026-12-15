import { createContext, useContext, useEffect, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { createRpcClient } from '../lib/rpc';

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

function isExpiringSoon(expiry: unknown): boolean {
  if (typeof expiry !== 'string' || !expiry.trim()) return false;
  const ts = Date.parse(expiry);
  if (!Number.isFinite(ts)) return false;
  return ts - Date.now() <= 30 * 86_400_000;
}

function normalizeDataset(sourceId: LiveDataSourceId, raw: Record<string, unknown> | undefined): {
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
      return { items, metrics: { total: items.length, revenueMajor: `$${(totalMinor / 100).toFixed(2)}` } };
    }
    case 'wms.balances': {
      const items: Array<Record<string, unknown>> = asRecords(raw.lots).map((lot) => ({
        ...lot,
        fefoStatus: isExpiringSoon(lot.expiryDate) ? 'VENCE <30D' : 'OK',
      }));
      const totalUnits = items.reduce((s, l) => s + Number(l.availableUnits ?? l.quantity ?? 0), 0);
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
      const arInvoices = asRecords(raw.arInvoices);
      const apBills = asRecords(raw.apBills);
      const accounts = asRecords(raw.accounts);
      const arMinor = arInvoices.reduce((s, r) => s + Number(r.total_minor ?? r.amountMinor ?? 0), 0);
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

interface MinimalJsonResponse { ok: boolean; status: number; json: () => Promise<unknown> }

async function fetchDataset(rpc: RpcClient, sourceId: LiveDataSourceId): Promise<Record<string, unknown>> {
  let res: MinimalJsonResponse;
  switch (sourceId) {
    case 'crm.parties': res = await rpc.api.customers.parties.$get({ query: { limit: '50' } }); break;
    case 'crm.deals': res = await rpc.api.customers.deals.$get({ query: { limit: '50' } }); break;
    case 'crm.interactions': res = await rpc.api.customers.interactions.$get({ query: { limit: '25' } }); break;
    case 'catalog.products': res = await rpc.api.catalog.products.$get({ query: { limit: '100' } }); break;
    case 'pos.orders': res = await rpc.api.pos.orders.$get({ query: { limit: '50' } }); break;
    case 'wms.balances': res = await rpc.api.branch.inventory.balances.$get({ query: {} }); break;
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
