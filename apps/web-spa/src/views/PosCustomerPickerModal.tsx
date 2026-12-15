import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Search, UserCheck, X } from 'lucide-react';
import type { CommerceLocalizationConfig } from '@shac/kernel';
import { buildDefaultPosCustomer, type PosSelectedCustomer } from '../lib/posCheckoutHelpers';
import { PARTIES_PICKER_QUERY_KEY, POS_CUSTOMER_PICKER_STALE_TIME } from '../lib/posStockGuard';
import type { UiLocale } from '../lib/posLocale';
import { INPUT_CLS, type Phase2ViewProps } from './phase2-format';

export function PosCustomerPickerModal({
  open,
  onClose,
  rpc,
  locale,
  localization,
  selectedCustomer,
  onSelectCustomer,
}: {
  open: boolean;
  onClose: () => void;
  rpc: Phase2ViewProps['rpc'];
  locale: UiLocale;
  localization: CommerceLocalizationConfig;
  selectedCustomer: PosSelectedCustomer;
  onSelectCustomer: (c: PosSelectedCustomer) => void;
}) {
  const [search, setSearch] = useState('');
  const en = locale === 'en';

  const partiesQuery = useQuery({
    queryKey: [PARTIES_PICKER_QUERY_KEY[0], PARTIES_PICKER_QUERY_KEY[1], 'pos-cart-picker', search],
    enabled: open,
    staleTime: POS_CUSTOMER_PICKER_STALE_TIME,
    refetchOnMount: 'always',
    queryFn: async () => {
      const res = await rpc.api.customers.parties.$get({
        query: { limit: '20', ...(search.trim() ? { search: search.trim() } : {}) },
      });
      return res.ok ? res.json() : { items: [] };
    },
  });

  useEffect(() => {
    if (open) void partiesQuery.refetch();
  }, [open, partiesQuery.refetch]);

  if (!open) return null;
  const items = partiesQuery.data?.items ?? [];

  return (
    <div role="dialog" aria-modal="true" aria-label={en ? 'Select Customer' : 'Seleccionar Cliente'} className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4">
      <div className="w-full max-w-md space-y-3 rounded-xl border border-border bg-card p-4 shadow-xl">
        <div className="flex items-center justify-between border-b border-border pb-2">
          <div className="flex items-center gap-2">
            <UserCheck className="size-4 text-primary" />
            <h3 className="text-sm font-semibold">{en ? 'Assign Customer to Ticket' : 'Asignar Cliente al Ticket'}</h3>
          </div>
          <button type="button" onClick={onClose} aria-label="Cerrar" className="rounded p-1 text-muted-foreground hover:bg-muted">
            <X className="size-4" />
          </button>
        </div>

        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <input
            autoFocus
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={en ? 'Search by name, Tax ID or email...' : 'Buscar por nombre, documento o correo...'}
            className={`${INPUT_CLS} w-full pl-8 text-xs`}
          />
        </div>

        <button
          type="button"
          onClick={() => {
            onSelectCustomer(buildDefaultPosCustomer(localization));
            onClose();
          }}
          className={`flex w-full items-center justify-between rounded-lg border px-3 py-2 text-left text-xs ${!selectedCustomer.partyId ? 'border-primary bg-primary/10 font-semibold' : 'border-border hover:bg-muted'}`}
        >
          <span>{localization.anonymousCustomerLabel}</span>
          <span className="font-mono text-[11px] text-muted-foreground">{localization.anonymousTaxId}</span>
        </button>

        <div className="max-h-56 space-y-1.5 overflow-y-auto">
          {items.map((p) => {
            const active = selectedCustomer.partyId === p.id;
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => {
                  onSelectCustomer({
                    partyId: p.id,
                    displayName: p.displayName,
                    taxIdType: p.taxIdType ?? localization.taxIdTypeDefault ?? 'ID',
                    taxIdNumber: p.taxIdNumber ?? 'N/A',
                  });
                  onClose();
                }}
                className={`flex w-full items-center justify-between rounded-lg border px-3 py-2 text-left text-xs ${active ? 'border-primary bg-primary/10' : 'border-border hover:bg-muted'}`}
              >
                <div className="min-w-0">
                  <p className="truncate font-semibold">{p.displayName}</p>
                  <p className="truncate font-mono text-[11px] text-muted-foreground">
                    {p.taxIdNumber ?? 'Sin ID'}{p.primaryEmail ? ` · ${p.primaryEmail}` : ''}
                  </p>
                </div>
              </button>
            );
          })}
          {items.length === 0 ? (
            <p className="py-4 text-center text-xs text-muted-foreground">{en ? 'No customers found' : 'Sin coincidencias'}</p>
          ) : null}
        </div>
      </div>
    </div>
  );
}
