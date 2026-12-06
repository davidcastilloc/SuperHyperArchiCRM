# Cloudflare Serverless Multi-Tenant AI CRM — Architectural Design

- **Date:** 2026-12-06
- **Base Platform:** Open Mercato `v0.11.0` (Next.js 16 App Router, MikroORM v7, Awilix DI)
- **Branch:** `feat/cloudflare-serverless`
- **Production Endpoint:** `https://crm.pc911itglobal.com` (`https://crm.pc911itglobal.com/ops` operational console)
- **Infrastructure Footprint:** 100% Cloudflare Serverless Edge (`workerd` Workers, D1 SQLite, Workers KV, R2, Queues, Workflows, Durable Objects, Vectorize, Workers AI, AI Gateway — **zero** PostgreSQL, **zero** Redis, **zero** containers/VMs)

---

## 1. Executive Summary & Architectural Goals

Open Mercato `v0.11.0` natively targets a monolithic Node.js + PostgreSQL + Redis deployment with 389 MikroORM entities, runtime Awilix constructor parameter inspection, and dynamic catch-all API dispatch (`app/api/[...slug]/route.ts`). Deploying this stack 100% serverlessly onto Cloudflare Workers required solving four structural constraints simultaneously:

1. **Worker Script Size Ceiling (`10 MiB` compressed per Worker):** Partitioning the Next.js 16 OpenNext build across 5 Service-Bound Workers so every Worker remains well under the `10 MiB` gzipped upload limit while sharing zero-hop internal RPC bindings.
2. **Relational OLTP without PostgreSQL:** Replacing PostgreSQL/Hyperdrive with a native Cloudflare D1 (`SQLite`) MikroORM v7 driver (`packages/shared/src/lib/db/d1.ts`) supporting all 392 tables, runtime PostgreSQL-to-SQLite SQL translation, D1 bind-parameter budget inlining, and boolean/JSON column hydration.
3. **Sub-200ms Global Interactive Latency:** Eliminating 389-entity DI/ORM cold-isolate contention on hot dashboard, navigation, and CRM read routes via an Edge Gateway (`mercato-web`) combining Web Crypto HMAC-SHA256 JWT verification (`< 0.1ms`), direct `D1.batch` fast-paths (`d1-edge`), 3-tier Edge Caching (`edge-cache`) with domain-scoped mutation epochs, Priority SSR/RSC Stream Gating, and Edge SSE (`edge-sse`).
4. **Native Edge AI, Stateful Agents & Self-Observability:** Running multi-step CRM tool-calling directly on Cloudflare Workers AI (`env.AI`, `@cf/meta/llama-3.3-70b-instruct-fp8-fast`), stateful SQLite Durable Objects (`mercato-agents`), background Workflows/Queues (`mercato-jobs`), and real-time D1 `/ops` telemetry with privacy-scrubbed automatic GitHub Issue creation (`davidcastilloc/SuperHyperArchiCRM`).

---

## 2. Multi-Worker Service-Bound Topology

```mermaid
flowchart TB
    Client["Browser / API / MCP Client<br/>https://crm.pc911itglobal.com"] --> Web["mercato-web (Edge Gateway)<br/>apps/mercato/cloudflare/entry.ts"]

    subgraph EdgeFastPlane["mercato-web In-Isolate Fast Plane (< 50ms P95)"]
        Web --> AuthJWT["Web Crypto HMAC-SHA256 JWT + RBAC"]
        Web --> FastD1["d1-edge Parameterized D1.batch"]
        Web --> Cache3["3-Tier Edge Cache (Isolate + Cache API + KV)"]
        Web --> SseEdge["edge-sse Lightweight Stream (/api/events/stream)"]
        Web --> OpsDash["/ops Telemetry + Beacon + GitHub Issue Sync"]
    end

    subgraph NextSlices["Service-Bound Next.js 16 OpenNext Slices (< 10 MiB gzip each)"]
        Web -->|Service Binding: MERCATO_SSR| SSR["mercato-ssr<br/>App Router Pages & RSC Flights"]
        Web -->|Service Binding: MERCATO_API| API["mercato-api<br/>Core API Shards (a..bt)"]
        Web -->|Service Binding: MERCATO_API_OPS| APIOPS["mercato-api-ops<br/>CRM, Customers, AI Assistant, Search, Attachments, Audit"]
        Web -->|Service Binding: MERCATO_API_EXT| APIEXT["mercato-api-ext<br/>Extended API Shards (p..z)"]
    end

    subgraph AsyncAndAgents["Stateful Agents & Async Execution Workers"]
        Web -->|Service Binding: AGENTS_SERVICE| Agents["mercato-agents<br/>SQLite Durable Objects + Edge MCP"]
        Web -->|Queue / DO Binding| Jobs["mercato-jobs<br/>Cloudflare Queues + Workflows + TenantCacheTagDO"]
    end

    FastD1 & SSR & API & APIOPS & APIEXT & Jobs --> D1Core[("D1: open-mercato-d1<br/>392 SQLite Tables")]
    Web & Agents & Jobs --> D1Dir[("D1: crm-edge-directory<br/>Tenant Hostnames & API Key Prefixes")]
    Cache3 & APIOPS --> KV[("Workers KV: CACHE_KV")]
    APIOPS & Agents --> AI["Workers AI (env.AI)<br/>Llama 3.3 70B FP8 Fast + BGE-M3"]
    APIOPS & Agents --> Vec[("Vectorize: crm-semantic-index")]
    API & APIOPS & Jobs --> R2[("R2: crm-attachments & crm-next-inc-cache")]
```

### Worker Inventory & Responsibilities

| Worker Name | Entrypoint / Config | Role & Shard Ownership | Key Bindings |
|---|---|---|---|
| `mercato-web` | `apps/mercato/cloudflare/entry.ts` (`apps/mercato/wrangler.jsonc`) | Public HTTPS custom-domain Gateway (`crm.pc911itglobal.com`), static assets (`ASSETS`), Priority SSR/RSC gate, `d1-edge` fast-paths, 3-tier `edge-cache`, `edge-sse`, HTMLRewriter `/ops/beacon.js` injector, and `/ops` dashboard. | `CRM_DB`, `CRM_EDGE_DIRECTORY`, `CACHE_KV`, `AI`, `ASSETS`, `MERCATO_SSR`, `MERCATO_API`, `MERCATO_API_OPS`, `MERCATO_API_EXT`, `AGENTS_SERVICE`, `TENANT_CACHE_TAGS` |
| `mercato-ssr` | `apps/mercato/cloudflare/ssr-entry.ts` (`wrangler.ssr.jsonc`) | Next.js 16 App Router HTML SSR and React Server Component (`_rsc`) flight rendering for non-API routes (`!app/api/*`). | `CRM_DB`, `CACHE_KV`, `NEXT_INC_CACHE_R2_BUCKET`, `AI` |
| `mercato-api` | `apps/mercato/cloudflare/api-entry.ts` (`wrangler.api.jsonc`) | Core API routes (`auth`, `api_keys`, `Booking`, `business_rules` < `bu`, excluding `ai_assistant`, `attachments`, `audit_logs`). | `CRM_DB`, `CRM_EDGE_DIRECTORY`, `CACHE_KV`, `CRM_QUEUE` |
| `mercato-api-ops` | `apps/mercato/cloudflare/api-ops-entry.ts` (`wrangler.api-ops.jsonc`) | Co-located CRM & AI slice (`customers`, `catalog`, `currencies`, `dashboards`, `directory`, `entities`, `feature_toggles`, `messages`, `notifications`, `ai_assistant`, `attachments`, `audit_logs`, `search`) enabling zero-hop in-isolate AI tool execution against CRM entities. | `CRM_DB`, `CACHE_KV`, `AI`, `VECTORIZE_CRM`, `ATTACHMENTS_BUCKET`, `CRM_QUEUE` |
| `mercato-api-ext` | `apps/mercato/cloudflare/api-ext-entry.ts` (`wrangler.api-ext.jsonc`) | Extended module shards (`k >= 'p'`: `perspectives`, `planner`, `progress`, `query_index`, `resources`, `sales`, `staff`, `translations`, `webhooks`, `workflows`). | `CRM_DB`, `CACHE_KV`, `ATTACHMENTS_BUCKET`, `CRM_QUEUE` |
| `mercato-jobs` | `apps/jobs-worker/src/index.ts` (`apps/jobs-worker/wrangler.jsonc`) | Cloudflare Queues consumer (`crm-main-queue`, `crm-dlq`), durable `MarketingCampaignWorkflow`, inbound MIME email parser, and `TenantCacheTagDO` coordinator. | `CRM_DB`, `CRM_EDGE_DIRECTORY`, `CACHE_KV`, `CRM_QUEUE`, `TENANT_CACHE_TAGS` |
| `mercato-agents` | `apps/agents-worker/src/index.ts` (`apps/agents-worker/wrangler.jsonc`) | Stateful SQLite Durable Objects (`CrmCopilotAgent`, `InboxOpsTriageAgent`, `DealPipelineAgent`, `DocumentCollabDO`) with TC39 `@callable()` RPC and `/mcp` JSON-RPC 2.0 Edge server. | `CRM_DB`, `CRM_EDGE_DIRECTORY`, `CACHE_KV`, `AI`, `VECTORIZE_CRM` |

### Slice Bundling Pipeline (`apps/mercato/cloudflare/bundle-slices.mjs`)

1. **Reachable Chunk Graph Pruning:** Parses `.next/server/app-paths-manifest.json`, rewrites `app/api/[...slug]/route.js` per slice predicate (`filterApiCatchAllShards`), and walks webpack chunk graphs (`walkReachableChunks`) so each Worker packs only its reachable server chunks.
2. **Asset Offloading:** Extracts embedded base64 data-URI images (`>= 1 KiB`) and generated OpenAPI JSON/Markdown specs into `.open-next/assets/_om-assets/*`, serving them at zero Worker script byte cost via Cloudflare Static Assets.
3. **DI & Entity Class-Name Preservation:** Rewrites anonymous minified class assignments (`let X = class {` -> `let X = class X {`), injects static `__awilixSrc` parameter signatures on `*Service|*Engine|*Resolver|*Provider|*Factory|*Manager` classes, patches Awilix `parseParameterList`, and runs `esbuild` with `keepNames: true` so both Awilix constructor DI and MikroORM `@Entity` discovery remain intact after minification.

---

## 3. Data Architecture (`open-mercato-d1` + `crm-edge-directory`)

### 3.1 Primary OLTP Database (`open-mercato-d1` — 392 Tables)

- **Core Schema (`packages/cloudflare-runtime/migrations-core/0001_open_mercato_core_d1.sql`):** 389 Open Mercato multi-tenant tables converted from PostgreSQL DDL via `sanitizeDdlForCloudflareD1` (UUIDv4 `randomblob` defaults, `CURRENT_TIMESTAMP`, removal of PostgreSQL operator classes/casts, and idempotent indices).
- **Platform Coordination & Observability Tables (3 tables):**
  - `_om_d1_advisory_locks`: Lease-expiring distributed lock table emulating `pg_try_advisory_xact_lock` / `pg_advisory_xact_lock`.
  - `_om_ops_telemetry_events`: Per-request latency, status, slice, Cloudflare Ray/colo, and client Web Vitals (`LCP`, `CLS`) log.
  - `_om_ops_issues`: Deduplicated 5xx system error and user feedback registry linked to GitHub Issue numbers/URLs.

### 3.2 Edge Routing Directory (`crm-edge-directory`)

- Managed by `EdgeDirectoryRepository` (`packages/cloudflare-runtime/src/d1-directory.ts`, migration `packages/cloudflare-runtime/migrations/0001_edge_directory.sql`).
- Resolves custom tenant hostnames (`hostname -> { tenantId, organizationId, status }`) and authenticates Edge MCP / API key prefixes (`key_prefix -> { tenantId, organizationId, rateLimitRpm, isRevoked }`) in single-millisecond D1 reads.

### 3.3 Hybrid Read/Write Execution Model

1. **Write & Complex Domain Path (MikroORM v7 + Kysely over D1):**
   - `packages/shared/src/lib/db/d1.ts` implements `CloudflareD1Driver` (`AbstractSqlDriver` + `SqlitePlatform` + Kysely `D1SqliteDriver`).
   - `normalizeRuntimeSqlForD1` rewrites PostgreSQL runtime SQL idioms (`ILIKE`, `::type` casts, `gen_random_uuid()`, `jsonb_array_elements`, `@>` JSON containment, `= ANY(...)`, `information_schema.tables/columns`, `date_trunc`, `AT TIME ZONE`) to valid D1 SQLite SQL.
   - `inlineExcessD1Parameters` keeps bound parameters within `D1_SAFE_BOUND_PARAM_BUDGET = 80` (safely below Cloudflare D1's 100-bind-parameter hard ceiling) by escaping excess literals inline.
   - `hydrateD1ReaderRows` restores SQLite `0/1` integer booleans and serialized JSON columns expected by upstream Open Mercato services.
2. **Edge Read Fast-Path (`apps/mercato/cloudflare/edge-fast-paths.ts`):**
   - Verifies staff `auth_token` JWTs in `< 0.1ms` using memoized Web Crypto `crypto.subtle.verify('HMAC', ...)` keys (`env.JWT_SECRET`).
   - Resolves user session, `is_super_admin`, role ACLs, and organization scope in a single `D1.batch` round-trip, then executes parameterized D1 SQL directly inside `mercato-web` (`X-OM-Fast-Path: d1-edge`) for 24+ high-frequency dashboard, navigation, CRM deals/pipelines/dictionaries/perspectives, notifications, messages, and auth endpoints.
   - Automatically falls back to the upstream OpenNext Worker slice if API-key auth, custom encrypted fields, or unsupported filter combinations are encountered.

---

## 4. 3-Tier Edge Cache, Domain-Scoped Epochs & SSR Concurrency Gate

### 4.1 3-Tier Cache Hierarchy (`edge-cache`)

- **L1 (Isolate Memory Map):** Sub-millisecond hot cache scoped by `(tenantId, orgId, userId/public, domainEpoch, pathname+query)`.
- **L2 (Cloudflare Cache API `caches.default`):** Colo-local sub-5ms cache for unauthenticated public HTML/RSC shells (`/start`, `/login`, `/reset`, `/privacy`, keyed by locale + query string `_om:pub:v4`) and epoch-versioned authenticated read payloads.
- **L3 (Cloudflare Workers KV `CACHE_KV` + `TenantCacheTagDO`):** Cross-colo shared epoch persistence and OpenAPI document cache (`_om:openapi:v1`).

### 4.2 Domain-Scoped Mutation Epochs (100% Read-Your-Writes)

Instead of evicting the entire tenant cache on every write, mutations increment granular domain epochs (`deals`, `interactions`, `entities`, `dictionaries`, `perspectives`, `shell`, `ai_meta`) plus propagate `Set-Cookie: om_edge_epoch=<ts>` and `X-OM-Tenant-Epoch`:
- Creating or deleting a task (`POST/DELETE /api/customers/interactions`) immediately invalidates `interactions` and widget todos (`< 50ms` fresh D1 read) **without** evicting `entities/definitions`, `deals`, or `/backend/customers/deals` caches, while triggering background `ctx.waitUntil` deal summary re-warming.

### 4.3 Priority SSR Stream Gate (`apps/mercato/cloudflare/entry.ts`)

When Next.js App Router renders `/backend` after login, `BackendLayout` mounts 20+ sidebar `<Link>` elements whose parallel `_rsc` prefetches previously stampeded `MERCATO_SSR` while `BackendIndex` awaited `getAuthFromCookies()`. `entry.ts` enforces:
1. **Interactive Priority Gate:** Tracks `activeSsrNavStreams`, buffering interactive `text/x-component` flights (~4–15 KB) until complete before releasing speculative prefetches.
2. **Speculative Prefetch Coalescer:** Serializes `next-router-prefetch: 1` requests at concurrency `1` and deduplicates identical in-flight URLs (`inflightSsrPrefetchMap`).
3. **Self-Heal Guard:** Rejects caching any RSC payload containing `NEXT_REDIRECT` or `/api/auth/session/refresh`, and retries once if a transient upstream auth-resolution race occurs while valid cookies are present.

---

## 5. Native Workers AI (`env.AI`) & Stateful Durable Object Agents

### 5.1 Zero-Key Workers AI Tool-Calling Adapter (`packages/ai-assistant`)

- `createWorkersAiBindingFetch` (`packages/ai-assistant/src/modules/ai_assistant/lib/llm-adapters/cloudflare-ai-gateway.ts`) bridges `@ai-sdk/openai` chat requests directly to Cloudflare's native `env.AI.run('@cf/meta/llama-3.3-70b-instruct-fp8-fast', ...)` binding without external HTTP egress or third-party API keys.
- **Dotted Tool-Name Encoding:** Encodes Open Mercato's dotted tool identifiers (e.g. `customers.list_deals` <-> `customers__dot__list_deals`) for Llama 3.3 function-calling compatibility, converts synchronous Workers AI tool/text outputs into OpenAI-compatible SSE chunks, and injects a **system + post-tool language-preservation directive** so multi-step tool turns always reply in the user's prompt language (e.g. Spanish).
- **Co-Located Tool Execution:** Co-locating `ai_assistant`, `customers`, and `search` shards inside `mercato-api-ops` allows `Customers Account Assistant` to execute D1 CRM tool calls in `~174ms` in-isolate.

### 5.2 `mercato-agents` Durable Objects (`apps/agents-worker`)

- `StatefulCrmAgent<TState>` persists state in Durable Object SQLite (`ctx.storage.sql`) inside `blockConcurrencyWhile`, exposing TC39 `@callable()` RPC methods (`POST /rpc`) and state inspection (`GET /state`).
- **Agents Implemented:**
  - `CrmCopilotAgent`: RBAC wildcard tool filtering + hibernation-safe resumable token streaming (`copilot_stream_chunks` keyed by `(stream_id, seq)` using `COALESCE(MAX(seq), 0) + 1`).
  - `InboxOpsTriageAgent`: Classifies inbound leads/emails and enforces a Human-in-the-Loop approval gate before dispatching high-stakes pricing/quote replies.
  - `DealPipelineAgent`: Computes deal win probability scores and schedules Durable Object `setAlarm` nudges for stalled deals.
  - `DocumentCollabDO`: Persists incremental binary Yjs CRDT document updates in SQLite.
  - `edge-mcp-handler.ts`: Authenticates D1 API key prefixes (`CRM_EDGE_DIRECTORY`) and serves JSON-RPC 2.0 `tools/list` and `tools/call` at `/mcp`.

---

## 6. Edge Observability, Client Beacon & Privacy-Safe GitHub Issues (`/ops`)

Implemented in `apps/mercato/cloudflare/observability.ts` and wired into `apps/mercato/cloudflare/entry.ts`:

1. **Zero-Latency Gateway Telemetry (`ctx.waitUntil`):** Records every request's method, normalized route, Worker slice (`mercato-edge`, `edge-cache`, `edge-sse`, `mercato-ssr`, `mercato-api*`), status code, duration (`ms`), `cf-ray`, and edge `colo` into `_om_ops_telemetry_events`.
2. **HTMLRewriter Client Beacon (`/ops/beacon.js`):** Injects a lightweight deferred script into HTML pages capturing `LCP`, `CLS`, `window.onerror`, `unhandledrejection`, client `>= 500` fetches, and AI error banners (`POST /api/ops/collect`), plus a non-intrusive bottom-left feedback pill (`POST /api/ops/feedback`).
3. **Deterministic Deduplication & Public Repo Privacy Scrubber:**
   - Computes `sha256(kind + ':' + method + ':' + normalizedPathname + ':' + status)` into `_om_ops_issues`.
   - Before exporting any automatic `5xx` bug report or user feedback item to the public `davidcastilloc/SuperHyperArchiCRM` repository via Wrangler secret `GITHUB_ISSUES_TOKEN`, `scrubSensitiveText` redacts all cookies, `Authorization` headers, JWTs, GitHub/OpenAI/Mercato API key prefixes, sensitive query parameters, and masks email addresses (`a***@domain.tld`).
4. **Live Protected `/ops` Console:** JWT-authenticated dark-mode operational dashboard (`GET /ops?window=15m|1h|24h`) displaying live request volume, Fast-Path Edge %, 5xx error rate, P50/P95/P99 latency, LCP Web Vitals, per-route slice bottleneck badges, and one-click links to live GitHub Issues.

---

## 7. Production SLO Verification Receipts

Verified against `https://crm.pc911itglobal.com` in real Google Chrome (`1440x1024`, 1 warmup + 5 measured navigations across all hot routes, commit `6c209b4293`):

| Metric | Target SLO | Measured Production Receipt |
|---|---|---|
| Global Edge P50 Latency (`/ops?window=15m`) | `< 50 ms` | **`11 ms`** |
| Global Edge P95 Latency (`/ops?window=15m`) | `< 200 ms` | **`47 ms`** |
| Edge Fast-Path Hit Ratio (`d1-edge` + `edge-cache` + `edge-sse`) | `> 85%` | **`97.6%`** |
| Dashboard Largest Contentful Paint (`LCP`) | `< 500 ms` | **`178–208 ms`** |
| HTTP `5xx` Error Rate (`1,786` live requests) | `0.00%` | **`0.00%`** (`0` console/page errors) |
| Read-Your-Writes Cache Consistency | `100%` immediate | **`100%`** (`POST/DELETE /api/customers/interactions` reflected in `39–56 ms`) |
| Worker Compressed Bundle Size (all 7 Workers) | `< 10 MiB` gzip | **All slices `< 10 MiB` gzip** |
