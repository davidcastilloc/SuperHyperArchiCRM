import type { TenantMarketProfile } from '@shac/kernel';
import { useQuery } from '@tanstack/react-query';
import { ArrowUpRight, ReceiptText, RefreshCw, SlidersHorizontal } from 'lucide-react';
import { EmptyState, KpiCard, StatusBadge, TimeSeriesChart } from '@shac/ui';
import { formatInteractionKind, formatPartyRole, localizeVocabulary } from '../lib/humanLabels';
import { useLocale, useMarketProfile } from '../lib/marketProfile';
import type { UiLocale } from '../lib/posLocale';
import { formatMinorUnits, readApiError, type Phase2ViewProps } from './phase2-format';

interface DashboardViewProps extends Phase2ViewProps {
  onNavigate: (href: string) => void;
}

export function getPresetPrimaryAction(
  profile: Pick<TenantMarketProfile, 'editionPreset' | 'activeModules' | 'vocabulary'>,
  locale: UiLocale = 'es',
): { label: string; href: string } {
  const mods = new Set(profile.activeModules);
  const en = locale === 'en';
  const locVoc = localizeVocabulary(profile.vocabulary, locale);
  switch (profile.editionPreset) {
    case 'retail-pos':
      if (mods.has('pos')) return { label: en ? 'Open POS (F2)' : 'Abrir POS (F2)', href: '/pos' };
      break;
    case 'distro-wms':
      if (mods.has('pos') || mods.has('catalog')) return { label: en ? 'Dispatch Orders' : 'Órdenes de Despacho', href: '/orders' };
      break;
    case 'clinic-practice':
      if (mods.has('cases')) return { label: en ? 'New EHR Visit' : 'Nueva Consulta EHR', href: '/clinical-ehr' };
      break;
    case 'legal-psa':
      if (mods.has('cases')) return { label: en ? 'Legal & Matter Suite' : 'Suite Legal & Expedientes', href: '/legal-hub' };
      break;
    case 'hospitality-pms':
      if (mods.has('spaces')) return { label: en ? 'PMS Rack & Bookings' : 'Rack PMS & Reservas', href: '/spaces' };
      break;
    case 'property-condo':
      if (mods.has('spaces')) return { label: en ? 'HOA & Leases' : 'Condominio & Leases', href: '/leases' };
      break;
    case 'industrial-gate':
      if (mods.has('physical')) return { label: en ? 'Helios Gate Console' : 'Consola Garita Helios', href: '/physical' };
      break;
    case 'tech-service':
      if (mods.has('services')) return { label: 'Tickets & RMA', href: '/claims' };
      break;
  }
  if (mods.has('pos')) return { label: en ? 'Open POS (F2)' : 'Abrir POS (F2)', href: '/pos' };
  if (mods.has('customers')) return { label: en ? `Go to ${locVoc.partyPlural}` : `Ir a ${locVoc.partyPlural}`, href: '/parties' };
  return { label: en ? 'Modules' : 'Módulos', href: '/app-store' };
}

function formatEpochDate(epochSec: number, locale: UiLocale): string {
  try {
    return new Date(epochSec * 1000).toLocaleDateString(locale === 'en' ? 'en-US' : 'es', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    });
  } catch {
    return '—';
  }
}

function outcomeTone(outcome: string): 'success' | 'warning' | 'error' | 'info' {
  if (outcome === 'won' || outcome === 'win') return 'success';
  if (outcome === 'lost') return 'error';
  if (outcome === 'open') return 'info';
  return 'warning';
}

function formatDealOutcome(outcome: string, en: boolean): string {
  if (outcome === 'won' || outcome === 'win') return en ? 'Won' : 'Ganada';
  if (outcome === 'lost') return en ? 'Lost' : 'Perdida';
  if (outcome === 'open') return en ? 'Open' : 'Abierta';
  return outcome;
}

/** Open Mercato DS v3 3-column Dashboard: Customer Tasks | New Parties | New Deals. */
export function DashboardView({ vocabulary, rpc, onNavigate }: DashboardViewProps) {
  const profile = useMarketProfile();
  const [locale] = useLocale();
  const en = locale === 'en';
  const locVoc = localizeVocabulary(vocabulary, locale);
  const primaryAction = getPresetPrimaryAction({
    editionPreset: profile.editionPreset,
    activeModules: profile.activeModules,
    vocabulary,
  }, locale);

  const tasksQuery = useQuery({
    queryKey: ['dashboard', 'tasks'],
    queryFn: async () => {
      const res = await rpc.api.customers.interactions.$get({ query: { limit: '5' } });
      if (!res.ok) throw await readApiError(res);
      return res.json();
    },
  });

  const partiesQuery = useQuery({
    queryKey: ['dashboard', 'parties'],
    queryFn: async () => {
      const res = await rpc.api.customers.parties.$get({ query: { limit: '5' } });
      if (!res.ok) throw await readApiError(res);
      return res.json();
    },
  });

  const dealsQuery = useQuery({
    queryKey: ['dashboard', 'deals'],
    queryFn: async () => {
      const res = await rpc.api.customers.deals.$get({ query: { limit: '5' } });
      if (!res.ok) throw await readApiError(res);
      return res.json();
    },
  });

  const tasks = tasksQuery.data?.items ?? [];
  const parties = partiesQuery.data?.items ?? [];
  const deals = dealsQuery.data?.items ?? [];
  const dealsSummary = dealsQuery.data?.summary;

  return (
    <section className="space-y-6" data-slot="dashboard-view">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <h1 className="text-2xl font-semibold tracking-tight">Dashboard</h1>
          <p className="text-sm text-muted-foreground">
            {en
              ? `Organize and monitor active tasks, customers and deals in ${locVoc.branchSingular}.`
              : `Organiza y monitorea las tareas, clientes y oportunidades activas de ${locVoc.branchSingular}.`}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            aria-label={en ? 'Customize modules' : 'Personalizar módulos'}
            title={en ? 'Customize modules' : 'Personalizar módulos'}
            onClick={() => onNavigate('/app-store')}
            className="inline-flex h-9 items-center gap-1.5 rounded-md border border-border bg-background px-3 text-xs font-medium shadow-xs transition-colors hover:bg-muted"
          >
            <SlidersHorizontal className="size-3.5 text-muted-foreground" />
            <span>{en ? 'Modules' : 'Módulos'}</span>
          </button>
          <button
            type="button"
            onClick={() => onNavigate(primaryAction.href)}
            className="inline-flex h-9 items-center gap-1.5 rounded-md bg-primary px-3.5 text-xs font-medium text-primary-foreground shadow-xs transition-colors hover:bg-primary-hover"
          >
            <ReceiptText className="size-3.5" />
            <span>{primaryAction.label}</span>
          </button>
        </div>
      </header>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <KpiCard
          title={en ? 'Pending Tasks' : 'Tareas Pendientes'}
          value={tasksQuery.data?.summary.openCount ?? tasks.length}
          loading={tasksQuery.isLoading}
          comparisonLabel={en ? 'Interactions & reminders' : 'Interacciones y recordatorios'}
        />
        <KpiCard
          title={en ? `${locVoc.partyPlural} Total` : `Total ${locVoc.partyPlural}`}
          value={partiesQuery.data?.total ?? parties.length}
          loading={partiesQuery.isLoading}
          comparisonLabel={en ? 'Active branch directory' : 'Directorio activo en sucursal'}
        />
        <KpiCard
          title={en ? 'Open Pipeline' : 'Pipeline Abierto'}
          value={formatMinorUnits(dealsSummary?.openValueMinor ?? 0, 'USD')}
          loading={dealsQuery.isLoading}
          comparisonLabel={en ? 'Deals in negotiation' : 'Oportunidades en negociación'}
        />
      </div>

      <TimeSeriesChart
        title={en ? 'Operational Activity by Module' : 'Actividad Operativa por Módulo'}
        subtitle={en ? `${locVoc.partyPlural}, open deals and recorded tasks` : `${locVoc.partyPlural}, oportunidades abiertas y tareas registradas`}
        showTotalBadge={false}
        series={[
          { label: locVoc.partyPlural, value: partiesQuery.data?.total ?? parties.length },
          { label: en ? 'Tasks' : 'Tareas', value: tasksQuery.data?.summary.openCount ?? tasks.length },
          { label: 'Deals', value: deals.length },
        ]}
      />

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
        <div className="flex flex-col rounded-xl border border-border bg-card shadow-xs">
          <div className="flex items-start justify-between gap-2 border-b border-border/70 p-4">
            <div className="space-y-0.5">
              <h2 className="text-sm font-semibold tracking-tight">{en ? `${locVoc.partyPlural} Tasks` : `Tareas de ${locVoc.partyPlural}`}</h2>
              <p className="text-xs text-muted-foreground">
                {en ? 'Review latest tasks linked to customers and jump straight to their record.' : 'Revisa las últimas tareas vinculadas a clientes y salta directo a su ficha.'}
              </p>
            </div>
            <button
              type="button"
              aria-label={en ? 'Refresh tasks' : 'Actualizar tareas'}
              onClick={() => void tasksQuery.refetch()}
              className="inline-flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
            >
              <RefreshCw className={`size-3.5 ${tasksQuery.isFetching ? 'animate-spin' : ''}`} />
            </button>
          </div>

          {tasks.length === 0 ? (
            <div className="p-4">
              <EmptyState size="sm" title={en ? 'No pending tasks' : 'Sin tareas pendientes'} actionLabel={en ? 'Create Task' : 'Crear Tarea'} onAction={() => onNavigate('/tasks')} />
            </div>
          ) : (
            <div className="divide-y divide-border/70">
              {tasks.map((task) => (
                <div key={task.id} className="space-y-1.5 px-4 py-3.5 transition-colors hover:bg-muted/35">
                  <div className="flex items-baseline justify-between gap-2">
                    <p className="truncate text-sm font-medium">{task.partyName ?? 'General'}</p>
                    <span className="shrink-0 text-[11px] text-muted-foreground tabular-nums">{formatEpochDate(task.createdAt, locale)}</span>
                  </div>
                  <p className="text-xs text-foreground">{task.title}</p>
                  <p className="text-[11px] font-medium text-muted-foreground">{formatInteractionKind(task.kind, locale)}</p>
                  <button type="button" onClick={() => onNavigate('/tasks')} className="inline-flex items-center gap-1 text-xs font-medium text-foreground hover:underline">
                    <span>{en ? 'View record' : 'Ver registro'}</span>
                    <ArrowUpRight className="size-3 text-muted-foreground" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="flex flex-col rounded-xl border border-border bg-card shadow-xs">
          <div className="flex items-start justify-between gap-2 border-b border-border/70 p-4">
            <div className="space-y-0.5">
              <h2 className="text-sm font-semibold tracking-tight">{en ? `New ${locVoc.partyPlural}` : `Nuevos ${locVoc.partyPlural}`}</h2>
              <p className="text-xs text-muted-foreground">
                {en ? 'Latest added accounts for quick follow-up.' : 'Últimos clientes agregados para seguimiento rápido.'}
              </p>
            </div>
            <button type="button" aria-label={en ? 'Refresh customers' : 'Actualizar clientes'} onClick={() => void partiesQuery.refetch()} className="inline-flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground">
              <RefreshCw className={`size-3.5 ${partiesQuery.isFetching ? 'animate-spin' : ''}`} />
            </button>
          </div>

          {parties.length === 0 ? (
            <div className="p-4"><EmptyState size="sm" title={en ? `No ${locVoc.partyPlural.toLowerCase()}` : `Sin ${locVoc.partyPlural.toLowerCase()}`} actionLabel={en ? `Go to ${locVoc.partyPlural}` : `Ir a ${locVoc.partyPlural}`} onAction={() => onNavigate('/parties')} /></div>
          ) : (
            <div className="divide-y divide-border/70">
              {parties.map((party) => (
                <div key={party.id} className="space-y-1.5 px-4 py-3.5 transition-colors hover:bg-muted/35">
                  <div className="flex items-baseline justify-between gap-2">
                    <p className="truncate text-sm font-medium">{party.displayName}</p>
                    <span className="shrink-0 text-[11px] text-muted-foreground tabular-nums">{formatEpochDate(party.createdAt, locale)}</span>
                  </div>
                  <p className="text-xs text-muted-foreground">{party.rolesMask.map((r) => formatPartyRole(r, locale)).join(', ')}</p>
                  <button type="button" onClick={() => onNavigate('/parties')} className="inline-flex items-center gap-1 text-xs font-medium text-foreground hover:underline">
                    <span>{en ? 'View record' : 'Ver registro'}</span><ArrowUpRight className="size-3 text-muted-foreground" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="flex flex-col rounded-xl border border-border bg-card shadow-xs">
          <div className="flex items-start justify-between gap-2 border-b border-border/70 p-4">
            <div className="space-y-0.5">
              <h2 className="text-sm font-semibold tracking-tight">{en ? 'New Opportunities' : 'Nuevas Oportunidades'}</h2>
              <p className="text-xs text-muted-foreground">{en ? 'Track recently created deals across your sales pipeline.' : 'Sigue los deals recién creados en tu pipeline comercial.'}</p>
            </div>
            <button type="button" aria-label={en ? 'Refresh deals' : 'Actualizar deals'} onClick={() => void dealsQuery.refetch()} className="inline-flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground">
              <RefreshCw className={`size-3.5 ${dealsQuery.isFetching ? 'animate-spin' : ''}`} />
            </button>
          </div>

          {deals.length === 0 ? (
            <div className="p-4"><EmptyState size="sm" title={en ? 'No opportunities yet' : 'Sin oportunidades aún'} actionLabel={en ? 'Go to Kanban Deals' : 'Ir a Kanban Deals'} onAction={() => onNavigate('/deals')} /></div>
          ) : (
            <div className="divide-y divide-border/70">
              {deals.map((deal) => (
                <div key={deal.id} className="space-y-1.5 px-4 py-3.5 transition-colors hover:bg-muted/35">
                  <div className="flex items-baseline justify-between gap-2">
                    <p className="truncate text-sm font-medium">{deal.title}</p>
                    <span className="shrink-0 text-[11px] text-muted-foreground tabular-nums">{formatEpochDate(deal.createdAt, locale)}</span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <StatusBadge label={formatDealOutcome(deal.outcome, en)} tone={outcomeTone(deal.outcome)} appearance="dot" />
                    <span className="font-mono text-xs font-medium tabular-nums">{formatMinorUnits(deal.valueMinor, deal.currency)}</span>
                  </div>
                  <button type="button" onClick={() => onNavigate('/deals')} className="inline-flex items-center gap-1 text-xs font-medium text-foreground hover:underline">
                    <span>{en ? 'View record' : 'Ver registro'}</span><ArrowUpRight className="size-3 text-muted-foreground" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
