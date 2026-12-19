import { KeyRound, Pencil, ShieldCheck, Trash2, UserCheck, UserX } from 'lucide-react';
import { DataTable, StatusBadge, type DataTableColumn } from '@shac/ui';
import type { OperationalPinLength } from '@shac/kernel';
import { formatApiKeyPermission, parseApiKeyPermissions } from '../lib/humanLabels';
import type { UiLocale } from '../lib/posLocale';
import { INPUT_CLS } from './phase2-format';

export const STAFF_ROLE_PRESETS: Record<string, { label: string; labelEn: string; perms: string[] }> = {
  cashier: { label: 'Cajero POS', labelEn: 'POS Cashier', perms: ['pos.sales.read', 'pos.sales.write', 'pos.kiosk.read', 'catalog.products.read', 'customers.read'] },
  warehouse: { label: 'Almacenista WMS', labelEn: 'WMS Warehouse', perms: ['wms.pickings.read', 'wms.pickings.write', 'catalog.products.read', 'catalog.products.write', 'customers.read'] },
  clinician: { label: 'Médico / Clínico', labelEn: 'Clinician', perms: ['cases.read', 'cases.write', 'customers.read', 'customers.write', 'spaces.read'] },
  legal: { label: 'Abogado / Legal', labelEn: 'Legal Counsel', perms: ['cases.read', 'cases.write', 'customers.read', 'customers.write', 'finance.read'] },
  frontdesk: { label: 'Recepción / PMS', labelEn: 'Front Desk / PMS', perms: ['spaces.read', 'spaces.write', 'leases.read', 'leases.write', 'customers.read', 'customers.write'] },
  guard: { label: 'Guardia Garita IoT', labelEn: 'Gate Security', perms: ['physical.read', 'physical.write', 'spaces.read', 'customers.read'] },
  finance: { label: 'Finanzas GAAP', labelEn: 'GAAP Finance', perms: ['finance.read', 'finance.write', 'customers.read'] },
  admin: { label: 'Administrador Total', labelEn: 'Full Administrator', perms: ['*'] },
};

export interface IamUserRow {
  id: string;
  defaultOrgId: string;
  realm: string;
  email: string;
  fullName: string;
  perms?: string[];
  isActive: boolean;
  lastLoginAt: number | null;
  createdAt: number;
}

export interface IamOrgRow {
  id: string;
  name: string;
  treePath: string;
  orgKind: string;
  parentId?: string | null;
}

export interface IamKeyRow {
  id: string;
  orgId: string;
  name: string;
  keyPrefix: string;
  permissionsJson: string;
  createdBy: string;
  lastUsedAt: number | null;
  createdAt: number;
}

export function inferRolePresetKey(realm: string, perms: readonly string[] = []): string {
  if (realm === 'admin' || perms.includes('*')) return 'admin';
  for (const [k, def] of Object.entries(STAFF_ROLE_PRESETS)) {
    if (k === 'admin') continue;
    if (def.perms.length === perms.length && def.perms.every((p) => perms.includes(p))) return k;
  }
  return 'cashier';
}

export function IamUsersTable({
  locale, users, loading, pinLength, activeAdminCount,
  editingUserId, editRolePreset, onStartEdit, onEditRoleChange, onSaveRole, onCancelEdit,
  pinResetUserId, resetPinVal, onStartPinReset, onResetPinChange, onSavePin, onCancelPin,
  onToggleActive, busy,
}: {
  locale: UiLocale; users: IamUserRow[]; loading: boolean; pinLength: OperationalPinLength; activeAdminCount: number;
  editingUserId: string | null; editRolePreset: string;
  onStartEdit: (u: IamUserRow) => void; onEditRoleChange: (v: string) => void;
  onSaveRole: (u: IamUserRow) => void; onCancelEdit: () => void;
  pinResetUserId: string | null; resetPinVal: string;
  onStartPinReset: (u: IamUserRow) => void; onResetPinChange: (v: string) => void;
  onSavePin: (u: IamUserRow) => void; onCancelPin: () => void;
  onToggleActive: (u: IamUserRow) => void; busy: boolean;
}) {
  const en = locale === 'en';
  const isUserAdmin = (u: IamUserRow) => u.realm === 'admin' || Boolean(u.perms?.includes('*'));
  const cols: DataTableColumn<IamUserRow>[] = [
    {
      id: 'name', header: en ? 'User' : 'Usuario', sortValue: (u) => u.fullName,
      cell: (u) => <div><p className="font-medium">{u.fullName}</p><p className="font-mono text-xs text-muted-foreground">{u.email}</p></div>,
    },
    {
      id: 'realm', header: en ? 'Role / Perms' : 'Rol / Permisos',
      cell: (u) => {
        const presetKey = inferRolePresetKey(u.realm, u.perms);
        const presetLabel = STAFF_ROLE_PRESETS[presetKey]?.[en ? 'labelEn' : 'label'] ?? u.realm;
        return editingUserId === u.id ? (
          <div className="flex flex-wrap items-center gap-1.5">
            <select aria-label={en ? 'Edit role' : 'Editar rol'} value={editRolePreset} onChange={(e) => onEditRoleChange(e.target.value)} className={`${INPUT_CLS} h-8 text-xs`}>
              {Object.entries(STAFF_ROLE_PRESETS).map(([k, v]) => <option key={k} value={k}>{en ? v.labelEn : v.label}</option>)}
            </select>
            <button type="button" disabled={busy} onClick={() => onSaveRole(u)} className="h-8 rounded bg-primary px-2.5 text-xs font-medium text-primary-foreground">{en ? 'Save' : 'Guardar'}</button>
            <button type="button" onClick={onCancelEdit} className="h-8 rounded border border-border px-2 text-xs">{en ? 'Cancel' : 'Cancelar'}</button>
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-1">
            <StatusBadge label={presetLabel} tone="info" />
            {(u.perms ?? []).slice(0, 2).map((p) => <StatusBadge key={p} label={formatApiKeyPermission(p, locale)} tone="neutral" />)}
          </div>
        );
      },
    },
    {
      id: 'status', header: en ? 'Status' : 'Estado',
      cell: (u) => <StatusBadge label={u.isActive ? (en ? 'Active' : 'Activo') : (en ? 'Inactive' : 'Inactivo')} tone={u.isActive ? 'success' : 'neutral'} appearance="dot" />,
    },
    {
      id: 'actions', header: en ? 'Actions' : 'Acciones', align: 'right',
      cell: (u) => {
        const soleActiveAdmin = u.isActive && isUserAdmin(u) && activeAdminCount <= 1;
        return pinResetUserId === u.id ? (
          <div className="inline-flex items-center justify-end gap-1.5">
            <input
              aria-label={en ? 'New PIN' : 'Nuevo PIN'}
              maxLength={pinLength}
              value={resetPinVal}
              onChange={(e) => onResetPinChange(e.target.value.replace(/\D/g, '').slice(0, pinLength))}
              placeholder={pinLength === 6 ? '123456' : '1234'}
              className={`${INPUT_CLS} h-8 w-24 font-mono text-xs`}
            />
            <button type="button" disabled={busy || !/^\d{4}(\d{2})?$/.test(resetPinVal)} onClick={() => onSavePin(u)} className="h-8 rounded bg-primary px-2 text-xs font-medium text-primary-foreground disabled:opacity-45">{en ? 'Set PIN' : 'Fijar PIN'}</button>
            <button type="button" onClick={onCancelPin} className="h-8 rounded border border-border px-2 text-xs">{en ? 'Cancel' : 'Cancelar'}</button>
          </div>
        ) : (
          <div className="inline-flex flex-wrap items-center justify-end gap-1">
            <button type="button" onClick={() => onStartEdit(u)} className="inline-flex h-7 items-center gap-1 rounded border border-border px-2 text-xs hover:bg-muted">
              <Pencil className="size-3" /><span>{en ? 'Edit' : 'Editar rol'}</span>
            </button>
            <button
              type="button"
              disabled={busy || soleActiveAdmin}
              title={soleActiveAdmin ? (en ? 'Cannot deactivate sole active admin' : 'No se puede desactivar al único administrador activo') : undefined}
              onClick={() => onToggleActive(u)}
              className="inline-flex h-7 items-center gap-1 rounded border border-border px-2 text-xs hover:bg-muted disabled:opacity-45"
            >
              {u.isActive ? <UserX className="size-3" /> : <UserCheck className="size-3" />}
              <span>{u.isActive ? (en ? 'Deactivate' : 'Desactivar') : (en ? 'Activate' : 'Activar')}</span>
            </button>
            <button type="button" onClick={() => onStartPinReset(u)} className="inline-flex h-7 items-center gap-1 rounded border border-border px-2 text-xs hover:bg-muted">
              <KeyRound className="size-3" /><span>{en ? 'Reset PIN' : 'Resetear PIN'}</span>
            </button>
          </div>
        );
      },
    },
  ];
  return <DataTable columns={cols} data={users} getRowId={(u) => u.id} loading={loading} emptyTitle={en ? 'No users' : 'Sin usuarios'} />;
}

export function IamOrgsTable({
  locale, orgs, loading, editingOrgId, editOrgName,
  onStartEdit, onEditNameChange, onSaveEdit, onCancelEdit, onDeleteOrg, busy,
}: {
  locale: UiLocale; orgs: IamOrgRow[]; loading: boolean;
  editingOrgId: string | null; editOrgName: string;
  onStartEdit: (o: IamOrgRow) => void; onEditNameChange: (v: string) => void;
  onSaveEdit: (o: IamOrgRow) => void; onCancelEdit: () => void;
  onDeleteOrg: (o: IamOrgRow) => void; busy: boolean;
}) {
  const en = locale === 'en';
  const isProtectedRoot = (o: IamOrgRow) => o.id === 'org_1' || o.treePath === '/org_1' || o.parentId === null;
  const cols: DataTableColumn<IamOrgRow>[] = [
    {
      id: 'name', header: en ? 'Branch / Org' : 'Sucursal / Org', sortValue: (o) => o.name,
      cell: (o) => editingOrgId === o.id ? (
        <div className="flex items-center gap-1.5">
          <input aria-label={en ? 'Branch name' : 'Nombre de sucursal'} value={editOrgName} onChange={(e) => onEditNameChange(e.target.value)} className={`${INPUT_CLS} h-8 text-xs`} />
          <button type="button" disabled={busy || !editOrgName.trim()} onClick={() => onSaveEdit(o)} className="h-8 rounded bg-primary px-2.5 text-xs font-medium text-primary-foreground">{en ? 'Save' : 'Guardar'}</button>
          <button type="button" onClick={onCancelEdit} className="h-8 rounded border border-border px-2 text-xs">{en ? 'Cancel' : 'Cancelar'}</button>
        </div>
      ) : (
        <div className="flex items-center gap-2">
          <span className="font-medium">{o.name}</span>
          {isProtectedRoot(o) ? <StatusBadge label={en ? 'Protected' : 'Protegida'} tone="info" icon={<ShieldCheck className="size-3" />} /> : null}
        </div>
      ),
    },
    { id: 'path', header: en ? 'Hierarchy Path' : 'Ruta jerárquica', cell: (o) => <span className="font-mono text-xs text-muted-foreground">{o.treePath}</span> },
    { id: 'kind', header: en ? 'Kind' : 'Tipo', cell: (o) => <StatusBadge label={en ? o.orgKind : (o.orgKind === 'company' ? 'Empresa' : o.orgKind === 'branch' ? 'Sucursal' : o.orgKind)} tone="neutral" /> },
    {
      id: 'actions', header: en ? 'Actions' : 'Acciones', align: 'right',
      cell: (o) => (
        <div className="inline-flex items-center justify-end gap-1">
          <button type="button" onClick={() => onStartEdit(o)} className="inline-flex h-7 items-center gap-1 rounded border border-border px-2 text-xs hover:bg-muted">
            <Pencil className="size-3" /><span>{en ? 'Edit name' : 'Editar nombre'}</span>
          </button>
          {!isProtectedRoot(o) ? (
            <button type="button" disabled={busy} onClick={() => onDeleteOrg(o)} className="inline-flex h-7 items-center gap-1 rounded border border-destructive/40 px-2 text-xs text-destructive hover:bg-destructive/10">
              <Trash2 className="size-3" /><span>{en ? 'Delete' : 'Eliminar'}</span>
            </button>
          ) : null}
        </div>
      ),
    },
  ];
  return <DataTable columns={cols} data={orgs} getRowId={(o) => o.id} loading={loading} emptyTitle={en ? 'No branches' : 'Sin sucursales'} />;
}

export function IamKeysTable({
  locale, keys, loading, confirmRevokeId, onRequestRevoke, onConfirmRevoke, onCancelRevoke, busy,
}: {
  locale: UiLocale; keys: IamKeyRow[]; loading: boolean; confirmRevokeId: string | null;
  onRequestRevoke: (id: string) => void; onConfirmRevoke: (id: string) => void; onCancelRevoke: () => void; busy: boolean;
}) {
  const en = locale === 'en';
  const cols: DataTableColumn<IamKeyRow>[] = [
    { id: 'name', header: en ? 'Name' : 'Nombre', cell: (k) => <span className="font-medium">{k.name}</span> },
    { id: 'prefix', header: en ? 'Prefix' : 'Prefijo', cell: (k) => <span className="font-mono text-xs">{k.keyPrefix}***</span> },
    {
      id: 'perms', header: en ? 'Permissions' : 'Permisos',
      cell: (k) => {
        const list = parseApiKeyPermissions(k.permissionsJson);
        return list.length > 0 ? (
          <div className="flex flex-wrap gap-1">
            {list.map((perm) => (
              <StatusBadge key={perm} label={formatApiKeyPermission(perm, locale)} tone={perm === '*' ? 'warning' : 'info'} />
            ))}
          </div>
        ) : <span className="text-xs text-muted-foreground">—</span>;
      },
    },
    {
      id: 'actions', header: en ? 'Actions' : 'Acciones', align: 'right',
      cell: (k) => confirmRevokeId === k.id ? (
        <div className="inline-flex items-center justify-end gap-1.5">
          <button type="button" disabled={busy} onClick={() => onConfirmRevoke(k.id)} className="h-7 rounded bg-destructive px-2.5 text-xs font-medium text-destructive-foreground">{en ? 'Confirm revoke' : 'Confirmar'}</button>
          <button type="button" onClick={onCancelRevoke} className="h-7 rounded border border-border px-2 text-xs">{en ? 'Cancel' : 'Cancelar'}</button>
        </div>
      ) : (
        <button type="button" onClick={() => onRequestRevoke(k.id)} className="inline-flex h-7 items-center gap-1 rounded border border-destructive/40 px-2.5 text-xs font-medium text-destructive hover:bg-destructive/10">
          <Trash2 className="size-3" /><span>{en ? 'Revoke' : 'Revocar'}</span>
        </button>
      ),
    },
  ];
  return <DataTable columns={cols} data={keys} getRowId={(k) => k.id} loading={loading} emptyTitle={en ? 'No API Keys generated' : 'Sin API Keys generadas'} />;
}
