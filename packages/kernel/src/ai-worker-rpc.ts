export type AiAgentKindRpc = 'staff_copilot' | 'customer_concierge';
export type AiRpcRoleActorType = 'staff' | 'delegated_staff' | 'api_key' | 'system';

export interface AiRpcActor {
  readonly id: string; readonly tenantId: string; readonly orgId: string; readonly orgPath: string;
  readonly type?: AiRpcRoleActorType; readonly perms: readonly string[]; readonly delegatedById?: string;
}

export interface AiStaffCommandDescriptor {
  readonly id: string; readonly moduleId: string; readonly method?: string; readonly summary?: string;
  readonly requiredPermission: string;
  readonly mcp: { readonly expose: boolean; readonly readOnlyHint?: boolean; readonly description?: string };
  readonly inputJsonSchema: Record<string, unknown>;
}

export type AiRpcResponse<T = unknown> =
  | { readonly ok: true; readonly status: number; readonly headers?: Record<string, string>; readonly data: T }
  | { readonly ok: false; readonly status: number; readonly code: string; readonly message: string; readonly details?: unknown; readonly headers?: Record<string, string> };

export type AiStaffRpcRequest =
  | { readonly action: 'chat'; readonly actor: AiRpcActor; readonly body: unknown; readonly commandDescriptors: readonly AiStaffCommandDescriptor[] }
  | { readonly action: 'conversations'; readonly actor: AiRpcActor; readonly conversationId?: string }
  | { readonly action: 'handoffs'; readonly actor: AiRpcActor; readonly status?: string }
  | { readonly action: 'resolve_handoff'; readonly actor: AiRpcActor; readonly conversationId: string; readonly body: unknown };

export interface AiPublicRpcRequest {
  readonly action: 'chat'; readonly origin: string | null; readonly requestOrigin?: string;
  readonly clientIp: string; readonly orgIdHeader: string | null; readonly body: unknown;
}

export type AiKbRpcRequest =
  | { readonly action: 'list_docs'; readonly actor: AiRpcActor; readonly audience?: string; readonly orgId?: string }
  | { readonly action: 'upsert_doc'; readonly actor: AiRpcActor; readonly body: unknown }
  | { readonly action: 'upsert_command'; readonly actor: AiRpcActor; readonly input: Record<string, unknown> }
  | { readonly action: 'search'; readonly actor: AiRpcActor; readonly body: unknown };

export type AiConfigRpcRequest =
  | { readonly action: 'list_profiles'; readonly actor: AiRpcActor }
  | { readonly action: 'upsert_profile'; readonly actor: AiRpcActor; readonly body: unknown }
  | { readonly action: 'public_config'; readonly orgId?: string; readonly tenantId?: string; readonly origin: string | null; readonly requestOrigin?: string };

export interface AiTextCompletionRequest {
  readonly modelId?: string; readonly prompt: string; readonly systemPrompt?: string;
  readonly maxTokens?: number; readonly tenantId?: string; readonly orgId?: string;
}

export interface NodeGreenCommandRequest {
  readonly commandId: string; readonly actor: AiRpcActor;
  readonly args: Record<string, unknown>; readonly requestId?: string;
}

export interface AiWorkerRpcContract {
  handleStaffCopilot(req: AiStaffRpcRequest): Promise<AiRpcResponse>;
  handleCustomerConcierge(req: AiPublicRpcRequest): Promise<AiRpcResponse>;
  handleKbRequest(req: AiKbRpcRequest): Promise<AiRpcResponse>;
  handleAiConfig(req: AiConfigRpcRequest): Promise<AiRpcResponse>;
  runTextCompletion(req: AiTextCompletionRequest): Promise<AiRpcResponse<{ readonly text: string }>>;
}

export interface NodeWorkerRpcContract {
  executeStaffGreenCommand(req: NodeGreenCommandRequest): Promise<AiRpcResponse>;
  queryPublicStock(req: { readonly tenantId: string; readonly orgId: string; readonly productIds: readonly string[] }): Promise<Record<string, number>>;
}
