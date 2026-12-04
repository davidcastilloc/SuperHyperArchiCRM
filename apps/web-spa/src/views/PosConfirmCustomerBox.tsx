import { Search, ShieldCheck, UserCheck, UserPlus, Zap } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import type { CommerceLocalizationConfig } from '@shac/kernel';
import { buildDefaultPosCustomer, type PosSelectedCustomer } from '../lib/posCheckoutHelpers';
import type { PosStrings, UiLocale } from '../lib/posLocale';
import { INPUT_CLS, readApiError, type Phase2ViewProps } from './phase2-format';

export type { PosSelectedCustomer };

export const ANONYMOUS_POS_CUSTOMER: PosSelectedCustomer = {
  taxIdType: 'V',
  taxIdNumber: '00000000-0',
  displayName: 'CONTRIBUYENTE ANÓNIMO',
};

export function parseCustomerSearchQuery(rawInput: string, prefixes: readonly string[]): { parsedType: string; parsedNum: string } {
  const raw = rawInput.trim();
  const defaultPrefix = prefixes[0] ?? 'V';
  const knownTokens = Array.from(new Set([...prefixes, 'V', 'E', 'J', 'G', 'EIN', 'VAT', 'NIT', 'CC', 'RFC', 'PASSPORT', 'OTHER']))
    .map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const knownPrefixPattern = new RegExp(`^(${knownTokens.join('|')})[-.\\s]+(.+)$`, 'i');
  const compactPrefixMatch = /^([VEJGP])(\d.+)$/i.exec(raw);
  const match = knownPrefixPattern.exec(raw) ?? compactPrefixMatch;
  return {
    parsedType: match?.[1]?.toUpperCase() ?? defaultPrefix,
    parsedNum: (match?.[2] ?? raw).trim(),
  };
}

type CustomerApiTaxIdType = 'RIF' | 'CEDULA' | 'NIT' | 'RFC' | 'EIN' | 'SSN' | 'PASSPORT';

function resolveApiTaxIdType(prefix: string): { apiTaxIdType: CustomerApiTaxIdType; isOrg: boolean; nationality: 'V' | 'E' | 'OTHER' } {
  const upper = prefix.trim().toUpperCase();
  const isOrg = upper === 'J' || upper === 'G' || upper === 'EIN' || upper === 'VAT' || upper === 'NIT' || upper === 'RFC' || upper === 'RIF';
  const apiTaxIdType: CustomerApiTaxIdType =
    upper === 'J' || upper === 'G' || upper === 'RIF' || upper === 'VAT'
      ? 'RIF'
      : upper === 'P' || upper === 'PASSPORT'
        ? 'PASSPORT'
        : upper === 'EIN'
          ? 'EIN'
          : upper === 'SSN'
            ? 'SSN'
            : upper === 'NIT'
              ? 'NIT'
              : upper === 'RFC'
                ? 'RFC'
                : 'CEDULA';
  const nationality: 'V' | 'E' | 'OTHER' = upper === 'E' ? 'E' : upper === 'V' || upper === 'J' || upper === 'G' ? 'V' : 'OTHER';
  return { apiTaxIdType, isOrg, nationality };
}

export function buildQuickCustomerPayload(input: {
  taxIdType: string;
  taxIdNumber: string;
  firstName: string;
  lastName: string;
  phone?: string;
}) {
  const upperType = input.taxIdType.trim().toUpperCase() || 'V';
  const cleanNum = input.taxIdNumber.trim().replace(new RegExp(`^(${upperType}|[VEJGP])-?`, 'i'), '');
  const formattedTaxId = `${upperType}-${cleanNum}`;
  const fullName = `${input.firstName.trim()} ${input.lastName.trim()}`.trim() || `Cliente ${formattedTaxId}`;
  const { apiTaxIdType, isOrg, nationality } = resolveApiTaxIdType(upperType);
  return {
    clientMutationId: crypto.randomUUID(),
    partyKind: (isOrg ? 'company' : 'person') as 'company' | 'person',
    rolesMask: ['customer' as const],
    displayName: fullName,
    legalName: isOrg ? fullName : null,
    firstName: isOrg ? null : input.firstName.trim() || fullName,
    lastName: isOrg ? null : input.lastName.trim() || null,
    nationality,
    taxIdType: apiTaxIdType,
    taxIdNumber: formattedTaxId,
    primaryPhone: input.phone?.trim() || null,
  };
}

export function cleanNumFromFormatted(val: string | null | undefined): string {
  return (val ?? '').replace(/^(VAT|PASSPORT|EIN|SSN|NIT|RFC|RIF|[VEJGP])-?/i, '');
}

export interface PosConfirmCustomerBoxProps {
  rpc: Phase2ViewProps['rpc'];
  locale: UiLocale;
  strings: PosStrings['confirm'];
  localization: CommerceLocalizationConfig;
  selectedCustomer: PosSelectedCustomer;
  onSelectCustomer: (customer: PosSelectedCustomer) => void;
  isTaxExempt: boolean;
  taxExemptCertRef: string;
  onToggleTaxExempt?: (next: boolean) => void;
  onChangeTaxExemptCert?: (val: string) => void;
}

/** Step 2 Customer Lookup, Walk-in/Anonymous, Tax-Exempt Certificate Card & Quick-Create (Stitch 3F). */
export function PosConfirmCustomerBox({
  rpc, locale, strings, localization, selectedCustomer, onSelectCustomer,
  isTaxExempt, taxExemptCertRef, onToggleTaxExempt, onChangeTaxExemptCert,
}: PosConfirmCustomerBoxProps) {
  const prefixes = localization.taxIdPrefixes.length === 1
    ? [...localization.taxIdPrefixes, 'PASSPORT', 'OTHER']
    : localization.taxIdPrefixes;
  const defaultPrefix = prefixes[0] ?? 'V';

  const [searchDoc, setSearchDoc] = useState('');
  const [searching, setSearching] = useState(false);
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [taxIdType, setTaxIdType] = useState<string>(defaultPrefix);
  const [taxIdNumber, setTaxIdNumber] = useState('');
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [phone, setPhone] = useState('');
  const [savingClient, setSavingClient] = useState(false);
  const [clientMsg, setClientMsg] = useState<string | null>(null);

  const isSeniat = localization.fiscalAdapter === 've_seniat_hka';
  const searchPlaceholder = isSeniat
    ? 'Buscar por Cédula o RIF (Ej: V-12345678)'
    : locale === 'en' && localization.fiscalAdapter === 'us_sales_tax'
      ? 'Search by Phone, Email or EIN...'
      : `${strings.searchBtn}: ${localization.taxIdLabel}...`;

  async function handleLookupCustomer(e: FormEvent) {
    e.preventDefault();
    const raw = searchDoc.trim();
    if (!raw) return;
    setSearching(true);
    setClientMsg(null);
    try {
      const { parsedType, parsedNum } = parseCustomerSearchQuery(raw, prefixes);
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
        setClientMsg(`${locale === 'en' ? 'Customer found' : 'Cliente encontrado'}: ${match.displayName}`);
      } else {
        setTaxIdType(prefixes.includes(parsedType) ? parsedType : defaultPrefix);
        setTaxIdNumber(parsedNum);
        setShowCreateForm(true);
        setClientMsg(locale === 'en' ? 'Not registered yet. Complete quick registration below.' : 'Documento no registrado. Completa el alta rápida abajo.');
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
      setClientMsg(`${payload.displayName} ${locale === 'en' ? 'saved & assigned.' : 'guardado y asignado.'}`);
    } catch (err) {
      setClientMsg(err instanceof Error ? err.message : locale === 'en' ? 'Error saving customer' : 'Error al guardar cliente');
    } finally {
      setSavingClient(false);
    }
  }

  return (
    <div className="space-y-2.5 text-xs">
      <form onSubmit={handleLookupCustomer} className="flex gap-1.5">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <input aria-label={searchPlaceholder} value={searchDoc} onChange={(e) => setSearchDoc(e.target.value)} placeholder={searchPlaceholder} className={`${INPUT_CLS} w-full pl-8 font-mono`} />
        </div>
        <button type="submit" disabled={searching} className="inline-flex h-9 shrink-0 items-center rounded-md bg-primary px-3 font-semibold text-primary-foreground">{searching ? '...' : strings.searchBtn}</button>
      </form>

      <div className="flex gap-1.5">
        <button
          type="button"
          onClick={() => {
            onSelectCustomer(isSeniat ? ANONYMOUS_POS_CUSTOMER : buildDefaultPosCustomer(localization));
            setShowCreateForm(false);
          }}
          className="inline-flex min-h-9 flex-1 items-center justify-center gap-1.5 rounded-lg border border-status-success-border bg-status-success-bg px-3 text-xs font-bold text-status-success-text hover:opacity-90"
        >
          <Zap className="size-3.5" />
          <span>{localization.anonymousCustomerLabel} ({localization.anonymousTaxId})</span>
        </button>
        <button type="button" onClick={() => setShowCreateForm((v) => !v)} className="inline-flex min-h-9 shrink-0 items-center gap-1 rounded-lg border border-border bg-background px-2.5 font-semibold hover:bg-muted">
          <UserPlus className="size-3.5 text-primary" /><span>{strings.createCustomerBtn}</span>
        </button>
      </div>

      {localization.allowTaxExemptToggle ? (
        <div className="space-y-2 rounded-lg border border-status-warning-border bg-status-warning-bg p-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 font-semibold text-status-warning-text">
              <ShieldCheck className="size-4 shrink-0" />
              <span>{locale === 'en' ? 'Tax-Exempt Resale / Organization Certificate' : 'Certificado de Exoneración / Organización'}</span>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={isTaxExempt}
              aria-label={locale === 'en' ? 'Toggle Tax-Exempt' : 'Alternar Exoneración'}
              onClick={() => onToggleTaxExempt?.(!isTaxExempt)}
              className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition-colors ${isTaxExempt ? 'border-primary bg-primary' : 'border-border bg-muted'}`}
            >
              <span className={`inline-block size-3.5 rounded-full bg-background shadow-xs transition-transform ${isTaxExempt ? 'translate-x-4' : 'translate-x-0.5'}`} />
            </button>
          </div>
          <div className="flex items-center gap-2">
            <label className="shrink-0 text-[11px] font-medium text-status-warning-text">{locale === 'en' ? 'Certificate ID:' : 'N° Certificado:'}</label>
            <input type="text" aria-label={locale === 'en' ? 'Tax-Exempt Certificate ID' : 'Certificado de Exoneración'} value={taxExemptCertRef} onChange={(e) => onChangeTaxExemptCert?.(e.target.value)} placeholder="FL-88-9021" className={`${INPUT_CLS} h-7 flex-1 border-status-warning-border font-mono text-xs`} />
          </div>
        </div>
      ) : null}

      <div className="flex items-center justify-between rounded-lg border border-primary/30 bg-primary/5 px-3 py-2">
        <div className="flex items-center gap-2">
          <UserCheck className="size-4 text-primary" />
          <div>
            <span className="block text-[10px] font-bold uppercase text-muted-foreground">{locale === 'en' ? 'Customer on Receipt' : 'Cliente Asignado al Recibo'}</span>
            <span className="font-bold text-foreground">{selectedCustomer.taxIdType}-{selectedCustomer.taxIdNumber} · {selectedCustomer.displayName}</span>
          </div>
        </div>
      </div>

      {clientMsg ? <p className="text-[11px] font-medium text-primary">{clientMsg}</p> : null}

      {showCreateForm ? (
        <form onSubmit={handleSaveQuickClient} className="space-y-2 rounded-lg border border-border bg-muted/35 p-3">
          <p className="font-bold text-foreground">{locale === 'en' ? 'Quick Customer Registration' : 'Registro Rápido de Cliente en Caja'}</p>
          <div className="grid grid-cols-[96px_1fr] gap-1.5">
            <select aria-label={strings.taxIdLabel} value={taxIdType} onChange={(e) => setTaxIdType(e.target.value)} className={INPUT_CLS}>
              {prefixes.map((p) => <option key={p} value={p}>{p}</option>)}
            </select>
            <input aria-label={strings.taxIdLabel} value={taxIdNumber} onChange={(e) => setTaxIdNumber(e.target.value)} placeholder={localization.taxIdLabel} className={`${INPUT_CLS} font-mono`} required />
          </div>
          <div className="grid grid-cols-2 gap-1.5">
            <input aria-label={strings.firstNameLabel} value={firstName} onChange={(e) => setFirstName(e.target.value)} placeholder={strings.firstNameLabel} className={INPUT_CLS} required />
            <input aria-label={strings.lastNameLabel} value={lastName} onChange={(e) => setLastName(e.target.value)} placeholder={strings.lastNameLabel} className={INPUT_CLS} />
          </div>
          <div className="flex gap-1.5">
            <input aria-label={strings.phoneLabel} value={phone} onChange={(e) => setPhone(e.target.value)} placeholder={`${strings.phoneLabel} (opt)`} className={`${INPUT_CLS} flex-1 font-mono`} />
            <button type="submit" disabled={savingClient} className="inline-flex h-9 items-center rounded-md bg-primary px-3 font-bold text-primary-foreground">{savingClient ? '...' : strings.createCustomerBtn}</button>
          </div>
        </form>
      ) : null}
    </div>
  );
}
