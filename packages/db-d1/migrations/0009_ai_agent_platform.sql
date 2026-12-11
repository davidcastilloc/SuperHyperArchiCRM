-- 0009_ai_agent_platform.sql
-- Expand-only AI Agent Platform tables (Staff Copilot & Customer Concierge)

CREATE TABLE IF NOT EXISTS ai_agent_profiles (
  id TEXT PRIMARY KEY NOT NULL,
  tenant_id TEXT NOT NULL,
  org_id TEXT NOT NULL,
  agent_kind TEXT NOT NULL CHECK (agent_kind IN ('staff_copilot', 'customer_concierge')),
  display_name TEXT NOT NULL,
  persona_prompt TEXT NOT NULL DEFAULT '',
  tone TEXT NOT NULL DEFAULT 'professional',
  provider_mode TEXT NOT NULL DEFAULT 'managed' CHECK (provider_mode IN ('managed', 'byok')),
  provider_id TEXT NOT NULL DEFAULT 'workers-ai',
  model_id TEXT NOT NULL DEFAULT '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
  api_key_enc TEXT,
  allowed_origins_json TEXT NOT NULL DEFAULT '[]',
  is_enabled INTEGER NOT NULL DEFAULT 1,
  config_json TEXT NOT NULL DEFAULT '{}',
  version INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  deleted_at INTEGER
);
CREATE UNIQUE INDEX IF NOT EXISTS ai_profiles_tenant_org_kind_uniq
  ON ai_agent_profiles (tenant_id, org_id, agent_kind);

CREATE TABLE IF NOT EXISTS ai_knowledge_docs (
  id TEXT PRIMARY KEY NOT NULL,
  tenant_id TEXT NOT NULL,
  org_id TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'general',
  title TEXT NOT NULL,
  content_text TEXT NOT NULL,
  keywords_json TEXT NOT NULL DEFAULT '[]',
  is_public INTEGER NOT NULL DEFAULT 1,
  priority INTEGER NOT NULL DEFAULT 100,
  is_active INTEGER NOT NULL DEFAULT 1,
  version INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  deleted_at INTEGER
);
CREATE INDEX IF NOT EXISTS ai_kb_tenant_org_pub_idx
  ON ai_knowledge_docs (tenant_id, org_id, is_public, is_active, priority);

CREATE TABLE IF NOT EXISTS ai_conversations (
  id TEXT PRIMARY KEY NOT NULL,
  tenant_id TEXT NOT NULL,
  org_id TEXT NOT NULL,
  agent_kind TEXT NOT NULL CHECK (agent_kind IN ('staff_copilot', 'customer_concierge')),
  channel TEXT NOT NULL,
  visitor_or_user_id TEXT NOT NULL,
  party_id TEXT,
  route_context TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'handed_off', 'closed')),
  handoff_summary TEXT,
  assigned_user_id TEXT,
  last_message_at INTEGER NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  deleted_at INTEGER
);
CREATE INDEX IF NOT EXISTS ai_conv_tenant_org_kind_idx
  ON ai_conversations (tenant_id, org_id, agent_kind, status, last_message_at);
CREATE INDEX IF NOT EXISTS ai_conv_tenant_user_idx
  ON ai_conversations (tenant_id, visitor_or_user_id, last_message_at);

CREATE TABLE IF NOT EXISTS ai_messages (
  id TEXT PRIMARY KEY NOT NULL,
  tenant_id TEXT NOT NULL,
  conversation_id TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('user', 'assistant', 'tool')),
  content TEXT NOT NULL,
  tool_calls_json TEXT NOT NULL DEFAULT '[]',
  proposal_id TEXT,
  model_id TEXT,
  input_tokens INTEGER NOT NULL DEFAULT 0 CHECK (typeof(input_tokens) = 'integer' AND input_tokens >= 0),
  output_tokens INTEGER NOT NULL DEFAULT 0 CHECK (typeof(output_tokens) = 'integer' AND output_tokens >= 0),
  estimated_cost_minor INTEGER NOT NULL DEFAULT 0 CHECK (typeof(estimated_cost_minor) = 'integer' AND estimated_cost_minor >= 0),
  created_at INTEGER NOT NULL,
  deleted_at INTEGER
);
CREATE INDEX IF NOT EXISTS ai_msg_tenant_conv_idx
  ON ai_messages (tenant_id, conversation_id, created_at);

CREATE TABLE IF NOT EXISTS ai_usage_ledger (
  id TEXT PRIMARY KEY NOT NULL,
  tenant_id TEXT NOT NULL,
  org_id TEXT NOT NULL,
  agent_kind TEXT NOT NULL CHECK (agent_kind IN ('staff_copilot', 'customer_concierge')),
  provider_mode TEXT NOT NULL CHECK (provider_mode IN ('managed', 'byok')),
  model_id TEXT NOT NULL,
  period_ym TEXT NOT NULL,
  turns_count INTEGER NOT NULL DEFAULT 0 CHECK (typeof(turns_count) = 'integer' AND turns_count >= 0),
  input_tokens INTEGER NOT NULL DEFAULT 0 CHECK (typeof(input_tokens) = 'integer' AND input_tokens >= 0),
  output_tokens INTEGER NOT NULL DEFAULT 0 CHECK (typeof(output_tokens) = 'integer' AND output_tokens >= 0),
  estimated_cost_minor INTEGER NOT NULL DEFAULT 0 CHECK (typeof(estimated_cost_minor) = 'integer' AND estimated_cost_minor >= 0),
  updated_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS ai_usage_tenant_org_kind_period_uniq
  ON ai_usage_ledger (tenant_id, org_id, agent_kind, provider_mode, period_ym);
