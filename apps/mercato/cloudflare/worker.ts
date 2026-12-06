import 'reflect-metadata'
import { randomUUID } from 'node:crypto'
import {
  EdgeDirectoryRepository,
  normalizeEdgeHostname,
  requireCloudflareBinding,
  runWithCloudflareContext,
  type CloudflareExecutionContext,
  type OpenMercatoCloudflareEnv,
} from '@open-mercato/cloudflare-runtime'
import { Organization, Tenant } from '@open-mercato/core/modules/directory/data/entities'
import {
  createCloudflareD1MikroOrm,
  type CloudflareD1Driver,
  type D1DatabaseBindingLike,
} from '@open-mercato/shared/lib/db/d1'
import type { MikroORM } from '@mikro-orm/core'
import { mercatoWebCompiledFunctions } from './compiled-functions'

const contextBoundD1: D1DatabaseBindingLike = {
  prepare(query) {
    return requireCloudflareBinding('CRM_DB').prepare(query)
  },
  batch(statements) {
    return requireCloudflareBinding('CRM_DB').batch(statements as never)
  },
  exec(query) {
    return requireCloudflareBinding('CRM_DB').exec(query)
  },
}

let warmDirectoryOrmPromise: Promise<MikroORM<CloudflareD1Driver>> | null = null

function getWarmDirectoryOrm(): Promise<MikroORM<CloudflareD1Driver>> {
  if (!warmDirectoryOrmPromise) {
    warmDirectoryOrmPromise = createCloudflareD1MikroOrm({
      d1: contextBoundD1,
      entities: [Tenant, Organization],
      compiledFunctions: mercatoWebCompiledFunctions,
    }).catch((err) => {
      warmDirectoryOrmPromise = null
      throw err
    })
  }
  return warmDirectoryOrmPromise
}

interface CreateCrmDealRequest {
  readonly tenantName?: string
  readonly organizationName?: string
  readonly companyName?: string
  readonly dealTitle?: string
  readonly amountUsd?: number
  readonly stage?: 'discovery' | 'qualification' | 'proposal' | 'negotiation'
}

function renderDashboardHtml(): string {
  return `<!doctype html>
<html lang="es">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Open Mercato v0.11.0 — 100% Cloudflare D1 Serverless AI CRM</title>
  <style>
    :root { color-scheme: dark; }
    * { box-sizing: border-box; }
    body { margin: 0; font-family: Inter, system-ui, -apple-system, sans-serif; background: #070b14; color: #e2e8f0; padding: 32px; }
    .wrap { max-width: 1180px; margin: 0 auto; }
    .top { display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; margin-bottom: 24px; }
    h1 { margin: 0 0 6px; font-size: 24px; color: #f8fafc; }
    .sub { color: #94a3b8; font-size: 14px; }
    .pill { background: #064e3b; color: #6ee7b7; border: 1px solid #059669; padding: 6px 12px; border-radius: 999px; font-size: 12px; font-weight: 700; white-space: nowrap; }
    .stats { display: grid; grid-template-columns: repeat(4, 1fr); gap: 14px; margin-bottom: 24px; }
    .stat { background: #0f172a; border: 1px solid #1e293b; border-radius: 12px; padding: 16px; }
    .stat-label { font-size: 12px; color: #94a3b8; text-transform: uppercase; letter-spacing: 0.04em; }
    .stat-val { font-size: 26px; font-weight: 700; color: #38bdf8; margin-top: 6px; }
    .grid { display: grid; grid-template-columns: 380px 1fr; gap: 20px; }
    .card { background: #0f172a; border: 1px solid #1e293b; border-radius: 12px; padding: 20px; }
    h2 { margin: 0 0 14px; font-size: 16px; color: #f1f5f9; }
    label { display: block; font-size: 12px; color: #94a3b8; margin-bottom: 4px; margin-top: 10px; }
    input, select { width: 100%; padding: 9px 11px; border-radius: 8px; border: 1px solid #334155; background: #020617; color: #f8fafc; font-size: 14px; }
    button { margin-top: 16px; width: 100%; padding: 11px 16px; border-radius: 8px; border: none; background: #0284c7; color: #fff; font-weight: 600; font-size: 14px; cursor: pointer; }
    button:hover { background: #0369a1; }
    table { width: 100%; border-collapse: collapse; font-size: 13px; }
    th, td { text-align: left; padding: 10px 8px; border-bottom: 1px solid #1e293b; }
    th { color: #94a3b8; font-weight: 600; font-size: 12px; text-transform: uppercase; }
    .prob { background: #1e3a8a; color: #93c5fd; padding: 2px 8px; border-radius: 999px; font-weight: 600; font-size: 12px; }
    pre { background: #020617; border: 1px solid #1e293b; border-radius: 8px; padding: 12px; font-size: 12px; color: #a7f3d0; overflow-x: auto; margin-top: 16px; }
  </style>
</head>
<body>
  <div class="wrap">
    <div class="top">
      <div>
        <h1>Open Mercato v0.11.0 — Serverless AI CRM on Cloudflare D1</h1>
        <div class="sub">100% Cloudflare Native OLTP (MikroORM v7 + Cloudflare D1 open-mercato-d1 • Zero PostgreSQL • Agents SDK Service Binding)</div>
      </div>
      <div class="pill" id="engine-pill">D1 Engine: Loading...</div>
    </div>

    <div class="stats">
      <div class="stat"><div class="stat-label">D1 Active Tables</div><div class="stat-val" id="stat-tables">-</div></div>
      <div class="stat"><div class="stat-label">Tenants (MikroORM)</div><div class="stat-val" id="stat-tenants">-</div></div>
      <div class="stat"><div class="stat-label">Organizations</div><div class="stat-val" id="stat-orgs">-</div></div>
      <div class="stat"><div class="stat-label">CRM Deals in D1</div><div class="stat-val" id="stat-deals">-</div></div>
    </div>

    <div class="grid">
      <div class="card">
        <h2>Crear Deal Multi-Tenant + Scoring IA (D1 + DO)</h2>
        <label>Tenant</label>
        <input id="inp-tenant" value="PC911 Global Cloud" />
        <label>Organización</label>
        <input id="inp-org" value="LATAM Enterprise Division" />
        <label>Cliente (CustomerEntity)</label>
        <input id="inp-company" value="Grupo Financiero Andino" />
        <label>Título del Deal (CustomerDeal)</label>
        <input id="inp-title" value="Licencia Anual AI CRM Edge (300 seats)" />
        <label>Monto USD</label>
        <input id="inp-amount" type="number" value="96000" />
        <label>Etapa Pipeline</label>
        <select id="inp-stage">
          <option value="negotiation" selected>Negotiation</option>
          <option value="proposal">Proposal</option>
          <option value="qualification">Qualification</option>
          <option value="discovery">Discovery</option>
        </select>
        <button id="btn-create-deal">Guardar en Cloudflare D1 + Evaluar con DealPipelineAgent</button>
      </div>

      <div class="card">
        <h2>Deals Persistidos en Cloudflare D1 (open-mercato-d1)</h2>
        <table>
          <thead>
            <tr>
              <th>Deal</th>
              <th>Etapa</th>
              <th>Valor</th>
              <th>Win Prob (AI Agent)</th>
              <th>Tenant ID</th>
            </tr>
          </thead>
          <tbody id="deals-tbody">
            <tr><td colspan="5">Cargando desde Cloudflare D1...</td></tr>
          </tbody>
        </table>
        <pre id="last-receipt">// Recibo JSON en vivo desde Cloudflare D1 + mercato-agents...</pre>
      </div>
    </div>
  </div>

  <script>
    async function refreshOverview() {
      const res = await fetch('/api/crm/overview');
      const data = await res.json();
      document.getElementById('engine-pill').textContent = 'D1 Ready • ' + data.databaseName + ' (' + data.tableCount + ' tables)';
      document.getElementById('stat-tables').textContent = String(data.tableCount);
      document.getElementById('stat-tenants').textContent = String(data.tenants.length);
      document.getElementById('stat-orgs').textContent = String(data.organizations.length);
      document.getElementById('stat-deals').textContent = String(data.deals.length);

      const tbody = document.getElementById('deals-tbody');
      if (!data.deals.length) {
        tbody.innerHTML = '<tr><td colspan="5">Sin deals aún. Crea el primero a la izquierda.</td></tr>';
      } else {
        tbody.innerHTML = data.deals.map((d) => (
          '<tr>' +
          '<td>' + d.title + '</td>' +
          '<td>' + (d.pipeline_stage || d.status) + '</td>' +
          '<td>$' + Number(d.value_amount || 0).toLocaleString('en-US') + ' ' + (d.value_currency || 'USD') + '</td>' +
          '<td><span class="prob">' + (d.probability ?? 50) + '%</span></td>' +
          '<td><code>' + String(d.tenant_id).slice(0, 8) + '…</code></td>' +
          '</tr>'
        )).join('');
      }
      return data;
    }

    document.getElementById('btn-create-deal').addEventListener('click', async () => {
      const btn = document.getElementById('btn-create-deal');
      btn.disabled = true;
      btn.textContent = 'Persistiendo en D1 + Evaluando en mercato-agents...';
      try {
        const res = await fetch('/api/crm/deals', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            tenantName: document.getElementById('inp-tenant').value,
            organizationName: document.getElementById('inp-org').value,
            companyName: document.getElementById('inp-company').value,
            dealTitle: document.getElementById('inp-title').value,
            amountUsd: Number(document.getElementById('inp-amount').value),
            stage: document.getElementById('inp-stage').value,
          }),
        });
        const receipt = await res.json();
        document.getElementById('last-receipt').textContent = JSON.stringify(receipt, null, 2);
        await refreshOverview();
      } finally {
        btn.disabled = false;
        btn.textContent = 'Guardar en Cloudflare D1 + Evaluar con DealPipelineAgent';
      }
    });

    refreshOverview();
  </script>
</body>
</html>`
}

export const mercatoWebWorker = {
  async fetch(
    request: Request,
    env: OpenMercatoCloudflareEnv,
    ctx: CloudflareExecutionContext,
  ): Promise<Response> {
    const url = new URL(request.url)
    const hostname = normalizeEdgeHostname(request.headers.get('host') ?? url.hostname)

    if (url.pathname === '/favicon.ico') {
      return new Response(null, { status: 204 })
    }

    return runWithCloudflareContext({ env, ctx, metadata: { hostname } }, async () => {
      const d1 = env.CRM_DB
      if (!d1) {
        return Response.json({ error: 'Missing CRM_DB Cloudflare D1 binding' }, { status: 503 })
      }

      if (url.pathname === '/health') {
        const tableRow = await d1
          .prepare("SELECT count(*) AS table_count FROM sqlite_master WHERE type = 'table'")
          .first<{ table_count: number }>()
        return Response.json({
          status: 'ok',
          worker: 'mercato-web',
          database: 'cloudflare-d1',
          databaseName: 'open-mercato-d1',
          postgresRequired: false,
          tableCount: Number(tableRow?.table_count ?? 0),
        })
      }

      if (request.method === 'GET' && url.pathname === '/api/crm/overview') {
        const orm = await getWarmDirectoryOrm()
        const em = orm.em.fork()
        const tenants = await em.find(Tenant, { deletedAt: null }, { limit: 20 })
        const organizations = await em.find(Organization, { deletedAt: null }, { limit: 20 })
        const tableRow = await d1
          .prepare("SELECT count(*) AS table_count FROM sqlite_master WHERE type = 'table'")
          .first<{ table_count: number }>()
        const dealsRes = await d1
          .prepare(
            `SELECT id, tenant_id, organization_id, title, status, pipeline_stage, value_amount, value_currency, probability, created_at
             FROM customer_deals
             WHERE deleted_at IS NULL
             ORDER BY created_at DESC
             LIMIT 25`,
          )
          .all()

        return Response.json({
          database: 'cloudflare-d1',
          databaseName: 'open-mercato-d1',
          tableCount: Number(tableRow?.table_count ?? 0),
          tenants: tenants.map((t) => ({ id: t.id, name: t.name, isActive: t.isActive })),
          organizations: organizations.map((o) => ({
            id: o.id,
            name: o.name,
            slug: o.slug,
            tenantId: o.tenant.id,
          })),
          deals: dealsRes.results,
        })
      }

      if (request.method === 'POST' && url.pathname === '/api/crm/deals') {
        let body: CreateCrmDealRequest
        try {
          body = (await request.json()) as CreateCrmDealRequest
        } catch {
          return Response.json({ error: 'Invalid JSON payload' }, { status: 400 })
        }

        const tenantName = (body.tenantName ?? 'PC911 Global Cloud').trim()
        const orgName = (body.organizationName ?? 'LATAM Enterprise').trim()
        const companyName = (body.companyName ?? 'Enterprise Customer').trim()
        const dealTitle = (body.dealTitle ?? 'Cloudflare D1 CRM Deal').trim()
        const amountUsd = Number.isFinite(body.amountUsd) ? Number(body.amountUsd) : 50_000
        const stage = body.stage ?? 'negotiation'

        const orm = await getWarmDirectoryOrm()
        const em = orm.em.fork()
        let tenant = await em.findOne(Tenant, { name: tenantName, deletedAt: null })
        if (!tenant) {
          tenant = em.create(Tenant, {
            id: randomUUID(),
            name: tenantName,
            isActive: true,
            createdAt: new Date(),
            updatedAt: new Date(),
          })
          em.persist(tenant)
          await em.flush()
        }

        const slug = orgName
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-|-$/g, '')
        let organization = await em.findOne(Organization, {
          tenant,
          slug,
          deletedAt: null,
        })
        if (!organization) {
          organization = em.create(Organization, {
            id: randomUUID(),
            tenant,
            name: orgName,
            slug,
            logoPreserveAspectRatio: false,
            isActive: true,
            parentId: null,
            rootId: null,
            treePath: null,
            depth: 0,
            ancestorIds: [],
            childIds: [],
            descendantIds: [],
            createdAt: new Date(),
            updatedAt: new Date(),
          })
          em.persist(organization)
          await em.flush()
        }

        // Register custom hostname route in CRM_EDGE_DIRECTORY if available
        if (env.CRM_EDGE_DIRECTORY && hostname) {
          const directory = new EdgeDirectoryRepository(env.CRM_EDGE_DIRECTORY)
          await directory.upsertCustomDomain({
            hostname,
            tenantId: tenant.id,
            organizationId: organization.id,
            status: 'active',
          })
        }

        const nowIso = new Date().toISOString()
        const customerId = randomUUID()
        const dealId = randomUUID()

        await d1
          .prepare(
            `INSERT INTO customer_entities (id, organization_id, tenant_id, kind, display_name, status, is_active, created_at, updated_at)
             VALUES (?, ?, ?, 'company', ?, 'active', 1, ?, ?)`,
          )
          .bind(customerId, organization.id, tenant.id, companyName, nowIso, nowIso)
          .run()

        // Score deal via Service Binding RPC to mercato-agents DealPipelineAgent Durable Object
        let winProbability = 72
        let agentEvaluation: unknown = null
        if (env.AGENTS_SERVICE) {
          const agentRes = await env.AGENTS_SERVICE.fetch(
            new Request(`https://agents.internal/agents/deal-pipeline/${dealId}/rpc`, {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({
                method: 'evaluateDeal',
                args: [
                  {
                    tenantId: tenant.id,
                    dealId,
                    stage,
                    amountUsd,
                    daysSinceLastTouch: 2,
                    positiveSignals: 3,
                    followUpInHours: 24,
                  },
                ],
              }),
            }),
          )
          if (agentRes.ok) {
            const parsed = (await agentRes.json()) as {
              result?: { winProbability?: number }
            }
            agentEvaluation = parsed.result ?? null
            if (typeof parsed.result?.winProbability === 'number') {
              winProbability = parsed.result.winProbability
            }
          }
        }

        await d1
          .prepare(
            `INSERT INTO customer_deals (id, organization_id, tenant_id, title, status, pipeline_stage, value_amount, value_currency, probability, created_at, updated_at)
             VALUES (?, ?, ?, ?, 'open', ?, ?, 'USD', ?, ?, ?)`,
          )
          .bind(
            dealId,
            organization.id,
            tenant.id,
            dealTitle,
            stage,
            amountUsd,
            winProbability,
            nowIso,
            nowIso,
          )
          .run()

        return Response.json(
          {
            persistedIn: 'cloudflare-d1 (open-mercato-d1)',
            ormDriver: 'CloudflareD1Driver (MikroORM v7 + Kysely D1)',
            tenant: { id: tenant.id, name: tenant.name },
            organization: { id: organization.id, name: organization.name, slug: organization.slug },
            customerEntity: { id: customerId, displayName: companyName, kind: 'company' },
            deal: {
              id: dealId,
              title: dealTitle,
              stage,
              amountUsd,
              winProbability,
            },
            agentEvaluation,
          },
          { status: 201 },
        )
      }

      if (request.method === 'GET' && url.pathname === '/') {
        return new Response(renderDashboardHtml(), {
          headers: { 'content-type': 'text/html; charset=utf-8' },
        })
      }

      return Response.json({ error: 'Not Found' }, { status: 404 })
    })
  },
}

export default mercatoWebWorker
