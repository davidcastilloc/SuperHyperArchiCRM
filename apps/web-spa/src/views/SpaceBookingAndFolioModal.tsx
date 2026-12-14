import { useMutation, useQueryClient } from '@tanstack/react-query';
import { BedDouble, CheckCircle2, Receipt, X } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { formatMinorUnits, INPUT_CLS, parseMajorToMinor, readApiError, SELECT_CLS, type Phase2ViewProps } from './phase2-format';

interface SpaceBookingAndFolioModalProps {
  rpc: Phase2ViewProps['rpc'];
  mode: 'unit' | 'booking' | 'folio' | null;
  onClose: () => void;
  units: Array<{ id: string; unit_number: string; monthly_rent_minor?: number }>;
  parties: Array<{ id: string; displayName: string }>;
  activeFolio: { id: string; folio_number: string; balance_minor: number; currency: string; booking_id?: string | null } | null;
  onSuccess: (msg: string) => void;
}

const BED_CATALOG = ['Suite Ejecutiva · 1 King', 'Doble Estándar · 2 Queen', 'Sencilla · 1 Queen', 'Cabaña Familiar · 1K+2T'] as const;
const OTA_CHANNELS = [
  { id: 'DIRECT', label: 'Directo' }, { id: 'BOOKING_COM', label: 'Booking' },
  { id: 'AIRBNB', label: 'Airbnb' }, { id: 'EXPEDIA', label: 'Expedia' }, { id: 'WALK_IN', label: 'Walk-in' },
] as const;

/** Modals for Hotel Rooms (capacity/beds/status), Tape-Chart Bookings (dates/OTA/rate/deposit) & Folios. */
export function SpaceBookingAndFolioModal({
  rpc, mode, onClose, units, parties, activeFolio, onSuccess,
}: SpaceBookingAndFolioModalProps) {
  const queryClient = useQueryClient();
  const todayStr = new Date().toISOString().slice(0, 10);
  const tomorrowStr = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);

  const [unitNumber, setUnitNumber] = useState('101');
  const [floorLabel, setFloorLabel] = useState('Piso 1');
  const [typeName, setTypeName] = useState<string>(BED_CATALOG[0]);
  const [rateMajor, setRateMajor] = useState('120.00');
  const [maxAdults, setMaxAdults] = useState('2');
  const [maxChildren, setMaxChildren] = useState('1');
  const [initialStatus, setInitialStatus] = useState<'AVAILABLE' | 'DIRTY' | 'MAINTENANCE'>('AVAILABLE');

  const [partyId, setPartyId] = useState('');
  const [unitId, setUnitId] = useState('');
  const [checkInDate, setCheckInDate] = useState(todayStr);
  const [checkOutDate, setCheckOutDate] = useState(tomorrowStr);
  const [adultsCount, setAdultsCount] = useState('2');
  const [childrenCount, setChildrenCount] = useState('0');
  const [otaChannel, setOtaChannel] = useState<'DIRECT' | 'BOOKING_COM' | 'AIRBNB' | 'EXPEDIA' | 'WALK_IN'>('DIRECT');
  const [bookingRateMajor, setBookingRateMajor] = useState('120.00');
  const [depositMajor, setDepositMajor] = useState('0.00');
  const [checkInNow, setCheckInNow] = useState(true);

  const [chargeDesc, setChargeDesc] = useState('Minibar / Room Service');
  const [chargeMajor, setChargeMajor] = useState('15.00');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!mode) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [mode, onClose]);

  const startMs = Date.parse(checkInDate) || Date.now();
  const endMs = Math.max(startMs + 86_400_000, Date.parse(checkOutDate) || startMs + 86_400_000);
  const nights = Math.max(1, Math.round((endMs - startMs) / 86_400_000));

  const unitMutation = useMutation({
    mutationFn: async () => {
      const res = await rpc.api.hospitality.units.$post({}, {
        init: {
          body: JSON.stringify({
            unitNumber: unitNumber.trim(), floorLabel: floorLabel.trim(), typeName, bedType: typeName,
            baseRateMinor: parseMajorToMinor(rateMajor),
            maxAdults: Math.max(1, Number.parseInt(maxAdults, 10) || 2),
            maxChildren: Math.max(0, Number.parseInt(maxChildren, 10) || 0),
            capacity: Math.max(1, (Number.parseInt(maxAdults, 10) || 2) + (Number.parseInt(maxChildren, 10) || 0)),
            initialStatus,
          }),
          headers: { 'content-type': 'application/json' },
        },
      });
      if (!res.ok) throw await readApiError(res);
      return (await res.json()) as { unitNumber: string };
    },
    onSuccess: (d) => {
      setErrorMsg(null);
      void queryClient.invalidateQueries({ queryKey: ['hospitality', 'overview'] });
      void queryClient.invalidateQueries({ queryKey: ['spaces', 'rack'] });
      onSuccess(`Habitación ${d.unitNumber} creada en el Rack.`);
      onClose();
    },
    onError: (err: Error) => setErrorMsg(err.message),
  });

  const bookingMutation = useMutation({
    mutationFn: async () => {
      const targetParty = partyId || parties[0]?.id || '';
      const targetUnit = unitId || units[0]?.id || '';
      if (!targetParty || !targetUnit) throw new Error('Selecciona huésped y habitación.');
      const res = await rpc.api.spaces.bookings.reserve.$post({
        json: {
          clientMutationId: crypto.randomUUID(), partyId: targetParty, unitId: targetUnit, slotBucket: checkInDate,
          sourceChannel: otaChannel, scheduledStart: Math.floor(startMs / 1000), scheduledEnd: Math.floor(endMs / 1000),
          adultsCount: Math.max(1, Number.parseInt(adultsCount, 10) || 1),
          childrenCount: Math.max(0, Number.parseInt(childrenCount, 10) || 0),
          rateMinor: parseMajorToMinor(bookingRateMajor) * nights,
          specialRequests: parseMajorToMinor(depositMajor) > 0 ? `Depósito: $${depositMajor} · ${nights} noches` : `${nights} noches`,
        },
      });
      if (!res.ok) throw await readApiError(res);
      const booked = await res.json();
      if (checkInNow) {
        const trRes = await rpc.api.spaces.bookings.transition.$post({ json: { clientMutationId: crypto.randomUUID(), bookingId: booked.bookingId, action: 'CHECK_IN' } });
        if (!trRes.ok) throw await readApiError(trRes);
      }
      return booked;
    },
    onSuccess: (d) => {
      setErrorMsg(null);
      void queryClient.invalidateQueries({ queryKey: ['hospitality', 'overview'] });
      void queryClient.invalidateQueries({ queryKey: ['spaces', 'rack'] });
      onSuccess(`Reserva ${d.confirmationCode ?? d.bookingId} (${nights}n · ${otaChannel}) ${checkInNow ? 'con Check-In activo' : 'confirmada'}.`);
      onClose();
    },
    onError: (err: Error) => setErrorMsg(err.message),
  });

  const folioMutation = useMutation({
    mutationFn: async (action: 'charge' | 'settle') => {
      if (!activeFolio) throw new Error('Folio no seleccionado');
      const res = await rpc.api.hospitality.folios[':id']['charge-or-settle'].$post(
        { param: { id: activeFolio.id } },
        { init: { body: JSON.stringify(action === 'charge' ? { action: 'charge', description: chargeDesc.trim(), amountMinor: Math.max(100, parseMajorToMinor(chargeMajor)) } : { action: 'settle' }), headers: { 'content-type': 'application/json' } } },
      );
      if (!res.ok) throw await readApiError(res);
      if (action === 'settle' && activeFolio.booking_id) {
        await rpc.api.spaces.bookings.transition.$post({ json: { clientMutationId: crypto.randomUUID(), bookingId: activeFolio.booking_id, action: 'CHECK_OUT' } });
      }
      return (await res.json()) as { status: string };
    },
    onSuccess: (d) => {
      setErrorMsg(null);
      void queryClient.invalidateQueries({ queryKey: ['hospitality', 'overview'] });
      void queryClient.invalidateQueries({ queryKey: ['spaces', 'rack'] });
      onSuccess(d.status === 'CLOSED' ? 'Folio liquidado y Check-Out completado.' : 'Cargo añadido al folio.');
      if (d.status === 'CLOSED') onClose();
    },
    onError: (err: Error) => setErrorMsg(err.message),
  });

  if (!mode) return null;

  return (
    <div role="dialog" aria-modal="true" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }} className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4">
      <div className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-xl border border-border bg-card p-5 shadow-xl">
        <div className="mb-3 flex items-center justify-between border-b border-border pb-2.5">
          <div className="flex items-center gap-2">
            {mode === 'unit' ? <BedDouble className="size-4 text-primary" /> : mode === 'booking' ? <CheckCircle2 className="size-4 text-primary" /> : <Receipt className="size-4 text-primary" />}
            <h3 className="text-sm font-semibold">{mode === 'unit' ? 'Nueva Habitación / Espacio' : mode === 'booking' ? 'Reserva & Quick Check-In' : `Folio ${activeFolio?.folio_number ?? ''}`}</h3>
          </div>
          <button type="button" onClick={onClose} aria-label="Cerrar" className="rounded p-1 text-muted-foreground hover:bg-muted"><X className="size-4" /></button>
        </div>

        {errorMsg ? <div role="alert" className="mb-3 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">{errorMsg}</div> : null}

        {mode === 'unit' ? (
          <form onSubmit={(e: FormEvent) => { e.preventDefault(); unitMutation.mutate(); }} className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="space-y-1 text-xs"><span className="font-medium text-muted-foreground">N° Habitación</span><input value={unitNumber} onChange={(e) => setUnitNumber(e.target.value)} className={`${INPUT_CLS} w-full font-mono`} required /></label>
            <label className="space-y-1 text-xs"><span className="font-medium text-muted-foreground">Piso / Sección</span><input value={floorLabel} onChange={(e) => setFloorLabel(e.target.value)} className={`${INPUT_CLS} w-full`} /></label>
            <label className="space-y-1 text-xs sm:col-span-2"><span className="font-medium text-muted-foreground">Tipo de Habitación / Camas</span><select value={typeName} onChange={(e) => setTypeName(e.target.value)} className={`${SELECT_CLS} w-full`}>{BED_CATALOG.map((b) => <option key={b} value={b}>{b}</option>)}</select></label>
            <label className="space-y-1 text-xs"><span className="font-medium text-muted-foreground">Máx. Adultos / Niños</span><div className="flex gap-1.5"><input type="number" min={1} value={maxAdults} onChange={(e) => setMaxAdults(e.target.value)} className={`${INPUT_CLS} w-1/2 font-mono`} /><input type="number" min={0} value={maxChildren} onChange={(e) => setMaxChildren(e.target.value)} className={`${INPUT_CLS} w-1/2 font-mono`} /></div></label>
            <label className="space-y-1 text-xs"><span className="font-medium text-muted-foreground">Estado Inicial</span><select value={initialStatus} onChange={(e) => setInitialStatus(e.target.value as 'AVAILABLE' | 'DIRTY' | 'MAINTENANCE')} className={`${SELECT_CLS} w-full`}><option value="AVAILABLE">Limpia / Disponible</option><option value="DIRTY">Sucia</option><option value="MAINTENANCE">Mantenimiento</option></select></label>
            <label className="space-y-1 text-xs sm:col-span-2"><span className="font-medium text-muted-foreground">Tarifa Base / Noche (USD)</span><input value={rateMajor} onChange={(e) => setRateMajor(e.target.value)} className={`${INPUT_CLS} w-full font-mono tabular-nums`} required /></label>
            <button type="submit" disabled={unitMutation.isPending} className="inline-flex h-9 w-full items-center justify-center rounded-md bg-primary text-xs font-semibold text-primary-foreground sm:col-span-2">Crear Habitación</button>
          </form>
        ) : mode === 'booking' ? (
          <form onSubmit={(e: FormEvent) => { e.preventDefault(); bookingMutation.mutate(); }} className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="space-y-1 text-xs"><span className="font-medium text-muted-foreground">Huésped</span><select value={partyId || parties[0]?.id || ''} onChange={(e) => setPartyId(e.target.value)} className={`${SELECT_CLS} w-full`}>{parties.map((p) => <option key={p.id} value={p.id}>{p.displayName}</option>)}</select></label>
            <label className="space-y-1 text-xs"><span className="font-medium text-muted-foreground">Habitación</span><select value={unitId || units[0]?.id || ''} onChange={(e) => setUnitId(e.target.value)} className={`${SELECT_CLS} w-full`}>{units.map((u) => <option key={u.id} value={u.id}>{u.unit_number}</option>)}</select></label>
            <label className="space-y-1 text-xs"><span className="font-medium text-muted-foreground">Fecha Check-In</span><input type="date" value={checkInDate} onChange={(e) => setCheckInDate(e.target.value)} className={`${INPUT_CLS} w-full font-mono text-xs`} required /></label>
            <label className="space-y-1 text-xs"><span className="font-medium text-muted-foreground">Fecha Check-Out ({nights} noche{nights > 1 ? 's' : ''})</span><input type="date" value={checkOutDate} onChange={(e) => setCheckOutDate(e.target.value)} className={`${INPUT_CLS} w-full font-mono text-xs`} required /></label>
            <label className="space-y-1 text-xs"><span className="font-medium text-muted-foreground">Adultos / Niños</span><div className="flex gap-1.5"><input type="number" min={1} value={adultsCount} onChange={(e) => setAdultsCount(e.target.value)} className={`${INPUT_CLS} w-1/2 font-mono`} /><input type="number" min={0} value={childrenCount} onChange={(e) => setChildrenCount(e.target.value)} className={`${INPUT_CLS} w-1/2 font-mono`} /></div></label>
            <label className="space-y-1 text-xs"><span className="font-medium text-muted-foreground">Canal / OTA</span><select value={otaChannel} onChange={(e) => setOtaChannel(e.target.value as typeof otaChannel)} className={`${SELECT_CLS} w-full`}>{OTA_CHANNELS.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}</select></label>
            <label className="space-y-1 text-xs"><span className="font-medium text-muted-foreground">Tarifa/Noche (USD) · Total {formatMinorUnits(parseMajorToMinor(bookingRateMajor) * nights, 'USD')}</span><input value={bookingRateMajor} onChange={(e) => setBookingRateMajor(e.target.value)} className={`${INPUT_CLS} w-full font-mono tabular-nums`} /></label>
            <label className="space-y-1 text-xs"><span className="font-medium text-muted-foreground">Depósito / Garantía (USD)</span><input value={depositMajor} onChange={(e) => setDepositMajor(e.target.value)} className={`${INPUT_CLS} w-full font-mono tabular-nums`} /></label>
            <label className="flex items-center gap-2 text-xs sm:col-span-2"><input type="checkbox" checked={checkInNow} onChange={(e) => setCheckInNow(e.target.checked)} /><span>Hacer Quick Check-In inmediato</span></label>
            <button type="submit" disabled={bookingMutation.isPending} className="inline-flex h-9 w-full items-center justify-center rounded-md bg-primary text-xs font-semibold text-primary-foreground sm:col-span-2">Confirmar Reserva ({nights}n)</button>
          </form>
        ) : (
          <div className="space-y-3">
            <p className="rounded-lg border border-border bg-muted/40 p-3 font-mono text-xs">Saldo Pendiente: <strong>{formatMinorUnits(activeFolio?.balance_minor ?? 0, activeFolio?.currency ?? 'USD')}</strong></p>
            <label className="block space-y-1 text-xs"><span className="font-medium text-muted-foreground">Concepto Cargo</span><input value={chargeDesc} onChange={(e) => setChargeDesc(e.target.value)} className={`${INPUT_CLS} w-full`} /></label>
            <label className="block space-y-1 text-xs"><span className="font-medium text-muted-foreground">Monto (USD)</span><input value={chargeMajor} onChange={(e) => setChargeMajor(e.target.value)} className={`${INPUT_CLS} w-full font-mono tabular-nums`} /></label>
            <div className="flex gap-2">
              <button type="button" disabled={folioMutation.isPending} onClick={() => folioMutation.mutate('charge')} className="inline-flex h-9 flex-1 items-center justify-center rounded-md border border-border text-xs font-medium hover:bg-muted">Agregar Cargo</button>
              <button type="button" disabled={folioMutation.isPending} onClick={() => folioMutation.mutate('settle')} className="inline-flex h-9 flex-1 items-center justify-center rounded-md bg-checkout text-xs font-semibold text-checkout-foreground">Liquidar & Check-Out</button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
