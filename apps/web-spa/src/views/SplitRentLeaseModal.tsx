import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Building2, Plus, Trash2, X } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { StatusBadge } from '@shac/ui';
import { formatMinorUnits, INPUT_CLS, parseMajorToMinor, parsePercentToBps, readApiError, SELECT_CLS, type Phase2ViewProps } from './phase2-format';

export interface SplitShareInput { partyId: string; percentInput: string; }

export function computeUiSplitPreview(monthlyRentMinor: number, shares: readonly SplitShareInput[]) {
  let totalBps = 0;
  const allocations = shares.map((s) => {
    const shareBps = parsePercentToBps(s.percentInput);
    totalBps += shareBps;
    return { partyId: s.partyId, shareBps, amountMinor: Math.round((monthlyRentMinor * shareBps) / 10_000) };
  });
  return { valid: shares.length >= 1 && totalBps === 10_000 && shares.every((s) => s.partyId.trim().length > 0), totalBps, allocations };
}

interface SplitRentLeaseModalProps {
  rpc: Phase2ViewProps['rpc'];
  mode: 'unit' | 'lease' | null;
  onClose: () => void;
  units: Array<{ id: string; unit_number: string }>;
  parties: Array<{ id: string; displayName: string }>;
  onSuccess: (msg: string) => void;
}

const UNIT_TYPES = ['Apartamento', 'Local', 'Oficina', 'Estacionamiento'] as const;

/** Modal for Creating Condo Units (Aliquot/m²/Floor/Type) & Activating Split-Rent Leases (Dates/Rent+HOA/Deposit/LateFee). */
export function SplitRentLeaseModal({ rpc, mode, onClose, units, parties, onSuccess }: SplitRentLeaseModalProps) {
  const queryClient = useQueryClient();
  const todayStr = new Date().toISOString().slice(0, 10);
  const nextYearStr = new Date(Date.now() + 365 * 86_400_000).toISOString().slice(0, 10);

  const [unitNumber, setUnitNumber] = useState('APT-101');
  const [floorLabel, setFloorLabel] = useState('Torre A · Piso 1');
  const [unitType, setUnitType] = useState<string>(UNIT_TYPES[0]);
  const [aliquotPct, setAliquotPct] = useState('2.5');
  const [areaSqm, setAreaSqm] = useState('85');
  const [rentMajor, setRentMajor] = useState('850.00');
  const [hoaMajor, setHoaMajor] = useState('120.00');
  const [depositMajor, setDepositMajor] = useState('850.00');
  const [lateFeeMajor, setLateFeeMajor] = useState('25.00');
  const [startDateStr, setStartDateStr] = useState(todayStr);
  const [endDateStr, setEndDateStr] = useState(nextYearStr);
  const [generateMonthlyReceipts, setGenerateMonthlyReceipts] = useState(true);
  const [leaseNumber, setLeaseNumber] = useState(`LS-${String(Math.floor(Date.now() / 1000)).slice(-5)}`);
  const [unitId, setUnitId] = useState('');
  const [shares, setShares] = useState<SplitShareInput[]>([{ partyId: parties[0]?.id ?? '', percentInput: '100' }]);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const rentMinor = parseMajorToMinor(rentMajor);
  const totalLeaseMinor = rentMinor + parseMajorToMinor(hoaMajor);
  const splitPreview = computeUiSplitPreview(totalLeaseMinor, shares.map((s, i) => ({ ...s, partyId: s.partyId || (i === 0 ? parties[0]?.id ?? '' : '') })));

  const unitMutation = useMutation({
    mutationFn: async () => {
      const res = await rpc.api.hospitality.units.$post({}, {
        init: {
          body: JSON.stringify({
            unitNumber: unitNumber.trim(), floorLabel: floorLabel.trim(), typeName: unitType, unitType,
            aliquotPct: Number.parseFloat(aliquotPct) || 0, areaSqm: Number.parseFloat(areaSqm) || 0,
            baseRateMinor: rentMinor, capacity: 4, unitStatus: 'occupied',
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
      void queryClient.invalidateQueries({ queryKey: ['condo', 'overview'] });
      onSuccess(`Unidad ${d.unitNumber} registrada con alícuota ${aliquotPct}%.`);
      onClose();
    },
    onError: (err: Error) => setErrorMsg(err.message),
  });

  const leaseMutation = useMutation({
    mutationFn: async () => {
      const targetUnit = unitId || units[0]?.id || '';
      if (!targetUnit || !splitPreview.valid) throw new Error('Selecciona unidad y verifica que los porcentajes sumen 100%.');
      const startSec = Math.floor((Date.parse(startDateStr) || Date.now()) / 1000);
      const endSec = Math.floor((Date.parse(endDateStr) || Date.now() + 86_400_000 * 365) / 1000);
      const res = await rpc.api.leases.contracts.activate.$post({
        json: {
          clientMutationId: crypto.randomUUID(), leaseNumber: leaseNumber.trim(), unitId: targetUnit,
          primaryPartyId: splitPreview.allocations[0]!.partyId, monthlyRentMinor: totalLeaseMinor,
          startDate: startSec, endDate: endSec,
          autopayEnabled: generateMonthlyReceipts,
          splitRentShares: splitPreview.allocations.map((a) => ({ partyId: a.partyId, shareBps: a.shareBps })),
        },
      });
      if (!res.ok) throw await readApiError(res);
      return res.json();
    },
    onSuccess: () => {
      setErrorMsg(null);
      void queryClient.invalidateQueries({ queryKey: ['condo', 'overview'] });
      onSuccess(`Contrato ${leaseNumber} activado (Renta $${rentMajor} + HOA $${hoaMajor} · Depósito $${depositMajor}).`);
      onClose();
    },
    onError: (err: Error) => setErrorMsg(err.message),
  });

  if (!mode) return null;

  return (
    <div role="dialog" aria-modal="true" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }} className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4">
      <div className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-xl border border-border bg-card p-5 shadow-xl">
        <div className="mb-3 flex items-center justify-between border-b border-border pb-2.5">
          <div className="flex items-center gap-2"><Building2 className="size-4 text-primary" /><h3 className="text-sm font-semibold">{mode === 'unit' ? 'Nueva Unidad / Apartamento' : 'Activar Contrato Lease + Split Rent'}</h3></div>
          <button type="button" onClick={onClose} aria-label="Cerrar" className="rounded p-1 text-muted-foreground hover:bg-muted"><X className="size-4" /></button>
        </div>

        {errorMsg ? <div role="alert" className="mb-3 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">{errorMsg}</div> : null}

        {mode === 'unit' ? (
          <form onSubmit={(e: FormEvent) => { e.preventDefault(); unitMutation.mutate(); }} className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="space-y-1 text-xs"><span className="font-medium text-muted-foreground">N° Unidad / Apartamento</span><input value={unitNumber} onChange={(e) => setUnitNumber(e.target.value)} className={`${INPUT_CLS} w-full font-mono`} required /></label>
            <label className="space-y-1 text-xs"><span className="font-medium text-muted-foreground">Tipo de Unidad</span><select value={unitType} onChange={(e) => setUnitType(e.target.value)} className={`${SELECT_CLS} w-full`}>{UNIT_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}</select></label>
            <label className="space-y-1 text-xs"><span className="font-medium text-muted-foreground">Piso / Torre</span><input value={floorLabel} onChange={(e) => setFloorLabel(e.target.value)} className={`${INPUT_CLS} w-full`} /></label>
            <div className="grid grid-cols-2 gap-1.5">
              <label className="space-y-1 text-xs"><span className="font-medium text-muted-foreground">Alícuota (%)</span><input value={aliquotPct} onChange={(e) => setAliquotPct(e.target.value)} className={`${INPUT_CLS} w-full font-mono tabular-nums`} /></label>
              <label className="space-y-1 text-xs"><span className="font-medium text-muted-foreground">Área (m²)</span><input value={areaSqm} onChange={(e) => setAreaSqm(e.target.value)} className={`${INPUT_CLS} w-full font-mono tabular-nums`} /></label>
            </div>
            <label className="space-y-1 text-xs sm:col-span-2"><span className="font-medium text-muted-foreground">Canon / Cuota Mensual Base (USD)</span><input value={rentMajor} onChange={(e) => setRentMajor(e.target.value)} className={`${INPUT_CLS} w-full font-mono tabular-nums`} required /></label>
            <button type="submit" disabled={unitMutation.isPending} className="inline-flex h-9 w-full items-center justify-center rounded-md bg-primary text-xs font-semibold text-primary-foreground sm:col-span-2">Crear Unidad</button>
          </form>
        ) : (
          <form onSubmit={(e: FormEvent) => { e.preventDefault(); leaseMutation.mutate(); }} className="space-y-3">
            <div className="grid grid-cols-2 gap-2.5">
              <label className="space-y-1 text-xs"><span className="font-medium text-muted-foreground">N° Contrato</span><input value={leaseNumber} onChange={(e) => setLeaseNumber(e.target.value)} className={`${INPUT_CLS} w-full font-mono`} required /></label>
              <label className="space-y-1 text-xs"><span className="font-medium text-muted-foreground">Unidad</span><select value={unitId || units[0]?.id || ''} onChange={(e) => setUnitId(e.target.value)} className={`${SELECT_CLS} w-full`}>{units.map((u) => <option key={u.id} value={u.id}>{u.unit_number}</option>)}</select></label>
              <label className="space-y-1 text-xs"><span className="font-medium text-muted-foreground">Fecha Inicio</span><input type="date" value={startDateStr} onChange={(e) => setStartDateStr(e.target.value)} className={`${INPUT_CLS} w-full font-mono text-xs`} /></label>
              <label className="space-y-1 text-xs"><span className="font-medium text-muted-foreground">Fecha Fin</span><input type="date" value={endDateStr} onChange={(e) => setEndDateStr(e.target.value)} className={`${INPUT_CLS} w-full font-mono text-xs`} /></label>
              <label className="space-y-1 text-xs"><span className="font-medium text-muted-foreground">Renta Base (USD)</span><input value={rentMajor} onChange={(e) => setRentMajor(e.target.value)} className={`${INPUT_CLS} w-full font-mono tabular-nums`} required /></label>
              <label className="space-y-1 text-xs"><span className="font-medium text-muted-foreground">Cuota HOA Condominio ($)</span><input value={hoaMajor} onChange={(e) => setHoaMajor(e.target.value)} className={`${INPUT_CLS} w-full font-mono tabular-nums`} /></label>
              <label className="space-y-1 text-xs"><span className="font-medium text-muted-foreground">Depósito Garantía ($)</span><input value={depositMajor} onChange={(e) => setDepositMajor(e.target.value)} className={`${INPUT_CLS} w-full font-mono tabular-nums`} /></label>
              <label className="space-y-1 text-xs"><span className="font-medium text-muted-foreground">Regla de Mora ($/día)</span><input value={lateFeeMajor} onChange={(e) => setLateFeeMajor(e.target.value)} className={`${INPUT_CLS} w-full font-mono tabular-nums`} /></label>
            </div>
            <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={generateMonthlyReceipts} onChange={(e) => setGenerateMonthlyReceipts(e.target.checked)} /><span>Generar recibos mensuales automáticos ({formatMinorUnits(totalLeaseMinor, 'USD')}/mes)</span></label>
            <div className="space-y-2 rounded-lg border border-border bg-muted/25 p-3">
              <div className="flex items-center justify-between"><span className="text-xs font-semibold">Distribución Split Rent (100%)</span><StatusBadge label={`${(splitPreview.totalBps / 100).toFixed(0)}%`} tone={splitPreview.valid ? 'success' : 'warning'} /></div>
              {shares.map((s, idx) => (
                <div key={idx} className="flex items-center gap-2">
                  <select value={s.partyId || parties[0]?.id || ''} onChange={(e) => setShares((prev) => prev.map((r, i) => i === idx ? { ...r, partyId: e.target.value } : r))} className={`${SELECT_CLS} flex-1`}>{parties.map((p) => <option key={p.id} value={p.id}>{p.displayName}</option>)}</select>
                  <input value={s.percentInput} onChange={(e) => setShares((prev) => prev.map((r, i) => i === idx ? { ...r, percentInput: e.target.value } : r))} className={`${INPUT_CLS} w-20 font-mono tabular-nums`} placeholder="%" />
                  <span className="w-20 text-right font-mono text-[11px] text-muted-foreground">{formatMinorUnits(splitPreview.allocations[idx]?.amountMinor ?? 0, 'USD')}</span>
                  <button type="button" disabled={shares.length <= 1} onClick={() => setShares((prev) => prev.filter((_, i) => i !== idx))} className="rounded p-1 text-muted-foreground hover:bg-muted disabled:opacity-30"><Trash2 className="size-3.5" /></button>
                </div>
              ))}
              <button type="button" onClick={() => setShares((prev) => [...prev, { partyId: parties[0]?.id ?? '', percentInput: '0' }])} className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"><Plus className="size-3" /><span>Agregar Co-Titular</span></button>
            </div>
            <button type="submit" disabled={!splitPreview.valid || leaseMutation.isPending} className="inline-flex h-9 w-full items-center justify-center rounded-md bg-primary text-xs font-semibold text-primary-foreground disabled:opacity-45">Activar Contrato Lease</button>
          </form>
        )}
      </div>
    </div>
  );
}
