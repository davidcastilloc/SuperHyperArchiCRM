import {
  runWithCloudflareContext,
  type CloudflareDurableObjectNamespace,
  type CloudflareExecutionContext,
  type OpenMercatoCloudflareEnv,
} from '@open-mercato/cloudflare-runtime'
import { CrmCopilotAgent } from './agents/crm-copilot.agent'
import { DealPipelineAgent } from './agents/deal-pipeline.agent'
import { DocumentCollabDO } from './agents/document-collab.do'
import { InboxEnrichmentWorkflow, InboxOpsTriageAgent } from './agents/inbox-triage.agent'
import { ensureDefaultD1CrmMcpTools } from './mcp/d1-crm-tools'
import { handleEdgeMcpRequest } from './mcp/edge-mcp-handler'

export {
  CrmCopilotAgent,
  type CopilotMessage,
  type CrmCopilotState,
  type ListAuthorizedToolsInput,
  type ResumeStreamInput,
  type ResumedStreamResult,
} from './agents/crm-copilot.agent'
export {
  DealPipelineAgent,
  type DealPipelineState,
  type DealStage,
  type EvaluateDealInput,
} from './agents/deal-pipeline.agent'
export { DocumentCollabDO, type StoredCollabUpdate } from './agents/document-collab.do'
export {
  InboxEnrichmentWorkflow,
  InboxOpsTriageAgent,
  type InboxIntent,
  type InboxTriageState,
  type InboxTriageStatus,
  type InboxUrgency,
  type TriageInboundMessageInput,
} from './agents/inbox-triage.agent'
export { handleEdgeMcpRequest } from './mcp/edge-mcp-handler'
export {
  StatefulCrmAgent,
  callable,
  type AgentDurableStorage,
  type AgentSqlStateContext,
  type AgentSqlStorage,
} from './runtime/agent-base'
export {
  authorizeAgentToolFeatures,
  bindAgentToolRuntime,
  defaultAgentFeatureAuthorizer,
  getActiveAgentToolRegistry,
  registerAgentMcpTool,
  resetAgentToolRuntime,
  type AgentFeatureAuthorizer,
  type AgentMcpToolContext,
  type AgentMcpToolDefinition,
  type AgentMcpToolSchema,
  type ExternalToolRegistryLike,
} from './runtime/tool-port'

const AGENT_NAMESPACE_BY_SLUG: Readonly<Record<string, string>> = {
  'crm-copilot': 'CrmCopilotAgent',
  'inbox-triage': 'InboxOpsTriageAgent',
  'deal-pipeline': 'DealPipelineAgent',
  'document-collab': 'DocumentCollabDO',
}

async function routeAgentHttpRequest(
  request: Request,
  env: OpenMercatoCloudflareEnv,
): Promise<Response | null> {
  const url = new URL(request.url)
  const segments = url.pathname.split('/').filter(Boolean)
  if (segments[0] !== 'agents' || segments.length < 3) return null

  const slug = segments[1] ?? ''
  const instanceName = decodeURIComponent(segments[2] ?? '')
  const bindingName = AGENT_NAMESPACE_BY_SLUG[slug]
  if (!bindingName || !instanceName) return null

  const namespace = env[bindingName] as CloudflareDurableObjectNamespace | undefined
  if (!namespace || typeof namespace.idFromName !== 'function') {
    return Response.json({ error: `Agent binding "${bindingName}" not configured` }, { status: 503 })
  }

  const stub =
    typeof namespace.getByName === 'function'
      ? namespace.getByName(instanceName)
      : namespace.get(namespace.idFromName(instanceName))

  const forwardedPath = '/' + segments.slice(3).join('/')
  const forwardedUrl = new URL(forwardedPath + url.search, url.origin)
  return stub.fetch(new Request(forwardedUrl, request))
}

export const agentsWorker = {
  async fetch(
    request: Request,
    env: OpenMercatoCloudflareEnv,
    ctx: CloudflareExecutionContext,
  ): Promise<Response> {
    return runWithCloudflareContext({ env, ctx }, async () => {
      const url = new URL(request.url)
      if (url.pathname === '/health') {
        return Response.json({
          status: 'ok',
          worker: 'mercato-agents',
          database: env.CRM_DB ? 'cloudflare-d1' : 'unconfigured',
        })
      }
      if (url.pathname === '/mcp') {
        ensureDefaultD1CrmMcpTools()
        return handleEdgeMcpRequest(request, env)
      }
      const routed = await routeAgentHttpRequest(request, env)
      if (routed) return routed
      return Response.json({ error: 'Not Found' }, { status: 404 })
    })
  },
}

export default agentsWorker
