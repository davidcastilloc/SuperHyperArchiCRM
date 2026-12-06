# Cloudflare Serverless Multi-Tenant AI CRM — Implementation Plan & Roadmap

- **Date:** 2026-12-06
- **Spec:** `docs/superpowers/specs/2026-12-06-cloudflare-serverless-crm-design.md`
- **Decisions Log:** `docs/superpowers/DECISIONS.md`
- **Branch:** `feat/cloudflare-serverless`
- **Live Production URL:** `https://crm.pc911itglobal.com` (`https://crm.pc911itglobal.com/ops`)

---

## Completed Phases (Phases 0–10)

- [x] **Phase 0 — Cloudflare `workerd` Runtime & Request Context Store** (`0bd673fd89`)
  - Created `packages/cloudflare-runtime` with typed `OpenMercatoCloudflareEnv` bindings (`CRM_DB`, `CRM_EDGE_DIRECTORY`, `CACHE_KV`, `ATTACHMENTS_BUCKET`, `CRM_QUEUE`, `VECTORIZE_CRM`, `AI`) and `AsyncLocalStorage`-backed `runWithCloudflareContext` isolation.
  - Receipt: `packages/cloudflare-runtime` Jest suite (`context.test.ts`) passing (`0` errors).

- [x] **Phase 1 — Edge Directory D1 Schema, Request ORM & Envelope KMS** (`8bead111a9`)
  - Added `packages/cloudflare-runtime/migrations/0001_edge_directory.sql`, `EdgeDirectoryRepository` (`d1-directory.ts`) for custom tenant hostnames and API key prefix lookup, and `packages/kms-driver-cloudflare` Web Crypto AES-GCM envelope encryption driver.
  - Receipt: `d1-directory.test.ts`, `kms-driver.test.ts`, and `workerRequestOrm.test.ts` passing (`0` errors).

- [x] **Phase 2 — Cloudflare Queues, KV Cache, R2 Storage & Browser PDF Providers** (`680b43828e`)
  - Implemented `packages/queue-provider-cloudflare` (Cloudflare Queues producer + D1 queue fallback introspection `d1-queue.ts`), `packages/cache-provider-cloudflare-kv`, `packages/storage-r2` (multi-tenant `org_<id>` R2 object keys + presigned URLs), and Cloudflare Browser Rendering PDF launcher (`packages/documents`).
  - Receipt: `queue-driver.test.ts`, `cache-provider.test.ts`, `r2-driver.test.ts`, and `cloudflarePdfLauncher.test.ts` all green.

- [x] **Phase 3 — `mercato-jobs` Worker, Marketing Workflows & `TenantCacheTagDO`** (`7b49dc617c`, `dc0032cb6b`, `cac3dd8ed5`)
  - Built `apps/jobs-worker` with `MarketingCampaignWorkflow` (`WorkflowEntrypoint`), `TenantCacheTagDO` (`DurableObject`), inbound email MIME ingestion (`inbound-email.ts`), and bound provisioned Cloudflare D1/KV resource IDs.
  - Receipt: `jobs-worker.test.ts` passing; `mercato-jobs` deployed live on Cloudflare Workers.

- [x] **Phase 4 — Cloudflare AI Gateway, Workers AI LLM Adapters & Multi-Tenant Vectorize** (`11fa421905`)
  - Added `cloudflare-ai-gateway.ts` in `packages/ai-assistant` (`cloudflare-ai-gateway` + `cloudflare-workers-ai` providers) and `packages/search` multi-tenant Vectorize driver (`vectorize/index.ts`) + Workers AI `@cf/baai/bge-m3` embeddings (`workers-ai-embedding.ts`).
  - Receipt: `llm-adapters-cloudflare.test.ts` and `cloudflare-vectorize.test.ts` passing (`0` errors).

- [x] **Phase 5 — `mercato-agents` Stateful SQLite Durable Objects, HITL Triage & Edge MCP** (`f51c882c93`, `fd0b2b970e`, `10abcff4f9`)
  - Implemented `StatefulCrmAgent` with TC39 `@callable()` RPC (`experimentalDecorators: false`), `CrmCopilotAgent` (with `COALESCE(MAX(seq), 0)` hibernation-safe stream recovery), `InboxOpsTriageAgent` (Human-in-the-Loop quote approval gate), `DealPipelineAgent` (scoring + DO alarms), `DocumentCollabDO` (Yjs SQLite persistence), and `/mcp` JSON-RPC 2.0 Edge server; deferred Node S3 SDK imports out of `workerd` global scope.
  - Receipt: `agents-worker.test.ts` (`7/7` tests) passing; `mercato-agents` deployed live.

- [x] **Phase 6 — Native Cloudflare D1 MikroORM v7 Driver & 389-Table Core Migration** (`beac3b1c6d`)
  - Replaced PostgreSQL/Hyperdrive runtime requirement with `CloudflareD1Driver` (`packages/shared/src/lib/db/d1.ts`), generated `packages/cloudflare-runtime/migrations-core/0001_open_mercato_core_d1.sql` (`sanitizeDdlForCloudflareD1`), and migrated remote `open-mercato-d1`.
  - Receipt: `d1Driver.test.ts` passing; `/health` confirmed `database: "cloudflare-d1"`, `postgresRequired: false`, `392` total active D1 tables.

- [x] **Phase 7 — 5-Slice Service-Bound Next.js 16 OpenNext Split & D1 SQL Dialect Hardening** (`ff9f367039`, `c8746a52e9`, `5944400e07`)
  - Built `apps/mercato/cloudflare/bundle-slices.mjs` and `deploy-ext-and-web.mjs` splitting the Next.js 16 CRM into `mercato-web`, `mercato-ssr`, `mercato-api`, `mercato-api-ops`, and `mercato-api-ext` (every Worker `< 10 MiB` gzip), preserving Awilix `__awilixSrc` parameter lists and `@Entity` `keepNames: true`, plus `normalizeRuntimeSqlForD1`, `inlineExcessD1Parameters`, and `hydrateD1ReaderRows`.
  - Receipt: Full browser QA across CRM, Customers, Deals, Automations, Settings, Queues Status, Query Indexes, and API Docs returned `200 OK` with `0` HTTP 500s.

- [x] **Phase 8 — Custom Domain (`crm.pc911itglobal.com`) & Native `env.AI` Multi-Step Tool Calling** (`0c772ff2cc`, `73e251f2ac`, `7ae8127862`)
  - Attached TLSv1.3 custom domain `crm.pc911itglobal.com`, rewrote OpenAPI server origins dynamically, seeded lowercase `superadmin` RBAC ACLs for `/start`, wired zero-key `createWorkersAiBindingFetch` (`@cf/meta/llama-3.3-70b-instruct-fp8-fast`) with co-located `ai_assistant` + `customers` + `search` shards on `mercato-api-ops`, and enforced system + post-tool prompt language preservation.
  - Receipt: `llm-adapters-cloudflare.test.ts` (`5/5`) passing; live Chrome E2E confirmed `Customers Account Assistant` executes `customers.list_deals` in `~174ms` and streams Spanish responses + deal cards with `0` `empty_response`.

- [x] **Phase 9 — Edge Observability, Client Web Vitals Beacon & Privacy-Scrubbed Auto GitHub Issues** (`73e251f2ac`, `7ae8127862`)
  - Built `apps/mercato/cloudflare/observability.ts` logging gateway & beacon telemetry to `_om_ops_telemetry_events`, deduplicating `5xx` errors by SHA-256 fingerprint in `_om_ops_issues`, scrubbing cookies/JWTs/tokens/API keys/emails via `scrubSensitiveText` before opening GitHub Issues on `davidcastilloc/SuperHyperArchiCRM`, injecting `/ops/beacon.js` + in-app feedback modal via `HTMLRewriter`, and serving the JWT-protected `/ops` console.
  - Receipt: `cloudflare-observability.test.ts` (`3/3`) passing; live feedback submission created sanitized GitHub Issues `#1`–`#3` (`a***@pc911.cloud`, zero leaked secrets).

- [x] **Phase 10 — Sub-200ms Edge Fast-Paths, Domain-Scoped Epochs & Priority SSR/RSC Stream Gate** (`3f0b06b2a9`, `6c209b4293`)
  - Implemented `apps/mercato/cloudflare/edge-fast-paths.ts` (`d1-edge` Web Crypto HMAC-SHA256 JWT + `D1.batch` for 24+ hot CRM/dashboard/auth/metadata routes, `edge-sse` `< 15ms` handshake on `/api/events/stream`, 3-tier `edge-cache` with domain-scoped mutation epochs for 100% read-your-writes consistency) and Priority SSR/RSC Stream Gate in `apps/mercato/cloudflare/entry.ts` eliminating post-login `_rsc` Link prefetch stampedes.
  - Receipt: Jest `3/3` suites (`10/10` tests in `apps/mercato`) + `yarn check:module-coupling --fail` + `yarn check:dep-versions` passed (`exit code 0`); real headless Chrome (`1440x1024`, 1 warmup + 5 navigations) verified **Global P50 `11ms` / P95 `47ms`**, **LCP `178–208ms`**, **`97.6%` Fast-Path Edge**, **`0.00%` 5xx**, and **100% read-your-writes consistency** (`39–56ms` post-mutation).

---

## Next Value-Add Roadmap (Phases 11–13)

Any node resuming `feat/cloudflare-serverless` can execute the next unchecked phase below following `multi-instance-handoff` (TDD first, `50–200` LOC per iteration, real terminal receipts before checking `- [x]`).

- [ ] **Phase 11 — Build-Time MikroORM Static Metadata Compilation (`< 150ms` Cold Write Mutations)**
  - **Problem Statement:** While `97.6%` of read traffic executes in `11ms` P50 / `47ms` P95 at the Edge, cold write mutations (`POST /api/customers/interactions`, `POST /api/customers/deals`) routed to `mercato-api-ops` still pay `~1.8–2.0s` on cold isolate boot due to `ReflectMetadataProvider` scanning 389 `@Entity` classes and building hydration/comparator functions dynamically inside `workerd`.
  - **Implementation Scope:**
    1. Extend `apps/mercato/cloudflare/generate-d1-aot.mjs` to emit pre-compiled static `EntitySchema` / serialized property metadata maps alongside `.mercato/generated/d1-compiled-functions.generated.mjs`.
    2. Add a lightweight `StaticD1MetadataProvider` in `packages/shared/src/lib/db/d1.ts` that bypasses runtime `reflect-metadata` decorator traversal when pre-compiled metadata is registered via `registerGlobalD1CompiledFunctions`.
    3. Scope per-slice entity registration in `deploy-ext-and-web.mjs` so `mercato-api`, `mercato-api-ops`, and `mercato-api-ext` only instantiate metadata for entities reachable by their module shards.
  - **Verification Gate (RDD):**
    - Add unit benchmarks/assertions in `packages/shared/src/lib/db/__tests__/d1Driver.test.ts` confirming zero `Reflect.getMetadata` calls when static metadata is supplied.
    - Re-bundle, deploy, and measure cold-isolate `POST /api/customers/interactions` and `POST /api/customers/deals` P95 `< 150ms` in `/ops?window=15m` with `0` regressions on custom fields or audit logs.

- [ ] **Phase 12 — Database-per-Tenant D1 Dynamic Routing via `crm-edge-directory` (Horizontal Sharding Beyond 10 GB)**
  - **Problem Statement:** Cloudflare D1 enforces a `10 GB` storage limit and single-writer SQLite serialization per database instance. Enterprise multi-tenant scale requires isolating high-volume tenants onto dedicated D1 databases while keeping standard tenants on shared `open-mercato-d1` shards.
  - **Implementation Scope:**
    1. Add migration `packages/cloudflare-runtime/migrations/0002_tenant_d1_shards.sql` extending `crm-edge-directory` with `tenant_db_shards (tenant_id TEXT PRIMARY KEY, binding_name TEXT, d1_database_id TEXT, shard_mode TEXT, status TEXT, updated_at TEXT)`.
    2. Implement `resolveTenantD1Database(env, tenantId)` in `packages/cloudflare-runtime/src/d1-directory.ts` (cached in isolate memory + `CACHE_KV` for `60s`) resolving either a bound Worker D1 binding (`env['CRM_DB_SHARD_*']`) or a `D1DatabaseBindingLike` HTTP adapter backed by Cloudflare's D1 REST API for dynamically provisioned tenant databases.
    3. Wire `resolveTenantD1Database` into `apps/mercato/cloudflare/edge-fast-paths.ts` and `contextBoundD1` in `packages/shared/src/lib/db/d1.ts` so both `d1-edge` fast-paths and MikroORM writes route transparently per `tenantId`.
  - **Verification Gate (RDD):**
    - Unit-test cross-tenant shard isolation in `packages/cloudflare-runtime/src/__tests__/d1-directory.test.ts` and `apps/mercato/src/__tests__/cloudflare-edge-fast-paths.test.ts` (proving Tenant A queries hit Shard A while Tenant B hits `CRM_DB` with zero cross-shard leakage).

- [ ] **Phase 13 — Automated Cloudflare CI/CD Pipeline & Post-Deploy `/ops` SLO Gate (`.github/workflows/cloudflare-deploy.yml`)**
  - **Problem Statement:** Slice bundling (`bundle-slices.mjs`) and 7-Worker deployment (`deploy-ext-and-web.mjs --all`, `mercato-jobs`, `mercato-agents`) currently execute from developer/mesh nodes and need deterministic GitHub Actions automation with automated rollback/alerting if latency or error SLOs regress.
  - **Implementation Scope:**
    1. Create `.github/workflows/cloudflare-deploy.yml` triggered on pushes/PRs to `feat/cloudflare-serverless`:
       - **Job 1 (`verify`):** Run `yarn check:dep-versions`, `yarn check:module-coupling --fail`, and targeted Cloudflare Jest suites (`cloudflare-runtime`, `kms-driver-cloudflare`, `queue-provider-cloudflare`, `cache-provider-cloudflare-kv`, `storage-r2`, `ai-assistant`, `search`, `shared` D1 driver, `jobs-worker`, `agents-worker`, `apps/mercato` edge/ops tests), plus enforce compressed Worker bundle size `< 10 MiB` gzip.
       - **Job 2 (`deploy`, push only):** Authenticate via GitHub Actions secrets (`CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`), apply idempotent D1 migrations (`wrangler d1 migrations apply`), and run `deploy-ext-and-web.mjs --all` + worker deploys.
       - **Job 3 (`slo-smoke-gate`):** Execute `apps/mercato/cloudflare/smoke-slo-gate.mjs` verifying `/health` (`200`, `tableCount >= 392`), `/api/docs/openapi` (`200`), synthetic warmup, and `/api/ops/summary?window=15m` (`5xx == 0`, `P95 < 200ms`).
  - **Verification Gate (RDD):**
    - Validate workflow YAML syntax, run `smoke-slo-gate.mjs` locally against `https://crm.pc911itglobal.com` (`exit code 0`), and verify zero secrets exist in workflow files.
