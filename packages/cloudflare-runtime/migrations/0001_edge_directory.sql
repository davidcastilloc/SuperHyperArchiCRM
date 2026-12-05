-- Cloudflare D1 schema for CRM_EDGE_DIRECTORY
-- Ultra-low-latency (<2ms) edge control plane for custom domain routing,
-- API key prefix metadata, and webhook delivery idempotency.

CREATE TABLE IF NOT EXISTS edge_custom_domains (
  hostname TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  organization_id TEXT,
  status TEXT NOT NULL DEFAULT 'active',
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_edge_custom_domains_tenant
  ON edge_custom_domains (tenant_id, status);

CREATE TABLE IF NOT EXISTS edge_api_key_prefixes (
  key_prefix TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  organization_id TEXT,
  rate_limit_rpm INTEGER NOT NULL DEFAULT 600,
  is_revoked INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_edge_api_key_prefixes_tenant
  ON edge_api_key_prefixes (tenant_id);

CREATE TABLE IF NOT EXISTS edge_webhook_idempotency (
  delivery_key TEXT PRIMARY KEY,
  provider TEXT NOT NULL,
  tenant_id TEXT,
  received_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_edge_webhook_expires
  ON edge_webhook_idempotency (expires_at);

CREATE TABLE IF NOT EXISTS edge_tenant_deks (
  tenant_id TEXT PRIMARY KEY,
  wrapped_envelope TEXT NOT NULL,
  key_version INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL
);
