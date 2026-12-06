import { getCloudflareContextOrNull } from '@open-mercato/cloudflare-runtime'
import { z } from 'zod'
import { getActiveAgentToolRegistry, registerAgentMcpTool } from '../runtime/tool-port'

export function ensureDefaultD1CrmMcpTools(): void {
  const registry = getActiveAgentToolRegistry()
  if (!registry.getTool('crm_d1_deals_list')) {
    registerAgentMcpTool({
      name: 'crm_d1_deals_list',
      description: 'Lists multi-tenant CRM deals directly from Cloudflare D1 (open-mercato-d1)',
      inputSchema: z.object({
        status: z.string().optional(),
        limit: z.number().int().min(1).max(50).optional(),
      }),
      requiredFeatures: ['customers.deals.view'],
      handler: async (rawInput, ctx) => {
        const input = rawInput as { status?: string; limit?: number }
        const cf = getCloudflareContextOrNull()
        const d1 = cf?.env.CRM_DB
        if (!d1 || !ctx.tenantId) {
          return { deals: [], source: 'cloudflare-d1', tenantId: ctx.tenantId }
        }
        const safeLimit = input.limit ?? 20
        if (input.status) {
          const res = await d1
            .prepare(
              `SELECT id, title, status, pipeline_stage, value_amount, value_currency, probability, created_at
               FROM customer_deals
               WHERE tenant_id = ? AND status = ? AND deleted_at IS NULL
               ORDER BY created_at DESC
               LIMIT ?`,
            )
            .bind(ctx.tenantId, input.status, safeLimit)
            .all()
          return { deals: res.results, source: 'cloudflare-d1', tenantId: ctx.tenantId }
        }
        const res = await d1
          .prepare(
            `SELECT id, title, status, pipeline_stage, value_amount, value_currency, probability, created_at
             FROM customer_deals
             WHERE tenant_id = ? AND deleted_at IS NULL
             ORDER BY created_at DESC
             LIMIT ?`,
          )
          .bind(ctx.tenantId, safeLimit)
          .all()
        return { deals: res.results, source: 'cloudflare-d1', tenantId: ctx.tenantId }
      },
    })
  }
}
