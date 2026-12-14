import { useState, type FormEvent } from 'react';
import type { EditionPresetId } from '@shac/kernel';
import type { UiLocale } from '../lib/posLocale';
import { formatMinorUnits, INPUT_CLS, parseMajorToMinor, SELECT_CLS } from './phase2-format';

const CONDO_CATS = ['Plomería', 'Electricidad', 'HVAC', 'Ascensores', 'Cerrajería', 'Limpieza'] as const;

export interface WorkshopSubmitExtra {
  category?: string;
  commonAreaName?: string;
  contractor?: string;
  photoRef?: string;
  equipmentType?: string;
  brandModel?: string;
  accessories?: string;
  accessPin?: string;
  assignedStaffName?: string;
  slaDueDate?: string;
  checklistSummary?: string;
  spareParts?: Array<{ productId: string; sku: string; name: string; unitPriceMinor: number; qty: number }>;
  partsCostMinor?: number;
}

export function ClaimsVerticalForm({
  preset, tab, locale, parties, products = [], activePartyId, onSelectParty,
  sku, onChangeSku, serialNumber, onChangeSerialNumber, reason, onChangeReason,
  woDiag, onChangeWoDiag, woLaborMajor, onChangeWoLaborMajor, woSerial, onChangeWoSerial,
  pending, onSubmitClaim, onSubmitWo,
}: {
  preset: EditionPresetId;
  tab: 'claims' | 'workorders';
  locale: UiLocale;
  parties: ReadonlyArray<{ id: string; displayName: string }>;
  products?: ReadonlyArray<{ id: string; sku: string; name: string; basePriceMinor: number }>;
  activePartyId: string;
  onSelectParty: (id: string) => void;
  sku: string; onChangeSku: (v: string) => void;
  serialNumber: string; onChangeSerialNumber: (v: string) => void;
  reason: string; onChangeReason: (v: string) => void;
  woDiag: string; onChangeWoDiag: (v: string) => void;
  woLaborMajor: string; onChangeWoLaborMajor: (v: string) => void;
  woSerial: string; onChangeWoSerial: (v: string) => void;
  pending: boolean;
  onSubmitClaim: (extra: { orderRef?: string; qty?: number; disposition?: string }) => void;
  onSubmitWo: (extra: WorkshopSubmitExtra) => void;
}) {
  const en = locale === 'en';
  const isCondo = preset === 'property-condo';
  const isRetailDistro = preset === 'retail-pos' || preset === 'distro-wms';

  const [orderRef, setOrderRef] = useState('');
  const [returnQty, setReturnQty] = useState('1');
  const [disposition, setDisposition] = useState('RESTOCK');
  const [condoUnit, setCondoUnit] = useState('');
  const [condoCategory, setCondoCategory] = useState<string>(CONDO_CATS[0]);
  const [contractor, setContractor] = useState('');
  const [photoRef, setPhotoRef] = useState('');

  // Workshop fields (Tech Service)
  const [equipmentType, setEquipmentType] = useState('');
  const [brandModel, setBrandModel] = useState('');
  const [accessories, setAccessories] = useState('');
  const [accessPin, setAccessPin] = useState('');
  const [assignedStaffName, setAssignedStaffName] = useState('');
  const [slaDueDate, setSlaDueDate] = useState('');
  const [chkPower, setChkPower] = useState(true);
  const [chkScreen, setChkScreen] = useState(true);
  const [chkPorts, setChkPorts] = useState(true);
  const [partProdId, setPartProdId] = useState('');
  const [selectedParts, setSelectedParts] = useState<Array<{ productId: string; sku: string; name: string; unitPriceMinor: number; qty: number }>>([]);

  function addSparePart() {
    const p = products.find((x) => x.id === (partProdId || products[0]?.id));
    if (!p) return;
    setSelectedParts((prev) => {
      const idx = prev.findIndex((i) => i.productId === p.id);
      return idx >= 0 ? prev.map((i, k) => (k === idx ? { ...i, qty: i.qty + 1 } : i)) : [...prev, { productId: p.id, sku: p.sku, name: p.name, unitPriceMinor: p.basePriceMinor, qty: 1 }];
    });
  }

  const partsCostMinor = selectedParts.reduce((a, b) => a + b.unitPriceMinor * b.qty, 0);
  const laborMinor = parseMajorToMinor(woLaborMajor);
  const estTotalMinor = partsCostMinor + laborMinor;

  function handleFormSubmit(e: FormEvent) {
    e.preventDefault();
    if (tab === 'claims') {
      onSubmitClaim({ ...(orderRef.trim() ? { orderRef: orderRef.trim() } : {}), qty: Math.max(1, Number.parseInt(returnQty, 10) || 1), ...(isRetailDistro ? { disposition } : {}) });
    } else {
      onSubmitWo(
        isCondo
          ? { category: condoCategory, commonAreaName: condoUnit.trim() || undefined, contractor: contractor.trim() || undefined, photoRef: photoRef.trim() || undefined }
          : {
              equipmentType: equipmentType.trim() || undefined,
              brandModel: brandModel.trim() || undefined,
              accessories: accessories.trim() || undefined,
              accessPin: accessPin.trim() || undefined,
              assignedStaffName: assignedStaffName.trim() || undefined,
              slaDueDate: slaDueDate.trim() || undefined,
              checklistSummary: `Encendido:${chkPower ? 'OK' : 'Falla'} · Pantalla:${chkScreen ? 'OK' : 'Falla'} · Puertos:${chkPorts ? 'OK' : 'Falla'}`,
              spareParts: selectedParts,
              partsCostMinor,
            },
      );
      setSelectedParts([]);
    }
  }

  return (
    <form onSubmit={handleFormSubmit} className="grid grid-cols-1 gap-3 rounded-xl border border-border bg-card p-4 shadow-xs sm:grid-cols-2 lg:grid-cols-4">
      <label className="space-y-1 text-xs">
        <span className="font-medium text-muted-foreground">{isCondo ? 'Residente / Propietario' : en ? 'Account' : 'Cuenta'}</span>
        <select value={activePartyId} onChange={(e) => onSelectParty(e.target.value)} className={`${SELECT_CLS} w-full`}>{parties.map((p) => <option key={p.id} value={p.id}>{p.displayName}</option>)}</select>
      </label>

      {tab === 'claims' ? (
        isRetailDistro ? (
          <>
            <label className="space-y-1 text-xs"><span className="font-medium text-muted-foreground">Ticket / Orden vinculada</span><input value={orderRef} onChange={(e) => setOrderRef(e.target.value)} placeholder="POS-101 / ORD-..." className={`${INPUT_CLS} w-full font-mono`} /></label>
            <label className="space-y-1 text-xs"><span className="font-medium text-muted-foreground">SKU / Lote & Cantidad</span><div className="flex gap-1.5"><input value={sku} onChange={(e) => onChangeSku(e.target.value)} placeholder="SKU o Lote" className={`${INPUT_CLS} min-w-0 flex-1 font-mono`} required /><input type="number" min={1} value={returnQty} onChange={(e) => setReturnQty(e.target.value)} className={`${INPUT_CLS} w-16 font-mono tabular-nums`} /></div></label>
            <label className="space-y-1 text-xs"><span className="font-medium text-muted-foreground">Destino & Motivo</span><div className="flex gap-1.5"><select value={disposition} onChange={(e) => setDisposition(e.target.value)} className={`${SELECT_CLS} w-36`}><option value="RESTOCK">Reingreso Stock</option><option value="DAMAGED_SHRINK">Merma / Daño</option></select><input value={reason} onChange={(e) => onChangeReason(e.target.value)} placeholder="Motivo devolución" className={`${INPUT_CLS} min-w-0 flex-1`} required /></div></label>
          </>
        ) : (
          <>
            <label className="space-y-1 text-xs"><span className="font-medium text-muted-foreground">{isCondo ? 'Elemento / Referencia' : 'SKU / Equipo'}</span><input value={sku} onChange={(e) => onChangeSku(e.target.value)} placeholder={isCondo ? 'Ej. Bomba Hidroneumática' : 'Ej. Laptop / Equipo'} className={`${INPUT_CLS} w-full font-mono`} required /></label>
            {!isCondo ? <label className="space-y-1 text-xs"><span className="font-medium text-muted-foreground">Serial / IMEI</span><input value={serialNumber} onChange={(e) => onChangeSerialNumber(e.target.value)} placeholder="Opcional" className={`${INPUT_CLS} w-full font-mono`} /></label> : null}
            <label className="space-y-1 text-xs"><span className="font-medium text-muted-foreground">{isCondo ? 'Descripción de Falla' : en ? 'Issue / Reason' : 'Falla / Motivo'}</span><input value={reason} onChange={(e) => onChangeReason(e.target.value)} placeholder="Describe el motivo o falla" className={`${INPUT_CLS} w-full`} required /></label>
          </>
        )
      ) : isCondo ? (
        <>
          <label className="space-y-1 text-xs"><span className="font-medium text-muted-foreground">Unidad / Torre / Área Común</span><input value={condoUnit} onChange={(e) => setCondoUnit(e.target.value)} placeholder="Torre A · Apt 4B" className={`${INPUT_CLS} w-full`} required /></label>
          <label className="space-y-1 text-xs"><span className="font-medium text-muted-foreground">Categoría Mantenimiento</span><select value={condoCategory} onChange={(e) => setCondoCategory(e.target.value)} className={`${SELECT_CLS} w-full`}>{CONDO_CATS.map((cat) => <option key={cat} value={cat}>{cat}</option>)}</select></label>
          <label className="space-y-1 text-xs"><span className="font-medium text-muted-foreground">Contratista & Presupuesto ($)</span><div className="flex gap-1.5"><input value={contractor} onChange={(e) => setContractor(e.target.value)} placeholder="Contratista" className={`${INPUT_CLS} min-w-0 flex-1`} /><input value={woLaborMajor} onChange={(e) => onChangeWoLaborMajor(e.target.value)} placeholder="0.00" className={`${INPUT_CLS} w-24 font-mono tabular-nums`} /></div></label>
          <label className="space-y-1 text-xs sm:col-span-2 lg:col-span-3"><span className="font-medium text-muted-foreground">Detalle del Ticket & Foto URL</span><div className="flex gap-2"><input value={woDiag} onChange={(e) => onChangeWoDiag(e.target.value)} placeholder="Descripción de avería..." className={`${INPUT_CLS} flex-1`} required /><input value={photoRef} onChange={(e) => setPhotoRef(e.target.value)} placeholder="URL evidencia (opc.)" className={`${INPUT_CLS} w-52`} /></div></label>
        </>
      ) : (
        <>
          <label className="space-y-1 text-xs"><span className="font-medium text-muted-foreground">Tipo de equipo</span><input value={equipmentType} onChange={(e) => setEquipmentType(e.target.value)} placeholder="Laptop / Smartphone / Impresora" className={`${INPUT_CLS} w-full`} /></label>
          <label className="space-y-1 text-xs"><span className="font-medium text-muted-foreground">Marca / Modelo</span><input value={brandModel} onChange={(e) => setBrandModel(e.target.value)} placeholder="Ej. Dell XPS 15" className={`${INPUT_CLS} w-full`} /></label>
          <label className="space-y-1 text-xs"><span className="font-medium text-muted-foreground">Serial / IMEI</span><input value={woSerial} onChange={(e) => onChangeWoSerial(e.target.value)} placeholder="Serial del equipo" className={`${INPUT_CLS} w-full font-mono`} /></label>
          <label className="space-y-1 text-xs"><span className="font-medium text-muted-foreground">Accesorios recibidos</span><input value={accessories} onChange={(e) => setAccessories(e.target.value)} placeholder="Cargador, funda, cable..." className={`${INPUT_CLS} w-full`} /></label>
          <label className="space-y-1 text-xs"><span className="font-medium text-muted-foreground">PIN / Contraseña acceso</span><input value={accessPin} onChange={(e) => setAccessPin(e.target.value)} placeholder="Opcional" className={`${INPUT_CLS} w-full font-mono`} /></label>
          <label className="space-y-1 text-xs"><span className="font-medium text-muted-foreground">Técnico asignado</span><input value={assignedStaffName} onChange={(e) => setAssignedStaffName(e.target.value)} placeholder="Nombre técnico" className={`${INPUT_CLS} w-full`} /></label>
          <label className="space-y-1 text-xs"><span className="font-medium text-muted-foreground">Fecha prometida / SLA</span><input type="date" value={slaDueDate} onChange={(e) => setSlaDueDate(e.target.value)} className={`${INPUT_CLS} w-full font-mono text-xs`} /></label>
          <label className="space-y-1 text-xs sm:col-span-2"><span className="font-medium text-muted-foreground">{en ? 'Initial Diagnosis' : 'Diagnóstico inicial'}</span><input value={woDiag} onChange={(e) => onChangeWoDiag(e.target.value)} placeholder="Síntomas reportados y revisión inicial..." className={`${INPUT_CLS} w-full`} required /></label>
          <label className="space-y-1 text-xs"><span className="font-medium text-muted-foreground">{en ? 'Labor ($)' : 'Mano de Obra ($)'}</span><input value={woLaborMajor} onChange={(e) => onChangeWoLaborMajor(e.target.value)} placeholder="45.00" className={`${INPUT_CLS} w-full font-mono tabular-nums`} /></label>
          <div className="space-y-1 text-xs"><span className="font-medium text-muted-foreground">Checklist Entrada</span><div className="flex flex-wrap gap-2 pt-1"><label className="inline-flex items-center gap-1"><input type="checkbox" checked={chkPower} onChange={(e) => setChkPower(e.target.checked)} />Encendido</label><label className="inline-flex items-center gap-1"><input type="checkbox" checked={chkScreen} onChange={(e) => setChkScreen(e.target.checked)} />Pantalla</label><label className="inline-flex items-center gap-1"><input type="checkbox" checked={chkPorts} onChange={(e) => setChkPorts(e.target.checked)} />Puertos</label></div></div>
          {products.length > 0 ? (
            <div className="space-y-1 text-xs sm:col-span-2 lg:col-span-3">
              <span className="font-medium text-muted-foreground">Repuestos del catálogo ({selectedParts.length} · Subtotal Repuestos: {formatMinorUnits(partsCostMinor, 'USD')} · Total Est.: {formatMinorUnits(estTotalMinor, 'USD')})</span>
              <div className="flex gap-2">
                <select value={partProdId || products[0]?.id || ''} onChange={(e) => setPartProdId(e.target.value)} className={`${SELECT_CLS} flex-1`}>{products.map((p) => <option key={p.id} value={p.id}>{p.sku} · {p.name} ({formatMinorUnits(p.basePriceMinor, 'USD')})</option>)}</select>
                <button type="button" onClick={addSparePart} className="h-9 rounded-md border border-border px-3 text-xs font-medium hover:bg-muted">+ Repuesto</button>
              </div>
            </div>
          ) : null}
        </>
      )}

      <div className="flex items-end">
        <button type="submit" disabled={pending} className="inline-flex h-9 w-full items-center justify-center rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground shadow-xs disabled:opacity-50">
          {pending ? (en ? 'Saving...' : 'Guardando...') : tab === 'claims' ? (isRetailDistro ? 'Registrar Devolución / NC' : isCondo ? 'Crear Solicitud' : 'Emitir Reclamo RMA') : isCondo ? 'Crear Ticket Predial' : 'Crear Orden Técnica'}
        </button>
      </div>
    </form>
  );
}
