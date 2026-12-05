export interface AgentMcpToolContext {
  readonly tenantId: string
  readonly organizationId: string | null
  readonly userId: string | null
  readonly userFeatures: readonly string[]
  readonly isSuperAdmin: boolean
}

export interface AgentMcpToolSchema<TInput = unknown> {
  parse(raw: unknown): TInput
}

export interface AgentMcpToolDefinition<TInput = unknown, TOutput = unknown> {
  readonly name: string
  readonly description: string
  readonly inputSchema: AgentMcpToolSchema<TInput>
  readonly requiredFeatures?: readonly string[]
  // Method-style bivariance allows binding strongly-typed McpToolDefinition<TInput, TOutput> maps
  handler(input: TInput, context: AgentMcpToolContext): Promise<TOutput> | TOutput
}

export interface ExternalToolRegistryLike {
  getTools(): ReadonlyMap<string, AgentMcpToolDefinition>
  getTool(name: string): AgentMcpToolDefinition | undefined
}

export type AgentFeatureAuthorizer = (
  required: readonly string[],
  subject: { readonly grantedFeatures: readonly string[]; readonly unrestricted?: boolean },
) => boolean

function matchWildcardFeature(granted: string, required: string): boolean {
  if (granted === '*' || granted === required) return true
  if (granted.endsWith('.*')) {
    const prefix = granted.slice(0, -1)
    return required.startsWith(prefix)
  }
  return false
}

export const defaultAgentFeatureAuthorizer: AgentFeatureAuthorizer = (required, subject) => {
  if (required.length === 0) return true
  if (subject.unrestricted === true) return true
  return required.every((reqFeature) =>
    subject.grantedFeatures.some((grant) => matchWildcardFeature(grant, reqFeature)),
  )
}

class LocalAgentToolRegistry implements ExternalToolRegistryLike {
  private readonly tools = new Map<string, AgentMcpToolDefinition>()

  register<TInput, TOutput>(tool: AgentMcpToolDefinition<TInput, TOutput>): void {
    this.tools.set(tool.name, tool as AgentMcpToolDefinition)
  }

  getTools(): ReadonlyMap<string, AgentMcpToolDefinition> {
    return this.tools
  }

  getTool(name: string): AgentMcpToolDefinition | undefined {
    return this.tools.get(name)
  }

  clear(): void {
    this.tools.clear()
  }
}

const localRegistry = new LocalAgentToolRegistry()
let activeRegistry: ExternalToolRegistryLike = localRegistry
let activeAuthorizer: AgentFeatureAuthorizer = defaultAgentFeatureAuthorizer

export function bindAgentToolRuntime(options: {
  readonly registry?: ExternalToolRegistryLike
  readonly authorizeFeatures?: AgentFeatureAuthorizer
}): void {
  activeRegistry = options.registry ?? localRegistry
  activeAuthorizer = options.authorizeFeatures ?? defaultAgentFeatureAuthorizer
}

export function resetAgentToolRuntime(): void {
  localRegistry.clear()
  activeRegistry = localRegistry
  activeAuthorizer = defaultAgentFeatureAuthorizer
}

export function registerAgentMcpTool<TInput, TOutput>(
  tool: AgentMcpToolDefinition<TInput, TOutput>,
): void {
  localRegistry.register(tool)
}

export function getActiveAgentToolRegistry(): ExternalToolRegistryLike {
  return activeRegistry
}

export function authorizeAgentToolFeatures(
  required: readonly string[],
  subject: { readonly grantedFeatures: readonly string[]; readonly unrestricted?: boolean },
): boolean {
  return activeAuthorizer(required, subject)
}
