# Commercial SaaS Hardening, Sub-150ms Writes & Multi-Tenant Scale — Design Specification

- **Date:** 2026-12-06
- **Status:** Approved for Implementation (`Phases 11–14`)
- **Base Architecture:** `docs/superpowers/specs/2026-12-06-cloudflare-serverless-crm-design.md` & `docs/superpowers/DECISIONS.md`
- **Target Branch / Repository:** `feat/cloudflare-serverless` → `main` on `davidcastilloc/SuperHyperArchiCRM`
- **Runtime Baseline:** Cloudflare Workers (`workerd`, `compatibility_date: "2026-11-23"`, `compatibility_flags: ["nodejs_compat"]`), Cloudflare D1, KV, R2, Queues, Workflows, Durable Objects, Workers AI, Email Routing & Email Sending

---

## 1. Executive Summary & Architectural Goals

Phases 0–10 delivered a 100% Cloudflare Serverless Multi-Tenant AI CRM with Global P50 `11ms` / P95 `47ms` across `97.6%` of read traffic, native Workers AI tool-calling (`@cf/meta/llama-3.3-70b-instruct-fp8-fast`), Durable Object agents, and automated D1 `/ops` telemetry.

To transition from a single-database production deployment into a **commercially hardened, horizontally scalable B2B SaaS platform**, this specification defines four tightly scoped subsystems:

1. **Subsystem 1 — Production Access Hardening & Outbound Edge Transactional Email:** Lock down developer/onboarding surfaces (`/start` gated behind `OM_ENABLE_START_PAGE === 'true'`, defaulting to `302 /login`), enforce initial seeded-credential rotation (`OM_FORCE_CREDENTIAL_ROTATION` + CLI rotation tool), and replace Node TCP SMTP with a `workerd`-native outbound email transport (`RESEND_API_KEY` HTTPS Fetch + Cloudflare `SEND_EMAIL` binding).
2. **Subsystem 2 — Sub-150ms Write Latency (`Phase 11`):** Eliminate cold `1.8–2.0s` `ReflectMetadataProvider` boot overhead on write Worker slices via a build-time static MikroORM metadata manifest (`StaticD1MetadataProvider` for all 389 entities) and serve high-frequency standard CRM writes (`POST/DELETE /api/customers/interactions`, `PUT/PATCH /api/customers/deals`, `PUT/POST /api/dashboards/layout`) directly at the Gateway (`edge-write-fast-paths.ts`) with domain-epoch invalidation and `CRM_QUEUE` audit/search outbox dispatch.
3. **Subsystem 3 — Repository `main` Promotion & GitHub Actions CI/CD with `/ops` SLO Gate (`Phase 13`):** Archive the legacy pnpm branch non-destructively to `archive/legacy-pnpm` before promoting the Cloudflare Serverless tree to `main`, backed by `.github/workflows/cloudflare-deploy.yml` and `scripts/cloudflare/verify-ops-slo.mjs` enforcing repo guards, `< 10 MiB` gzipped slice budgets, and post-deploy `/ops?window=15m` SLOs (`errorCount5xx === 0`, `p95Ms <= 200`).
4. **Subsystem 4 — Database-per-Tenant D1 Horizontal Scaling & Omnichannel Webhook Router (`Phase 12`):** Scale beyond Cloudflare D1's `10 GB` single-database limit via `0002_tenant_databases.sql` on `crm-edge-directory` and `TenantD1Router` (`resolveTenantD1Database(tenantId, env)`), and unify inbound webhooks (`Stripe`, `Shopify`, `Microsoft 365`, and `Cloudflare Email Routing`) inside `apps/jobs-worker` with Web Crypto HMAC verification and `edge_webhook_idempotency` deduplication.

---

## 2. Architecture & Request Topology

```mermaid
flowchart LR
  Client["Browser / API / Webhook Caller"] --> GW["mercato-web Gateway (entry.ts)"]
  GW -->|"/start Gate + Rotation KV Check"| Guard["credential-rotation-guard.ts"]
  GW -->|"Hot Reads (<50ms)"| FastRead["edge-fast-paths.ts (D1.batch + Epoch Cache)"]
  GW -->|"Hot Standard Writes (<50ms)"| FastWrite["edge-write-fast-paths.ts"]
  GW -->|"Complex / Custom-Field Writes (<150ms)"| Slices["mercato-api* / mercato-ssr Slices"]
  FastRead --> Router["TenantD1Router (0002_tenant_databases.sql)"]
  FastWrite --> Router
  Slices --> StaticORM["StaticD1MetadataProvider + ambientContextD1Proxy"]
  StaticORM --> Router
  Router --> SharedD1["open-mercato-d1 (Shared Tier)"]
  Router --> DedD1["Dedicated Tenant D1 (Binding / HTTP API)"]
  FastWrite -->|"Side-Effects Outbox"| Queue["CRM_QUEUE / _om_edge_mutation_outbox"]
  Slices -->|"sendEmail()"| Email["edge-email-transport.ts (Resend HTTPS / SEND_EMAIL)"]
  Client -->|"Stripe / Shopify / MS365 / Email"| Jobs["mercato-jobs InboundConnectorRouter"]
  Jobs -->|"edge_webhook_idempotency"| DirD1["crm-edge-directory D1"]
  Jobs --> Queue
```

### Summary of HTTP & Operational Contracts

| Surface | Condition | Expected Status & Behavior |
|---|---|---|
| `GET /start` | `OM_ENABLE_START_PAGE !== 'true'` (default) | `302` to `/login` (same-origin sanitized `?redirect=` only) |
| `GET /` | Unauthenticated & `OM_ENABLE_START_PAGE !== 'true'` | `307` directly to `/login` |
| `/backend*` or mutating `/api/*` | `OM_FORCE_CREDENTIAL_ROTATION === 'true'` & KV flag `"1"` | `302 /login?reason=password_rotation_required` (HTML) or `403 credential_rotation_required` (JSON) |
| `POST/DELETE /api/customers/interactions` | Standard fields, unencrypted, `customers.interactions.manage` | `201`/`200` via `d1-edge-write`, bumps `interactions` epoch, enqueues `edge_mutation:side_effects` |
| `PUT/PATCH /api/customers/deals` | Stage/status subset, `customers.deals.manage` | `200` via `d1-edge-write`, bumps `deals` epoch, enqueues `edge_mutation:side_effects` |
| `PUT/POST /api/dashboards/layout` | Valid widget items, `dashboards.configure` | `200` via `d1-edge-write`, bumps `shell` epoch, enqueues `edge_mutation:side_effects` |
| `GET /api/ops/summary?window=15m` | Post-deploy CI/CD `verify-ops-slo.mjs` gate | Warmup if `totalRequests < 5`; pass iff `errorCount5xx === 0` and `p95Ms <= 200` |
| `POST /webhooks/:provider` | `stripe`, `shopify`, `ms365`, `email` on `mercato-jobs` | `401` invalid HMAC/skew; `200 { deduplicated: true }` replay; `200 { deduplicated: false }` queued |

---

## 3. Global Constraints

Every implementation task MUST satisfy these project-wide invariants:

- **Workers Compatibility:** `compatibility_date = "2026-11-23"` and `compatibility_flags = ["nodejs_compat"]` across all `wrangler*.jsonc` manifests; zero entropy (`crypto.randomUUID()`), timers, or network I/O during top-level module evaluation.
- **Worker Bundle Size Ceiling:** Every deployed Worker script slice (`mercato-web`, `mercato-ssr`, `mercato-api`, `mercato-api-ops`, `mercato-api-ext`, `mercato-jobs`, `mercato-agents`) MUST remain `< 10 MiB` (`10,485,760` bytes) after gzip level-9 compression.
- **D1 Prepared Statement Budget:** Every parameterized D1 SQL query MUST bind `<= 80` parameters natively (`D1_SAFE_BOUND_PARAM_BUDGET = 80`) or pass through `inlineExcessD1Parameters`, and MUST never issue raw `BEGIN`, `COMMIT`, `ROLLBACK`, `SAVEPOINT`, or `PRAGMA foreign_keys` statements.
- **Task & Context Discipline:** Each implementation task is scoped to `50–200` LOC max with TDD-first Jest verification (`yarn --cwd <workspace> test <path>`), `yarn check:module-coupling --fail`, and `yarn check:dep-versions`.
- **Zero OS Paths & Zero Secrets:** Tracked code, specs, plans, workflows, and scripts MUST contain zero OS-specific absolute paths and zero hardcoded API keys, JWT secrets, tokens, or plaintext passwords.
- **Git Identity:** All atomic Conventional Commits use `David Castillo <vikruzdavid@gmail.com>`.

---

## 4. Subsystem Specifications

### 4.1 Subsystem 1 — Production Access Hardening & Outbound Edge Transactional Email

#### 4.1.1 `/start` Gate & Open-Redirect Prevention
- **Problem:** `apps/mercato/src/app/start/page.tsx` exposes active module counts, live user/tenant/organization counts, and onboarding status. In commercial multi-tenant production, unauthenticated visitors should land directly on `/login`.
- **Design:**
  - Add `OM_ENABLE_START_PAGE?: string` and `OM_FORCE_CREDENTIAL_ROTATION?: string` to `OpenMercatoCloudflareEnv` (`packages/cloudflare-runtime/src/bindings.ts`) and default both to `"false"` in `apps/mercato/wrangler.jsonc`.
  - In `apps/mercato/cloudflare/entry.ts`, intercept `GET` / `HEAD` requests to `/start` (and `/start/*`) before `tryServeEdgeFastPath` or SSR dispatch: when `env.OM_ENABLE_START_PAGE !== 'true'`, return HTTP `302` to `/login` (preserving `?redirect=` ONLY if `sanitizeStartRedirectTarget(raw)` confirms it starts with a single `/`, does not start with `//` or `/\`, contains no ASCII control characters `[\x00-\x1f\x7f]`, and resolves to the same origin).
  - In `apps/mercato/cloudflare/edge-fast-paths.ts` (`handleRootRouterFastPath`), when `env.OM_ENABLE_START_PAGE !== 'true'`, skip the `start_page_dismissed` cookie check so unauthenticated `GET /` redirects (`307`) straight to `/login`.

#### 4.1.2 Initial Seeded Credential Rotation Guard & CLI
- **Design:**
  - Create `apps/mercato/cloudflare/credential-rotation-guard.ts` exporting `sanitizeStartRedirectTarget(raw, origin)`, `enforceStartAndRotationGates({ request, env, url })`, and `buildPasswordRotationSql({ email, passwordHash, nowIso })`.
  - When `env.OM_FORCE_CREDENTIAL_ROTATION === 'true'`, `enforceStartAndRotationGates` inspects verified staff JWT claims (`verifyEdgeStaffJwt`) on authenticated `/backend/*` and mutating `/api/*` requests (excluding `/api/auth/*`, `/api/ops/*`, and `/backend/profile*`). If `CACHE_KV` holds `_om:sec:force_rotate:<sub|global> === "1"`, browser navigations receive `302 /login?reason=password_rotation_required` and mutating API calls receive `403` `{ error: "Initial credential rotation required", code: "credential_rotation_required" }`.
  - Create `scripts/cloudflare/rotate-initial-credentials.mjs` using `@open-mercato/shared/lib/auth/passwordHasher` (`createPasswordHasher`, bcrypt cost 10 by default) to generate a high-entropy 24-character password (or hash one read via `OM_NEW_ADMIN_PASSWORD` env var, never CLI argv), emit parameterized D1 SQL (`UPDATE users SET password_hash = ?, updated_at = ? WHERE lower(email) = lower(?) AND deleted_at IS NULL`) or execute via `wrangler d1 execute --remote`, and clear `_om:sec:force_rotate:<userId>` in `CACHE_KV`.

#### 4.1.3 `workerd`-Native Outbound Email Transport (`edge-email-transport.ts`)
- **Problem:** Node SMTP (`nodemailer` over TCP port 25/465/587 in `@open-mercato/channel-smtp` / `@open-mercato/channel-ses`) is blocked or brittle in Cloudflare Workers isolates, causing password-reset (`authLinkEmails.ts`), user-invitation (`invitationEmail.ts`), and workflow alert emails (`sendEmail` in `@open-mercato/shared/lib/email/send`) to fail when no `workerd`-compatible `EmailTransport` is registered.
- **Design:**
  - Extend `OpenMercatoCloudflareEnv` in `packages/cloudflare-runtime/src/bindings.ts` with:
    - `SEND_EMAIL?: CloudflareSendEmailBinding` (`send(message: CloudflareOutboundEmailMessage): Promise<void>`)
    - `RESEND_API_KEY?: CloudflareSecretInput`
    - `EMAIL_FROM?: string` and `NOTIFICATIONS_EMAIL_FROM?: string`
  - Create `apps/mercato/cloudflare/edge-email-transport.ts` implementing `createCloudflareEdgeEmailTransport(resolveEnv)` and `registerCloudflareEdgeEmailTransport(resolveEnv)`:
    - Sanitizes header fields (`to`, `from`, `replyTo`, `subject`, and custom `headers`) by rejecting CR/LF/NUL (`[\r\n\0]`) to block MIME/header injection.
    - Renders `payload.react` via lazy `import('react-dom/server')` (`renderToStaticMarkup`) when `payload.html` is absent, and derives plain-text fallback when `payload.text` is absent.
    - **Primary HTTPS Provider (`RESEND_API_KEY`):** Sends `POST https://api.resend.com/emails` with `AbortSignal.timeout(8_000)`, mapping `from`, `to`, `subject`, `html`, `text`, `reply_to`, `headers`, and base64 `attachments`. Throws `EdgeEmailDeliveryError` (`retryable: status >= 500 || status === 429`) on non-2xx or timeout without echoing Bearer secrets.
    - **Native Binding Provider (`SEND_EMAIL`):** Builds a standards-compliant RFC-5322 MIME message (`Message-ID`, `Date`, `MIME-Version: 1.0`, `Content-Type: multipart/alternative` or `text/html; charset=utf-8`) and dispatches via `env.SEND_EMAIL.send(...)`.
  - Wire `registerCloudflareEdgeEmailTransport` into `apps/mercato/cloudflare/api-entry.ts`, `api-ops-entry.ts`, `api-ext-entry.ts`, `ssr-entry.ts`, and `deploy-ext-and-web.mjs` (hydrating `process.env.EMAIL_FROM` / `NOTIFICATIONS_EMAIL_FROM` from `env`).

---

### 4.2 Subsystem 2 — Sub-150ms Write Latency (`Phase 11`: Static MikroORM Metadata + Edge Write Fast-Paths)

#### 4.2.1 Build-Time Static Entity Metadata Manifest & `StaticD1MetadataProvider`
- **Problem:** Cold write isolates (`mercato-api`, `mercato-api-ops`, `mercato-api-ext`) spend `~1.8–2.0s` running `ReflectMetadataProvider` over 389 `@Entity` classes on first `getOrm()` initialization.
- **Design:**
  - Extend `apps/mercato/cloudflare/generate-d1-aot.mjs` so after `createCloudflareD1MikroOrm` discovers all 389 entities at build time, it extracts a deterministic JSON-serializable metadata dictionary (`StaticEntityMetadataManifest`: keyed by `className`, containing `tableName`, `collection`, `primaryKeys`, `serializedPrimaryKey`, `embeddable`, `abstract`, `properties`, `indexes`, `uniques`, `hooks`, and `filters`) to `apps/mercato/.mercato/generated/d1-entity-metadata.generated.mjs` (and `.d.ts`).
  - In `packages/shared/src/lib/db/d1.ts`, implement `StaticD1MetadataProvider` (extending `ReflectMetadataProvider` from `@mikro-orm/decorators/legacy`), `registerGlobalD1EntityMetadata(manifest)`, and `getGlobalD1EntityMetadata()`.
  - Update `createCloudflareD1MikroOrm` in `packages/shared/src/lib/db/d1.ts`: when a static manifest is supplied via `options.staticMetadata` or `getGlobalD1EntityMetadata()`, configure `StaticD1MetadataProvider` so known entities populate `EntityMetadata` directly from the pre-extracted manifest (`0` `Reflect.getMetadata` calls), while unknown/test-only entities delegate transparently to `ReflectMetadataProvider.prototype.loadEntityMetadata`.

#### 4.2.2 Direct Parameterized D1 Write Fast-Paths (`edge-write-fast-paths.ts`)
- **Problem:** High-frequency, low-complexity CRM mutations (`POST/DELETE /api/customers/interactions`, Kanban stage drags via `PUT/PATCH /api/customers/deals`, and widget reorder via `PUT/POST /api/dashboards/layout`) still hop across Worker service bindings and instantiate Awilix + MikroORM UnitOfWork even when no custom fields or tenant encryption are active.
- **Design:**
  - Export `ResolvedEdgePrincipal` and `resolveEdgePrincipal` from `apps/mercato/cloudflare/edge-fast-paths.ts`.
  - Create `apps/mercato/cloudflare/edge-write-fast-paths.ts` exporting `tryServeEdgeWriteFastPath({ request, env, ctx })` and invoke it in `apps/mercato/cloudflare/entry.ts` immediately after `tryServeEdgeFastPath`.
  - **Eligibility Guards (Safe Fallback to Upstream):** Returns `null` (delegating to `mercato-api*`) if `env.TENANT_DATA_ENCRYPTION === 'true'`, `hasApiKeyHeader(request)` is true, body exceeds `32 KiB`, or JSON payload contains custom-field keys (`customFields` or `cf_*` / `cfs_*`).
  - **Supported Fast-Path Mutations (`< 25ms` Edge Execution):**
    1. `POST /api/customers/interactions`: Requires `customers.interactions.manage`, valid `entityId` UUID belonging to caller `(tenant_id, organization_id)` in `customer_entities`, and valid `interactionType` (`task`, `call`, `meeting`, `note`, `email`); inserts into `customer_interactions` via parameterized `D1.prepare(...).bind(...)`.
    2. `DELETE /api/customers/interactions`: Requires `customers.interactions.manage` and `id` UUID (via query `?id=` or JSON `{ id }`); performs soft-delete `UPDATE customer_interactions SET deleted_at = ?, updated_at = ? WHERE id = ? AND tenant_id = ? AND organization_id IN (...) AND deleted_at IS NULL`.
    3. `PUT /api/customers/deals` & `PATCH /api/customers/deals`: Handles Kanban stage/status mutations when body keys are a subset of `{ id, pipelineStageId, pipelineStage, status, probability, expectedCloseAt }` (requires `customers.deals.manage`); verifies target `pipeline_stage_id` belongs to the tenant/org when provided and updates `customer_deals` (`updated_at = nowIso`).
    4. `PUT /api/dashboards/layout` & `POST /api/dashboards/layout`: Requires `dashboards.configure`; normalizes `items` order/priority (`normalizeLayoutItems`) and upserts `dashboard_layouts` for `(user_id, tenant_id, organization_id)`.
  - **Epoch Invalidation & Durable Side-Effect Outbox:**
    - Calls `bumpTenantMutationEpoch` on the returned `Response` so affected read caches (`interactions`, `deals`, `shell`) invalidate immediately (`x-om-fast-path: d1-edge-write`, slice `'mercato-edge'`).
    - Enqueues a `CloudflareQueueWireMessage` (`queueName: 'edge_mutation:side_effects'`) to `env.CRM_QUEUE` containing `{ mutationKind, resourceKind, resourceId, tenantId, organizationId, actorUserId, occurredAt, changes }` for asynchronous `action_logs` audit persistence and search token indexing. If `env.CRM_QUEUE` is absent or `.send()` throws, persists the envelope into D1 fallback table `_om_edge_mutation_outbox` before returning HTTP `200`/`201` so zero audit/search events are lost:
      ```sql
      CREATE TABLE IF NOT EXISTS _om_edge_mutation_outbox (
        id TEXT PRIMARY KEY,
        queue_name TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      ```

---

### 4.3 Subsystem 3 — Repository `main` Promotion & GitHub Actions CI/CD with `/ops` SLO Gate (`Phase 13`)

#### 4.3.1 Non-Destructive `main` Branch Promotion (`promote-main-branch.mjs`)
- **Problem:** `davidcastilloc/SuperHyperArchiCRM` currently holds an older pnpm baseline on `main` while the production Cloudflare Serverless codebase lives on `feat/cloudflare-serverless`.
- **Design:**
  - Create `apps/mercato/cloudflare/main-promotion.ts` and CLI `scripts/cloudflare/promote-main-branch.mjs`:
    1. Defaults to `--dry-run` (requires explicit `--execute` flag to mutate remote refs).
    2. Verifies clean working tree, verifies required serverless manifests exist (`apps/mercato/wrangler.jsonc`, `apps/jobs-worker/wrangler.jsonc`, `apps/agents-worker/wrangler.jsonc`), and resolves exact commit SHAs for `archicrm/main` and `archicrm/feat/cloudflare-serverless`.
    3. Pushes `archicrm/main` SHA to `refs/heads/archive/legacy-pnpm` on `archicrm` FIRST (if `archive/legacy-pnpm` already exists, verifies its SHA matches either `archicrm/main` or an explicitly acknowledged `--expected-archive-sha`), then verifies `git ls-remote archicrm refs/heads/archive/legacy-pnpm` matches before updating `refs/heads/main` to `feat/cloudflare-serverless`.

#### 4.3.2 GitHub Actions CI/CD & Post-Deploy `/ops` SLO Gate
- **Design:**
  - Create `apps/mercato/cloudflare/ops-slo-gate.ts` and CLI `scripts/cloudflare/verify-ops-slo.mjs`:
    - Queries `/health` (`status === 'ok'`), `/api/docs/openapi` (`200`), and `/api/ops/summary?window=15m` (authenticated with `Authorization: Bearer <OPS_SLO_BEARER_TOKEN>`).
    - **Cold-Window Warmup Protocol:** If `kpis.totalRequests < minSamples` (default `5`), fires `minSamples` synthetic HTTP probes (without `x-om-warmup: 1`, with `x-ops-synthetic-probe: 1`) against `/login`, `/api/docs/openapi`, and `/api/customers/deals?page=1&pageSize=5`, waits `1,500ms` for `ctx.waitUntil` D1 telemetry flush, and re-queries `/api/ops/summary?window=15m`.
    - Asserts `kpis.totalRequests >= minSamples`, `kpis.errorCount5xx === 0`, `kpis.errorRatePct === 0`, and `kpis.p95Ms <= 200` (exiting `0` on pass, `1` with structured JSON diagnostics on breach).
  - Create `.github/workflows/cloudflare-deploy.yml` with three jobs:
    1. `verify`: Runs on PRs and pushes to `main` / `feat/cloudflare-serverless`; executes `yarn check:dep-versions`, `yarn check:module-coupling --fail`, targeted Cloudflare Jest suites, and verifies gzipped Worker slice bundles `< 10 MiB`.
    2. `deploy`: Runs on `push` to `main` or `feat/cloudflare-serverless`; applies remote D1 migrations (`crm-edge-directory`, `open-mercato-d1`) and deploys `mercato-jobs`, `mercato-agents`, and `apps/mercato/cloudflare/deploy-ext-and-web.mjs --all`.
    3. `slo-gate`: Runs `node scripts/cloudflare/verify-ops-slo.mjs --url ${{ vars.APP_URL || 'https://crm.pc911itglobal.com' }} --window 15m` using `secrets.OPS_SLO_BEARER_TOKEN`.

---

### 4.4 Subsystem 4 — Database-per-Tenant D1 Horizontal Scaling & Omnichannel Webhook Router (`Phase 12`)

#### 4.4.1 `0002_tenant_databases.sql` & `TenantD1Router` (`resolveTenantD1Database`)
- **Problem:** Enterprise tenants require dedicated physical D1 databases (`10 GB` isolation, compliance residency, zero noisy-neighbor write contention) while SMB tenants share `open-mercato-d1`.
- **Design:**
  - Add `packages/cloudflare-runtime/migrations/0002_tenant_databases.sql` creating `edge_tenant_databases`:
    ```sql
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
    ```
  - Create `packages/cloudflare-runtime/src/tenant-d1-router.ts` implementing:
    - `TenantD1Router` + `resolveTenantD1Database(tenantId, env, options)` with bounded isolate memory cache (`60s` TTL) + optional `CACHE_KV` read-through (`_om:tenant_db:v1:<tenantId>`).
    - Resolution rules:
      1. Missing `tenantId` or no row / `tier === 'shared'` with `status === 'active'` → returns `{ tier: 'shared', source: 'default-binding', db: env.CRM_DB }`.
      2. `status !== 'active'` (e.g., `'suspended'`, `'migrating'`) → throws `CloudflareRuntimeError('tenant_db_unavailable', ...)` (**fail closed**).
      3. `tier === 'dedicated'` with bound `env[binding_name]` → returns `{ tier: 'dedicated', source: 'worker-binding', db: env[binding_name] }`.
      4. `tier === 'dedicated'` with `d1_database_id` + `CLOUDFLARE_D1_API_TOKEN` + `(row.account_id || env.CLOUDFLARE_ACCOUNT_ID)` → returns `{ tier: 'dedicated', source: 'http-api', db: createHttpD1DatabaseAdapter(...) }` wrapping Cloudflare's `/client/v4/accounts/:accountId/d1/database/:databaseId/query` REST endpoint in a full `CloudflareD1Database` (`prepare`, `batch`, `exec`) adapter.
      5. `tier === 'dedicated'` missing both binding and HTTP API credentials → throws `CloudflareRuntimeError('tenant_db_unavailable', ...)` (never silently writes dedicated tenant data into shared `CRM_DB`!).
  - **Zero Cross-Tenant Connection Bleed:** Add `readonly tenantD1?: CloudflareD1Database` to `CloudflareRequestStore` (`packages/cloudflare-runtime/src/context.ts`) and update `resolveAmbientCloudflareD1()` in `packages/shared/src/lib/db/mikro.ts` so `ambientContextD1Proxy` reads `store.tenantD1 ?? store.env.CRM_DB` per `AsyncLocalStorage` execution context, guaranteeing concurrent requests on a warm isolate route every SQL statement to their own tenant's D1 instance.

#### 4.4.2 Unified `InboundConnectorRouter` (`apps/jobs-worker`)
- **Design:**
  - Create `apps/jobs-worker/src/webhooks/inbound-connector-router.ts` handling `POST /webhooks/:provider` (`stripe`, `shopify`, `ms365`, `email`) and wire into `apps/jobs-worker/src/index.ts` + `apps/jobs-worker/src/email/inbound-email.ts`:
    1. **Microsoft 365 Validation Handshake:** `POST /webhooks/ms365?validationToken=<token>` validates token printable ASCII length (`<= 512` chars, no HTML/CRLF) and responds `200 text/plain; charset=utf-8` immediately.
    2. **Web Crypto Signature Verification (Pre-Queue, Constant-Time):**
       - `stripe`: Parses `Stripe-Signature` (`t=<unixSec>,v1=<hexSig>`), rejects clock skew `> 300s`, verifies Web Crypto HMAC-SHA256 over `${t}.${rawBody}` with `env.STRIPE_WEBHOOK_SECRET`.
       - `shopify`: Verifies base64 HMAC-SHA256 in `X-Shopify-Hmac-Sha256` over `rawBody` with `env.SHOPIFY_WEBHOOK_SECRET`; extracts `X-Shopify-Webhook-Id` and `X-Shopify-Shop-Domain`.
       - `ms365`: Verifies `value[].clientState` constant-time digest match against `env.MS365_WEBHOOK_CLIENT_SECRET`.
       - `email` (HTTP webhook or Worker `email()` handler): Deduplicates `Message-ID` via `EdgeDirectoryRepository.claimWebhookDelivery` (`edge_webhook_idempotency`).
    3. **Idempotency & Queue Fan-Out:** Claims `(provider, deliveryId)` in `CRM_EDGE_DIRECTORY` (`edge_webhook_idempotency`, `24h` TTL). Duplicate deliveries return `200 { ok: true, deduplicated: true }` without re-enqueueing; fresh deliveries dispatch typed `CloudflareQueueWireMessage` (`webhooks:inbound:stripe`, `webhooks:inbound:shopify`, `webhooks:inbound:ms365`, `inbox_ops:inbound_email`) to `env.CRM_QUEUE`, and `apps/jobs-worker/src/index.ts` (`buildActiveQueueHandlers`) registers handlers for `'edge_mutation:side_effects'` (persisting `action_logs` audit entries to tenant D1) and `'webhooks:inbound:*'`.
