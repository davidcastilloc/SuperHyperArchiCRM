import { useQuery } from '@tanstack/react-query';
import { Briefcase, Building2, ClipboardCheck, Stethoscope } from 'lucide-react';
import { StatusBadge } from '@shac/ui';
import type { EditionPresetId } from '@shac/kernel';
import { formatMinorUnits, type Phase2ViewProps } from './phase2-format';

export function PortalVerticalSummary({
  preset,
  rpc,
  partyFilter,
}: {
  preset: EditionPresetId;
  rpc: Phase2ViewProps['rpc'];
  partyFilter: string;
}) {
  const showTech = preset === 'tech-service';
  const showCondo = preset === 'property-condo';
  const showClinic = preset === 'clinic-practice';
  const showLegal = preset === 'legal-psa';

  const claimsQuery = useQuery({
    queryKey: ['portal', 'summary', 'tech', partyFilter],
    enabled: showTech,
    queryFn: async () => {
      const res = await rpc.api.services.claims.$get({ query: { limit: '10', ...(partyFilter ? { partyId: partyFilter } : {}) } });
      return res.ok ? res.json() : { claims: [], workOrders: [] };
    },
  });

  const condoQuery = useQuery({
    queryKey: ['portal', 'summary', 'condo'],
    enabled: showCondo,
    queryFn: async () => {
      const res = await rpc.api.condo.overview.$get();
      return res.ok ? res.json() : { leases: [], announcements: [], hubItems: [] };
    },
  });

  const clinicQuery = useQuery({
    queryKey: ['portal', 'summary', 'clinic', partyFilter],
    enabled: showClinic,
    queryFn: async () => {
      const [tasksRes, ehrRes] = await Promise.all([
        rpc.api.customers.interactions.$get({ query: { limit: '10', ...(partyFilter ? { partyId: partyFilter } : {}) } }),
        rpc.api.clinical.overview.$get(),
      ]);
      const tasks = tasksRes.ok ? await tasksRes.json() : { items: [] };
      const ehr = ehrRes.ok ? await ehrRes.json() : { prescriptions: [], labs: [] };
      return { tasks: tasks.items ?? [], prescriptions: ehr.prescriptions ?? [], labs: ehr.labs ?? [] };
    },
  });

  const legalQuery = useQuery({
    queryKey: ['portal', 'summary', 'legal'],
    enabled: showLegal,
    queryFn: async () => {
      const res = await rpc.api.legal.overview.$get();
      return res.ok ? res.json() : { matters: [], dockets: [], trustLedgers: [] };
    },
  });

  if (!showTech && !showCondo && !showClinic && !showLegal) return null;

  if (showTech) {
    const wos = (claimsQuery.data?.workOrders ?? []).slice(0, 4);
    const claims = (claimsQuery.data?.claims ?? []).slice(0, 4);
    return (
      <div className="space-y-2 border-t border-border p-5 text-xs">
        <h2 className="inline-flex items-center gap-1.5 text-sm font-semibold">
          <ClipboardCheck className="size-4 text-primary" /><span>Estado de Órdenes Técnicas & RMA</span>
        </h2>
        <div className="grid gap-2 sm:grid-cols-2">
          {wos.map((w) => (
            <div key={w.id} className="flex items-center justify-between rounded-lg border border-border px-3 py-2">
              <span className="font-mono font-semibold">{w.ticketNumber}</span>
              <StatusBadge label={w.status} tone={w.status === 'COMPLETED' ? 'success' : 'info'} />
            </div>
          ))}
          {claims.map((c) => (
            <div key={c.id} className="flex items-center justify-between rounded-lg border border-border px-3 py-2">
              <span className="font-mono font-semibold">{c.claimNumber}</span>
              <StatusBadge label={c.status} tone={c.status === 'COMPLETED' ? 'success' : 'warning'} />
            </div>
          ))}
          {wos.length === 0 && claims.length === 0 ? <p className="text-muted-foreground">Sin órdenes ni garantías registradas.</p> : null}
        </div>
      </div>
    );
  }

  if (showCondo) {
    const leases = ((condoQuery.data as { leases?: Array<{ id: string; contract_number?: string; monthly_rent_minor?: number; status?: string }> } | undefined)?.leases ?? []).slice(0, 4);
    const notices = ((condoQuery.data as { announcements?: Array<{ id: string; title: string }> } | undefined)?.announcements ?? []).slice(0, 3);
    return (
      <div className="space-y-2 border-t border-border p-5 text-xs">
        <h2 className="inline-flex items-center gap-1.5 text-sm font-semibold">
          <Building2 className="size-4 text-primary" /><span>Estado de Contratos HOA & Comunicados</span>
        </h2>
        <div className="grid gap-2 sm:grid-cols-2">
          {leases.map((l) => (
            <div key={l.id} className="flex items-center justify-between rounded-lg border border-border px-3 py-2">
              <span className="font-mono">{l.contract_number ?? l.id.slice(0, 8)}</span>
              <span className="font-mono font-semibold">{formatMinorUnits(l.monthly_rent_minor ?? 0, 'USD')}</span>
            </div>
          ))}
          {notices.map((n) => (
            <div key={n.id} className="rounded-lg border border-border px-3 py-2 text-muted-foreground">{n.title}</div>
          ))}
        </div>
      </div>
    );
  }

  if (showClinic) {
    const tasks = clinicQuery.data?.tasks ?? [];
    const rxs = (clinicQuery.data?.prescriptions ?? []) as Array<{ id: string; medication_name?: string; status?: string }>;
    return (
      <div className="space-y-2 border-t border-border p-5 text-xs">
        <h2 className="inline-flex items-center gap-1.5 text-sm font-semibold">
          <Stethoscope className="size-4 text-primary" /><span>Citas Médicas & Recetas Activas</span>
        </h2>
        <div className="grid gap-2 sm:grid-cols-2">
          {tasks.slice(0, 4).map((t) => (
            <div key={t.id} className="flex items-center justify-between rounded-lg border border-border px-3 py-2">
              <span className="truncate font-medium">{t.title}</span>
              <StatusBadge label={t.status} tone="info" />
            </div>
          ))}
          {rxs.slice(0, 4).map((rx) => (
            <div key={rx.id} className="flex items-center justify-between rounded-lg border border-border px-3 py-2">
              <span className="truncate font-medium">{rx.medication_name ?? 'Receta'}</span>
              <StatusBadge label={rx.status ?? 'ACTIVE'} tone="success" />
            </div>
          ))}
        </div>
      </div>
    );
  }

  const matters = ((legalQuery.data as { matters?: Array<{ id: string; reference_number: string; title: string; status: string }> } | undefined)?.matters ?? []).slice(0, 4);
  const trusts = ((legalQuery.data as { trustLedgers?: Array<{ id: string; matter_or_lease_id: string; balance_minor: number; currency: string }> } | undefined)?.trustLedgers ?? []).slice(0, 4);
  return (
    <div className="space-y-2 border-t border-border p-5 text-xs">
      <h2 className="inline-flex items-center gap-1.5 text-sm font-semibold">
        <Briefcase className="size-4 text-primary" /><span>Expedientes & Saldos Trust IOLTA</span>
      </h2>
      <div className="grid gap-2 sm:grid-cols-2">
        {matters.map((m) => (
          <div key={m.id} className="flex items-center justify-between rounded-lg border border-border px-3 py-2">
            <span className="truncate font-medium">{m.reference_number} · {m.title}</span>
            <StatusBadge label={m.status} tone="info" />
          </div>
        ))}
        {trusts.map((tr) => (
          <div key={tr.id} className="flex items-center justify-between rounded-lg border border-border px-3 py-2">
            <span className="font-mono">{tr.matter_or_lease_id}</span>
            <span className="font-mono font-semibold text-status-success-text">{formatMinorUnits(tr.balance_minor, tr.currency)}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
