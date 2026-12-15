import { useEffect, useState, type FormEvent } from 'react';
import { formatPartyRole } from '../lib/humanLabels';
import { useLocale, useMarketProfile } from '../lib/marketProfile';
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
  existingEmails = [],
  isPending,
  onSubmitPayload,
  onCancelEdit,
}: {
  rpc: Phase2ViewProps['rpc'];
  vocabularyPartySingular: string;
  initialValues: PartyFormInitialValues;
  allowedRoles?: readonly PartyRoleOption[];
  existingEmails?: ReadonlyArray<{ id: string; email: string; displayName: string }>;
  isPending: boolean;
  onSubmitPayload: (payload: PartyFormPayload) => void;
  onCancelEdit?: () => void;
}) {
  const profile = useMarketProfile();
  const [locale] = useLocale();
  const en = locale === 'en';
  const isHospitality = profile.editionPreset === 'hospitality-pms';
  const isCondo = profile.editionPreset === 'property-condo';
  const isClinic = profile.editionPreset === 'clinic-practice';
  const isIndustrial = profile.editionPreset === 'industrial-gate';
  const setCustomVal = (k: string, val: string) => setCustomFields((prev) => ({ ...prev, [k]: val }));
  const roleChoices = allowedRoles.length > 0 ? allowedRoles : PARTY_ROLE_OPTIONS;
  const [displayName, setDisplayName] = useState(initialValues.displayName);
  const [role, setRole] = useState<PartyRoleOption>(
    roleChoices.includes(initialValues.role) ? initialValues.role : roleChoices[0]!,
  );
  const [taxIdNumber, setTaxIdNumber] = useState(initialValues.taxIdNumber);
  const [primaryEmail, setPrimaryEmail] = useState(initialValues.primaryEmail);
  const [creditLimitMajor, setCreditLimitMajor] = useState(initialValues.creditLimitMajor);
  const [customFields, setCustomFields] = useState(initialValues.customFields);
  const normalizedEmail = primaryEmail.trim().toLowerCase();
  const duplicateEmailMatch = normalizedEmail
    ? existingEmails.find((item) => item.email.trim().toLowerCase() === normalizedEmail && item.id !== initialValues.id) ?? null
    : null;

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
    if (!displayName.trim() || isPending || duplicateEmailMatch) return;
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
        <button type="submit" disabled={isPending || !displayName.trim() || Boolean(duplicateEmailMatch)} className="h-9 shrink-0 rounded-md bg-primary px-3.5 text-xs font-medium text-primary-foreground shadow-xs disabled:opacity-50">
          {initialValues.id ? (en ? 'Update' : 'Actualizar') : (en ? 'Save' : 'Guardar')}
        </button>
        {initialValues.id && onCancelEdit ? (
          <button type="button" onClick={onCancelEdit} className="h-9 shrink-0 rounded-md border border-border px-2.5 text-xs font-medium hover:bg-muted">
            {en ? 'Cancel' : 'Cancelar'}
          </button>
        ) : null}
      </div>
      {duplicateEmailMatch ? (
        <p role="alert" className="rounded-md border border-status-warning-border bg-status-warning-bg px-3 py-1.5 text-xs font-medium text-status-warning-text md:col-span-6">
          {en ? `A contact already exists with this email (${duplicateEmailMatch.displayName}).` : `Ya existe un contacto registrado con este correo (${duplicateEmailMatch.displayName}).`}
        </p>
      ) : null}
      {isHospitality ? (
        <div className="grid grid-cols-1 gap-2.5 rounded-lg border border-border/70 bg-muted/20 p-3 md:col-span-6 sm:grid-cols-5">
          <label className="space-y-1 text-xs">
            <span className="font-medium text-muted-foreground">Pasaporte / ID</span>
            <input value={String(customFields.passportId ?? '')} onChange={(e) => setCustomVal('passportId', e.target.value)} placeholder="P-994821" className={`${INPUT_CLS} w-full`} />
          </label>
          <label className="space-y-1 text-xs">
            <span className="font-medium text-muted-foreground">Nacionalidad</span>
            <input value={String(customFields.nationality ?? '')} onChange={(e) => setCustomVal('nationality', e.target.value)} placeholder="Venezuela / US" className={`${INPUT_CLS} w-full`} />
          </label>
          <label className="space-y-1 text-xs">
            <span className="font-medium text-muted-foreground">Fecha Nacimiento</span>
            <input type="date" value={String(customFields.birthDate ?? '')} onChange={(e) => setCustomVal('birthDate', e.target.value)} className={`${INPUT_CLS} w-full`} />
          </label>
          <label className="space-y-1 text-xs">
            <span className="font-medium text-muted-foreground">Teléfono</span>
            <input value={String(customFields.phone ?? '')} onChange={(e) => setCustomVal('phone', e.target.value)} placeholder="+1 555-0140" className={`${INPUT_CLS} w-full`} />
          </label>
          <label className="space-y-1 text-xs">
            <span className="font-medium text-muted-foreground">Preferencias</span>
            <input value={String(customFields.preferences ?? '')} onChange={(e) => setCustomVal('preferences', e.target.value)} placeholder="Piso alto / Cama King" className={`${INPUT_CLS} w-full`} />
          </label>
        </div>
      ) : null}
      {isCondo ? (
        <div className="grid grid-cols-1 gap-2.5 rounded-lg border border-border/70 bg-muted/20 p-3 md:col-span-6 sm:grid-cols-3">
          <label className="space-y-1 text-xs">
            <span className="font-medium text-muted-foreground">Unidad Vinculada</span>
            <input value={String(customFields.unitNumber ?? '')} onChange={(e) => setCustomVal('unitNumber', e.target.value)} placeholder="Ej. TORRE-A-4B" className={`${INPUT_CLS} w-full font-mono`} />
          </label>
          <label className="space-y-1 text-xs">
            <span className="font-medium text-muted-foreground">Vínculo con Unidad</span>
            <select value={String(customFields.occupancyRole ?? 'Propietario')} onChange={(e) => setCustomVal('occupancyRole', e.target.value)} className={`${INPUT_CLS} w-full`}>
              <option value="Propietario">Propietario</option>
              <option value="Inquilino">Inquilino</option>
              <option value="Residente Autorizado">Residente Autorizado</option>
            </select>
          </label>
          <label className="space-y-1 text-xs">
            <span className="font-medium text-muted-foreground">Teléfono / Placa</span>
            <input value={String(customFields.phone ?? '')} onChange={(e) => setCustomVal('phone', e.target.value)} placeholder="+58 412 / ABC-123" className={`${INPUT_CLS} w-full`} />
          </label>
        </div>
      ) : null}
      {isClinic ? (
        <div className="grid grid-cols-1 gap-2.5 rounded-lg border border-border/70 bg-muted/20 p-3 md:col-span-6 sm:grid-cols-6">
          <label className="space-y-1 text-xs">
            <span className="font-medium text-muted-foreground">Fecha Nacimiento</span>
            <input type="date" value={String(customFields.birthDate ?? '')} onChange={(e) => setCustomVal('birthDate', e.target.value)} className={`${INPUT_CLS} w-full`} />
          </label>
          <label className="space-y-1 text-xs">
            <span className="font-medium text-muted-foreground">Sexo</span>
            <select value={String(customFields.sex ?? '')} onChange={(e) => setCustomVal('sex', e.target.value)} className={`${INPUT_CLS} w-full`}>
              <option value="">Seleccionar</option><option value="F">Femenino</option><option value="M">Masculino</option><option value="O">Otro</option>
            </select>
          </label>
          <label className="space-y-1 text-xs">
            <span className="font-medium text-muted-foreground">Teléfono</span>
            <input value={String(customFields.phone ?? '')} onChange={(e) => setCustomVal('phone', e.target.value)} placeholder="+1 555-0140" className={`${INPUT_CLS} w-full`} />
          </label>
          <label className="space-y-1 text-xs">
            <span className="font-medium text-muted-foreground">Alergias</span>
            <input value={String(customFields.allergies ?? '')} onChange={(e) => setCustomVal('allergies', e.target.value)} placeholder="Penicilina / Ninguna" className={`${INPUT_CLS} w-full`} />
          </label>
          <label className="space-y-1 text-xs">
            <span className="font-medium text-muted-foreground">Aseguradora</span>
            <input value={String(customFields.insurer ?? '')} onChange={(e) => setCustomVal('insurer', e.target.value)} placeholder="Seguro / Póliza" className={`${INPUT_CLS} w-full`} />
          </label>
          <label className="space-y-1 text-xs">
            <span className="font-medium text-muted-foreground">Contacto Emergencia</span>
            <input value={String(customFields.emergencyContact ?? '')} onChange={(e) => setCustomVal('emergencyContact', e.target.value)} placeholder="Nombre y teléfono" className={`${INPUT_CLS} w-full`} />
          </label>
        </div>
      ) : null}
      {isIndustrial ? (
        <div className="grid grid-cols-1 gap-2.5 rounded-lg border border-border/70 bg-muted/20 p-3 md:col-span-6 sm:grid-cols-4">
          <label className="space-y-1 text-xs">
            <span className="font-medium text-muted-foreground">Licencia de Conducir</span>
            <input value={String(customFields.driverLicense ?? '')} onChange={(e) => setCustomVal('driverLicense', e.target.value)} placeholder="LIC-99482" className={`${INPUT_CLS} w-full font-mono`} />
          </label>
          <label className="space-y-1 text-xs">
            <span className="font-medium text-muted-foreground">Placas Autorizadas</span>
            <input value={String(customFields.authorizedPlates ?? '')} onChange={(e) => setCustomVal('authorizedPlates', e.target.value)} placeholder="ABC123, XYZ789" className={`${INPUT_CLS} w-full font-mono uppercase`} />
          </label>
          <label className="space-y-1 text-xs">
            <span className="font-medium text-muted-foreground">Empresa Transportista</span>
            <input value={String(customFields.carrierCompany ?? '')} onChange={(e) => setCustomVal('carrierCompany', e.target.value)} placeholder="Logística / Contratista" className={`${INPUT_CLS} w-full`} />
          </label>
          <label className="space-y-1 text-xs">
            <span className="font-medium text-muted-foreground">Vigencia de Acceso</span>
            <input type="date" value={String(customFields.accessExpiry ?? '')} onChange={(e) => setCustomVal('accessExpiry', e.target.value)} className={`${INPUT_CLS} w-full font-mono`} />
          </label>
        </div>
      ) : null}
      <div className="md:col-span-6">
        <CustomFieldsSection rpc={rpc} targetEntity="crm_parties" values={customFields} onChange={setCustomFields} />
      </div>
    </form>
  );
}
