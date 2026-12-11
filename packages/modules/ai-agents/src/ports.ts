export type AgentKind = 'staff_copilot' | 'customer_concierge';
export type TrafficLightLevel = 'GREEN' | 'YELLOW' | 'RED';
export type LlmProviderMode = 'managed' | 'byok';
export type LlmProviderId = 'workers-ai' | 'openai' | 'google-ai-studio' | 'anthropic';
export type AiChannelKind = 'web_app' | 'widget' | 'whatsapp' | 'api';
export type AiConversationStatus = 'active' | 'handed_off' | 'closed';

export interface LlmToolCall {
  readonly id: string;
  readonly name: string;
  readonly argumentsJson: string;
}

export interface LlmChatMessage {
  readonly role: 'system' | 'user' | 'assistant' | 'tool';
  readonly content: string;
  readonly toolCallId?: string;
  readonly toolCalls?: readonly LlmToolCall[];
}

export interface LlmToolDefinition {
  readonly name: string;
  readonly description: string;
  readonly parametersSchema: Record<string, unknown>;
  readonly readOnlyHint?: boolean;
}

export interface LlmTurnRequest {
  readonly modelId: string;
  readonly messages: readonly LlmChatMessage[];
  readonly tools?: readonly LlmToolDefinition[];
  readonly maxOutputTokens?: number;
  readonly temperature?: number;
  readonly apiKey?: string;
}

export interface LlmTurnResponse {
  readonly content: string;
  readonly toolCalls: readonly LlmToolCall[];
  readonly modelId: string;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly estimatedCostMinor: number;
  readonly finishReason: 'stop' | 'tool_calls' | 'length' | 'error';
}

export interface LlmProviderAdapter {
  readonly providerId: LlmProviderId;
  generateTurn(request: LlmTurnRequest): Promise<LlmTurnResponse>;
}

export interface RiskClassification {
  readonly level: TrafficLightLevel;
  readonly reason: string;
  readonly requiresDiffPreview: boolean;
  readonly requiresHumanApproval: boolean;
}

export interface QuotaEvaluation {
  readonly allowed: boolean;
  readonly providerMode: LlmProviderMode;
  readonly agentKind: AgentKind;
  readonly periodYm: string;
  readonly turnsUsed: number;
  readonly turnsLimit: number;
  readonly usagePct: number;
  readonly warning80Pct: boolean;
  readonly fallbackDeterministic: boolean;
  readonly bypassedManagedQuota: boolean;
}

export interface ConversationSummary {
  readonly id: string;
  readonly tenantId: string;
  readonly orgId: string;
  readonly agentKind: AgentKind;
  readonly channel: AiChannelKind;
  readonly visitorOrUserId: string;
  readonly partyId?: string | null;
  readonly routeContext?: string | null;
  readonly status: AiConversationStatus;
  readonly handoffSummary?: string | null;
  readonly assignedUserId?: string | null;
  readonly lastMessageAt: number;
}

export interface StoredMessage {
  readonly id: string;
  readonly conversationId: string;
  readonly role: 'user' | 'assistant' | 'tool';
  readonly content: string;
  readonly toolCallsJson: string;
  readonly proposalId?: string | null;
  readonly modelId?: string | null;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly estimatedCostMinor: number;
  readonly createdAt: number;
}

export interface ConversationStore {
  getConversation(tenantId: string, conversationId: string): Promise<ConversationSummary | null>;
  listRecentMessages(tenantId: string, conversationId: string, limit?: number): Promise<readonly StoredMessage[]>;
  appendMessage(
    tenantId: string,
    message: Omit<StoredMessage, 'id' | 'createdAt'> & { id?: string; createdAt?: number },
  ): Promise<StoredMessage>;
}

export interface ChannelInboundMessage {
  readonly channel: AiChannelKind;
  readonly externalThreadId: string;
  readonly senderId: string;
  readonly text: string;
  readonly routeContext?: string;
  readonly receivedAt: number;
}

export interface ChannelOutboundMessage {
  readonly channel: AiChannelKind;
  readonly externalThreadId: string;
  readonly recipientId: string;
  readonly text: string;
  readonly proposalId?: string;
}

export interface ChannelAdapter {
  readonly channel: AiChannelKind;
  parseInbound(rawPayload: unknown): Promise<ChannelInboundMessage | null>;
  sendOutbound(message: ChannelOutboundMessage): Promise<{ readonly delivered: boolean; readonly externalMessageId?: string }>;
}
