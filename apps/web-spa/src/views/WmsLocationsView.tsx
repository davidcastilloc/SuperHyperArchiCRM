import { useMemo, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowRight, Copy, Lock, MapPin, Pencil, Plus, Printer, Snowflake, Sparkles, Unlock } from 'lucide-react';
import { BarcodeSvg, EmptyState, PageHeader, StatusBadge } from '@shac/ui';
import { useLocale } from '../lib/marketProfile';
import { getWmsStrings } from '../lib/wmsLocale';
import { INPUT_CLS, readApiError, type Phase2ViewProps } from './phase2-format';

type LocKind = 'warehouse' | 'zone' | 'bin' | 'dock' | 'asn' | 'quarantine';
type FilterKind = 'all' | 'warehouse' | 'zone' | 'bin' | 'dock' | 'asn' | 'cold';

interface LocationItem {
  id: string;
  warehouseId?: string;
  code: string;
  name: string;
  locationKind: string;
  isActive: boolean;
  isColdChain?: boolean;
  targetTempC?: number | null;
  capacityUnits?: number | null;
}

/** Stitch 5B WMS Physical Topology, Cold-Chain Zones, Code128 Bins & ASNs view. */
export function WmsLocationsView({ rpc }: Phase2ViewProps) {
  const [locale] = useLocale();
  const s = getWmsStrings(locale);
  const queryClient = useQueryClient();
  const [locationCode, setLocationCode] = useState('BIN-A1-01');
  const [name, setName] = useState('Pasillo A · Rack 1');
  const [locationKind, setLocationKind] = useState<LocKind>('bin');
  const [isColdChain, setIsColdChain] = useState(false);
  const [targetTempC, setTargetTempC] = useState('4');
  const [kindFilter, setKindFilter] = useState<FilterKind>('all');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [editCap, setEditCap] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const locQuery = useQuery({
    queryKey: ['wms', 'locations'],
    queryFn: async () => {
      const res = await rpc.api.wms.locations.$get();
      if (!res.ok) throw await readApiError(res);
      return res.json();
    },
  });

  const createMutation = useMutation({
    mutationFn: async (input?: {
      locationCode: string;
      name: string;
      locationKind: LocKind;
      isColdChain?: boolean;
      targetTempC?: number | null;
    }) => {
      const parsedTemp = Number.parseInt(targetTempC.trim(), 10);
      const clampedTemp = Number.isFinite(parsedTemp) ? Math.max(-40, Math.min(40, parsedTemp)) : null;
      const res = await rpc.api.wms.locations.$post({
        json: input ?? {
          locationCode: locationCode.trim(),
          name: name.trim(),
          locationKind,
          isColdChain,
          targetTempC: isColdChain && clampedTemp !== null ? clampedTemp : null,
        },
      });
      if (!res.ok) throw await readApiError(res);
      return res.json();
    },
    onSuccess: () => { setErrorMsg(null); void queryClient.invalidateQueries({ queryKey: ['wms', 'locations'] }); },
    onError: (err: Error) => setErrorMsg(err.message),
  });

  const patchLocationMutation = useMutation({
    mutationFn: async (vars: { id: string; body: Record<string, unknown> }) => {
      const res = await rpc.api.wms.locations[':id'].$patch(
        { param: { id: vars.id } },
        { init: { body: JSON.stringify(vars.body), headers: { 'content-type': 'application/json' } } },
      );
      if (!res.ok) throw await readApiError(res);
      return res.json();
    },
    onSuccess: () => {
      setErrorMsg(null);
      setEditingId(null);
      void queryClient.invalidateQueries({ queryKey: ['wms', 'locations'] });
    },
    onError: (err: Error) => setErrorMsg(err.message),
  });

  async function seedStarterBins() {
    try {
      await createMutation.mutateAsync({ locationCode: 'BIN-RECEP-01', name: 'Recepción Principal', locationKind: 'dock', isColdChain: false });
      await createMutation.mutateAsync({ locationCode: 'BIN-FRIO-01', name: 'Cuarto Frío 4°C', locationKind: 'bin', isColdChain: true, targetTempC: 4 });
      await createMutation.mutateAsync({ locationCode: 'BIN-DESP-01', name: 'Muelle Despacho', locationKind: 'dock', isColdChain: false });
    } catch {
      // errorMsg set by onError
    }
  }

  function startEdit(l: LocationItem) {
    setEditingId(l.id);
    setEditName(l.name);
    setEditCap(l.capacityUnits != null ? String(l.capacityUnits) : '');
  }

  function saveEdit(l: LocationItem) {
    const capNum = editCap.trim() === '' ? null : Number.parseInt(editCap.trim(), 10);
    if (!editName.trim()) return;
    patchLocationMutation.mutate({
      id: l.id,
      body: { name: editName.trim(), capacityUnits: capNum !== null && Number.isFinite(capNum) && capNum >= 0 ? capNum : null },
    });
  }

  function copyToken(val: string) {
    void navigator.clipboard?.writeText(val);
    setCopiedId(val);
    setTimeout(() => setCopiedId(null), 1500);
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!locationCode.trim() || !name.trim()) return;
    createMutation.mutate(undefined);
  }

  const items = (locQuery.data?.items ?? []) as LocationItem[];
  const filteredItems = useMemo(() => {
    if (kindFilter === 'all') return items;
    if (kindFilter === 'cold') return items.filter((l) => Boolean(l.isColdChain));
    return items.filter((l) => l.locationKind === kindFilter);
  }, [items, kindFilter]);

  const activeCount = useMemo(() => items.filter((l) => l.isActive).length, [items]);
  const filterPills: ReadonlyArray<{ id: FilterKind; label: string }> = [
    { id: 'all', label: s.locations.allKinds }, { id: 'warehouse', label: s.locations.warehouse },
    { id: 'zone', label: s.locations.zone }, { id: 'bin', label: s.locations.bin },
    { id: 'dock', label: s.locations.dock }, { id: 'asn', label: s.locations.asn },
    { id: 'cold', label: locale === 'en' ? 'Cold' : 'Frío' },
  ];

  return (
    <section className="min-w-0 space-y-5" data-slot="wms-locations-view">
      <PageHeader
        title={s.locations.title}
        description={s.locations.subtitle}
        actions={
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <button type="button" onClick={() => window.print()} className="inline-flex h-9 items-center gap-1.5 rounded-md border border-border bg-background px-3 text-xs font-medium text-foreground shadow-xs hover:bg-muted print:hidden">
              <Printer className="size-3.5" /><span>{s.locations.printBinLabelsBtn}</span>
            </button>
            <a href="/wms" className="inline-flex h-9 items-center gap-1.5 rounded-md bg-primary px-3 text-xs font-semibold text-primary-foreground shadow-xs hover:opacity-95 print:hidden">
              <span>{locale === 'en' ? 'Picking · FEFO' : 'Picking · Semáforo FEFO'}</span><ArrowRight className="size-3.5" />
            </a>
            {items.length === 0 ? (
              <button type="button" disabled={createMutation.isPending} onClick={() => void seedStarterBins()} className="inline-flex h-9 items-center gap-1.5 rounded-md border border-border bg-background px-2.5 text-xs font-medium hover:bg-muted print:hidden">
                <Sparkles className="size-3.5 text-primary" /><span>{s.locations.seedStarterBtn}</span>
              </button>
            ) : null}
            <StatusBadge label={s.locations.badge} tone="info" icon={<MapPin className="size-3" />} />
          </div>
        }
      />

      {errorMsg ? (
        <div role="alert" className="rounded-lg border border-status-error-border bg-status-error-bg px-3 py-2 text-xs font-medium text-status-error-text">{errorMsg}</div>
      ) : null}

      <form onSubmit={handleSubmit} className="grid min-w-0 grid-cols-1 items-end gap-3 rounded-xl border border-border bg-card p-4 shadow-xs md:grid-cols-12 print:hidden">
        <label className="min-w-0 space-y-1 text-xs md:col-span-2">
          <span className="font-medium text-muted-foreground">{s.locations.kind}</span>
          <select value={locationKind} onChange={(e) => setLocationKind(e.target.value as LocKind)} className={`${INPUT_CLS} w-full`}>
            <option value="warehouse">{s.locations.warehouse}</option>
            <option value="zone">{s.locations.zone}</option>
            <option value="bin">{s.locations.bin}</option>
            <option value="dock">{s.locations.dock}</option>
            <option value="asn">{s.locations.asn}</option>
            <option value="quarantine">{locale === 'en' ? 'Quarantine' : 'Cuarentena'}</option>
          </select>
        </label>
        <label className="min-w-0 space-y-1 text-xs md:col-span-2">
          <span className="font-medium text-muted-foreground">{s.locations.code}</span>
          <input value={locationCode} onChange={(e) => setLocationCode(e.target.value)} placeholder="BIN-A1-01" className={`${INPUT_CLS} w-full font-mono text-xs`} />
        </label>
        <label className="min-w-0 space-y-1 text-xs md:col-span-3">
          <span className="font-medium text-muted-foreground">{s.locations.name}</span>
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder={s.locations.name} className={`${INPUT_CLS} w-full`} />
        </label>
        <div className="flex min-w-0 items-end gap-2 md:col-span-3">
          <label className="inline-flex h-9 shrink-0 cursor-pointer items-center gap-1.5 rounded-md border border-border bg-background px-2.5 text-xs font-medium">
            <input type="checkbox" checked={isColdChain} onChange={(e) => setIsColdChain(e.target.checked)} className="size-3.5 accent-primary" />
            <Snowflake className="size-3.5 text-status-info-icon" /><span className="whitespace-nowrap">{s.locations.coldChain}</span>
          </label>
          <label className="shrink-0 space-y-1 text-xs">
            <span className="block font-medium text-muted-foreground">Temp (°C)</span>
            <input name="targetTempC" type="number" min={-40} max={40} step={1} value={targetTempC} onChange={(e) => setTargetTempC(e.target.value)} aria-label="Temp (°C)" placeholder="4°C" className={`${INPUT_CLS} w-16 shrink-0 px-2 text-center font-mono text-xs tabular-nums`} />
          </label>
        </div>
        <button type="submit" disabled={createMutation.isPending} className="inline-flex h-9 items-center justify-center gap-1.5 whitespace-nowrap rounded-md bg-primary px-3 text-xs font-semibold text-primary-foreground shadow-xs hover:opacity-95 disabled:opacity-50 md:col-span-2">
          <Plus className="size-3.5" /><span>{s.locations.createBtn}</span>
        </button>
      </form>

      <div className="space-y-3 rounded-xl border border-border bg-card p-4 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 flex-wrap items-center gap-1.5 print:hidden" role="group" aria-label={s.locations.kind}>
            {filterPills.map((pill) => {
              const active = kindFilter === pill.id;
              return (
                <button key={pill.id} type="button" aria-pressed={active} onClick={() => setKindFilter(pill.id)} className={`inline-flex h-8 items-center gap-1 rounded-md border px-2.5 text-xs font-medium transition-colors ${active ? 'border-primary/40 bg-status-info-bg text-status-info-text' : 'border-border bg-background text-muted-foreground hover:text-foreground'}`}>
                  {pill.id === 'cold' ? <Snowflake className="size-3" /> : null}<span>{pill.label}</span>
                </button>
              );
            })}
          </div>
          <span className="font-mono text-xs text-muted-foreground tabular-nums">
            {activeCount} / {items.length} {locale === 'en' ? 'active locations' : 'ubicaciones activas'}
          </span>
        </div>

        {locQuery.isLoading ? (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {[1, 2].map((n) => <div key={n} className="h-24 animate-pulse rounded-xl border border-border bg-muted/40" />)}
          </div>
        ) : filteredItems.length === 0 ? (
          <EmptyState icon={<MapPin className="size-8" />} title={s.locations.emptyTitle} description={s.locations.subtitle} />
        ) : (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {filteredItems.map((l) => (
              <article key={l.id} className="flex min-w-0 flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-background p-3.5 shadow-xs">
                <div className="min-w-0 flex-1 space-y-1.5">
                  {editingId === l.id ? (
                    <div className="flex flex-wrap items-end gap-2">
                      <label className="min-w-36 flex-1 space-y-1 text-xs">
                        <span className="font-medium text-muted-foreground">{s.locations.name}</span>
                        <input value={editName} onChange={(e) => setEditName(e.target.value)} className={`${INPUT_CLS} h-8 w-full text-xs`} />
                      </label>
                      <label className="w-24 space-y-1 text-xs">
                        <span className="font-medium text-muted-foreground">{locale === 'en' ? 'Capacity' : 'Capacidad'}</span>
                        <input type="number" min={0} value={editCap} onChange={(e) => setEditCap(e.target.value)} placeholder="500" className={`${INPUT_CLS} h-8 w-full font-mono text-xs`} />
                      </label>
                      <button type="button" disabled={patchLocationMutation.isPending} onClick={() => saveEdit(l)} className="h-8 rounded bg-primary px-2.5 text-xs font-medium text-primary-foreground">{locale === 'en' ? 'Save' : 'Guardar'}</button>
                      <button type="button" onClick={() => setEditingId(null)} className="h-8 rounded border border-border px-2 text-xs">{locale === 'en' ? 'Cancel' : 'Cancelar'}</button>
                    </div>
                  ) : (
                    <div className="min-w-0 space-y-0.5">
                      <p className="font-mono text-sm font-semibold text-foreground">{l.code}</p>
                      <p className="truncate text-xs text-muted-foreground">{l.name}</p>
                    </div>
                  )}
                  <div className="flex flex-wrap items-center gap-2">
                    <StatusBadge label={l.locationKind.toUpperCase()} tone="neutral" />
                    {l.isColdChain ? (
                      <StatusBadge label={`${s.locations.coldChain}${l.targetTempC != null ? ` · ${l.targetTempC}°C` : ''}`} tone="info" icon={<Snowflake className="size-3" />} />
                    ) : null}
                    {l.capacityUnits != null ? <StatusBadge label={`Cap: ${l.capacityUnits}`} tone="neutral" /> : null}
                    <StatusBadge label={l.isActive ? s.locations.operational : s.locations.blocked} tone={l.isActive ? 'success' : 'error'} appearance="dot" />
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <BarcodeSvg value={l.code} height={32} className="px-2 py-1" />
                  <div className="flex flex-col gap-1.5 print:hidden">
                    <button type="button" onClick={() => startEdit(l)} className="inline-flex h-7 items-center justify-center gap-1 rounded border border-border bg-card px-2 text-[11px] font-medium hover:bg-muted">
                      <Pencil className="size-3" /><span>{locale === 'en' ? 'Edit' : 'Editar'}</span>
                    </button>
                    <button type="button" onClick={() => copyToken(l.id)} title={l.id} className="inline-flex h-7 items-center justify-center gap-1 rounded border border-border bg-card px-2 font-mono text-[11px] text-muted-foreground hover:bg-muted">
                      <Copy className="size-3" /><span>{copiedId === l.id ? (locale === 'en' ? 'Copied' : 'Copiado') : l.id.slice(0, 8)}</span>
                    </button>
                    <button type="button" disabled={patchLocationMutation.isPending} onClick={() => patchLocationMutation.mutate({ id: l.id, body: { isActive: !l.isActive } })} className={`inline-flex h-7 items-center justify-center gap-1 rounded border px-2 text-[11px] font-semibold transition-colors ${l.isActive ? 'border-status-warning-border bg-status-warning-bg text-status-warning-text' : 'border-status-success-border bg-status-success-bg text-status-success-text'}`}>
                      {l.isActive ? <Lock className="size-3" /> : <Unlock className="size-3" />}
                      <span>{l.isActive ? (locale === 'en' ? 'Block' : 'Bloquear') : (locale === 'en' ? 'Activate' : 'Activar')}</span>
                    </button>
                  </div>
                </div>
              </article>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
