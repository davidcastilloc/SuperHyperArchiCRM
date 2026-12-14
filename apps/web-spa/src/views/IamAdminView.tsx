import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Building2, Key, KeyRound, Users } from 'lucide-react';
import { DEFAULT_PIN_LENGTH, type OperationalPinLength } from '@shac/kernel';
import { PageHeader } from '@shac/ui';
import { useEffectiveCommerce, useLocale } from '../lib/marketProfile';
import { IamAdminCreateForm } from './IamAdminCreateForm';
import {
  IamKeysTable, IamOrgsTable, IamUsersTable, inferRolePresetKey, STAFF_ROLE_PRESETS,
  type IamOrgRow, type IamUserRow,
} from './IamAdminPanels';
import { readApiError, type Phase2ViewProps } from './phase2-format';

export { STAFF_ROLE_PRESETS };

/** Open Mercato DS v3 IAM Admin: Users, Branches & API Keys full lifecycle console. */
export function IamAdminView({ rpc }: Phase2ViewProps) {
  const [locale] = useLocale();
  const en = locale === 'en';
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<'users' | 'orgs' | 'keys'>('users');
  const [email, setEmail] = useState('');
  const [fullName, setFullName] = useState('');
  const [password, setPassword] = useState('');
  const [floorPin, setFloorPin] = useState('');
  const [rolePreset, setRolePreset] = useState<string>('cashier');
  const [defaultOrgId, setDefaultOrgId] = useState('');
  const [delegationPinOut, setDelegationPinOut] = useState<string | null>(null);
  const [orgName, setOrgName] = useState('');
  const [orgSlug, setOrgSlug] = useState('');
  const [keyName, setKeyName] = useState('');
  const [editingUserId, setEditingUserId] = useState<string | null>(null);
  const [editRolePreset, setEditRolePreset] = useState('cashier');
  const [pinResetUserId, setPinResetUserId] = useState<string | null>(null);
  const [resetPinVal, setResetPinVal] = useState('');
  const [editingOrgId, setEditingOrgId] = useState<string | null>(null);
  const [editOrgName, setEditOrgName] = useState('');
  const [confirmRevokeId, setConfirmRevokeId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ kind: 'info' | 'error'; text: string } | null>(null);

  const usersQuery = useQuery({
    queryKey: ['iam', 'users'],
    queryFn: async () => { const res = await rpc.api.iam.users.$get(); if (!res.ok) throw await readApiError(res); return res.json(); },
  });

  const orgsQuery = useQuery({
    queryKey: ['iam', 'orgs'],
    queryFn: async () => { const res = await rpc.api.iam.orgs.$get({ query: {} }); if (!res.ok) throw await readApiError(res); return res.json(); },
  });
  const orgs = (orgsQuery.data?.items ?? []) as IamOrgRow[];
  const configuredPinLength: OperationalPinLength =
    useEffectiveCommerce(defaultOrgId || orgs[0]?.id).commerce.pinLength ?? DEFAULT_PIN_LENGTH;

  const keysQuery = useQuery({
    queryKey: ['iam', 'api-keys'],
    queryFn: async () => { const res = await rpc.api.iam['api-keys'].$get(); if (!res.ok) throw await readApiError(res); return res.json(); },
  });

  const createUserMutation = useMutation({
    mutationFn: async () => {
      const role = STAFF_ROLE_PRESETS[rolePreset] ?? STAFF_ROLE_PRESETS.cashier!;
      const res = await rpc.api.iam.users.$post({
        json: {
          email: email.trim(), fullName: fullName.trim(), realm: rolePreset === 'admin' ? 'admin' : 'staff',
          defaultOrgId: defaultOrgId || orgs[0]?.id, password: password || undefined,
          floorPin: /^\d{4}(\d{2})?$/.test(floorPin.trim()) ? floorPin.trim() : undefined, perms: role.perms,
        },
      });
      if (!res.ok) throw await readApiError(res);
      return res.json();
    },
    onSuccess: (u) => {
      setEmail(''); setFullName(''); setPassword(''); setFloorPin('');
      setFeedback({ kind: 'info', text: en ? `User ${u.email} saved` : `Usuario ${u.email} guardado` });
      void queryClient.invalidateQueries({ queryKey: ['iam', 'users'] });
    },
    onError: (err) => setFeedback({ kind: 'error', text: err.message }),
  });

  const updateUserMutation = useMutation({
    mutationFn: async (vars: { id: string; payload: Record<string, unknown>; okMsg: string }) => {
      const res = await rpc.api.iam.users[':id'].$patch(
        { param: { id: vars.id } },
        { init: { body: JSON.stringify(vars.payload), headers: { 'content-type': 'application/json' } } },
      );
      if (!res.ok) throw await readApiError(res);
      return { data: await res.json(), okMsg: vars.okMsg };
    },
    onSuccess: ({ okMsg }) => {
      setEditingUserId(null); setPinResetUserId(null); setResetPinVal('');
      setFeedback({ kind: 'info', text: okMsg });
      void queryClient.invalidateQueries({ queryKey: ['iam', 'users'] });
    },
    onError: (err) => setFeedback({ kind: 'error', text: err.message }),
  });

  const delegationPinMutation = useMutation({
    mutationFn: async () => {
      const targetUser = users[0];
      if (!targetUser) throw new Error(en ? 'Create at least one user first.' : 'Crea al menos un usuario primero.');
      const res = await rpc.api.iam.delegation.pins.$post({
        json: { clientMutationId: crypto.randomUUID(), redeemerUserId: targetUser.id, scopePermissions: ['pos.sales.write', 'pos.returns.approve'], ttl: '4h' },
      });
      if (!res.ok) throw await readApiError(res);
      return res.json() as Promise<{ pin: string }>;
    },
    onSuccess: (d) => { setDelegationPinOut(d.pin); setFeedback({ kind: 'info', text: en ? `Delegation PIN issued: ${d.pin}` : `PIN de delegación emitido: ${d.pin}` }); },
    onError: (err) => setFeedback({ kind: 'error', text: err.message }),
  });

  const pinLengthMutation = useMutation({
    mutationFn: async (pinLength: OperationalPinLength) => {
      const res = await rpc.api.system['app-store'].toggle.$post({ json: { commerceOverride: { pinLength } } });
      if (!res.ok) throw await readApiError(res);
      return res.json();
    },
    onSuccess: (_data, pinLength) => {
      setFeedback({ kind: 'info', text: en ? `Operational PIN length set to ${pinLength} digits.` : `Longitud de PIN operativo actualizada a ${pinLength} dígitos.` });
      void queryClient.invalidateQueries({ queryKey: ['auth', 'bootstrap'] });
      void queryClient.invalidateQueries({ queryKey: ['system', 'profile'] });
    },
    onError: (err) => setFeedback({ kind: 'error', text: err.message }),
  });

  const createOrgMutation = useMutation({
    mutationFn: async () => {
      const res = await rpc.api.iam.orgs.$post({
        json: { clientMutationId: crypto.randomUUID(), name: orgName.trim(), slug: orgSlug.trim() || orgName.trim().toLowerCase().replace(/\s+/g, '-') },
      });
      if (!res.ok) throw await readApiError(res);
      return res.json();
    },
    onSuccess: (o) => {
      setOrgName(''); setOrgSlug('');
      setFeedback({ kind: 'info', text: en ? `Branch ${o.name} created` : `Sucursal ${o.name} (${o.treePath}) creada` });
      void queryClient.invalidateQueries({ queryKey: ['iam', 'orgs'] });
    },
    onError: (err) => setFeedback({ kind: 'error', text: err.message }),
  });

  const updateOrgMutation = useMutation({
    mutationFn: async (vars: { id: string; name: string }) => {
      const res = await rpc.api.iam.orgs[':id'].$patch(
        { param: { id: vars.id } },
        { init: { body: JSON.stringify({ name: vars.name.trim() }), headers: { 'content-type': 'application/json' } } },
      );
      if (!res.ok) throw await readApiError(res);
      return res.json();
    },
    onSuccess: () => {
      setEditingOrgId(null);
      setFeedback({ kind: 'info', text: en ? 'Branch updated' : 'Sucursal actualizada' });
      void queryClient.invalidateQueries({ queryKey: ['iam', 'orgs'] });
      void queryClient.invalidateQueries({ queryKey: ['auth', 'bootstrap'] });
    },
    onError: (err) => setFeedback({ kind: 'error', text: err.message }),
  });

  const deleteOrgMutation = useMutation({
    mutationFn: async (id: string) => {
      const res = await rpc.api.iam.orgs[':id'].$delete({ param: { id } });
      if (!res.ok) throw await readApiError(res);
      return res.json();
    },
    onSuccess: () => { setFeedback({ kind: 'info', text: en ? 'Branch deleted' : 'Sucursal eliminada' }); void queryClient.invalidateQueries({ queryKey: ['iam', 'orgs'] }); },
    onError: (err) => setFeedback({ kind: 'error', text: err.message }),
  });

  const createKeyMutation = useMutation({
    mutationFn: async () => {
      const res = await rpc.api.iam['api-keys'].$post({
        json: { clientMutationId: crypto.randomUUID(), name: keyName.trim(), permissions: ['customers.read', 'catalog.products.read'] },
      });
      if (!res.ok) throw await readApiError(res);
      return res.json();
    },
    onSuccess: (k) => {
      setKeyName('');
      setFeedback({ kind: 'info', text: en ? `API Key created (copy now): ${k.plainTextKey}` : `API Key creada (cópiala ahora): ${k.plainTextKey}` });
      void queryClient.invalidateQueries({ queryKey: ['iam', 'api-keys'] });
    },
    onError: (err) => setFeedback({ kind: 'error', text: err.message }),
  });

  const revokeKeyMutation = useMutation({
    mutationFn: async (id: string) => {
      const res = await rpc.api.iam['api-keys'][':id'].$delete({ param: { id } });
      if (!res.ok) throw await readApiError(res);
      return res.json();
    },
    onSuccess: () => { setConfirmRevokeId(null); setFeedback({ kind: 'info', text: en ? 'API Key revoked' : 'API Key revocada' }); void queryClient.invalidateQueries({ queryKey: ['iam', 'api-keys'] }); },
    onError: (err) => setFeedback({ kind: 'error', text: err.message }),
  });

  const users = (usersQuery.data?.items ?? []) as IamUserRow[];
  const keys = keysQuery.data?.items ?? [];
  const activeAdminCount = users.filter((u) => u.isActive && (u.realm === 'admin' || u.perms?.includes('*'))).length;

  function handleForm(e: FormEvent) {
    e.preventDefault();
    if (tab === 'users' && email.trim() && fullName.trim()) createUserMutation.mutate();
    if (tab === 'orgs' && orgName.trim()) createOrgMutation.mutate();
    if (tab === 'keys' && keyName.trim()) createKeyMutation.mutate();
  }

  return (
    <section className="space-y-5" data-slot="iam-admin-view">
      <PageHeader
        title={en ? 'IAM Directory, Branches & API Keys' : 'Directorio IAM, Sucursales & API Keys'}
        description={en ? 'Staff management with floor PINs, supervised delegation, branches and API keys.' : 'Administración de personal con PIN de piso, delegación supervisada y sucursales.'}
        onRefresh={() => { void usersQuery.refetch(); void orgsQuery.refetch(); void keysQuery.refetch(); }}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <div data-slot="iam-pin-length-toggle" className="inline-flex items-center rounded-md border border-border bg-card p-0.5 text-xs">
              <span className="px-2 text-[11px] font-medium text-muted-foreground">{en ? 'Access PIN:' : 'PIN Acceso:'}</span>
              {([4, 6] as const).map((len) => (
                <button key={len} type="button" disabled={pinLengthMutation.isPending} aria-pressed={configuredPinLength === len} onClick={() => pinLengthMutation.mutate(len)} className={`rounded px-2 py-1 font-mono text-[11px] font-medium ${configuredPinLength === len ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:text-foreground'}`}>
                  {len} {en ? 'digits' : 'dígitos'}
                </button>
              ))}
            </div>
            <button type="button" disabled={delegationPinMutation.isPending} onClick={() => delegationPinMutation.mutate()} className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border bg-background px-3 text-xs font-medium shadow-xs hover:bg-muted">
              <KeyRound className="size-3.5" /><span>{en ? 'Issue Delegation PIN (6 digits)' : 'Emitir PIN Delegación (6 dígitos)'}</span>
            </button>
          </div>
        }
      />

      <div className="flex gap-4 border-b border-border">
        {[
          ['users', `${en ? 'Users' : 'Usuarios'} (${users.length})`, Users],
          ['orgs', `${en ? 'Branches' : 'Sucursales'} (${orgs.length})`, Building2],
          ['keys', `API Keys (${keys.length})`, Key],
        ].map(([id, label, Icon]) => {
          const IconComp = Icon as typeof Users;
          return (
            <button key={id as string} type="button" onClick={() => setTab(id as 'users' | 'orgs' | 'keys')} className={`inline-flex items-center gap-1.5 border-b-2 pb-2.5 text-xs font-medium ${tab === id ? 'border-primary text-foreground' : 'border-transparent text-muted-foreground'}`}>
              <IconComp className="size-3.5" /><span>{label as string}</span>
            </button>
          );
        })}
      </div>

      {delegationPinOut ? (
        <div className="flex items-center justify-between rounded-lg border border-status-success-border bg-status-success-bg px-4 py-3 text-xs text-status-success-text">
          <span>{en ? 'Active supervisor delegation PIN:' : 'PIN de delegación activo para supervisor:'}</span>
          <span className="font-mono text-lg font-bold tracking-widest tabular-nums">{delegationPinOut}</span>
        </div>
      ) : null}

      {feedback ? (
        <p className={`rounded-md border px-3 py-2 font-mono text-xs ${feedback.kind === 'error' ? 'border-status-error-border bg-status-error-bg text-status-error-text' : 'border-status-info-border bg-status-info-bg text-status-info-text'}`}>
          {feedback.text}
        </p>
      ) : null}

      <IamAdminCreateForm
        locale={locale} tab={tab} configuredPinLength={configuredPinLength} orgs={orgs}
        fullName={fullName} setFullName={setFullName} email={email} setEmail={setEmail}
        password={password} setPassword={setPassword} rolePreset={rolePreset} setRolePreset={setRolePreset}
        defaultOrgId={defaultOrgId} setDefaultOrgId={setDefaultOrgId} floorPin={floorPin} setFloorPin={setFloorPin}
        orgName={orgName} setOrgName={setOrgName} orgSlug={orgSlug} setOrgSlug={setOrgSlug}
        keyName={keyName} setKeyName={setKeyName} onSubmit={handleForm}
      />

      {tab === 'users' ? (
        <IamUsersTable
          locale={locale} users={users} loading={usersQuery.isLoading} pinLength={configuredPinLength} activeAdminCount={activeAdminCount}
          editingUserId={editingUserId} editRolePreset={editRolePreset}
          onStartEdit={(u) => { setPinResetUserId(null); setEditingUserId(u.id); setEditRolePreset(inferRolePresetKey(u.realm, u.perms)); }}
          onEditRoleChange={setEditRolePreset}
          onSaveRole={(u) => {
            const preset = STAFF_ROLE_PRESETS[editRolePreset] ?? STAFF_ROLE_PRESETS.cashier!;
            updateUserMutation.mutate({ id: u.id, payload: { realm: editRolePreset === 'admin' ? 'admin' : 'staff', perms: preset.perms }, okMsg: en ? `Role updated for ${u.email}` : `Rol actualizado para ${u.email}` });
          }}
          onCancelEdit={() => setEditingUserId(null)}
          pinResetUserId={pinResetUserId} resetPinVal={resetPinVal}
          onStartPinReset={(u) => { setEditingUserId(null); setPinResetUserId(u.id); setResetPinVal(''); }}
          onResetPinChange={setResetPinVal}
          onSavePin={(u) => updateUserMutation.mutate({ id: u.id, payload: { floorPin: resetPinVal }, okMsg: en ? `PIN updated for ${u.email}` : `PIN actualizado para ${u.email}` })}
          onCancelPin={() => { setPinResetUserId(null); setResetPinVal(''); }}
          onToggleActive={(u) => updateUserMutation.mutate({ id: u.id, payload: { isActive: !u.isActive }, okMsg: en ? `User ${u.isActive ? 'deactivated' : 'activated'}` : `Usuario ${u.isActive ? 'desactivado' : 'activado'}` })}
          busy={updateUserMutation.isPending}
        />
      ) : tab === 'orgs' ? (
        <IamOrgsTable
          locale={locale} orgs={orgs} loading={orgsQuery.isLoading} editingOrgId={editingOrgId} editOrgName={editOrgName}
          onStartEdit={(o) => { setEditingOrgId(o.id); setEditOrgName(o.name); }}
          onEditNameChange={setEditOrgName}
          onSaveEdit={(o) => updateOrgMutation.mutate({ id: o.id, name: editOrgName })}
          onCancelEdit={() => setEditingOrgId(null)}
          onDeleteOrg={(o) => deleteOrgMutation.mutate(o.id)}
          busy={updateOrgMutation.isPending || deleteOrgMutation.isPending}
        />
      ) : (
        <IamKeysTable
          locale={locale} keys={keys} loading={keysQuery.isLoading} confirmRevokeId={confirmRevokeId}
          onRequestRevoke={setConfirmRevokeId} onConfirmRevoke={(id) => revokeKeyMutation.mutate(id)}
          onCancelRevoke={() => setConfirmRevokeId(null)} busy={revokeKeyMutation.isPending}
        />
      )}
    </section>
  );
}
