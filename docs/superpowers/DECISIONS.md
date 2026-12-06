# Architectural Decisions & Root-Cause Log (`DECISIONS.md`)

Distilled engineering decisions, non-obvious `workerd` / D1 constraints, and root-cause bug fixes discovered while building and hardening the 100% Cloudflare Serverless Multi-Tenant AI CRM on Open Mercato `v0.11.0` (`feat/cloudflare-serverless`).

---

## 2026-12-05 / 2026-12-06 — Cloudflare Serverless Architecture & Edge Hardening

### 1. Preserving Awilix Constructor DI Across Webpack & `esbuild` Minification (`__awilixSrc`)
- **Symptom:** Production Worker slices threw `AwilixResolutionError` at runtime when resolving services (`*Service`, `*Engine`, `*Resolver`, `*Provider`, `*Factory`, `*Manager`) because webpack/esbuild minified constructor parameter names (`constructor(e, t)`), breaking Awilix's `parseParameterList(fn.toString())` reflection.
- **Root Cause:** Open Mercato relies on `CLASSIC` / parameter-name Awilix injection across core and enterprise modules; minifying server chunks without preserving original parameter identifiers destroys DI token lookup, while disabling minification completely pushes Worker bundles past Cloudflare's `10 MiB` compressed script limit.
- **Decision / Fix:** Before running `esbuild` minification in `apps/mercato/cloudflare/bundle-slices.mjs` (`preserveAwilixDiMetadata`), inject `static __awilixSrc = "class { constructor(<originalParams>) {} }"` onto DI target classes and patch Awilix's `resolvers.js` (`parseParameterList(fn.__awilixSrc || fn.toString())`). Bundles stay `< 10 MiB` gzipped while 100% of Awilix constructor parameter names resolve deterministically.

### 2. Preserving MikroORM `@Entity` Class Identifiers (`keepNames: true` + Named Class Expressions)
- **Symptom:** Requests hitting ORM-backed routes failed during entity discovery or relation hydration because minified class constructors all reported `.name === ""` or single-letter mangled names (`class a {}`), mismatching MikroORM metadata keys (`CustomerDeal`, `Organization`, `Tenant`).
- **Root Cause:** Two separate build stages stripped class names: (1) Next.js webpack emitted anonymous class expressions (`let Organization = class { ... }`), and (2) `wrangler deploy --dry-run` / `bundleServer` re-minified server payloads without `keepNames: true`.
- **Decision / Fix:** In `apps/mercato/cloudflare/bundle-slices.mjs` and `apps/mercato/cloudflare/deploy-ext-and-web.mjs`, rewrite `let Foo = class {` to `let Foo = class Foo {` across server chunks, run `esbuild` with `keepNames: true` on `payload.mjs`, and deploy with `wrangler deploy --no-bundle` so Wrangler never re-mangles entity constructor names (`5944400e07`).

### 3. `workerd` Global-Scope Entropy & I/O Restriction (Deferred SDK Initialization)
- **Symptom:** Worker startup failed validation under `workerd` when modules imported Node/AWS S3 SDK clients (`@aws-sdk/client-s3`, `@aws-sdk/s3-request-presigner`) or invoked `crypto.randomUUID()` / system clock entropy during top-level module evaluation, and mismatched `compatibility_date` settings caused subtle `nodejs_compat` behavior drift across Workers.
- **Root Cause:** Cloudflare `workerd` forbids generating cryptographic entropy, timers, or network I/O in the global module evaluation phase (outside a `fetch` / `queue` / `scheduled` / `alarm` execution context) to support deterministic V8 snapshot pre-warming.
- **Decision / Fix:** Standardized `compatibility_date: "2026-11-23"` + `compatibility_flags: ["nodejs_compat"]` across all `wrangler*.jsonc` configs and refactored `packages/storage-r2/src/r2-driver.ts` (and related adapters) to lazily `await import(...)` / instantiate S3 presigners strictly inside request-scoped methods (`fd0b2b970e`).

### 4. Cloudflare D1 100-Bind-Parameter Ceiling & PostgreSQL-to-SQLite Runtime Dialect Translation
- **Symptom:** Bulk RBAC feature checks, entity index queries, and MikroORM `WHERE id IN (...)` queries threw `D1_ERROR: too many SQL variables` when parameter arrays exceeded 100 placeholders, while PostgreSQL-native SQL idioms (`ILIKE`, `::jsonb`, `gen_random_uuid()`, `@>` JSON containment, `= ANY(...)`, `pg_try_advisory_xact_lock`, `information_schema.columns`) threw SQLite syntax errors.
- **Root Cause:** Cloudflare D1 enforces a stricter bound-variable cap (100 parameters per prepared statement) than standard SQLite (`SQLITE_MAX_VARIABLE_NUMBER = 999/32766`), and upstream Open Mercato modules issue raw Kysely/Knex PostgreSQL fragments alongside MikroORM queries.
- **Decision / Fix:** Implemented three composable layers in `packages/shared/src/lib/db/d1.ts` (and injected them into pre-built server chunks via `bundle-slices.mjs`):
  1. `normalizeRuntimeSqlForD1(sql)`: Deterministically rewrites PostgreSQL casts, `ILIKE`, `information_schema` catalog queries (via `sqlite_master` + `pragma_table_info`), JSON containment (`json_each`), `date_trunc`, and advisory lock calls (`_om_d1_advisory_locks`).
  2. `inlineExcessD1Parameters(sql, params)`: Keeps the first `D1_SAFE_BOUND_PARAM_BUDGET = 80` bind parameters bound natively and safely escapes/inlines parameters `81..N` as SQLite literals (`NULL`, finite numbers, hex `X'...'` blobs, single-quote-doubled strings).
  3. `hydrateD1ReaderRows(rawSql, rows)`: Converts SQLite `0/1` integers on `is_*`/`has_*` boolean columns and JSON text columns back into JavaScript booleans and objects (`c8746a52e9`).

### 5. Durable Object SQLite `COALESCE(MAX(seq), 0)` Hibernation Recovery
- **Symptom:** After a `CrmCopilotAgent` Durable Object hibernated or evicted its in-memory V8 isolate between streaming turns, calling `appendStreamChunks` reset an in-memory `seq` counter to `1`, colliding with `PRIMARY KEY (stream_id, seq)` in `copilot_stream_chunks` or overwriting earlier chunks.
- **Root Cause:** Durable Objects preserve `ctx.storage.sql` SQLite tables across hibernation cycles, whereas instance fields on the TypeScript class reset to constructor defaults whenever `workerd` evicts and re-hydrates the DO instance.
- **Decision / Fix:** Removed volatile in-memory sequence counters in `apps/agents-worker/src/agents/crm-copilot.agent.ts` and derived the next sequence number atomically from SQLite via `SELECT COALESCE(MAX(seq), 0) AS max_seq FROM copilot_stream_chunks WHERE stream_id = ?` before inserting new stream chunks (`10abcff4f9`).

### 6. TC39 Stage 3 `@callable()` Decorators vs Legacy TypeScript `experimentalDecorators`
- **Symptom:** Combining Cloudflare Agents SDK style `@callable()` method decorators (`ClassMethodDecoratorContext`) with Open Mercato's root `experimentalDecorators: true` (required by MikroORM v7 legacy `@Entity` / `@Property` decorators) caused TypeScript signature errors (`Unable to resolve signature of method decorator when called as an expression`).
- **Root Cause:** MikroORM packages in this monorepo rely on TypeScript legacy Stage 1/2 decorators (`(target, propertyKey, descriptor)`), whereas Cloudflare's `@callable()` RPC registration uses standard TC39 Stage 3 decorators (`(target, context: ClassMethodDecoratorContext)` with `context.addInitializer`).
- **Decision / Fix:** Isolated `apps/agents-worker` in its own Worker package with `"experimentalDecorators": false` in `apps/agents-worker/tsconfig.json`, implementing a zero-dependency TC39 `@callable()` decorator in `apps/agents-worker/src/runtime/agent-base.ts` backed by `Symbol.for('@open-mercato/agents-worker.callables.v1')` (`f51c882c93`).

### 7. Next.js 16 App Router `_rsc` Prefetch Storm & Post-Login Blank `<main>` Mitigation
- **Symptom:** In real Chrome E2E runs (`4/5` reproductions prior to fix), logging in via `/login?role=superadmin` and navigating (`router.replace('/backend')`) rendered the outer sidebar shell (`BackendLayout`) with an empty `<main>` (`0` dashboard widgets) until a manual page reload.
- **Root Cause:** Streaming `BackendLayout` mounted 22 sidebar `<Link>` components that immediately fired 22 concurrent `GET /backend/*?_rsc=...` (`next-router-prefetch: 1`) requests into `MERCATO_SSR` while `BackendIndex` was still awaiting `getAuthFromCookies()`. Under isolate I/O contention, `getAuthFromCookies()` caught `AuthResolutionUnavailableError` and emitted an in-stream RSC redirect to `/api/auth/session/refresh`, aborting the `<main>` RSC subtree.
- **Decision / Fix:** Added a **Priority SSR Stream Gate** in `apps/mercato/cloudflare/entry.ts` (`6c209b4293`) that:
  1. Buffers interactive RSC navigation flights (~4–15 KB) completely before releasing `activeSsrNavStreams`.
  2. Queues and coalesces speculative `next-router-prefetch: 1` requests behind active interactive renders at concurrency `1`.
  3. Rejects caching any RSC flight containing `NEXT_REDIRECT` or `session/refresh`, and self-heals with a single immediate retry if a transient auth redirect occurs while valid session cookies are present. Result: `5/5` Chrome post-login transitions populated `<main>` in `< 45ms` with `0` blank states.

### 8. Native Workers AI (`env.AI`) Dotted Tool Encoding & Post-Tool Language Drift Fix
- **Symptom:** (1) Passing Open Mercato tool names like `customers.list_deals` directly to `@cf/meta/llama-3.3-70b-instruct-fp8-fast` failed tool schema validation or returned `empty_response`, and (2) when a user asked `"Como funciona esto?"` in Spanish, Llama 3.3 called `customers.list_deals` (receiving English JSON + English system instructions) and switched its final answer to English (`"Here are the deals in scope..."`).
- **Root Cause:** Workers AI function-calling expects alphanumeric/underscore function names (`^[a-zA-Z0-9_-]+$`), and Llama-3.3-70b exhibits strong language recency bias toward English tool outputs when system prompts are written in English.
- **Decision / Fix:** In `createWorkersAiBindingFetch` (`packages/ai-assistant/src/modules/ai_assistant/lib/llm-adapters/cloudflare-ai-gateway.ts`), bi-directionally encode dots (`customers.list_deals` <-> `customers__dot__list_deals`), convert Workers AI responses into OpenAI-compatible SSE chunks, and inject an explicit language-matching directive on both the system message and post-tool continuation turns so responses always match the user's latest prompt language (`73e251f2ac`, `7ae8127862`).

### 9. Hybrid `d1-edge` Fast-Path + Domain-Scoped Epoch Cache + MikroORM Write Architecture
- **Symptom:** Routing all 15+ concurrent dashboard, topbar, and CRM read requests through Next.js + Awilix + MikroORM (`389` entities) produced `2,000–6,546ms` P95 latencies, while using a single global per-tenant cache epoch caused a single task mutation (`POST /api/customers/interactions`) to evict unrelated `/api/entities/definitions` and `/api/customers/deals` caches (`2.2–2.7s` cold spikes).
- **Root Cause:** Read-only UI widgets, dictionaries, perspectives, auth session checks, and SSE heartbeats do not require unit-of-work entity change tracking, and invalidating coarse tenant epochs creates unnecessary cross-domain cache thrashing.
- **Decision / Fix:** Adopted a **CQRS-at-the-Edge** split (`apps/mercato/cloudflare/edge-fast-paths.ts`):
  - **Hot Reads (`97.6%` of requests):** Verified at the Edge via memoized Web Crypto HMAC-SHA256 (`< 0.1ms`) and served by parameterized `D1.batch` queries (`d1-edge`), 3-tier `edge-cache` with **domain-scoped epochs** (`deals`, `interactions`, `entities`, `dictionaries`, `perspectives`, `shell`, `ai_meta`), and Edge SSE (`edge-sse`), achieving **Global P50 `11ms` / P95 `47ms`**.
  - **Domain Writes (`POST/PUT/PATCH/DELETE`):** Routed to the canonical OpenNext + MikroORM Worker slices (`mercato-api*`), preserving 100% of Open Mercato's validation, custom fields, RBAC, and audit/event side effects while bumping only the affected domain epoch (`3f0b06b2a9`, `6c209b4293`).
