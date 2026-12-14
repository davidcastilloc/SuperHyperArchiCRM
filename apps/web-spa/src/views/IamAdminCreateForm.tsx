import type { FormEvent } from 'react';
import { Plus } from 'lucide-react';
import type { OperationalPinLength } from '@shac/kernel';
import type { UiLocale } from '../lib/posLocale';
import { STAFF_ROLE_PRESETS, type IamOrgRow } from './IamAdminPanels';
import { INPUT_CLS } from './phase2-format';

export function IamAdminCreateForm({
  locale,
  tab,
  configuredPinLength,
  orgs,
  fullName, setFullName,
  email, setEmail,
  password, setPassword,
  rolePreset, setRolePreset,
  defaultOrgId, setDefaultOrgId,
  floorPin, setFloorPin,
  orgName, setOrgName,
  orgSlug, setOrgSlug,
  keyName, setKeyName,
  onSubmit,
}: {
  locale: UiLocale;
  tab: 'users' | 'orgs' | 'keys';
  configuredPinLength: OperationalPinLength;
  orgs: readonly IamOrgRow[];
  fullName: string; setFullName: (v: string) => void;
  email: string; setEmail: (v: string) => void;
  password: string; setPassword: (v: string) => void;
  rolePreset: string; setRolePreset: (v: string) => void;
  defaultOrgId: string; setDefaultOrgId: (v: string) => void;
  floorPin: string; setFloorPin: (v: string) => void;
  orgName: string; setOrgName: (v: string) => void;
  orgSlug: string; setOrgSlug: (v: string) => void;
  keyName: string; setKeyName: (v: string) => void;
  onSubmit: (e: FormEvent) => void;
}) {
  const en = locale === 'en';
  return (
    <form onSubmit={onSubmit} className="grid grid-cols-1 gap-3 rounded-xl border border-border bg-card p-4 shadow-xs md:grid-cols-3">
      {tab === 'users' ? (
        <>
          <label className="space-y-1 text-xs"><span className="font-medium text-muted-foreground">{en ? 'Full name' : 'Nombre completo'}</span><input value={fullName} onChange={(e) => setFullName(e.target.value)} placeholder="Ana Morales" className={`${INPUT_CLS} w-full`} /></label>
          <label className="space-y-1 text-xs"><span className="font-medium text-muted-foreground">{en ? 'Email address' : 'Correo electrónico'}</span><input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="correo@empresa.com" className={`${INPUT_CLS} w-full`} /></label>
          <label className="space-y-1 text-xs"><span className="font-medium text-muted-foreground">{en ? 'Password (min 8)' : 'Contraseña (mín. 8)'}</span><input type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="••••••••" className={`${INPUT_CLS} w-full`} /></label>
          <label className="space-y-1 text-xs">
            <span className="font-medium text-muted-foreground">{en ? 'Role / Permissions' : 'Rol / Permisos'}</span>
            <select value={rolePreset} onChange={(e) => setRolePreset(e.target.value)} className={`${INPUT_CLS} w-full`}>
              {Object.entries(STAFF_ROLE_PRESETS).map(([k, v]) => <option key={k} value={k}>{en ? v.labelEn : v.label}</option>)}
            </select>
          </label>
          <label className="space-y-1 text-xs">
            <span className="font-medium text-muted-foreground">{en ? 'Assigned branch' : 'Sucursal asignada'}</span>
            <select value={defaultOrgId || orgs[0]?.id || ''} onChange={(e) => setDefaultOrgId(e.target.value)} className={`${INPUT_CLS} w-full`}>
              {orgs.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
            </select>
          </label>
          <div className="flex items-end gap-2">
            <label className="flex-1 space-y-1 text-xs"><span className="font-medium text-muted-foreground">{en ? `Floor PIN (${configuredPinLength} digits)` : `PIN Piso (${configuredPinLength} dígitos)`}</span><input maxLength={configuredPinLength} value={floorPin} onChange={(e) => setFloorPin(e.target.value.replace(/\D/g, '').slice(0, configuredPinLength))} placeholder={configuredPinLength === 6 ? '482915' : '4829'} className={`${INPUT_CLS} w-full font-mono`} /></label>
            <button type="submit" className="inline-flex h-9 items-center justify-center gap-1.5 rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground"><Plus className="size-3.5" /><span>{en ? 'Save' : 'Guardar'}</span></button>
          </div>
        </>
      ) : tab === 'orgs' ? (
        <>
          <label className="space-y-1 text-xs"><span className="font-medium text-muted-foreground">{en ? 'Branch name' : 'Nombre de sucursal'}</span><input value={orgName} onChange={(e) => setOrgName(e.target.value)} placeholder="Sucursal Norte" className={`${INPUT_CLS} w-full`} /></label>
          <label className="space-y-1 text-xs"><span className="font-medium text-muted-foreground">{en ? 'URL Slug' : 'Slug URL'}</span><input value={orgSlug} onChange={(e) => setOrgSlug(e.target.value)} placeholder="sucursal-norte" className={`${INPUT_CLS} w-full font-mono text-xs`} /></label>
          <div className="flex items-end"><button type="submit" className="inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground"><Plus className="size-3.5" /><span>{en ? 'Create Branch' : 'Crear Sucursal'}</span></button></div>
        </>
      ) : (
        <>
          <label className="space-y-1 text-xs md:col-span-2"><span className="font-medium text-muted-foreground">{en ? 'API Key name' : 'Nombre de API Key'}</span><input value={keyName} onChange={(e) => setKeyName(e.target.value)} placeholder="ERP Sync" className={`${INPUT_CLS} w-full`} /></label>
          <div className="flex items-end"><button type="submit" className="inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground"><Plus className="size-3.5" /><span>{en ? 'Generate API Key' : 'Generar API Key'}</span></button></div>
        </>
      )}
    </form>
  );
}
