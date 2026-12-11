import { index, integer, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';

export const aiAgentProfiles = sqliteTable(
  'ai_agent_profiles',
  {
    id: text('id').primaryKey(),
    tenantId: text('tenant_id').notNull(),
    orgId: text('org_id').notNull(),
    agentKind: text('agent_kind').notNull(),
    displayName: text('display_name').notNull(),
    personaPrompt: text('persona_prompt').notNull().default(''),
    tone: text('tone').notNull().default('professional'),
    providerMode: text('provider_mode').notNull().default('managed'),
    providerId: text('provider_id').notNull().default('workers-ai'),
    modelId: text('model_id').notNull().default('@cf/meta/llama-3.3-70b-instruct-fp8-fast'),
    apiKeyEnc: text('api_key_enc'),
    allowedOriginsJson: text('allowed_origins_json').notNull().default('[]'),
    isEnabled: integer('is_enabled', { mode: 'boolean' }).notNull().default(true),
    configJson: text('config_json').notNull().default('{}'),
    version: integer('version').notNull().default(1),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
    deletedAt: integer('deleted_at'),
  },
  (t) => [uniqueIndex('ai_profiles_tenant_org_kind_uniq').on(t.tenantId, t.orgId, t.agentKind)],
);

export const aiKnowledgeDocs = sqliteTable(
  'ai_knowledge_docs',
  {
    id: text('id').primaryKey(),
    tenantId: text('tenant_id').notNull(),
    orgId: text('org_id').notNull(),
    category: text('category').notNull().default('general'),
    title: text('title').notNull(),
    contentText: text('content_text').notNull(),
    keywordsJson: text('keywords_json').notNull().default('[]'),
    isPublic: integer('is_public', { mode: 'boolean' }).notNull().default(true),
    priority: integer('priority').notNull().default(100),
    isActive: integer('is_active', { mode: 'boolean' }).notNull().default(true),
    version: integer('version').notNull().default(1),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
    deletedAt: integer('deleted_at'),
  },
  (t) => [
    index('ai_kb_tenant_org_pub_idx').on(t.tenantId, t.orgId, t.isPublic, t.isActive, t.priority),
  ],
);

export const aiConversations = sqliteTable(
  'ai_conversations',
  {
    id: text('id').primaryKey(),
    tenantId: text('tenant_id').notNull(),
    orgId: text('org_id').notNull(),
    agentKind: text('agent_kind').notNull(),
    channel: text('channel').notNull(),
    visitorOrUserId: text('visitor_or_user_id').notNull(),
    partyId: text('party_id'),
    routeContext: text('route_context'),
    status: text('status').notNull().default('active'),
    handoffSummary: text('handoff_summary'),
    assignedUserId: text('assigned_user_id'),
    lastMessageAt: integer('last_message_at').notNull(),
    version: integer('version').notNull().default(1),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
    deletedAt: integer('deleted_at'),
  },
  (t) => [
    index('ai_conv_tenant_org_kind_idx').on(
      t.tenantId,
      t.orgId,
      t.agentKind,
      t.status,
      t.lastMessageAt,
    ),
    index('ai_conv_tenant_user_idx').on(t.tenantId, t.visitorOrUserId, t.lastMessageAt),
  ],
);

export const aiMessages = sqliteTable(
  'ai_messages',
  {
    id: text('id').primaryKey(),
    tenantId: text('tenant_id').notNull(),
    conversationId: text('conversation_id').notNull(),
    role: text('role').notNull(),
    content: text('content').notNull(),
    toolCallsJson: text('tool_calls_json').notNull().default('[]'),
    proposalId: text('proposal_id'),
    modelId: text('model_id'),
    inputTokens: integer('input_tokens').notNull().default(0),
    outputTokens: integer('output_tokens').notNull().default(0),
    estimatedCostMinor: integer('estimated_cost_minor').notNull().default(0),
    createdAt: integer('created_at').notNull(),
    deletedAt: integer('deleted_at'),
  },
  (t) => [index('ai_msg_tenant_conv_idx').on(t.tenantId, t.conversationId, t.createdAt)],
);

export const aiUsageLedger = sqliteTable(
  'ai_usage_ledger',
  {
    id: text('id').primaryKey(),
    tenantId: text('tenant_id').notNull(),
    orgId: text('org_id').notNull(),
    agentKind: text('agent_kind').notNull(),
    providerMode: text('provider_mode').notNull(),
    modelId: text('model_id').notNull(),
    periodYm: text('period_ym').notNull(),
    turnsCount: integer('turns_count').notNull().default(0),
    inputTokens: integer('input_tokens').notNull().default(0),
    outputTokens: integer('output_tokens').notNull().default(0),
    estimatedCostMinor: integer('estimated_cost_minor').notNull().default(0),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [
    uniqueIndex('ai_usage_tenant_org_kind_period_uniq').on(
      t.tenantId,
      t.orgId,
      t.agentKind,
      t.providerMode,
      t.periodYm,
    ),
  ],
);
