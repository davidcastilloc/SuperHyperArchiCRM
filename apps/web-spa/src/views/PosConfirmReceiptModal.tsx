import { CheckCircle2, Printer, Search, UserCheck, UserPlus, X, Zap } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import type { PosPaymentMethodDraft, SeniatTaxBreakdownMinor } from '../lib/posTaxAndTender';
import { applyLineDiscountMinor } from '../lib/usePosScanner';
import { formatMinorUnits, INPUT_CLS, parseMajorToMinor, readApiError, usdToVesMinor, type Phase2ViewProps } from './phase2-format';
import type { PosCartLine } from './PosReceiptPanel';

export interface PosSelectedCustomer {
  partyId?: string;
  taxIdType: 'V' | 'E' | 'J' | 'G' | 'P';
  taxIdNumber: string;
  displayName: string;
  phone?: string;
}

export const ANONYMOUS_POS_CUSTOMER: PosSelectedCustomer = {
  taxIdType: 'V',
  taxIdNumber: '00000000-0',
  displayName: 'CONTRIBUYENTE ANÓNIMO',
};

export function buildQuickCustomerPayload(input: {
  taxIdType: 'V' | 'E' | 'J' | 'G' | 'P';
  taxIdNumber: string;
  firstName: string;
  lastName: string;
  phone?: string;
}) {
  const cleanNum = input.taxIdNumber.trim().replace(/^[VEJGP]-?/i, '');
  const formattedTaxId = `${input.taxIdType}-${cleanNum}`;
  const fullName = `${input.firstName.trim()} ${input.lastName.trim()}`.trim() || `Cliente ${formattedTaxId}`;
  const isOrg = input.taxIdType === 'J' || input.taxIdType === 'G';
  const apiTaxIdType: 'RIF' | 'CEDULA' | 'PASSPORT' =
    isOrg ? 'RIF' : input.taxIdType === 'P' ? 'PASSPORT' : 'CEDULA';
  return {
    clientMutationId: crypto.randomUUID(),
    partyKind: (isOrg ? 'company' : 'person') as 'company' | 'person',
    rolesMask: ['customer' as const],
    displayName: fullName,
    legalName: isOrg ? fullName : null,
    firstName: isOrg ? null : input.firstName.trim() || fullName,
    lastName: isOrg ? null : input.lastName.trim() || null,
    nationality: (input.taxIdType === 'E' ? 'E' : 'V') as 'V' | 'E',
    taxIdType: apiTaxIdType,
    taxIdNumber: formattedTaxId,
    primaryPhone: input.phone?.trim() || null,
  };
}

function cleanNumFromFormatted(val: string | null | undefined): string {
  return (val ?? '').replace(/^[VEJGP]-?/i, '');
}

export interface PosConfirmReceiptModalProps {
  open: boolean;
  onClose: () => void;
  rpc: Phase2ViewProps['rpc'];
  cart: readonly PosCartLine[];
  taxBreakdown: SeniatTaxBreakdownMinor;
  rateMicros: number;
  methods: readonly PosPaymentMethodDraft[];
  selectedCustomer: PosSelectedCustomer;
  onSelectCustomer: (customer: PosSelectedCustomer) => void;
  onConfirmAndPrint: () => void;
  submitting: boolean;
  checkoutError?: string | null;
}

/** Step 2 GeorginaPOS confirmateReceipt.vue + PosClient.vue port: Cédula/RIF search, 1-click Anónimo, inline registration & print. */
export function PosConfirmReceiptModal({
  open, onClose, rpc, cart, taxBreakdown, rateMicros, methods,
  selectedCustomer, onSelectCustomer, onConfirmAndPrint, submitting, checkoutError,
}: PosConfirmReceiptModalProps) {
  const [searchDoc, setSearchDoc] = useState('');
  const [searching, setSearching] = useState(false);
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [taxIdType, setTaxIdType] = useState<'V' | 'E' | 'J' | 'G' | 'P'>('V');
  const [taxIdNumber, setTaxIdNumber] = useState('');
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [phone, setPhone] = useState('');
  const [savingClient, setSavingClient] = useState(false);
  const [clientMsg, setClientMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !submitting) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, submitting, onClose]);

  if (!open) return null;

  async function handleLookupCustomer(e: FormEvent) {
    e.preventDefault();
    const raw = searchDoc.trim();
    if (!raw) return;
    setSearching(true);
    setClientMsg(null);
    try {
      const prefixMatch = /^([VEJGP])[-.\s]*(.+)$/i.exec(raw);
      const parsedType = (prefixMatch?.[1]?.toUpperCase() as 'V' | 'E' | 'J' | 'G' | 'P' | undefined) ?? 'V';
      const parsedNum = (prefixMatch?.[2] ?? raw).trim();
      const res = await rpc.api.customers.parties.$get({ query: { search: parsedNum, limit: '10' } });
      const data = res.ok ? await res.json() : { items: [] };
      const match = (data.items ?? []).find(
        (p: { taxIdNumber?: string | null; displayName: string }) =>
          cleanNumFromFormatted(p.taxIdNumber).toLowerCase() === parsedNum.toLowerCase() ||
          p.displayName.toLowerCase().includes(parsedNum.toLowerCase()),
      );
      if (match) {
        onSelectCustomer({
          partyId: match.id,
          taxIdType: parsedType,
          taxIdNumber: cleanNumFromFormatted(match.taxIdNumber) || parsedNum,
          displayName: match.displayName,
          ...(match.primaryPhone ? { phone: match.primaryPhone } : {}),
        });
        setShowCreateForm(false);
        setClientMsg(`Cliente encontrado: ${match.displayName}`);
      } else {
        setTaxIdType(parsedType);
        setTaxIdNumber(parsedNum);
        setShowCreateForm(true);
        setClientMsg('Cédula/RIF no registrada. Completa el alta rápida abajo.');
      }
    } catch {
      setShowCreateForm(true);
    } finally {
      setSearching(false);
    }
  }

  async function handleSaveQuickClient(e: FormEvent) {
    e.preventDefault();
    if (savingClient) return;
    setSavingClient(true);
    setClientMsg(null);
    try {
      const payload = buildQuickCustomerPayload({ taxIdType, taxIdNumber, firstName, lastName, phone });
      const res = await rpc.api.customers.parties.$post({ json: payload });
      if (!res.ok) throw await readApiError(res);
      const party = await res.json();
      onSelectCustomer({
        ...(party.id ? { partyId: party.id } : {}),
        taxIdType,
        taxIdNumber: cleanNumFromFormatted(payload.taxIdNumber),
        displayName: party.displayName ?? payload.displayName,
        ...(phone ? { phone } : {}),
      });
      setShowCreateForm(false);
      setClientMsg(`Cliente ${payload.displayName} guardado y asignado.`);
    } catch (err) {
      setClientMsg(err instanceof Error ? err.message : 'Error al guardar cliente');
    } finally {
      setSavingClient(false);
    }
  }

  const totalVesMinor = usdToVesMinor(taxBreakdown.grandTotalMinor, rateMicros);
  const enabledMethods = methods.filter((m) => m.enabled && parseMajorToMinor(m.amountInput) > 0);

  return (
    <div role="dialog" aria-modal="true" aria-label="Paso 2: Confirmar Detalles del Recibo" className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-3">
      <div className="w-full max-w-3xl rounded-xl border border-border bg-card p-4 shadow-2xl">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-border pb-2.5">
          <div>
            <h3 className="text-sm font-bold text-foreground">Paso 2 de 2 · Confirmar Detalles del Recibo y Cliente Fiscal</h3>
            <p className="text-[11px] text-muted-foreground">Busca por Cédula/RIF, elige Contribuyente Anónimo en 1 clic o registra al cliente</p>
          </div>
          <div className="flex items-center gap-2">
            <span className="inline-flex items-center gap-1 rounded-md border border-status-success-border bg-status-success-bg px-2.5 py-1 font-mono text-xs font-bold text-status-success-text tabular-nums">
              <CheckCircle2 className="size-3.5" />
              <span>Pago Procesado · {formatMinorUnits(taxBreakdown.grandTotalMinor, 'USD')}</span>
            </span>
            <button type="button" disabled={submitting} onClick={onClose} aria-label="Cerrar confirmación" className="rounded-md p-1 text-muted-foreground hover:bg-muted"><X className="size-4" /></button>
          </div>
        </div>

        {checkoutError ? (
          <div role="alert" className="mb-3 rounded-lg border border-status-error-border bg-status-error-bg px-3 py-2 text-xs font-semibold text-status-error-text">
            {checkoutError}
          </div>
        ) : null}

        <div className="grid grid-cols-1 gap-3 md:grid-cols-[1.1fr_1fr]">
          <div className="space-y-2.5 text-xs">
            <form onSubmit={handleLookupCustomer} className="flex gap-1.5">
              <div className="relative flex-1">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
                <input aria-label="Buscar por Cédula o RIF" value={searchDoc} onChange={(e) => setSearchDoc(e.target.value)} placeholder="Buscar por Cédula o RIF (Ej: V-12345678)" className={`${INPUT_CLS} w-full pl-8 font-mono`} />
              </div>
              <button type="submit" disabled={searching} className="inline-flex h-9 shrink-0 items-center rounded-md bg-primary px-3 font-semibold text-primary-foreground">{searching ? '...' : 'Buscar'}</button>
            </form>

            <div className="flex gap-1.5">
              <button type="button" onClick={() => { onSelectCustomer(ANONYMOUS_POS_CUSTOMER); setShowCreateForm(false); }} className="inline-flex min-h-9 flex-1 items-center justify-center gap-1.5 rounded-lg border border-status-success-border bg-status-success-bg px-3 text-xs font-bold text-status-success-text hover:opacity-90">
                <Zap className="size-3.5" /><span>Contribuyente Anónimo (V-00000000-0)</span>
              </button>
              <button type="button" onClick={() => setShowCreateForm((v) => !v)} className="inline-flex min-h-9 shrink-0 items-center gap-1 rounded-lg border border-border bg-background px-2.5 font-semibold hover:bg-muted">
                <UserPlus className="size-3.5 text-primary" /><span>Nuevo Cliente</span>
              </button>
            </div>

            <div className="flex items-center justify-between rounded-lg border border-primary/30 bg-primary/5 px-3 py-2">
              <div className="flex items-center gap-2">
                <UserCheck className="size-4 text-primary" />
                <div>
                  <span className="block text-[10px] font-bold uppercase text-muted-foreground">Cliente Asignado al Recibo</span>
                  <span className="font-bold text-foreground">{selectedCustomer.taxIdType}-{selectedCustomer.taxIdNumber} · {selectedCustomer.displayName}</span>
                </div>
              </div>
            </div>

            {clientMsg ? <p className="text-[11px] font-medium text-primary">{clientMsg}</p> : null}

            {showCreateForm ? (
              <form onSubmit={handleSaveQuickClient} className="space-y-2 rounded-lg border border-border bg-muted/35 p-3">
                <p className="font-bold text-foreground">Registro Rápido de Cliente en Caja</p>
                <div className="grid grid-cols-[84px_1fr] gap-1.5">
                  <select aria-label="Tipo de documento" value={taxIdType} onChange={(e) => setTaxIdType(e.target.value as 'V' | 'E' | 'J' | 'G' | 'P')} className={INPUT_CLS}>
                    <option value="V">V</option><option value="E">E</option><option value="J">J (RIF)</option><option value="G">G</option>
                  </select>
                  <input aria-label="Número de Cédula o RIF" value={taxIdNumber} onChange={(e) => setTaxIdNumber(e.target.value)} placeholder="N° Cédula o RIF" className={`${INPUT_CLS} font-mono`} required />
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  <input aria-label="Nombres o Razón Social" value={firstName} onChange={(e) => setFirstName(e.target.value)} placeholder="Nombres / Razón Social" className={INPUT_CLS} required />
                  <input aria-label="Apellidos" value={lastName} onChange={(e) => setLastName(e.target.value)} placeholder="Apellidos" className={INPUT_CLS} />
                </div>
                <div className="flex gap-1.5">
                  <input aria-label="Teléfono" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="Teléfono (opcional)" className={`${INPUT_CLS} flex-1 font-mono`} />
                  <button type="submit" disabled={savingClient} className="inline-flex h-9 items-center rounded-md bg-primary px-3 font-bold text-primary-foreground">{savingClient ? '...' : 'Guardar Cliente'}</button>
                </div>
              </form>
            ) : null}
          </div>

          <div className="flex flex-col justify-between gap-2.5 rounded-xl border border-border bg-muted/25 p-3 text-xs">
            <div className="space-y-2">
              <p className="font-bold text-foreground">Vista Previa del Recibo ({cart.length} {cart.length === 1 ? 'línea' : 'líneas'})</p>
              <ul className="max-h-28 space-y-1 overflow-y-auto border-b border-border pb-2 font-mono text-[11px] tabular-nums">
                {cart.map((l) => (
                  <li key={l.productId} className="flex justify-between gap-2">
                    <span className="truncate font-sans">{l.qty}x {l.name}</span>
                    <span className="shrink-0 font-bold">{formatMinorUnits(applyLineDiscountMinor(l.unitPriceMinor * l.qty, l.discountBps ?? 0), 'USD')}</span>
                  </li>
                ))}
              </ul>

              <div className="space-y-0.5 font-mono text-[11px] tabular-nums">
                {taxBreakdown.generalBaseMinor > 0 ? (
                  <>
                    <div className="flex justify-between text-muted-foreground"><span>Subtotal General (16%):</span><span>{formatMinorUnits(usdToVesMinor(taxBreakdown.generalBaseMinor, rateMicros), 'VES')}</span></div>
                    <div className="flex justify-between text-muted-foreground"><span>IVA General (16%):</span><span>{formatMinorUnits(usdToVesMinor(taxBreakdown.generalTaxMinor, rateMicros), 'VES')}</span></div>
                  </>
                ) : null}
                {taxBreakdown.reducedBaseMinor > 0 ? (
                  <>
                    <div className="flex justify-between text-muted-foreground"><span>Subtotal Reducido (8%):</span><span>{formatMinorUnits(usdToVesMinor(taxBreakdown.reducedBaseMinor, rateMicros), 'VES')}</span></div>
                    <div className="flex justify-between text-muted-foreground"><span>IVA Reducido (8%):</span><span>{formatMinorUnits(usdToVesMinor(taxBreakdown.reducedTaxMinor, rateMicros), 'VES')}</span></div>
                  </>
                ) : null}
                {taxBreakdown.exemptBaseMinor > 0 ? (
                  <div className="flex justify-between text-muted-foreground"><span>Subtotal Exento (0%):</span><span>{formatMinorUnits(usdToVesMinor(taxBreakdown.exemptBaseMinor, rateMicros), 'VES')}</span></div>
                ) : null}
                <div className="flex justify-between border-t border-border pt-1 font-bold text-foreground">
                  <span>Total IVA SENIAT:</span>
                  <span>{formatMinorUnits(taxBreakdown.totalTaxMinor, 'USD')} · {formatMinorUnits(usdToVesMinor(taxBreakdown.totalTaxMinor, rateMicros), 'VES')}</span>
                </div>
                <div className="flex justify-between text-sm font-extrabold text-primary">
                  <span>TOTAL RECIBO:</span>
                  <span>{formatMinorUnits(taxBreakdown.grandTotalMinor, 'USD')} · {formatMinorUnits(totalVesMinor, 'VES')}</span>
                </div>
              </div>

              {enabledMethods.length > 0 ? (
                <div className="rounded border border-border bg-background px-2 py-1.5 font-mono text-[10px] text-muted-foreground tabular-nums">
                  Pagos: {enabledMethods.map((m) => `${m.label}: ${m.amountInput}${m.reference ? ` (Ref ${m.reference})` : ''}`).join(' + ')}
                </div>
              ) : null}
            </div>

            <button type="button" disabled={submitting} onClick={onConfirmAndPrint} className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-lg bg-checkout px-4 text-xs font-bold text-checkout-foreground shadow-xs hover:opacity-95 disabled:opacity-45">
              <Printer className="size-4" /><span>{submitting ? 'Emitiendo Recibo...' : 'Confirmar e Imprimir Recibo'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
