import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Building2, Car, Megaphone, Package, Plus, QrCode, Vote } from 'lucide-react';
import { AiCopilotBanner, DataTable, KpiCard, PageHeader, SegmentedTabs, StatusBadge } from '@shac/ui';
import { CondoAmenitiesCalendarPanel } from './CondoAmenitiesCalendarPanel';
import { CondoPollsPanel, CondoUnitsTable, type CondoUnitItem } from './CondoPollsAndUnitsPanel';
import { formatMinorUnits, INPUT_CLS, readApiError, SELECT_CLS, type Phase2ViewProps } from './phase2-format';
import { SplitRentLeaseModal } from './SplitRentLeaseModal';

type CondoTab = 'visitors' | 'packages' | 'amenities' | 'announcements' | 'polls' | 'units' | 'leases';
type HubItemKind = 'visitor_pass' | 'package_delivery' | 'parking_pet' | 'amenity_booking' | 'community_poll' | 'announcement';

/** Condo, Leases & Resident Hub: interactive Polls, Units directory, Dynamic Amenity/Package/Visitor forms & Split Rent. */
export function CondoResidentHubView({ rpc }: Phase2ViewProps) {
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<CondoTab>('visitors');
  const [modalMode, setModalMode] = useState<'unit' | 'lease' | null>(null);
  const [itemKind, setItemKind] = useState<HubItemKind>('visitor_pass');
  const [unitId, setUnitId] = useState('');
  const [title, setTitle] = useState('');
  // Dynamic contextual fields by Tipo de Registro
  const [docOrId, setDocOrId] = useState('');
  const [plateOrCourier, setPlateOrCourier] = useState('');
  const [pinOrSlot, setPinOrSlot] = useState('');
  const [amenityDate, setAmenityDate] = useState('');
  const [aiReply, setAiReply] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const overviewQuery = useQuery({
    queryKey: ['condo', 'overview'],
    queryFn: async () => { const res = await rpc.api.condo.overview.$get(); if (!res.ok) throw await readApiError(res); return res.json(); },
  });
  const partiesQuery = useQuery({
    queryKey: ['customers', 'parties', 'condo-select'],
    queryFn: async () => { const res = await rpc.api.customers.parties.$get({ query: { limit: '50' } }); return res.ok ? res.json() : { items: [] as Array<{ id: string; displayName: string }> }; },
  });

  const dataRec = overviewQuery.data as Record<string, unknown> | undefined;
  const units = ((dataRec?.units ?? []) as CondoUnitItem[]);
  const parties = partiesQuery.data?.items ?? [];

  const createMutation = useMutation({
    mutationFn: async () => {
      const isPoll = itemKind === 'community_poll';
      const details: Record<string, unknown> = isPoll
        ? { options: ['A favor', 'En contra', 'Abstención'], votes: [0, 0, 0] }
        : itemKind === 'amenity_booking'
          ? { amenity: title.trim(), date: amenityDate, slot: pinOrSlot }
          : itemKind === 'package_delivery'
            ? { courier: plateOrCourier, tracking: docOrId, locker: amenityDate || 'Locker-01', pin: pinOrSlot || String(Math.floor(1000 + Math.random() * 9000)) }
            : { document: docOrId, plate: plateOrCourier, validity: amenityDate || '24h', pin: pinOrSlot || String(Math.floor(100000 + Math.random() * 899999)) };
      const res = await rpc.api.condo['hub-items'].$post({
        json: { itemKind, title: title.trim(), ...(unitId ? { unitId } : {}), details },
      });
      if (!res.ok) throw await readApiError(res);
      return res.json();
    },
    onSuccess: () => {
      setErrorMsg(null); setTitle(''); setDocOrId(''); setPlateOrCourier(''); setPinOrSlot('');
      void queryClient.invalidateQueries({ queryKey: ['condo', 'overview'] });
      setStatusMsg('Registro publicado en Hub Residencial.');
    },
    onError: (err: Error) => setErrorMsg(err.message),
  });

  const renewLeaseMutation = useMutation({
    mutationFn: async (vars: { leaseId: string; monthlyRentMinor: number }) => {
      const nowSec = Math.floor(Date.now() / 1000);
      const res = await rpc.api.leases.contracts['renew-or-vacate'].$post({
        json: { clientMutationId: crypto.randomUUID(), leaseId: vars.leaseId, action: 'renewal_offer', newStartDate: nowSec, newEndDate: nowSec + 86_400 * 365, newMonthlyRentMinor: vars.monthlyRentMinor },
      });
      if (!res.ok) throw await readApiError(res);
      return res.json();
    },
    onSuccess: () => { setErrorMsg(null); void queryClient.invalidateQueries({ queryKey: ['condo', 'overview'] }); setStatusMsg('Contrato renovado exitosamente.'); },
    onError: (err: Error) => setErrorMsg(err.message),
  });

  const aiMutation = useMutation({
    mutationFn: async (prompt: string) => { const res = await rpc.api.automation['ai-chat'].$post({ json: { prompt } }); if (!res.ok) throw await readApiError(res); return res.json(); },
    onSuccess: (d) => { setErrorMsg(null); setAiReply(d.reply); },
    onError: (err: Error) => setErrorMsg(err.message),
  });

  const leases = (dataRec?.leases ?? []) as Array<{ id: string; lease_number: string; unit_id: string; monthly_rent_minor: number; status: string }>;
  const hubItems = (dataRec?.hubItems ?? []) as Array<{ id: string; item_kind: string; unit_id: string | null; title: string; body_or_details_json: string; status: string }>;
  const visitors = hubItems.filter((i) => i.item_kind === 'visitor_pass' || i.item_kind === 'parking_pet');
  const packages = hubItems.filter((i) => i.item_kind === 'package_delivery');
  const amenities = hubItems.filter((i) => i.item_kind === 'amenity_booking');
  const polls = hubItems.filter((i) => i.item_kind === 'community_poll');
  const announcements = hubItems.filter((i) => i.item_kind === 'announcement');

  return (
    <section className="space-y-5" data-slot="condo-resident-hub-view">
      <PageHeader
        title="Condominio, Leases & Hub Residencial"
        description="Unidades/Alícuotas, Visitantes QR/PIN, Paquetería, Amenidades, Votaciones y Split Rent."
        onRefresh={() => void overviewQuery.refetch()} refreshing={overviewQuery.isFetching}
        actions={
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={() => setModalMode('unit')} className="inline-flex h-9 items-center gap-1 rounded-md border border-border bg-background px-3 text-xs font-medium hover:bg-muted"><Plus className="size-3.5" /><span>Nueva Unidad</span></button>
            <button type="button" onClick={() => setModalMode('lease')} className="inline-flex h-9 items-center gap-1 rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground"><Building2 className="size-3.5" /><span>Activar Lease + Split Rent</span></button>
          </div>
        }
      />

      <AiCopilotBanner title="Copiloto de Administración Residencial IA" summary="Redacta comunicados vecinales, resume morosidad de contratos y analiza votaciones." prompts={['Resumir contratos y renovaciones', 'Redactar aviso de mantenimiento para residentes']} onRunPrompt={(p) => aiMutation.mutate(p)} reply={aiReply} onClearReply={() => setAiReply(null)} loading={aiMutation.isPending} />

      <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        <KpiCard title="Contratos Lease" value={leases.length} />
        <KpiCard title="Visitantes & Parking" value={visitors.length} />
        <KpiCard title="Paquetes Conserjería" value={packages.length} />
        <KpiCard title="Votaciones Activas" value={polls.length} />
      </div>

      {errorMsg ? <div role="alert" className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">{errorMsg}</div> : null}
      {statusMsg ? <p className="rounded-md border border-status-info-border bg-status-info-bg px-3 py-2 text-xs font-medium text-status-info-text">{statusMsg}</p> : null}

      <form className="grid grid-cols-1 items-end gap-2.5 rounded-xl border border-border bg-card p-4 sm:grid-cols-4" onSubmit={(e) => { e.preventDefault(); createMutation.mutate(); }}>
        <label className="space-y-1 text-xs"><span className="font-medium text-muted-foreground">Tipo de Registro</span>
          <select value={itemKind} onChange={(e) => setItemKind(e.target.value as HubItemKind)} className={`${SELECT_CLS} w-full`}>
            <option value="visitor_pass">Pase Visitante QR/PIN</option>
            <option value="package_delivery">Paquete en Conserjería</option>
            <option value="amenity_booking">Reserva de Amenidad</option>
            <option value="parking_pet">Estacionamiento / Mascota</option>
            <option value="community_poll">Votación de Comunidad</option>
            <option value="announcement">Comunicado Vecinal</option>
          </select>
        </label>
        <label className="space-y-1 text-xs"><span className="font-medium text-muted-foreground">Unidad</span>
          <select value={unitId || units[0]?.unit_number || ''} onChange={(e) => setUnitId(e.target.value)} className={`${SELECT_CLS} w-full font-mono`}>
            <option value="General">General / Áreas Comunes</option>
            {units.map((u) => <option key={u.id} value={u.unit_number}>{u.unit_number}</option>)}
          </select>
        </label>
        <label className="space-y-1 text-xs"><span className="font-medium text-muted-foreground">{itemKind === 'amenity_booking' ? 'Amenidad (Piscina / Salón)' : itemKind === 'package_delivery' ? 'Destinatario / Descripción' : 'Título / Nombre'}</span><input placeholder={itemKind === 'amenity_booking' ? 'Salón de Fiestas' : 'Nombre visitante o asunto'} value={title} onChange={(e) => setTitle(e.target.value)} className={`${INPUT_CLS} w-full`} required /></label>
        <button type="submit" disabled={createMutation.isPending} className="inline-flex h-9 items-center justify-center rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground">Publicar en Hub</button>
        {itemKind === 'visitor_pass' ? (
          <div className="space-y-2 sm:col-span-4">
            <div className="grid grid-cols-3 gap-2">
              <input value={docOrId} onChange={(e) => setDocOrId(e.target.value)} placeholder="Cédula / Doc. visitante" className={`${INPUT_CLS} font-mono text-xs`} />
              <input value={plateOrCourier} onChange={(e) => setPlateOrCourier(e.target.value)} placeholder="Placa vehículo" className={`${INPUT_CLS} font-mono text-xs uppercase`} />
              <input value={amenityDate} onChange={(e) => setAmenityDate(e.target.value)} placeholder="Vigencia (ej. 24h / Hoy)" className={`${INPUT_CLS} text-xs`} />
            </div>
            <p className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-status-info-border bg-status-info-bg px-2.5 py-1.5 text-[11px] text-status-info-text">
              <span>Sincronizado con Garita (/physical): cada Pase Visitante QR/PIN emitido se valida en tiempo real en acceso vehicular.</span>
              <a href="/physical" className="font-semibold underline">Validar QR/PIN en Garita</a>
            </p>
          </div>
        ) : itemKind === 'package_delivery' ? (
          <div className="grid grid-cols-4 gap-2 sm:col-span-4">
            <input value={plateOrCourier} onChange={(e) => setPlateOrCourier(e.target.value)} placeholder="Courier (DHL/Zoom/MRW)" className={`${INPUT_CLS} text-xs`} />
            <input value={docOrId} onChange={(e) => setDocOrId(e.target.value)} placeholder="N° Guía / Tracking" className={`${INPUT_CLS} font-mono text-xs`} />
            <input value={amenityDate} onChange={(e) => setAmenityDate(e.target.value)} placeholder="Casillero / Locker" className={`${INPUT_CLS} font-mono text-xs`} />
            <input value={pinOrSlot} onChange={(e) => setPinOrSlot(e.target.value)} placeholder="PIN de retiro (auto)" className={`${INPUT_CLS} font-mono text-xs`} />
          </div>
        ) : itemKind === 'amenity_booking' ? (
          <div className="grid grid-cols-2 gap-2 sm:col-span-4">
            <input type="date" value={amenityDate} onChange={(e) => setAmenityDate(e.target.value)} className={`${INPUT_CLS} font-mono text-xs`} />
            <input value={pinOrSlot} onChange={(e) => setPinOrSlot(e.target.value)} placeholder="Bloque horario (ej. 14:00 - 18:00)" className={`${INPUT_CLS} text-xs`} />
          </div>
        ) : null}
      </form>

      <SegmentedTabs
        activeId={tab} onSelect={(id) => setTab(id as CondoTab)}
        tabs={[
          { id: 'visitors', label: 'Visitantes & Mascotas', count: visitors.length, icon: <QrCode className="size-3.5" /> },
          { id: 'packages', label: 'Paquetería', count: packages.length, icon: <Package className="size-3.5" /> },
          { id: 'amenities', label: 'Amenidades', count: amenities.length, icon: <Car className="size-3.5" /> },
          { id: 'announcements', label: 'Comunicados', count: announcements.length, icon: <Megaphone className="size-3.5" /> },
          { id: 'polls', label: 'Votaciones', count: polls.length, icon: <Vote className="size-3.5" /> },
          { id: 'units', label: 'Unidades', count: units.length, icon: <Building2 className="size-3.5" /> },
          { id: 'leases', label: 'Contratos Lease', count: leases.length, icon: <Building2 className="size-3.5" /> },
        ]}
      />

      {tab === 'polls' ? <CondoPollsPanel rpc={rpc} polls={polls} onStatus={setStatusMsg} onError={setErrorMsg} />
        : tab === 'amenities' ? <CondoAmenitiesCalendarPanel amenities={amenities} onPickFreeSlot={(am, dateIso, slot) => { setItemKind('amenity_booking'); setTitle(am); setAmenityDate(dateIso); setPinOrSlot(slot); setStatusMsg(`Bloque seleccionado: ${am} · ${dateIso} (${slot}). Pulsa "Publicar en Hub".`); }} />
        : tab === 'units' ? <CondoUnitsTable units={units} onCreateUnit={() => setModalMode('unit')} />
          : tab === 'leases' ? (
            <DataTable
              columns={[
                { id: 'no', header: 'Contrato', cell: (r) => <span className="font-mono text-xs">{r.lease_number}</span> },
                { id: 'unit', header: 'Unidad', cell: (r) => r.unit_id },
                { id: 'rent', header: 'Canon Mensual', align: 'right', cell: (r) => <span className="font-mono tabular-nums">{formatMinorUnits(r.monthly_rent_minor, 'USD')}</span> },
                { id: 'st', header: 'Estado', cell: (r) => <StatusBadge label={r.status} tone="success" /> },
              ]}
              data={leases} getRowId={(r) => r.id} emptyTitle="Sin contratos de arrendamiento"
              rowActions={(r) => [{ id: 'renew', label: 'Renovar Contrato', onSelect: () => renewLeaseMutation.mutate({ leaseId: r.id, monthlyRentMinor: r.monthly_rent_minor }) }]}
            />
          ) : (
            <DataTable
              columns={[
                { id: 'unit', header: 'Unidad', cell: (r) => <span className="font-mono text-xs">{r.unit_id ?? 'General'}</span> },
                { id: 'tit', header: 'Detalle', cell: (r) => r.title },
                { id: 'kind', header: 'Tipo', cell: (r) => <StatusBadge label={r.item_kind} tone="info" /> },
                { id: 'st', header: 'Estado', cell: (r) => <StatusBadge label={r.status} tone="success" /> },
              ]}
              data={tab === 'visitors' ? visitors : tab === 'packages' ? packages : tab === 'announcements' ? announcements : amenities}
              getRowId={(r) => r.id} emptyTitle="Sin registros en esta sección"
            />
          )}

      <SplitRentLeaseModal rpc={rpc} mode={modalMode} onClose={() => setModalMode(null)} units={units} parties={parties} onSuccess={(m) => setStatusMsg(m)} />
    </section>
  );
}
