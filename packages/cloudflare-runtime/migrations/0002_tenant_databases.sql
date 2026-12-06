-- Cloudflare D1 migration 0002 for CRM_EDGE_DIRECTORY
-- Database-per-tenant physical D1 routing registry for horizontal multi-tenant scale.

CREATE TABLE IF NOT EXISTS edge_tenant_databases (
  tenant_id TEXT PRIMARY KEY,
  tier TEXT NOT NULL DEFAULT 'shared',
  binding_name TEXT,
  d1_database_id TEXT,
  account_id TEXT,
  jurisdiction TEXT,
  status TEXT NOT NULL DEFAULT 'active',
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_edge_tenant_databases_status
  ON edge_tenant_databases (status, tier);
