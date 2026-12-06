import {
  EdgeDirectoryRepository,
  type OpenMercatoCloudflareEnv,
} from '@open-mercato/cloudflare-runtime'
import {
  authorizeAgentToolFeatures,
  getActiveAgentToolRegistry,
} from '../runtime/tool-port'

type JsonRpcRequest = {
  readonly jsonrpc?: string
  readonly id?: string | number | null
  readonly method?: string
  readonly params?: Record<string, unknown>
}

function extractBearerKeyPrefix(authHeader: string | null): string | null {
  if (!authHeader) return null
  const match = /^Bearer\s+([A-Za-z0-9_-]{6,32})\.[A-Za-z0-9._-]+$/i.exec(authHeader.trim())
  return match?.[1] ?? null
}

function parseGrantedFeaturesHeader(raw: string | null): string[] {
  if (!raw) return []
  return raw
    .split(',')
    .map((token) => token.trim())
    .filter((token) => token.length > 0)
}

export async function handleEdgeMcpRequest(
  request: Request,
  env: OpenMercatoCloudflareEnv,
): Promise<Response> {
  if (request.method !== 'POST') {
    return Response.json({ error: 'Method Not Allowed' }, { status: 405 })
  }

  const keyPrefix = extractBearerKeyPrefix(request.headers.get('authorization'))
  if (!keyPrefix || !env.CRM_EDGE_DIRECTORY) {
    return Response.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const directory = new EdgeDirectoryRepository(env.CRM_EDGE_DIRECTORY)
  const keyMeta = await directory.lookupApiKeyPrefix(keyPrefix)
  if (!keyMeta || keyMeta.isRevoked) {
    return Response.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const grantedFeatures = parseGrantedFeaturesHeader(
    request.headers.get('x-mercato-granted-features'),
  )
  let rpc: JsonRpcRequest
  try {
    rpc = (await request.json()) as JsonRpcRequest
  } catch {
    return Response.json(
      { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } },
      { status: 400 },
    )
  }
  const rpcId = rpc.id ?? null
  const registry = getActiveAgentToolRegistry()

  if (rpc.method === 'tools/list') {
    const tools = [...registry.getTools().values()]
      .filter((tool) =>
        authorizeAgentToolFeatures(tool.requiredFeatures ?? [], {
          grantedFeatures,
        }),
      )
      .sort((left, right) => left.name.localeCompare(right.name))
      .map((tool) => ({
        name: tool.name,
        description: tool.description,
      }))

    return Response.json({
      jsonrpc: '2.0',
      id: rpcId,
      result: { tools },
    })
  }

  if (rpc.method === 'tools/call') {
    const toolName = typeof rpc.params?.name === 'string' ? rpc.params.name : ''
    const tool = registry.getTool(toolName)
    if (!tool) {
      return Response.json(
        {
          jsonrpc: '2.0',
          id: rpcId,
          error: { code: -32601, message: `Unknown MCP tool "${toolName}"` },
        },
        { status: 404 },
      )
    }

    const authorized = authorizeAgentToolFeatures(tool.requiredFeatures ?? [], {
      grantedFeatures,
    })
    if (!authorized) {
      return Response.json(
        {
          jsonrpc: '2.0',
          id: rpcId,
          error: { code: -32003, message: 'Forbidden: missing required RBAC features' },
        },
        { status: 403 },
      )
    }

    const rawArgs = rpc.params?.arguments ?? {}
    const parsedInput = tool.inputSchema.parse(rawArgs)
    const output = await tool.handler(parsedInput, {
      tenantId: keyMeta.tenantId,
      organizationId: keyMeta.organizationId,
      userId: null,
      userFeatures: grantedFeatures,
      isSuperAdmin: false,
    })

    return Response.json({
      jsonrpc: '2.0',
      id: rpcId,
      result: {
        content: [{ type: 'text', text: JSON.stringify(output) }],
      },
    })
  }

  return Response.json(
    {
      jsonrpc: '2.0',
      id: rpcId,
      error: { code: -32601, message: `Unsupported MCP method "${rpc.method ?? ''}"` },
    },
    { status: 400 },
  )
}
