import { useEffect, useState, type FormEvent } from 'react';
import { formatPartyRole } from '../lib/humanLabels';
import { useLocale } from '../lib/marketProfile';
import { CustomFieldsSection } from './CustomFieldsSection';
import { INPUT_CLS, type Phase2ViewProps } from './phase2-format';

export const PARTY_ROLE_OPTIONS = [
  'customer',
  'vendor',
  'patient',
  'guest',
  'tenant_resident',
  'legal_client',
  'carrier',
] as const;
export type PartyRoleOption = (typeof PARTY_ROLE_OPTIONS)[number];

export interface PartyFormPayload {
  readonly id?: string;
  readonly displayName: string;
  readonly role: PartyRoleOption;
  readonly taxIdNumber?: string;
  readonly primaryEmail?: string | null;
  readonly creditLimitMajor: string;
  readonly customFields: Record<string, string | number | boolean>;
}

export interface PartyFormInitialValues {
  readonly id?: string;
  readonly displayName: string;
  readonly role: PartyRoleOption;
  readonly taxIdNumber: string;
  readonly primaryEmail: string;
  readonly creditLimitMajor: string;
  readonly customFields: Record<string, string | number | boolean>;
}

/** Create/edit form for directory parties scoped to allowed roles for the active vertical. */
export function PartyUpsertForm({
  rpc,
  vocabularyPartySingular,
  initialValues,
  allowedRoles = PARTY_ROLE_OPTIONS,
  isPending,
  onSubmitPayload,
  onCancelEdit,
}: {
  rpc: Phase2ViewProps['rpc'];
  vocabularyPartySingular: string;
  initialValues: PartyFormInitialValues;
  allowedRoles?: readonly PartyRoleOption[];
  isPending: boolean;
  onSubmitPayload: (payload: PartyFormPayload) => void;
  onCancelEdit?: () => void;
}) {
  const [locale] = useLocale();
  const en = locale === 'en';
  const roleChoices = allowedRoles.length > 0 ? allowedRoles : PARTY_ROLE_OPTIONS;
  const [displayName, setDisplayName] = useState(initialValues.displayName);
  const [role, setRole] = useState<PartyRoleOption>(
    roleChoices.includes(initialValues.role) ? initialValues.role : roleChoices[0]!,
  );
  const [taxIdNumber, setTaxIdNumber] = useState(initialValues.taxIdNumber);
  const [primaryEmail, setPrimaryEmail] = useState(initialValues.primaryEmail);
  const [creditLimitMajor, setCreditLimitMajor] = useState(initialValues.creditLimitMajor);
  const [customFields, setCustomFields] = useState(initialValues.customFields);

  useEffect(() => {
    setDisplayName(initialValues.displayName);
    setRole(roleChoices.includes(initialValues.role) ? initialValues.role : roleChoices[0]!);
    setTaxIdNumber(initialValues.taxIdNumber);
    setPrimaryEmail(initialValues.primaryEmail);
    setCreditLimitMajor(initialValues.creditLimitMajor);
    setCustomFields(initialValues.customFields);
  }, [initialValues, roleChoices]);

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!displayName.trim() || isPending) return;
    const trimmedEmail = primaryEmail.trim();
    onSubmitPayload({
      ...(initialValues.id ? { id: initialValues.id } : {}),
      displayName: displayName.trim(),
      role,
      taxIdNumber: taxIdNumber.trim() || undefined,
      primaryEmail: trimmedEmail ? trimmedEmail : initialValues.id ? null : undefined,
      creditLimitMajor,
      customFields,
    });
  }

  return (
    <form onSubmit={handleSubmit} className="grid grid-cols-1 gap-3 rounded-xl border border-border bg-card p-4 shadow-xs md:grid-cols-6">
      <label className="space-y-1 text-xs md:col-span-2">
        <span className="font-medium text-muted-foreground">{en ? 'Name / Company' : 'Nombre / Razón Social'}</span>
        <input type="text" value={displayName} onChange={(e) => setDisplayName(e.target.value)} placeholder={en ? `e.g. Acme ${vocabularyPartySingular}` : `Ej. Comercial ${vocabularyPartySingular}`} className={`${INPUT_CLS} w-full`} />
      </label>
      <label className="space-y-1 text-xs">
        <span className="font-medium text-muted-foreground">{en ? 'Primary role' : 'Rol principal'}</span>
        <select value={role} onChange={(e) => setRole(e.target.value as PartyRoleOption)} className={`${INPUT_CLS} w-full`}>
          {roleChoices.map((opt) => <option key={opt} value={opt}>{formatPartyRole(opt, locale)}</option>)}
        </select>
      </label>
      <label className="space-y-1 text-xs">
        <span className="font-medium text-muted-foreground">{en ? 'Tax ID / Document' : 'Documento / ID Fiscal'}</span>
        <input type="text" value={taxIdNumber} onChange={(e) => setTaxIdNumber(e.target.value)} placeholder="V-12345678 / ID" className={`${INPUT_CLS} w-full`} />
      </label>
      <label className="space-y-1 text-xs">
        <span className="font-medium text-muted-foreground">{en ? 'Email' : 'Correo electrónico'}</span>
        <input type="email" value={primaryEmail} onChange={(e) => setPrimaryEmail(e.target.value)} placeholder="correo@empresa.com" className={`${INPUT_CLS} w-full`} />
      </label>
      <div className="flex items-end gap-2">
        <label className="min-w-0 flex-1 space-y-1 text-xs">
          <span className="font-medium text-muted-foreground">{en ? 'Credit ($)' : 'Crédito ($)'}</span>
          <input type="text" value={creditLimitMajor} onChange={(e) => setCreditLimitMajor(e.target.value)} className={`${INPUT_CLS} w-full font-mono tabular-nums`} />
        </label>
        <button type="submit" disabled={isPending || !displayName.trim()} className="h-9 shrink-0 rounded-md bg-primary px-3.5 text-xs font-medium text-primary-foreground shadow-xs disabled:opacity-50">
          {initialValues.id ? (en ? 'Update' : 'Actualizar') : (en ? 'Save' : 'Guardar')}
        </button>
        {initialValues.id && onCancelEdit ? (
          <button type="button" onClick={onCancelEdit} className="h-9 shrink-0 rounded-md border border-border px-2.5 text-xs font-medium hover:bg-muted">
            {en ? 'Cancel' : 'Cancelar'}
          </button>
        ) : null}
      </div>
      <div className="md:col-span-6">
        <CustomFieldsSection rpc={rpc} targetEntity="crm_parties" values={customFields} onChange={setCustomFields} />
      </div>
    </form>
  );
}
