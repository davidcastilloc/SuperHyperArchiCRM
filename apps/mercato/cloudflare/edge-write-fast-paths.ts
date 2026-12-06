import type { CloudflareD1Database, CloudflareExecutionContext } from '@open-mercato/cloudflare-runtime'
import { QUEUE_DRIVER_CONTRACT_VERSION } from '@open-mercato/queue/driver'
import type { CloudflareQueueWireMessage } from '@open-mercato/queue-provider-cloudflare'
import {
  buildOrgWhereClause,
  bumpTenantMutationEpoch,
  hasAllFeatures,
  hasApiKeyHeader,
  isExplicitlyEmptyOrgScope,
  isValidUuid,
  readCookieMap,
  resolveEdgePrincipal,
  resolveScopeFilterOrgIds,
  type EdgeFastPathEnv,
  type EdgeFastPathResult,
  type ResolvedEdgePrincipal,
} from './edge-fast-paths'

const MAX_FAST_WRITE_BYTES = 32_768
const INTERACTION_TYPES = new Set(['task', 'call', 'meeting', 'note'])
const INTERACTION_ALLOWED_KEYS = new Set([
  'entityId',
  'interactionType',
  'title',
  'body',
  'status',
  'occurredAt',
  'priority',
  'ownerUserId',
  'dealId',
])
const DEAL_ALLOWED_KEYS = new Set([
  'id',
  'pipelineStageId',
  'pipelineStage',
  'status',
  'probability',
  'expectedCloseAt',
])

export interface EdgeMutationSideEffectPayload {
  readonly mutationKind:
    | 'interaction.created'
    | 'interaction.deleted'
    | 'deal.updated'
    | 'dashboard.layout.saved'
  readonly resourceKind: string
  readonly resourceId: string
  readonly tenantId: string | null
  readonly organizationId: string | null
  readonly actorUserId: string
  readonly occurredAt: string
  readonly changes: Record<string, unknown>
}

function hasCustomFieldKeys(value: unknown): boolean {
  if (!value || typeof value !== 'object') return false
  if (Array.isArray(value)) return value.some(hasCustomFieldKeys)
  for (const [key, nested] of Object.entries(value as Record<string, unknown>)) {
    if (key === 'customFields' || key.startsWith('cf_') || key.startsWith('cfs_')) return true
    if (hasCustomFieldKeys(nested)) return true
  }
  return false
}

async function readClonedJsonBody(
  request: Request,
  allowEmpty = false,
): Promise<Record<string, unknown> | 'bail' | 'invalid'> {
  const lenHeader = request.headers.get('content-length')
  if (lenHeader && Number(lenHeader) > MAX_FAST_WRITE_BYTES) return 'bail'
  const text = await request.clone().text()
  if (text.length > MAX_FAST_WRITE_BYTES) return 'bail'
  if (text.trim().length === 0) return allowEmpty ? {} : 'invalid'
  try {
    const parsed = JSON.parse(text)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return 'invalid'
    if (hasCustomFieldKeys(parsed)) return 'bail'
    return parsed as Record<string, unknown>
  } catch {
    return 'invalid'
  }
}

async function dispatchMutationSideEffects(
  d1: CloudflareD1Database,
  env: EdgeFastPathEnv,
  payload: EdgeMutationSideEffectPayload,
): Promise<void> {
  const eventId = crypto.randomUUID()
  const envelope = { id: eventId, createdAt: payload.occurredAt, payload }
  const wireMsg: CloudflareQueueWireMessage = {
    version: QUEUE_DRIVER_CONTRACT_VERSION,
    queueName: 'edge_mutation:side_effects',
    encoded: JSON.stringify(envelope),
  }
  if (env.CRM_QUEUE) {
    try {
      await env.CRM_QUEUE.send(wireMsg, { contentType: 'json' })
      return
    } catch {
      // Fall through synchronously to D1 transactional outbox
    }
  }
  await d1
    .prepare(
      `CREATE TABLE IF NOT EXISTS _om_edge_mutation_outbox (
        id TEXT PRIMARY KEY,
        queue_name TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        created_at TEXT NOT NULL
      )`,
    )
    .run()
  await d1
    .prepare(
      `INSERT INTO _om_edge_mutation_outbox (id, queue_name, payload_json, created_at)
       VALUES (?, ?, ?, ?)`,
    )
    .bind(eventId, wireMsg.queueName, wireMsg.encoded, payload.occurredAt)
    .run()
}

async function buildFastWriteResult(params: {
  request: Request
  env: EdgeFastPathEnv
  ctx: CloudflareExecutionContext
  d1: CloudflareD1Database
  sideEffect: EdgeMutationSideEffectPayload
  status: number
  body: Record<string, unknown>
}): Promise<EdgeFastPathResult> {
  await dispatchMutationSideEffects(params.d1, params.env, params.sideEffect)
  const rawRes = Response.json(params.body, {
    status: params.status,
    headers: {
      'cache-control': 'private, no-store',
      'x-om-fast-path': 'd1-edge-write',
    },
  })
  const response = await bumpTenantMutationEpoch({
    request: params.request,
    env: params.env,
    ctx: params.ctx,
    response: rawRes,
  })
  return { response, slice: 'mercato-edge' }
}

function errorJson(error: string, status: number): EdgeFastPathResult {
  return {
    response: Response.json({ error }, { status, headers: { 'cache-control': 'private, no-store' } }),
    slice: 'mercato-edge',
  }
}

async function handleCreateInteraction(
  body: Record<string, unknown>,
  d1: CloudflareD1Database,
  principal: ResolvedEdgePrincipal,
  nowIso: string,
): Promise<{ status: number; body: Record<string, unknown>; sideEffect?: EdgeMutationSideEffectPayload } | 'bail'> {
  if (Object.keys(body).some((key) => !INTERACTION_ALLOWED_KEYS.has(key))) return 'bail'
  const entityId = typeof body.entityId === 'string' ? body.entityId.trim() : ''
  const interactionType = typeof body.interactionType === 'string' ? body.interactionType.trim() : ''
  if (interactionType === 'email') return 'bail'
  if (!isValidUuid(entityId) || !INTERACTION_TYPES.has(interactionType)) {
    return { status: 400, body: { error: 'Valid entityId and interactionType are required' } }
  }
  const orgIds = resolveScopeFilterOrgIds(principal)
  const orgClause = buildOrgWhereClause('organization_id', orgIds)
  const entity = await d1
    .prepare(
      `SELECT id, organization_id FROM customer_entities
       WHERE id = ? AND tenant_id = ?${orgClause.sql} AND deleted_at IS NULL LIMIT 1`,
    )
    .bind(entityId, principal.effectiveTenantId, ...orgClause.params)
    .first<{ id: string; organization_id: string }>()
  if (!entity) return { status: 404, body: { error: 'Customer entity not found' } }

  let dealId: string | null = null
  if (body.dealId !== undefined && body.dealId !== null) {
    const rawDealId = typeof body.dealId === 'string' ? body.dealId.trim() : ''
    if (!isValidUuid(rawDealId)) return { status: 400, body: { error: 'Invalid dealId' } }
    const deal = await d1
      .prepare(
        `SELECT id FROM customer_deals WHERE id = ? AND tenant_id = ?${orgClause.sql} AND deleted_at IS NULL LIMIT 1`,
      )
      .bind(rawDealId, principal.effectiveTenantId, ...orgClause.params)
      .first<{ id: string }>()
    if (!deal) return { status: 404, body: { error: 'Deal not found' } }
    dealId = deal.id
  }

  const id = crypto.randomUUID()
  const title = typeof body.title === 'string' ? body.title : null
  const textBody = typeof body.body === 'string' ? body.body : null
  const status = typeof body.status === 'string' && body.status.trim() ? body.status.trim() : 'planned'
  const occurredAt = typeof body.occurredAt === 'string' ? body.occurredAt : null
  const priority = typeof body.priority === 'number' && Number.isFinite(body.priority) ? body.priority : null
  const ownerUserId =
    typeof body.ownerUserId === 'string' && isValidUuid(body.ownerUserId) ? body.ownerUserId : null

  await d1
    .prepare(
      `INSERT INTO customer_interactions (
         id, organization_id, tenant_id, entity_id, interaction_type, title, body, status,
         occurred_at, priority, author_user_id, owner_user_id, deal_id, pinned, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`,
    )
    .bind(
      id, entity.organization_id, principal.effectiveTenantId, entity.id, interactionType,
      title, textBody, status, occurredAt, priority, principal.sub, ownerUserId, dealId, nowIso, nowIso,
    )
    .run()

  return {
    status: 201,
    body: { id },
    sideEffect: {
      mutationKind: 'interaction.created',
      resourceKind: 'customers.interaction',
      resourceId: id,
      tenantId: principal.effectiveTenantId,
      organizationId: entity.organization_id,
      actorUserId: principal.sub,
      occurredAt: nowIso,
      changes: { entityId: entity.id, interactionType, title, status },
    },
  }
}

async function handleUpdateDeal(
  body: Record<string, unknown>,
  d1: CloudflareD1Database,
  principal: ResolvedEdgePrincipal,
  nowIso: string,
): Promise<{ status: number; body: Record<string, unknown>; sideEffect?: EdgeMutationSideEffectPayload } | 'bail'> {
  if (body.status === 'won' || body.status === 'lost') return 'bail'
  const dealId = typeof body.id === 'string' ? body.id.trim() : ''
  if (!isValidUuid(dealId)) return { status: 400, body: { error: 'Valid deal id is required' } }
  if (
    body.probability !== undefined &&
    (typeof body.probability !== 'number' || !Number.isFinite(body.probability) || body.probability < 0 || body.probability > 100)
  ) {
    return { status: 400, body: { error: 'Probability must be between 0 and 100' } }
  }

  const orgClause = buildOrgWhereClause('organization_id', resolveScopeFilterOrgIds(principal))
  const deal = await d1
    .prepare(
      `SELECT id, organization_id, pipeline_stage_id, pipeline_stage FROM customer_deals
       WHERE id = ? AND tenant_id = ?${orgClause.sql} AND deleted_at IS NULL LIMIT 1`,
    )
    .bind(dealId, principal.effectiveTenantId, ...orgClause.params)
    .first<{ id: string; organization_id: string; pipeline_stage_id: string | null; pipeline_stage: string | null }>()
  if (!deal) return { status: 404, body: { error: 'Deal not found' } }

  const sets: string[] = ['updated_at = ?']
  const binds: unknown[] = [nowIso]
  let newStageId: string | null = null
  let newStageLabel: string | null = null
  if (body.pipelineStageId !== undefined) {
    if (body.pipelineStageId === null) {
      sets.push('pipeline_stage_id = NULL')
    } else {
      const sid = typeof body.pipelineStageId === 'string' ? body.pipelineStageId.trim() : ''
      if (!isValidUuid(sid)) return { status: 400, body: { error: 'Invalid pipelineStageId' } }
      const stage = await d1
        .prepare(
          `SELECT id, name, pipeline_id FROM customer_pipeline_stages
           WHERE id = ? AND tenant_id = ?${orgClause.sql} LIMIT 1`,
        )
        .bind(sid, principal.effectiveTenantId, ...orgClause.params)
        .first<{ id: string; name: string; pipeline_id: string }>()
      if (!stage) return { status: 400, body: { error: 'Pipeline stage not found' } }
      sets.push('pipeline_stage_id = ?', 'pipeline_id = ?')
      binds.push(stage.id, stage.pipeline_id)
      newStageId = stage.id
      newStageLabel = stage.name
      if (body.pipelineStage === undefined) {
        sets.push('pipeline_stage = ?')
        binds.push(stage.name)
      }
    }
  }
  if (typeof body.pipelineStage === 'string') { sets.push('pipeline_stage = ?'); binds.push(body.pipelineStage) }
  if (typeof body.status === 'string') { sets.push('status = ?'); binds.push(body.status) }
  if (typeof body.probability === 'number') { sets.push('probability = ?'); binds.push(body.probability) }
  if (body.expectedCloseAt === null || typeof body.expectedCloseAt === 'string') {
    sets.push('expected_close_at = ?'); binds.push(body.expectedCloseAt)
  }

  await d1
    .prepare(
      `UPDATE customer_deals SET ${sets.join(', ')}
       WHERE id = ? AND tenant_id = ?${orgClause.sql} AND deleted_at IS NULL`,
    )
    .bind(...binds, deal.id, principal.effectiveTenantId, ...orgClause.params)
    .run()

  if (newStageId && newStageId !== deal.pipeline_stage_id) {
    try {
      await d1
        .prepare(
          `INSERT INTO customer_deal_stage_transitions (
             id, organization_id, tenant_id, deal_id, stage_id, stage_label,
             from_stage_id, from_stage_label, entered_at, transitioned_by_user_id, created_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(deal_id, stage_id) DO UPDATE SET entered_at = excluded.entered_at`,
        )
        .bind(
          crypto.randomUUID(), deal.organization_id, principal.effectiveTenantId, deal.id,
          newStageId, newStageLabel ?? '', deal.pipeline_stage_id, deal.pipeline_stage,
          nowIso, principal.sub, nowIso,
        )
        .run()
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      if (!/no such table:\s*customer_deal_stage_transitions/i.test(msg)) throw err
    }
  }

  return {
    status: 200,
    body: { ok: true, id: deal.id },
    sideEffect: {
      mutationKind: 'deal.updated',
      resourceKind: 'customers.deal',
      resourceId: deal.id,
      tenantId: principal.effectiveTenantId,
      organizationId: deal.organization_id,
      actorUserId: principal.sub,
      occurredAt: nowIso,
      changes: body,
    },
  }
}

export async function tryServeEdgeWriteFastPath(params: {
  request: Request
  env: EdgeFastPathEnv
  ctx: CloudflareExecutionContext
}): Promise<EdgeFastPathResult | null> {
  const { request, env, ctx } = params
  const method = request.method.toUpperCase()
  const url = new URL(request.url)
  const pathname = url.pathname

  const isInteractions = pathname === '/api/customers/interactions' && (method === 'POST' || method === 'DELETE')
  const isDeals = pathname === '/api/customers/deals' && (method === 'PUT' || method === 'PATCH')
  const isLayout = pathname === '/api/dashboards/layout' && (method === 'PUT' || method === 'POST')
  if (!isInteractions && !isDeals && !isLayout) return null
  if (env.TENANT_DATA_ENCRYPTION === 'true' || hasApiKeyHeader(request) || !env.CRM_DB || !env.JWT_SECRET) {
    return null
  }

  let body: Record<string, unknown> = {}
  if (method !== 'DELETE' || !url.searchParams.get('id')) {
    const parsed = await readClonedJsonBody(request, method === 'DELETE')
    if (parsed === 'bail') return null
    if (parsed === 'invalid') return errorJson('Invalid JSON body', 400)
    body = parsed
  }
  if (isInteractions && method === 'POST' && (Object.keys(body).some((k) => !INTERACTION_ALLOWED_KEYS.has(k)) || body.interactionType === 'email')) {
    return null
  }
  if (isDeals && (Object.keys(body).some((key) => !DEAL_ALLOWED_KEYS.has(key)) || body.status === 'won' || body.status === 'lost')) {
    return null
  }

  const cookies = readCookieMap(request.headers.get('cookie'))
  const resolved = await resolveEdgePrincipal({ request, env, cookies })
  if (resolved === 'unsupported') return null
  const principal = resolved.principal
  if (!principal) return errorJson('Unauthorized', 401)

  const requiredFeature = isInteractions
    ? 'customers.interactions.manage'
    : isDeals
      ? 'customers.deals.manage'
      : 'dashboards.configure'
  if (!hasAllFeatures(principal.features, [requiredFeature], principal.isSuperAdmin)) {
    return errorJson('Forbidden', 403)
  }
  if (isExplicitlyEmptyOrgScope(principal) || !principal.effectiveTenantId) {
    return errorJson('Organization and tenant context required', isExplicitlyEmptyOrgScope(principal) ? 403 : 400)
  }

  const d1 = resolved.tenantDb ?? env.CRM_DB
  const nowIso = new Date().toISOString()

  if (isInteractions && method === 'POST') {
    const res = await handleCreateInteraction(body, d1, principal, nowIso)
    if (res === 'bail') return null
    return res.sideEffect
      ? buildFastWriteResult({ request, env, ctx, d1, sideEffect: res.sideEffect, status: res.status, body: res.body })
      : errorJson(String(res.body.error), res.status)
  }

  if (isInteractions && method === 'DELETE') {
    const id = (url.searchParams.get('id') ?? (typeof body.id === 'string' ? body.id : '')).trim()
    if (!isValidUuid(id)) return errorJson('Valid id is required', 400)
    const orgClause = buildOrgWhereClause('organization_id', resolveScopeFilterOrgIds(principal))
    const row = await d1
      .prepare(
        `SELECT id, interaction_type, visibility, author_user_id, scheduled_at
         FROM customer_interactions WHERE id = ? AND tenant_id = ?${orgClause.sql} AND deleted_at IS NULL LIMIT 1`,
      )
      .bind(id, principal.effectiveTenantId, ...orgClause.params)
      .first<{ id: string; interaction_type: string; visibility: string | null; author_user_id: string | null; scheduled_at: string | null }>()
    if (!row) return errorJson('Interaction not found', 404)
    if (row.interaction_type === 'email' || row.scheduled_at !== null) return null

    const delRes = await d1
      .prepare(
        `UPDATE customer_interactions SET deleted_at = ?, updated_at = ?
         WHERE id = ? AND tenant_id = ?${orgClause.sql} AND deleted_at IS NULL`,
      )
      .bind(nowIso, nowIso, id, principal.effectiveTenantId, ...orgClause.params)
      .run()
    if ((delRes.meta?.changes ?? 0) === 0) return errorJson('Interaction not found', 404)
    return buildFastWriteResult({
      request, env, ctx, d1, status: 200, body: { ok: true },
      sideEffect: {
        mutationKind: 'interaction.deleted', resourceKind: 'customers.interaction', resourceId: id,
        tenantId: principal.effectiveTenantId, organizationId: principal.effectiveOrgId,
        actorUserId: principal.sub, occurredAt: nowIso, changes: { deletedAt: nowIso },
      },
    })
  }

  if (isDeals) {
    const res = await handleUpdateDeal(body, d1, principal, nowIso)
    if (res === 'bail') return null
    return res.sideEffect
      ? buildFastWriteResult({ request, env, ctx, d1, sideEffect: res.sideEffect, status: res.status, body: res.body })
      : errorJson(String(res.body.error), res.status)
  }

  if (!Array.isArray(body.items)) return errorJson('Invalid layout payload', 400)
  const seen = new Set<string>()
  const normalizedItems = body.items
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
    .filter((item) => typeof item.id === 'string' && item.id && typeof item.widgetId === 'string' && item.widgetId)
    .filter((item) => (seen.has(String(item.id)) ? false : (seen.add(String(item.id)), true)))
    .map((item, idx) => ({
      id: String(item.id),
      widgetId: String(item.widgetId),
      order: idx,
      priority: idx,
      size: typeof item.size === 'string' ? item.size : 'md',
      ...(item.settings !== undefined ? { settings: item.settings } : {}),
    }))

  const orgFilter = principal.effectiveOrgId ? 'organization_id = ?' : 'organization_id IS NULL'
  const existing = await d1
    .prepare(
      `SELECT id FROM dashboard_layouts WHERE user_id = ? AND tenant_id = ? AND ${orgFilter} LIMIT 1`,
    )
    .bind(
      principal.sub,
      principal.effectiveTenantId,
      ...(principal.effectiveOrgId ? [principal.effectiveOrgId] : []),
    )
    .first<{ id: string }>()

  const layoutJson = JSON.stringify(normalizedItems)
  const layoutId = existing?.id ?? crypto.randomUUID()
  if (existing) {
    await d1
      .prepare('UPDATE dashboard_layouts SET layout_json = ?, updated_at = ?, deleted_at = NULL WHERE id = ?')
      .bind(layoutJson, nowIso, layoutId)
      .run()
  } else {
    await d1
      .prepare(
        `INSERT INTO dashboard_layouts (id, user_id, tenant_id, organization_id, layout_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(layoutId, principal.sub, principal.effectiveTenantId, principal.effectiveOrgId, layoutJson, nowIso, nowIso)
      .run()
  }

  return buildFastWriteResult({
    request, env, ctx, d1, status: 200, body: { ok: true },
    sideEffect: {
      mutationKind: 'dashboard.layout.saved', resourceKind: 'dashboards.layout', resourceId: layoutId,
      tenantId: principal.effectiveTenantId, organizationId: principal.effectiveOrgId,
      actorUserId: principal.sub, occurredAt: nowIso, changes: { itemCount: normalizedItems.length },
    },
  })
}
