# Commercial SaaS Hardening, Sub-150ms Writes & Multi-Tenant Scale Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Harden the Cloudflare Serverless CRM for commercial multi-tenant SaaS operations by gating developer onboarding routes, enabling `workerd`-native outbound transactional email, cutting write latency below `150ms` via static MikroORM metadata and Edge D1 write fast-paths, automating `main` branch CI/CD with `/ops` SLO gates, and adding database-per-tenant D1 routing plus omnichannel HMAC webhook ingestion.

**Architecture:** Extends the 5-slice OpenNext Gateway (`mercato-web`, `mercato-ssr`, `mercato-api*`) and background Workers (`mercato-jobs`, `mercato-agents`) across four clean boundaries: (1) Edge access/rotation guards + HTTPS/Email-Sending transport, (2) AOT static MikroORM metadata + parameterized `D1.batch` write fast-paths with `CRM_QUEUE`/D1 outbox durability, (3) non-destructive `archive/legacy-pnpm` branch promotion + GitHub Actions `/ops` SLO verification, and (4) `crm-edge-directory`-backed `TenantD1Router` + `AsyncLocalStorage` D1 isolation + Web Crypto HMAC webhook routing.

**Tech Stack:** TypeScript 7, Next.js 16 (`@opennextjs/cloudflare` `1.20.20`), Cloudflare Workers (`workerd` `2026-11-23`), Cloudflare D1 / KV / R2 / Queues / Email Sending, MikroORM `7.1.14`, Kysely, Awilix `13`, Web Crypto API, Jest `30.4.2`, GitHub Actions.

**Spec:** `docs/superpowers/specs/2026-12-06-saas-commercial-hardening-scale-design.md`

## Global Constraints

- `compatibility_date: "2026-11-23"` and `compatibility_flags: ["nodejs_compat"]` across all `wrangler*.jsonc` configs; zero `crypto.randomUUID()`, timers, or network I/O at top-level module evaluation.
- Every deployed Worker slice (`mercato-web`, `mercato-ssr`, `mercato-api`, `mercato-api-ops`, `mercato-api-ext`, `mercato-jobs`, `mercato-agents`) MUST stay `< 10 MiB` (`10,485,760` bytes) gzipped (`zlib.gzipSync(..., { level: 9 })`).
- Each task is scoped to `50–200` LOC max of production code, zero `TODO` / placeholder stubs, zero mock-only tests, zero OS-specific absolute paths, and zero hardcoded secrets, tokens, or passwords.
- Every D1 prepared statement MUST keep native bound parameters `<= 80` (`D1_SAFE_BOUND_PARAM_BUDGET = 80`) before `inlineExcessD1Parameters` and MUST never emit raw `BEGIN`, `COMMIT`, `ROLLBACK`, `SAVEPOINT`, or `PRAGMA foreign_keys`.
- Every task MUST pass its workspace Jest suite (`yarn --cwd <workspace> test <testPath>`) plus repository guards (`yarn check:module-coupling --fail` and `yarn check:dep-versions`).
- Every completed task MUST mark `- [x]` in this plan, update `docs/superpowers/DECISIONS.md` only if a non-obvious constraint was discovered, and create an atomic Conventional Commit authored by `David Castillo <vikruzdavid@gmail.com>`.

## Review Focus

1. **Open-redirect injection on `/start` → `/login?redirect=...` (Task 1):** Requests to `/start?redirect=//evil.example`, `/start?redirect=/\evil.example`, or `/start?redirect=/%0d%0aSet-Cookie:x` when `OM_ENABLE_START_PAGE !== 'true'` MUST drop the untrusted redirect target and return `302 /login` on the request's own origin.
2. **CRLF MIME header injection, secret leakage, or `5xx`/timeout hang in Edge email sender (Task 2):** `to`, `from`, `replyTo`, `subject`, or `headers` containing `\r`, `\n`, or `\0` MUST throw `EdgeEmailValidationError` before any `fetch` or `SEND_EMAIL` call, and a Resend `503` or `AbortError` timeout MUST throw `EdgeEmailDeliveryError` (`retryable: true`) without exposing `RESEND_API_KEY` in the error message.
3. **Dropped search/audit side-effects when Edge write fast-path bypasses MikroORM or `CRM_QUEUE` fails (Task 4):** Every `d1-edge-write` mutation MUST bump only its affected cache domain epoch (`interactions`, `deals`, or `shell`) AND dispatch an `edge_mutation:side_effects` wire message to `CRM_QUEUE`; if `CRM_QUEUE` is absent or `.send()` rejects, it MUST write the event into D1 table `_om_edge_mutation_outbox` before returning HTTP `200`/`201`.
4. **False-fail or blind-pass `/ops?window=15m` SLO gate on a cold post-deploy window with `0` requests (Task 6):** When `/api/ops/summary?window=15m` returns `totalRequests < 5`, `verifyOpsSloGate` MUST execute `5` synthetic probes without `x-om-warmup: 1` so `observability.ts` records real latency, re-poll `/api/ops/summary?window=15m`, and fail closed if `totalRequests < 5`, `errorCount5xx > 0`, or `p95Ms > 200`.
5. **Cross-tenant D1 connection bleed across concurrent `AsyncLocalStorage` requests & silent fallback on dedicated tenant errors (Task 7):** Concurrent `runWithCloudflareContext` requests (`Tenant A` dedicated D1 vs `Tenant B` shared `CRM_DB`) MUST isolate SQL queries via `store.tenantD1` on `ambientContextD1Proxy`, and a `dedicated` tenant with `status = 'suspended'` or missing binding/API credentials MUST throw `CloudflareRuntimeError('tenant_db_unavailable')` rather than silently falling back to shared `CRM_DB`.

---

## Multi-Terminal Execution Quickstart

To execute this plan in a dedicated terminal without disturbing active workspaces (`superpowers:using-git-worktrees` + `multi-instance-handoff`):

```bash
git fetch archicrm
git worktree add ../crm-saas-hardening -b feat/saas-hardening archicrm/feat/cloudflare-serverless
cd ../crm-saas-hardening && git status -sb
```

Resume from the first unchecked `- [ ]` step below, verify with real terminal receipts, mark `- [x]`, and commit under `David Castillo <vikruzdavid@gmail.com>`.

---

## File Structure

- `packages/cloudflare-runtime/src/bindings.ts` & `packages/cloudflare-runtime/src/errors.ts` *(Modify)* — Add `SEND_EMAIL`, `RESEND_API_KEY`, `OM_ENABLE_START_PAGE`, `OM_FORCE_CREDENTIAL_ROTATION`, `CLOUDFLARE_D1_API_TOKEN`, webhook secret bindings, and `'tenant_db_unavailable'` error code.
- `packages/cloudflare-runtime/src/context.ts` *(Modify)* — Add optional per-request `tenantD1?: CloudflareD1Database` to `CloudflareRequestStore`.
- `packages/cloudflare-runtime/migrations/0002_tenant_databases.sql` *(Create)* — `edge_tenant_databases` D1 control-plane schema.
- `packages/cloudflare-runtime/src/tenant-d1-router.ts`, `src/index.ts`, & `package.json` *(Create/Modify)* — `resolveTenantD1Database` + `createHttpD1DatabaseAdapter` with `60s` memory/KV caching.
- `packages/shared/src/lib/db/d1.ts` *(Modify)* — `StaticD1MetadataProvider` + global static entity metadata registry for `< 5ms` cold write ORM boot.
- `packages/shared/src/lib/db/mikro.ts` *(Modify)* — Update `resolveAmbientCloudflareD1` to prioritize `store.tenantD1` per `AsyncLocalStorage` request.
- `apps/mercato/cloudflare/credential-rotation-guard.ts` & `scripts/cloudflare/rotate-initial-credentials.mjs` *(Create)* — `/start` gate with open-redirect sanitization, `OM_FORCE_CREDENTIAL_ROTATION` KV check, and rotation CLI.
- `apps/mercato/cloudflare/edge-email-transport.ts` *(Create)* — `workerd`-native `EmailTransport` (`RESEND_API_KEY` HTTPS + `SEND_EMAIL` MIME binding).
- `apps/mercato/cloudflare/generate-d1-aot.mjs` *(Modify)* — Emit `d1-entity-metadata.generated.mjs` alongside `d1-compiled-functions.generated.mjs`.
- `apps/mercato/cloudflare/edge-write-fast-paths.ts` *(Create)* — Direct parameterized D1 write fast-paths (`interactions`, `deals` stage moves, `dashboards/layout`) with epoch bumps + `CRM_QUEUE`/D1 outbox.
- `apps/mercato/cloudflare/entry.ts`, `edge-fast-paths.ts`, `api-entry.ts`, `api-ops-entry.ts`, `api-ext-entry.ts`, `ssr-entry.ts`, `deploy-ext-and-web.mjs`, `wrangler.jsonc` *(Modify)* — Wire access gate, Edge email transport, static ORM metadata, and Edge write fast-paths.
- `apps/mercato/cloudflare/main-promotion.ts` & `scripts/cloudflare/promote-main-branch.mjs` *(Create)* — Non-destructive `archive/legacy-pnpm` backup + `main` promotion planner/CLI.
- `apps/mercato/cloudflare/ops-slo-gate.ts`, `scripts/cloudflare/verify-ops-slo.mjs`, & `.github/workflows/cloudflare-deploy.yml` *(Create)* — CI/CD workflow + cold-window-aware `/ops?window=15m` SLO gate.
- `apps/jobs-worker/src/webhooks/inbound-connector-router.ts`, `src/email/inbound-email.ts`, & `src/index.ts` *(Create/Modify)* — Web Crypto HMAC verification + `edge_webhook_idempotency` routing for Stripe, Shopify, Microsoft 365, and Email Routing.

---

### Task 1: Production `/start` Gate & Initial Credential Rotation Guard (Subsystem 1A)

**Files:**
- Create: `apps/mercato/cloudflare/credential-rotation-guard.ts`
- Create: `scripts/cloudflare/rotate-initial-credentials.mjs`
- Modify: `packages/cloudflare-runtime/src/bindings.ts:294-313`
- Modify: `apps/mercato/cloudflare/edge-fast-paths.ts:9-14`
- Modify: `apps/mercato/cloudflare/edge-fast-paths.ts:2795-2816`
- Modify: `apps/mercato/cloudflare/entry.ts:25-42`
- Modify: `apps/mercato/cloudflare/entry.ts:304-326`
- Modify: `apps/mercato/wrangler.jsonc:103-116`
- Test: `apps/mercato/src/__tests__/cloudflare-access-hardening.test.ts`

**Interfaces:**
- Consumes: `verifyEdgeStaffJwt(token: string, jwtSecret: string | undefined): Promise<VerifiedJwtClaims | null>` from `apps/mercato/cloudflare/edge-fast-paths.ts`; `createPasswordHasher` from `@open-mercato/shared/lib/auth/passwordHasher`.
- Produces:
  ```ts
  // OpenMercatoCloudflareEnv additions (packages/cloudflare-runtime/src/bindings.ts):
  readonly OM_ENABLE_START_PAGE?: string; readonly OM_FORCE_CREDENTIAL_ROTATION?: string
  // apps/mercato/cloudflare/credential-rotation-guard.ts:
  export function sanitizeStartRedirectTarget(raw: string | null | undefined, origin: string): string | null
  export function enforceStartAndRotationGates(params: {
    request: Request; env: OpenMercatoCloudflareEnv & { JWT_SECRET?: string }; url: URL
  }): Promise<Response | null>
  export function buildPasswordRotationSql(params: {
    email: string; passwordHash: string; nowIso?: string
  }): { readonly sql: string; readonly params: readonly [string, string, string] }
  ```

- [x] **Step 1: Write the failing test**

Create `apps/mercato/src/__tests__/cloudflare-access-hardening.test.ts`:

```ts
import { buildPasswordRotationSql, enforceStartAndRotationGates, sanitizeStartRedirectTarget } from '../../cloudflare/credential-rotation-guard'

describe('Production /start gate and credential rotation guard', () => {
  const origin = 'https://crm.pc911itglobal.com'

  it('gates /start to 302 /login unless OM_ENABLE_START_PAGE=true and blocks open redirects (Review Focus #1)', async () => {
    const blocked = await enforceStartAndRotationGates({ request: new Request(`${origin}/start`), env: {}, url: new URL(`${origin}/start`) })
    expect(blocked?.status).toBe(302)
    expect(blocked?.headers.get('location')).toBe(`${origin}/login`)
    const allowed = await enforceStartAndRotationGates({ request: new Request(`${origin}/start`), env: { OM_ENABLE_START_PAGE: 'true' }, url: new URL(`${origin}/start`) })
    expect(allowed).toBeNull()

    for (const bad of ['//evil.example/phish', '/\\evil.example', '/%0d%0aSet-Cookie:pwn=1', 'https://evil.example']) {
      expect(sanitizeStartRedirectTarget(bad, origin)).toBeNull()
      const u = new URL(`${origin}/start?redirect=${encodeURIComponent(bad)}`)
      const res = await enforceStartAndRotationGates({ request: new Request(u), env: {}, url: u })
      expect(res?.headers.get('location')).toBe(`${origin}/login`)
    }
    expect(sanitizeStartRedirectTarget('/backend/customers/deals', origin)).toBe('/backend/customers/deals')
  })

  it('enforces OM_FORCE_CREDENTIAL_ROTATION via sub/global KV keys, allows /backend/profile*, and builds D1 rotation SQL', async () => {
    const sub = '11111111-1111-4111-8111-111111111111'
    const hmacKey = 'unit-test-hmac-material'
    const jwt = signTestStaffJwt({ sub, roles: ['superadmin'] }, hmacKey)
    const env = { OM_FORCE_CREDENTIAL_ROTATION: 'true', JWT_SECRET: hmacKey, CACHE_KV: { get: async (k: string) => (k.endsWith(sub) ? '1' : null) } as never }

    const apiRes = await enforceStartAndRotationGates({
      request: new Request(`${origin}/api/customers/deals`, { method: 'POST', headers: { authorization: `Bearer ${jwt}` } }),
      env, url: new URL(`${origin}/api/customers/deals`),
    })
    expect(apiRes?.status).toBe(403)
    await expect(apiRes?.json()).resolves.toMatchObject({ code: 'credential_rotation_required' })

    const pageRes = await enforceStartAndRotationGates({
      request: new Request(`${origin}/backend`, { headers: { cookie: `auth_token=${jwt}` } }),
      env, url: new URL(`${origin}/backend`),
    })
    expect(pageRes?.headers.get('location')).toBe(`${origin}/login?reason=password_rotation_required`)

    const profileRes = await enforceStartAndRotationGates({
      request: new Request(`${origin}/backend/profile/security`, { headers: { cookie: `auth_token=${jwt}` } }),
      env, url: new URL(`${origin}/backend/profile/security`),
    })
    expect(profileRes).toBeNull()

    const globalEnv = { OM_FORCE_CREDENTIAL_ROTATION: 'true', JWT_SECRET: hmacKey, CACHE_KV: { get: async (k: string) => (k === '_om:sec:force_rotate:global' ? '1' : null) } as never }
    const globalRes = await enforceStartAndRotationGates({
      request: new Request(`${origin}/api/customers/deals`, { method: 'POST', headers: { authorization: `Bearer ${jwt}` } }),
      env: globalEnv, url: new URL(`${origin}/api/customers/deals`),
    })
    expect(globalRes?.status).toBe(403)

    const plan = buildPasswordRotationSql({ email: 'Admin@Example.com', passwordHash: `$2b$10$${'a'.repeat(53)}`, nowIso: '2026-12-06T00:00:00.000Z' })
    expect(plan.sql).toContain('UPDATE users SET password_hash = ?, updated_at = ? WHERE lower(email) = lower(?) AND deleted_at IS NULL')
  })
})
```

- [x] **Step 2: Run test to verify it fails**

Run: `yarn --cwd apps/mercato test src/__tests__/cloudflare-access-hardening.test.ts`
Expected: FAIL with `Cannot find module '../../cloudflare/credential-rotation-guard'`.

- [x] **Step 3: Implement `/start` gate, rotation guard, and rotation CLI**

1. Add `OM_ENABLE_START_PAGE?: string` and `OM_FORCE_CREDENTIAL_ROTATION?: string` to `OpenMercatoCloudflareEnv` (`packages/cloudflare-runtime/src/bindings.ts:294-313`), `GatewayEnv` (`apps/mercato/cloudflare/entry.ts:25-42`), `EdgeFastPathEnv` (`apps/mercato/cloudflare/edge-fast-paths.ts:9-14`), and `vars` (`"false"`) in `apps/mercato/wrangler.jsonc:103-116`.
2. Implement `apps/mercato/cloudflare/credential-rotation-guard.ts`: `sanitizeStartRedirectTarget` rejects empty, non-`/`, `//`, `/\`, `[\x00-\x1f\x7f]`, and cross-origin URLs; `enforceStartAndRotationGates` returns `302 /login` on `/start*` when `OM_ENABLE_START_PAGE !== 'true'`, and checks `_om:sec:force_rotate:${claims.sub} === '1'` or `_om:sec:force_rotate:global === '1'` in `CACHE_KV` when `OM_FORCE_CREDENTIAL_ROTATION === 'true'` on `/backend*` (`302`, excluding `/backend/profile*`) and mutating `/api/*` (`403`, excluding `/api/auth/*` and `/api/ops/*`).
3. Wire `enforceStartAndRotationGates` into `apps/mercato/cloudflare/entry.ts:304-326` after `handleOpsRoute`, and update `handleRootRouterFastPath` (`apps/mercato/cloudflare/edge-fast-paths.ts:2805-2815`) so `/` only redirects to `/start` when `env.OM_ENABLE_START_PAGE === 'true' && !dismissed`.
4. Create `scripts/cloudflare/rotate-initial-credentials.mjs` hashing `process.env.OM_NEW_ADMIN_PASSWORD` (or `crypto.randomBytes(18).toString('base64url')`) via `createPasswordHasher()` without logging plaintext credentials.

- [x] **Step 4: Run tests and repo guards to verify they pass**

Run: `yarn --cwd packages/cloudflare-runtime build && yarn --cwd apps/mercato test src/__tests__/cloudflare-access-hardening.test.ts src/__tests__/cloudflare-edge-fast-paths.test.ts && yarn check:module-coupling --fail && yarn check:dep-versions`
Expected: PASS (`0` errors).

- [x] **Step 5: Mark checkbox, update DECISIONS.md if needed, and commit**

```bash
git config user.name "David Castillo" && git config user.email "vikruzdavid@gmail.com"
git add packages/cloudflare-runtime/src/bindings.ts apps/mercato/cloudflare/credential-rotation-guard.ts apps/mercato/cloudflare/entry.ts apps/mercato/cloudflare/edge-fast-paths.ts apps/mercato/wrangler.jsonc scripts/cloudflare/rotate-initial-credentials.mjs apps/mercato/src/__tests__/cloudflare-access-hardening.test.ts docs/superpowers/plans/2026-12-06-saas-commercial-hardening-scale.md
git commit -m "feat(security): gate /start in production and add credential rotation guard"
```

---

### Task 2: Cloudflare-Native Outbound Transactional Email Transport (Subsystem 1B)

**Files:**
- Create: `apps/mercato/cloudflare/edge-email-transport.ts`
- Modify: `packages/cloudflare-runtime/src/bindings.ts:294-313`
- Modify: `apps/mercato/cloudflare/api-entry.ts:11-83`
- Modify: `apps/mercato/cloudflare/api-ops-entry.ts:11-83`
- Modify: `apps/mercato/cloudflare/api-ext-entry.ts:11-83`
- Modify: `apps/mercato/cloudflare/ssr-entry.ts:11-121`
- Modify: `apps/mercato/cloudflare/deploy-ext-and-web.mjs:28-159`
- Test: `apps/mercato/src/__tests__/cloudflare-edge-email-transport.test.ts`

**Interfaces:**
- Consumes: `OpenMercatoCloudflareEnv` (preserving Task 1 fields), `resolveSecretValue`, `getCloudflareContextOrNull` from `@open-mercato/cloudflare-runtime`; `EmailTransport`, `registerEmailTransport` from `@open-mercato/shared/lib/email/transport`.
- Produces:
  ```ts
  // packages/cloudflare-runtime/src/bindings.ts:
  export interface CloudflareSendEmailBinding { send(message: unknown): Promise<void> }
  // OpenMercatoCloudflareEnv additions: SEND_EMAIL?: CloudflareSendEmailBinding; RESEND_API_KEY?: CloudflareSecretInput; EMAIL_FROM?: string; NOTIFICATIONS_EMAIL_FROM?: string
  // apps/mercato/cloudflare/edge-email-transport.ts:
  export class EdgeEmailValidationError extends Error { readonly code = 'edge_email_validation_error' }
  export class EdgeEmailDeliveryError extends Error {
    readonly code = 'edge_email_delivery_error'
    constructor(message: string, readonly provider: 'resend' | 'cloudflare-send-email', readonly retryable: boolean, readonly statusCode?: number)
  }
  export function createCloudflareEdgeEmailTransport(
    resolveEnv?: () => OpenMercatoCloudflareEnv | null | undefined,
    options?: { readonly fetchImpl?: typeof fetch; readonly timeoutMs?: number },
  ): EmailTransport
  export function registerCloudflareEdgeEmailTransport(resolveEnv?: () => OpenMercatoCloudflareEnv | null | undefined): EmailTransport
  ```

- [ ] **Step 1: Write the failing test**

Create `apps/mercato/src/__tests__/cloudflare-edge-email-transport.test.ts`:

```ts
import React from 'react'
import { clearRegisteredEmailTransportForTests } from '@open-mercato/shared/lib/email/transport'
import { EdgeEmailDeliveryError, EdgeEmailValidationError, createCloudflareEdgeEmailTransport } from '../../cloudflare/edge-email-transport'

describe('Cloudflare Edge outbound transactional email transport', () => {
  afterEach(() => clearRegisteredEmailTransportForTests())

  it('sends React/HTML mail via HTTPS Resend and falls back to env.SEND_EMAIL MIME when key is absent', async () => {
    const calls: Array<{ url: string; body: Record<string, unknown> }> = []
    const resendTransport = createCloudflareEdgeEmailTransport(
      () => ({ RESEND_API_KEY: 'stub-resend-provider-key' }),
      { fetchImpl: async (u, init) => { calls.push({ url: String(u), body: JSON.parse(String(init?.body)) }); return Response.json({ id: 'm1' }) } },
    )
    await resendTransport.send({ to: 'u@example.com', from: 'noreply@crm.pc911itglobal.com', subject: 'Reset', react: React.createElement('p', null, 'Reset link') })
    expect(calls[0]?.url).toBe('https://api.resend.com/emails')
    expect(calls[0]?.body.html).toContain('<p>Reset link</p>')

    const rawSent: unknown[] = []
    const bindingTransport = createCloudflareEdgeEmailTransport(() => ({ SEND_EMAIL: { send: async (m) => { rawSent.push(m) } } }))
    await bindingTransport.send({ to: 'u@example.com', from: 'noreply@crm.pc911itglobal.com', subject: 'Invite', text: 'Join workspace' })
    expect(rawSent).toHaveLength(1)
  })

  it('rejects CRLF header injection and scrubs provider credentials on 503 and AbortError timeouts (Review Focus #2)', async () => {
    const cred = 'stub-sensitive-provider-credential'
    const transport503 = createCloudflareEdgeEmailTransport(
      () => ({ RESEND_API_KEY: cred }),
      { fetchImpl: async () => new Response(`Upstream error for Bearer ${cred}`, { status: 503 }) },
    )
    await expect(transport503.send({ to: 'a@example.com\r\nBcc: b@evil.example', from: 'noreply@crm.pc911itglobal.com', subject: 'Hi', text: 'Body' }))
      .rejects.toThrow(EdgeEmailValidationError)

    let err503: unknown
    try { await transport503.send({ to: 'a@example.com', from: 'noreply@crm.pc911itglobal.com', subject: 'Hi', text: 'Body' }) } catch (e) { err503 = e }
    expect(err503).toBeInstanceOf(EdgeEmailDeliveryError)
    expect((err503 as EdgeEmailDeliveryError).retryable).toBe(true)
    expect((err503 as Error).message).not.toContain(cred)

    const transportTimeout = createCloudflareEdgeEmailTransport(
      () => ({ RESEND_API_KEY: cred }),
      { fetchImpl: async () => { throw new DOMException(`Timed out calling Resend with ${cred}`, 'AbortError') } },
    )
    let errTimeout: unknown
    try { await transportTimeout.send({ to: 'a@example.com', from: 'noreply@crm.pc911itglobal.com', subject: 'Hi', text: 'Body' }) } catch (e) { errTimeout = e }
    expect(errTimeout).toBeInstanceOf(EdgeEmailDeliveryError)
    expect((errTimeout as EdgeEmailDeliveryError).retryable).toBe(true)
    expect((errTimeout as Error).message).not.toContain(cred)
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `yarn --cwd apps/mercato test src/__tests__/cloudflare-edge-email-transport.test.ts`
Expected: FAIL with `Cannot find module '../../cloudflare/edge-email-transport'`.

- [ ] **Step 3: Implement `edge-email-transport.ts` and register across Worker slices**

1. Add `CloudflareSendEmailBinding`, `SEND_EMAIL`, `RESEND_API_KEY`, `EMAIL_FROM`, and `NOTIFICATIONS_EMAIL_FROM` to `packages/cloudflare-runtime/src/bindings.ts:294-313`.
2. Create `apps/mercato/cloudflare/edge-email-transport.ts`: reject `/[\r\n\0]/` across `to`, `from`, `replyTo`, `subject`, and `headers`; lazily render `payload.react` via `import('react-dom/server')`; send via `https://api.resend.com/emails` with `AbortSignal.timeout(timeoutMs ?? 8_000)` when `RESEND_API_KEY` resolves, scrubbing credential substrings on failure; otherwise build an RFC-5322 MIME message and invoke `env.SEND_EMAIL.send(...)`.
3. Call `registerCloudflareEdgeEmailTransport` inside `ensureInitialized()` and hydrate `procEnv.EMAIL_FROM` / `procEnv.NOTIFICATIONS_EMAIL_FROM` from `env.EMAIL_FROM` / `env.NOTIFICATIONS_EMAIL_FROM` inside `hydrateProcessEnv()` (so `isEmailDeliveryConfigured()` returns `true`) across `apps/mercato/cloudflare/api-entry.ts:11-83`, `api-ops-entry.ts:11-83`, `api-ext-entry.ts:11-83`, `ssr-entry.ts:11-121`, and `deploy-ext-and-web.mjs:28-159`.

- [ ] **Step 4: Run tests and repo guards to verify they pass**

Run: `yarn --cwd packages/cloudflare-runtime build && yarn --cwd apps/mercato test src/__tests__/cloudflare-edge-email-transport.test.ts && yarn check:module-coupling --fail && yarn check:dep-versions`
Expected: PASS (`2/2` tests green, `0` coupling/version errors).

- [ ] **Step 5: Mark checkbox, update DECISIONS.md if needed, and commit**

```bash
git config user.name "David Castillo" && git config user.email "vikruzdavid@gmail.com"
git add packages/cloudflare-runtime/src/bindings.ts apps/mercato/cloudflare/edge-email-transport.ts apps/mercato/cloudflare/api-entry.ts apps/mercato/cloudflare/api-ops-entry.ts apps/mercato/cloudflare/api-ext-entry.ts apps/mercato/cloudflare/ssr-entry.ts apps/mercato/cloudflare/deploy-ext-and-web.mjs apps/mercato/src/__tests__/cloudflare-edge-email-transport.test.ts docs/superpowers/plans/2026-12-06-saas-commercial-hardening-scale.md
git commit -m "feat(cloudflare): add workerd-native Resend and SEND_EMAIL outbound transport"
```

---

### Task 3: Build-Time Static MikroORM Entity Metadata Manifest (`StaticD1MetadataProvider`, Subsystem 2A)

**Files:**
- Modify: `packages/shared/src/lib/db/d1.ts:513-572`
- Modify: `apps/mercato/cloudflare/generate-d1-aot.mjs:88-129`
- Modify: `apps/mercato/cloudflare/api-entry.ts:14-34`
- Modify: `apps/mercato/cloudflare/api-ops-entry.ts:14-34`
- Modify: `apps/mercato/cloudflare/api-ext-entry.ts:14-34`
- Modify: `apps/mercato/cloudflare/ssr-entry.ts:14-34`
- Modify: `apps/mercato/cloudflare/deploy-ext-and-web.mjs:28-46`
- Test: `packages/shared/src/lib/db/__tests__/d1StaticMetadata.test.ts`

**Interfaces:**
- Consumes: `ReflectMetadataProvider` from `@mikro-orm/decorators/legacy`; preserves `registerCloudflareEdgeEmailTransport` wiring from Task 2 in Worker slice entries.
- Produces:
  ```ts
  // packages/shared/src/lib/db/d1.ts:
  export interface StaticEntityMetadataEntry {
    readonly className: string; readonly tableName?: string; readonly primaryKeys?: string[]
    readonly embeddable?: boolean; readonly abstract?: boolean; readonly properties: Record<string, Record<string, unknown>>
    readonly indexes?: Array<Record<string, unknown>>; readonly uniques?: Array<Record<string, unknown>>
  }
  export type StaticEntityMetadataManifest = Record<string, StaticEntityMetadataEntry>
  export class StaticD1MetadataProvider extends ReflectMetadataProvider {}
  export function extractStaticEntityMetadataManifest(orm: MikroORM): StaticEntityMetadataManifest
  export function registerGlobalD1EntityMetadata(manifest: StaticEntityMetadataManifest | undefined): void
  export function getGlobalD1EntityMetadata(): StaticEntityMetadataManifest | undefined
  // CreateCloudflareD1MikroOrmOptions addition: readonly staticMetadata?: StaticEntityMetadataManifest
  ```

- [ ] **Step 1: Write the failing test**

Create `packages/shared/src/lib/db/__tests__/d1StaticMetadata.test.ts`:

```ts
import 'reflect-metadata'
import { DatabaseSync } from 'node:sqlite'
import { Entity, PrimaryKey, Property } from '@mikro-orm/decorators/legacy'
import { createCloudflareD1MikroOrm, extractStaticEntityMetadataManifest, registerGlobalD1EntityMetadata, sanitizeDdlForCloudflareD1 } from '../d1'

@Entity({ tableName: 'static_meta_deals' })
class StaticMetaDeal {
  @PrimaryKey({ type: 'uuid' }) id!: string
  @Property({ fieldName: 'tenant_id', type: 'text' }) tenantId!: string
  @Property({ type: 'text' }) title!: string
}

describe('StaticD1MetadataProvider build-time metadata hydration', () => {
  afterEach(() => registerGlobalD1EntityMetadata(undefined))

  it('hydrates EntityMetadata with zero Reflect.getMetadata calls and persists/queries D1 rows', async () => {
    const sqlite = new DatabaseSync(':memory:')
    const d1 = createSqliteD1Binding(sqlite)
    const seedOrm = await createCloudflareD1MikroOrm({ d1, entities: [StaticMetaDeal] })
    const manifest = extractStaticEntityMetadataManifest(seedOrm)
    sqlite.exec(sanitizeDdlForCloudflareD1(await seedOrm.getSchemaGenerator().getCreateSchemaSQL()))
    await seedOrm.close(true)

    const reflectSpy = jest.spyOn(Reflect, 'getMetadata')
    try {
      const fastOrm = await createCloudflareD1MikroOrm({ d1, entities: [StaticMetaDeal], staticMetadata: manifest })
      expect(reflectSpy).not.toHaveBeenCalled()
      const em = fastOrm.em.fork()
      em.persist(em.create(StaticMetaDeal, { id: '00000000-0000-4000-8000-000000000001', tenantId: 't1', title: 'Fast Write' }))
      await em.flush()
      const loaded = await fastOrm.em.fork().findOne(StaticMetaDeal, { id: '00000000-0000-4000-8000-000000000001' })
      expect(loaded?.title).toBe('Fast Write')
      await fastOrm.close(true)
    } finally {
      reflectSpy.mockRestore()
      sqlite.close()
    }
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `yarn --cwd packages/shared test src/lib/db/__tests__/d1StaticMetadata.test.ts`
Expected: FAIL with `extractStaticEntityMetadataManifest is not a function`.

- [ ] **Step 3: Implement `StaticD1MetadataProvider` and AOT metadata emitter**

1. In `packages/shared/src/lib/db/d1.ts:513-572`, implement `extractStaticEntityMetadataManifest`, `registerGlobalD1EntityMetadata`, `getGlobalD1EntityMetadata`, and `StaticD1MetadataProvider.loadEntityMetadata(meta, name)` (hydrating properties/relations/keys directly from the manifest without `Reflect.getMetadata`, falling back to `super.loadEntityMetadata` for unknown test entities).
2. Update `apps/mercato/cloudflare/generate-d1-aot.mjs:88-129` to emit `apps/mercato/.mercato/generated/d1-entity-metadata.generated.mjs` (`export const d1EntityMetadataManifest = ...`) + `.d.ts`.
3. Register `d1EntityMetadataManifest` via `registerGlobalD1EntityMetadata` in `api-entry.ts`, `api-ops-entry.ts`, `api-ext-entry.ts`, `ssr-entry.ts`, and `deploy-ext-and-web.mjs`.

- [ ] **Step 4: Run tests, regenerate AOT manifest, and run repo guards**

Run: `yarn --cwd packages/shared build && yarn --cwd packages/shared test src/lib/db/__tests__/d1StaticMetadata.test.ts src/lib/db/__tests__/d1Driver.test.ts && node apps/mercato/cloudflare/generate-d1-aot.mjs && yarn check:module-coupling --fail && yarn check:dep-versions`
Expected: PASS (`0` `Reflect.getMetadata` calls, static manifest generated for all registered entities).

- [ ] **Step 5: Mark checkbox, update DECISIONS.md if needed, and commit**

```bash
git config user.name "David Castillo" && git config user.email "vikruzdavid@gmail.com"
git add packages/shared/src/lib/db/d1.ts packages/shared/src/lib/db/__tests__/d1StaticMetadata.test.ts apps/mercato/cloudflare/generate-d1-aot.mjs apps/mercato/cloudflare/api-entry.ts apps/mercato/cloudflare/api-ops-entry.ts apps/mercato/cloudflare/api-ext-entry.ts apps/mercato/cloudflare/ssr-entry.ts apps/mercato/cloudflare/deploy-ext-and-web.mjs docs/superpowers/plans/2026-12-06-saas-commercial-hardening-scale.md
git commit -m "perf(d1): add StaticD1MetadataProvider and build-time entity metadata manifest"
```

---

### Task 4: Direct Parameterized D1 Edge Write Fast-Paths & Outbox Dispatch (Subsystem 2B)

**Files:**
- Create: `apps/mercato/cloudflare/edge-write-fast-paths.ts`
- Modify: `apps/mercato/cloudflare/edge-fast-paths.ts:51-72`
- Modify: `apps/mercato/cloudflare/edge-fast-paths.ts:895-906`
- Modify: `apps/mercato/cloudflare/entry.ts:12-18`
- Modify: `apps/mercato/cloudflare/entry.ts:489-494`
- Test: `apps/mercato/src/__tests__/cloudflare-edge-write-fast-paths.test.ts`

**Interfaces:**
- Consumes: `ResolvedEdgePrincipal`, `resolveEdgePrincipal`, `bumpTenantMutationEpoch`, `hasAllFeatures`, `hasApiKeyHeader`, `EdgeFastPathEnv`, `EdgeFastPathResult` from `apps/mercato/cloudflare/edge-fast-paths.ts`; `QUEUE_DRIVER_CONTRACT_VERSION` from `@open-mercato/queue/driver`.
- Produces:
  ```ts
  // Exported from apps/mercato/cloudflare/edge-fast-paths.ts:
  export type { ResolvedEdgePrincipal }; export { resolveEdgePrincipal }
  // resolveEdgePrincipal returns Promise<{ principal: ResolvedEdgePrincipal | null; epoch: number; tenantDb?: CloudflareD1Database } | 'unsupported'>
  // apps/mercato/cloudflare/edge-write-fast-paths.ts:
  export interface EdgeMutationSideEffectPayload {
    readonly mutationKind: 'interaction.created' | 'interaction.deleted' | 'deal.updated' | 'dashboard.layout.saved'
    readonly resourceKind: string; readonly resourceId: string; readonly tenantId: string | null
    readonly organizationId: string | null; readonly actorUserId: string; readonly occurredAt: string
    readonly changes: Record<string, unknown>
  }
  export function tryServeEdgeWriteFastPath(params: {
    request: Request; env: EdgeFastPathEnv; ctx: CloudflareExecutionContext
  }): Promise<EdgeFastPathResult | null>
  ```

- [ ] **Step 1: Write the failing test**

Create `apps/mercato/src/__tests__/cloudflare-edge-write-fast-paths.test.ts`:

```ts
import { resetEdgeFastPathCachesForTests } from '../../cloudflare/edge-fast-paths'
import { tryServeEdgeWriteFastPath } from '../../cloudflare/edge-write-fast-paths'

describe('Edge D1 write fast-paths (interactions, deals stage, dashboard layout)', () => {
  beforeEach(() => resetEdgeFastPathCachesForTests())
  const base = 'https://crm.pc911itglobal.com'

  it('executes POST/DELETE /api/customers/interactions, PATCH /api/customers/deals, and delegates customFields', async () => {
    const { env, ctx, queued, authCookie, entityId, dealId, stageId } = setupWriteFastPathHarness()
    const postRes = await tryServeEdgeWriteFastPath({
      request: new Request(`${base}/api/customers/interactions`, {
        method: 'POST', headers: { cookie: authCookie, 'content-type': 'application/json' },
        body: JSON.stringify({ entityId, interactionType: 'task', title: 'Follow up Q4' }),
      }), env, ctx,
    })
    expect(postRes?.response.status).toBe(201)
    expect(postRes?.response.headers.get('x-om-fast-path')).toBe('d1-edge-write')
    expect(postRes?.response.headers.get('set-cookie')).toContain('interactions~')
    const { id } = (await postRes!.response.json()) as { id: string }
    expect(queued[0]).toMatchObject({ queueName: 'edge_mutation:side_effects' })

    const delRes = await tryServeEdgeWriteFastPath({ request: new Request(`${base}/api/customers/interactions?id=${id}`, { method: 'DELETE', headers: { cookie: authCookie } }), env, ctx })
    expect(delRes?.response.status).toBe(200)

    const patchRes = await tryServeEdgeWriteFastPath({
      request: new Request(`${base}/api/customers/deals`, {
        method: 'PATCH', headers: { cookie: authCookie, 'content-type': 'application/json' },
        body: JSON.stringify({ id: dealId, pipelineStageId: stageId, status: 'open', probability: 75 }),
      }), env, ctx,
    })
    expect(patchRes?.response.status).toBe(200)
    expect(patchRes?.response.headers.get('set-cookie')).toContain('deals~')

    const cfReq = new Request(`${base}/api/customers/interactions`, {
      method: 'POST', headers: { cookie: authCookie, 'content-type': 'application/json' },
      body: JSON.stringify({ entityId, interactionType: 'note', customFields: { cf_tier: 'vip' } }),
    })
    expect(await tryServeEdgeWriteFastPath({ request: cfReq, env, ctx })).toBeNull()
    expect(cfReq.bodyUsed).toBe(false)
  })

  it('persists side-effect envelope to _om_edge_mutation_outbox when CRM_QUEUE fails (Review Focus #3)', async () => {
    const { env, ctx, sqlite, authCookie } = setupWriteFastPathHarness({ failQueueSend: true })
    const res = await tryServeEdgeWriteFastPath({
      request: new Request(`${base}/api/dashboards/layout`, {
        method: 'POST', headers: { cookie: authCookie, 'content-type': 'application/json' },
        body: JSON.stringify({ items: [{ id: 'w1', widgetId: 'customers.dashboard.todos', order: 0 }] }),
      }), env, ctx,
    })
    expect(res?.response.status).toBe(200)
    const row = sqlite.prepare('SELECT queue_name, payload_json FROM _om_edge_mutation_outbox LIMIT 1').get() as { queue_name: string; payload_json: string }
    expect(row.queue_name).toBe('edge_mutation:side_effects')
    expect(JSON.parse(row.payload_json).payload.mutationKind).toBe('dashboard.layout.saved')
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `yarn --cwd apps/mercato test src/__tests__/cloudflare-edge-write-fast-paths.test.ts`
Expected: FAIL with `Cannot find module '../../cloudflare/edge-write-fast-paths'`.

- [ ] **Step 3: Implement `edge-write-fast-paths.ts` and wire into Gateway `entry.ts`**

1. Export `ResolvedEdgePrincipal` and `resolveEdgePrincipal` in `apps/mercato/cloudflare/edge-fast-paths.ts:51-72` & `895`.
2. Create `apps/mercato/cloudflare/edge-write-fast-paths.ts`: clone request (`request.clone().json()`) so upstream fallback keeps an unread stream whenever `TENANT_DATA_ENCRYPTION === 'true'`, `hasApiKeyHeader(request)`, or `customFields`/`cf_*`/`cfs_*` are present; use `const d1 = resolved.tenantDb ?? env.CRM_DB`; enforce RBAC (`customers.interactions.manage`, `customers.deals.manage`, `dashboards.configure`) and `(tenant_id, organization_id)` ownership via parameterized D1 queries (`<= 18` binds); bump affected epoch via `bumpTenantMutationEpoch`; enqueue `edge_mutation:side_effects` to `CRM_QUEUE` and write synchronously to `_om_edge_mutation_outbox` if `CRM_QUEUE` is missing or `.send()` rejects.
3. Invoke `tryServeEdgeWriteFastPath` in `apps/mercato/cloudflare/entry.ts:489-494` right after `tryServeEdgeFastPath`.

- [ ] **Step 4: Run tests and repo guards to verify they pass**

Run: `yarn --cwd apps/mercato test src/__tests__/cloudflare-edge-write-fast-paths.test.ts src/__tests__/cloudflare-edge-fast-paths.test.ts && yarn check:module-coupling --fail && yarn check:dep-versions`
Expected: PASS (`0` errors).

- [ ] **Step 5: Mark checkbox, update DECISIONS.md if needed, and commit**

```bash
git config user.name "David Castillo" && git config user.email "vikruzdavid@gmail.com"
git add apps/mercato/cloudflare/edge-fast-paths.ts apps/mercato/cloudflare/edge-write-fast-paths.ts apps/mercato/cloudflare/entry.ts apps/mercato/src/__tests__/cloudflare-edge-write-fast-paths.test.ts docs/superpowers/plans/2026-12-06-saas-commercial-hardening-scale.md
git commit -m "perf(cloudflare): add direct D1 edge write fast-paths with outbox durability"
```

---

### Task 5: Non-Destructive `main` Branch Promotion Script & Archive Safeguards (Subsystem 3A)

**Files:**
- Create: `apps/mercato/cloudflare/main-promotion.ts`
- Create: `scripts/cloudflare/promote-main-branch.mjs`
- Test: `apps/mercato/src/__tests__/cloudflare-main-promotion.test.ts`

**Interfaces:**
- Consumes: Node `node:child_process` (`execFileSync`) and `node:fs` (`existsSync`).
- Produces:
  ```ts
  // apps/mercato/cloudflare/main-promotion.ts:
  export interface MainPromotionSnapshot {
    readonly workingTreeClean: boolean; readonly sourceBranch: string
    readonly sourceLocalSha: string; readonly sourceRemoteSha: string
    readonly legacyMainSha: string; readonly existingArchiveSha: string | null; readonly missingManifests: string[]
  }
  export interface MainPromotionPlan {
    readonly archiveRef: 'refs/heads/archive/legacy-pnpm'; readonly targetRef: 'refs/heads/main'
    readonly archiveTargetSha: string; readonly promotedMainSha: string
    readonly requiresArchivePush: boolean; readonly commands: string[]
  }
  export function planMainBranchPromotion(snapshot: MainPromotionSnapshot, options?: { readonly remoteName?: string; readonly expectedArchiveSha?: string }): MainPromotionPlan
  export function executeMainBranchPromotion(options: {
    readonly remoteName?: string; readonly sourceBranch?: string; readonly execute?: boolean
    readonly expectedArchiveSha?: string; readonly repoRoot?: string; readonly runGit?: (args: readonly string[]) => string
  }): MainPromotionPlan & { readonly executed: boolean }
  ```

- [ ] **Step 1: Write the failing test**

Create `apps/mercato/src/__tests__/cloudflare-main-promotion.test.ts`:

```ts
import { planMainBranchPromotion } from '../../cloudflare/main-promotion'

describe('Non-destructive main branch promotion planner', () => {
  const snap = {
    workingTreeClean: true, sourceBranch: 'feat/cloudflare-serverless',
    sourceLocalSha: 'b0456a213d000000000000000000000000000001',
    sourceRemoteSha: 'b0456a213d000000000000000000000000000001',
    legacyMainSha: '1111111111111111111111111111111111111111',
    existingArchiveSha: null, missingManifests: [],
  }

  it('archives legacy main to refs/heads/archive/legacy-pnpm and verifies remote ref before promoting main', () => {
    const plan = planMainBranchPromotion(snap, { remoteName: 'archicrm' })
    expect(plan.requiresArchivePush).toBe(true)
    expect(plan.commands[0]).toBe(`git push archicrm ${snap.legacyMainSha}:refs/heads/archive/legacy-pnpm`)
    expect(plan.commands[1]).toContain('git ls-remote --exit-code archicrm refs/heads/archive/legacy-pnpm')
    expect(plan.commands[2]).toBe(`git push archicrm ${snap.sourceRemoteSha}:refs/heads/main --force-with-lease=refs/heads/main:${snap.legacyMainSha}`)
  })

  it('aborts on dirty tree, unpushed source commits, missing manifests, or conflicting archive SHA', () => {
    expect(() => planMainBranchPromotion({ ...snap, workingTreeClean: false })).toThrow(/clean working tree/i)
    expect(() => planMainBranchPromotion({ ...snap, existingArchiveSha: '2222222222222222222222222222222222222222' })).toThrow(/archive\/legacy-pnpm already exists/i)
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `yarn --cwd apps/mercato test src/__tests__/cloudflare-main-promotion.test.ts`
Expected: FAIL with `Cannot find module '../../cloudflare/main-promotion'`.

- [ ] **Step 3: Implement `main-promotion.ts` and `scripts/cloudflare/promote-main-branch.mjs`**

1. Create `apps/mercato/cloudflare/main-promotion.ts` enforcing clean tree, presence of `apps/mercato/wrangler.jsonc`, `apps/jobs-worker/wrangler.jsonc`, and `apps/agents-worker/wrangler.jsonc`, `sourceLocalSha === sourceRemoteSha`, immutable `archive/legacy-pnpm` verification before `--force-with-lease` update of `refs/heads/main`, and dry-run by default unless `execute === true`.
2. Create CLI entrypoint `scripts/cloudflare/promote-main-branch.mjs` (`--remote archicrm --source feat/cloudflare-serverless [--execute]`).

- [ ] **Step 4: Run tests and repo guards to verify they pass**

Run: `yarn --cwd apps/mercato test src/__tests__/cloudflare-main-promotion.test.ts && yarn check:module-coupling --fail && yarn check:dep-versions`
Expected: PASS (`2/2` tests green).

- [ ] **Step 5: Mark checkbox, update DECISIONS.md if needed, and commit**

```bash
git config user.name "David Castillo" && git config user.email "vikruzdavid@gmail.com"
git add apps/mercato/cloudflare/main-promotion.ts scripts/cloudflare/promote-main-branch.mjs apps/mercato/src/__tests__/cloudflare-main-promotion.test.ts docs/superpowers/plans/2026-12-06-saas-commercial-hardening-scale.md
git commit -m "feat(ci): add non-destructive archive/legacy-pnpm main branch promotion tool"
```

---

### Task 6: GitHub Actions Cloudflare CI/CD Workflow & `/ops?window=15m` SLO Gate (Subsystem 3B)

**Files:**
- Create: `apps/mercato/cloudflare/ops-slo-gate.ts`
- Create: `scripts/cloudflare/verify-ops-slo.mjs`
- Create: `.github/workflows/cloudflare-deploy.yml`
- Test: `apps/mercato/src/__tests__/cloudflare-ops-slo-gate.test.ts`

**Interfaces:**
- Consumes: `/api/ops/summary?window=15m` JSON contract (`{ window, kpis: { totalRequests, errorCount5xx, errorRatePct, p50Ms, p95Ms, p99Ms } }`) from `apps/mercato/cloudflare/observability.ts:1466-1486`.
- Produces:
  ```ts
  // apps/mercato/cloudflare/ops-slo-gate.ts:
  export interface OpsSummaryPayload {
    readonly window: string
    readonly kpis: { readonly totalRequests: number; readonly errorCount5xx: number; readonly errorRatePct: number; readonly p50Ms: number; readonly p95Ms: number; readonly p99Ms: number }
  }
  export interface OpsSloThresholds { readonly maxErrorCount5xx?: number; readonly maxErrorRatePct?: number; readonly maxP95Ms?: number; readonly minSamples?: number }
  export function evaluateOpsSloSummary(summary: OpsSummaryPayload, thresholds?: OpsSloThresholds): { readonly passed: boolean; readonly reasons: string[] }
  export function verifyOpsSloGate(options: {
    readonly baseUrl: string; readonly bearerToken: string; readonly window?: '15m' | '1h' | '24h'
    readonly thresholds?: OpsSloThresholds; readonly settleDelayMs?: number; readonly fetchImpl?: typeof fetch
  }): Promise<{ readonly passed: boolean; readonly warmedUp: boolean; readonly summary: OpsSummaryPayload; readonly reasons: string[] }>
  ```

- [ ] **Step 1: Write the failing test**

Create `apps/mercato/src/__tests__/cloudflare-ops-slo-gate.test.ts`:

```ts
import fs from 'node:fs'
import path from 'node:path'
import yaml from 'yaml'
import { evaluateOpsSloSummary, verifyOpsSloGate } from '../../cloudflare/ops-slo-gate'

describe('Cloudflare CI/CD workflow and /ops SLO gate', () => {
  it('warms cold 15m windows with 0 requests via real probes and enforces 0 5xx + p95 <= 200ms (Review Focus #4)', async () => {
    const seen: Array<{ warmup: string | null; probe: string | null }> = []
    let summaryCalls = 0
    const report = await verifyOpsSloGate({
      baseUrl: 'https://crm.pc911itglobal.com', bearerToken: 'stub-ops-probe-header', settleDelayMs: 1,
      fetchImpl: async (input, init) => {
        const h = new Headers(init?.headers)
        seen.push({ warmup: h.get('x-om-warmup'), probe: h.get('x-ops-synthetic-probe') })
        if (String(input).endsWith('/health')) return Response.json({ status: 'ok' })
        if (String(input).includes('/api/ops/summary')) {
          summaryCalls += 1
          return Response.json({ window: '15m', kpis: summaryCalls === 1
            ? { totalRequests: 0, errorCount5xx: 0, errorRatePct: 0, p50Ms: 0, p95Ms: 0, p99Ms: 0 }
            : { totalRequests: 6, errorCount5xx: 0, errorRatePct: 0, p50Ms: 14, p95Ms: 62, p99Ms: 88 } })
        }
        return new Response('ok', { status: 200 })
      },
    })
    expect(report).toMatchObject({ warmedUp: true, passed: true })
    const probes = seen.filter((s) => s.probe === '1')
    expect(probes.length).toBeGreaterThanOrEqual(5)
    expect(probes.every((p) => p.warmup === null)).toBe(true)
  })

  it('fails closed on p95 > 200ms or 5xx > 0 and validates cloudflare-deploy.yml jobs', () => {
    expect(evaluateOpsSloSummary({ window: '15m', kpis: { totalRequests: 10, errorCount5xx: 0, errorRatePct: 0, p50Ms: 40, p95Ms: 245, p99Ms: 300 } }).passed).toBe(false)
    const parsed = yaml.parse(fs.readFileSync(path.resolve(__dirname, '../../../../.github/workflows/cloudflare-deploy.yml'), 'utf8'))
    expect(Object.keys(parsed.jobs)).toEqual(['verify', 'deploy', 'slo-gate'])
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `yarn --cwd apps/mercato test src/__tests__/cloudflare-ops-slo-gate.test.ts`
Expected: FAIL with `Cannot find module '../../cloudflare/ops-slo-gate'`.

- [ ] **Step 3: Implement `ops-slo-gate.ts`, `verify-ops-slo.mjs`, and `.github/workflows/cloudflare-deploy.yml`**

1. Create `apps/mercato/cloudflare/ops-slo-gate.ts`: check `/health` and `/api/docs/openapi`; poll `/api/ops/summary?window=${window}`; if `totalRequests < (minSamples ?? 5)`, fire `minSamples` requests with `x-ops-synthetic-probe: 1` (never `x-om-warmup: 1`), wait `settleDelayMs ?? 1_500`, re-poll, and enforce `totalRequests >= minSamples`, `errorCount5xx === 0`, `errorRatePct === 0`, and `p95Ms <= 200`.
2. Create `scripts/cloudflare/verify-ops-slo.mjs` exiting `0` on pass and `1` on breach.
3. Create `.github/workflows/cloudflare-deploy.yml` with jobs `verify` (repo guards, Jest suites, `< 10_485_760` bytes gzip slice budget), `deploy` (`push` only, D1 migrations + Worker deploys via GitHub Secrets), and `slo-gate` (`verify-ops-slo.mjs --window 15m`).

- [ ] **Step 4: Run tests and repo guards to verify they pass**

Run: `yarn --cwd apps/mercato test src/__tests__/cloudflare-ops-slo-gate.test.ts && yarn check:module-coupling --fail && yarn check:dep-versions`
Expected: PASS (`2/2` tests green).

- [ ] **Step 5: Mark checkbox, update DECISIONS.md if needed, and commit**

```bash
git config user.name "David Castillo" && git config user.email "vikruzdavid@gmail.com"
git add apps/mercato/cloudflare/ops-slo-gate.ts scripts/cloudflare/verify-ops-slo.mjs .github/workflows/cloudflare-deploy.yml apps/mercato/src/__tests__/cloudflare-ops-slo-gate.test.ts docs/superpowers/plans/2026-12-06-saas-commercial-hardening-scale.md
git commit -m "ci(cloudflare): add GitHub Actions deployment workflow and /ops 15m SLO gate"
```

---

### Task 7: Database-per-Tenant D1 Router & `AsyncLocalStorage` Isolation (Subsystem 4A)

**Files:**
- Create: `packages/cloudflare-runtime/migrations/0002_tenant_databases.sql`
- Create: `packages/cloudflare-runtime/src/tenant-d1-router.ts`
- Modify: `packages/cloudflare-runtime/src/bindings.ts:294-313`
- Modify: `packages/cloudflare-runtime/src/errors.ts:3-7`
- Modify: `packages/cloudflare-runtime/src/context.ts:21-51`
- Modify: `packages/cloudflare-runtime/src/index.ts:1-6`
- Modify: `packages/cloudflare-runtime/package.json:21-34`
- Modify: `packages/shared/src/lib/db/mikro.ts:544-583`
- Modify: `apps/mercato/cloudflare/edge-fast-paths.ts:895-906`
- Modify: `apps/mercato/cloudflare/edge-fast-paths.ts:4143-4235`
- Modify: `apps/mercato/cloudflare/api-entry.ts:85-99`
- Modify: `apps/mercato/cloudflare/api-ops-entry.ts:85-99`
- Modify: `apps/mercato/cloudflare/api-ext-entry.ts:85-99`
- Modify: `apps/mercato/cloudflare/ssr-entry.ts:123-143`
- Modify: `apps/mercato/cloudflare/deploy-ext-and-web.mjs:160-177`
- Test: `packages/cloudflare-runtime/src/__tests__/tenant-d1-router.test.ts`
- Test: `packages/shared/src/lib/db/__tests__/d1TenantIsolation.test.ts`

**Interfaces:**
- Consumes: `OpenMercatoCloudflareEnv` (preserving Tasks 1–2 fields), `CloudflareD1Database`, `resolveSecretValue`, `CloudflareRuntimeError`, `runWithCloudflareContext` from `@open-mercato/cloudflare-runtime`; `resolveEdgePrincipal` exported in Task 4.
- Produces:
  ```ts
  // packages/cloudflare-runtime/src/context.ts (CloudflareRequestStore addition): readonly tenantD1?: CloudflareD1Database
  // packages/shared/src/lib/db/mikro.ts (exported for ALS proxy verification):
  export { ambientContextD1Proxy, resolveAmbientCloudflareD1 }
  // packages/cloudflare-runtime/src/tenant-d1-router.ts:
  export type TenantDatabaseTier = 'shared' | 'dedicated'
  export interface ResolvedTenantD1Route {
    readonly tenantId: string | null; readonly tier: TenantDatabaseTier
    readonly source: 'default-binding' | 'worker-binding' | 'http-api'; readonly db: CloudflareD1Database
  }
  export function createHttpD1DatabaseAdapter(config: { readonly accountId: string; readonly databaseId: string; readonly apiToken: string; readonly fetchImpl?: typeof fetch }): CloudflareD1Database
  export function resolveTenantD1Database(tenantId: string | null | undefined, env: OpenMercatoCloudflareEnv, options?: { readonly fetchImpl?: typeof fetch; readonly cacheTtlMs?: number }): Promise<ResolvedTenantD1Route>
  export function clearTenantD1RouterCacheForTests(): void
  ```

- [ ] **Step 1: Write the failing test**

Create `packages/cloudflare-runtime/src/__tests__/tenant-d1-router.test.ts`:

```ts
import { CloudflareRuntimeError, clearTenantD1RouterCacheForTests, getCloudflareContextOrThrow, resolveTenantD1Database, runWithCloudflareContext } from '../index'

describe('TenantD1Router database-per-tenant horizontal scaling', () => {
  beforeEach(() => clearTenantD1RouterCacheForTests())

  it('routes shared tenants to CRM_DB, bound dedicated tenants to binding, and unbound dedicated tenants to D1 HTTP API', async () => {
    const { env, sharedDb, alphaDb, httpUrls } = createTenantRouterFixture()
    await expect(resolveTenantD1Database('tenant-shared', env)).resolves.toMatchObject({ tier: 'shared', source: 'default-binding', db: sharedDb })
    await expect(resolveTenantD1Database('tenant-bound', env)).resolves.toMatchObject({ tier: 'dedicated', source: 'worker-binding', db: alphaDb })

    const httpRoute = await resolveTenantD1Database('tenant-http', env, {
      fetchImpl: async (u) => { httpUrls.push(String(u)); return Response.json({ success: true, result: [{ results: [{ ok: 1 }], success: true, meta: { duration: 1, changes: 0, last_row_id: 0, rows_read: 1, rows_written: 0 } }] }) },
    })
    expect(httpRoute.source).toBe('http-api')
    await expect(httpRoute.db.prepare('SELECT 1 AS ok').first()).resolves.toEqual({ ok: 1 })
    expect(httpUrls[0]).toContain('/client/v4/accounts/acc-1/d1/database/db-uuid-9/query')
  })

  it('isolates concurrent AsyncLocalStorage tenantD1 stores and fails closed on suspended/missing dedicated DBs (Review Focus #5)', async () => {
    const { env, sharedDb, alphaDb, noopCtx } = createTenantRouterFixture()
    const [seenAlpha, seenShared] = await Promise.all([
      runWithCloudflareContext({ env, ctx: noopCtx, tenantD1: alphaDb }, async () => { await new Promise((r) => setTimeout(r, 10)); return getCloudflareContextOrThrow().tenantD1 }),
      runWithCloudflareContext({ env, ctx: noopCtx, tenantD1: sharedDb }, async () => { await new Promise((r) => setTimeout(r, 5)); return getCloudflareContextOrThrow().tenantD1 }),
    ])
    expect(seenAlpha).toBe(alphaDb)
    expect(seenShared).toBe(sharedDb)
    await expect(resolveTenantD1Database('tenant-suspended', env)).rejects.toMatchObject({ code: 'tenant_db_unavailable' } satisfies Partial<CloudflareRuntimeError>)
    await expect(resolveTenantD1Database('tenant-unconfigured-dedicated', env)).rejects.toMatchObject({ code: 'tenant_db_unavailable' } satisfies Partial<CloudflareRuntimeError>)
  })
})
```

And create `packages/shared/src/lib/db/__tests__/d1TenantIsolation.test.ts` pinning `ambientContextD1Proxy` isolation:

```ts
import { AsyncLocalStorage } from 'node:async_hooks'
import { ambientContextD1Proxy, resolveAmbientCloudflareD1 } from '../mikro'

describe('ambientContextD1Proxy per-request tenantD1 isolation (Review Focus #5)', () => {
  it('routes concurrent AsyncLocalStorage requests to their own tenantD1 without cross-tenant bleed', async () => {
    const als = new AsyncLocalStorage<{ env: Record<string, unknown>; tenantD1?: unknown }>()
    ;(globalThis as Record<symbol, unknown>)[Symbol.for('@open-mercato/cloudflare-runtime.als.v1')] = als
    const alphaQueries: string[] = []
    const sharedQueries: string[] = []
    const mkDb = (log: string[]) => ({ prepare: (q: string) => { log.push(q); return {} as never }, batch: async () => [], exec: async () => ({ count: 0, duration: 0 }) })
    const alphaDb = mkDb(alphaQueries)
    const sharedDb = mkDb(sharedQueries)

    await Promise.all([
      als.run({ env: { CRM_DB: sharedDb }, tenantD1: alphaDb }, async () => {
        await new Promise((r) => setTimeout(r, 10))
        expect(resolveAmbientCloudflareD1()).toBe(alphaDb)
        ambientContextD1Proxy.prepare('SELECT * FROM customer_deals -- alpha')
      }),
      als.run({ env: { CRM_DB: sharedDb } }, async () => {
        await new Promise((r) => setTimeout(r, 5))
        expect(resolveAmbientCloudflareD1()).toBe(sharedDb)
        ambientContextD1Proxy.prepare('SELECT * FROM customer_deals -- shared')
      }),
    ])
    expect(alphaQueries).toEqual(['SELECT * FROM customer_deals -- alpha'])
    expect(sharedQueries).toEqual(['SELECT * FROM customer_deals -- shared'])
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `yarn --cwd packages/cloudflare-runtime test src/__tests__/tenant-d1-router.test.ts`
Expected: FAIL with `resolveTenantD1Database is not a function`.

- [ ] **Step 3: Implement `0002_tenant_databases.sql`, `tenant-d1-router.ts`, and `mikro.ts` isolation**

1. Create `packages/cloudflare-runtime/migrations/0002_tenant_databases.sql` per Spec §4.4.1; add `CLOUDFLARE_D1_API_TOKEN?: CloudflareSecretInput` (`bindings.ts:294-313`), `'tenant_db_unavailable'` (`errors.ts:3-7`), and `tenantD1?: CloudflareD1Database` (`context.ts:21-51`, ensuring `runWithCloudflareContext` at `context.ts:45-50` copies `...(store.tenantD1 ? { tenantD1: store.tenantD1 } : {})` onto `normalizedStore`).
2. Implement `packages/cloudflare-runtime/src/tenant-d1-router.ts` (exported via `src/index.ts` and `package.json`) with `60s` memory/KV caching and fail-closed `tenant_db_unavailable` errors whenever a dedicated or non-active tenant cannot resolve its isolated D1 target.
3. Export `resolveAmbientCloudflareD1` and `ambientContextD1Proxy` in `packages/shared/src/lib/db/mikro.ts:544-583`, returning `runtimeStore?.tenantD1` before `runtimeStore?.env?.CRM_DB`.
4. Populate `tenantDb` via `resolveTenantD1Database` in `resolveEdgePrincipal` (`apps/mercato/cloudflare/edge-fast-paths.ts:895-906`) and use `const d1 = resolved.tenantDb ?? env.CRM_DB` in `edge-fast-paths.ts:4143-4235` (matching `edge-write-fast-paths.ts`), plus pass `tenantD1: (await resolveTenantD1Database(candidateTenantId, env)).db` into `runWithCloudflareContext` across `api-entry.ts:85-99`, `api-ops-entry.ts:85-99`, `api-ext-entry.ts:85-99`, `ssr-entry.ts:123-143`, and `deploy-ext-and-web.mjs:160-177`.

- [ ] **Step 4: Run tests and repo guards to verify they pass**

Run: `yarn --cwd packages/cloudflare-runtime build && yarn --cwd packages/cloudflare-runtime test && yarn --cwd packages/shared test src/lib/db/__tests__/d1TenantIsolation.test.ts src/lib/db/__tests__/d1Driver.test.ts && yarn --cwd apps/mercato test src/__tests__/cloudflare-edge-fast-paths.test.ts && yarn check:module-coupling --fail && yarn check:dep-versions`
Expected: PASS (`0` errors).

- [ ] **Step 5: Mark checkbox, update DECISIONS.md if needed, and commit**

```bash
git config user.name "David Castillo" && git config user.email "vikruzdavid@gmail.com"
git add packages/cloudflare-runtime/migrations/0002_tenant_databases.sql packages/cloudflare-runtime/src/bindings.ts packages/cloudflare-runtime/src/errors.ts packages/cloudflare-runtime/src/context.ts packages/cloudflare-runtime/src/tenant-d1-router.ts packages/cloudflare-runtime/src/index.ts packages/cloudflare-runtime/package.json packages/cloudflare-runtime/src/__tests__/tenant-d1-router.test.ts packages/shared/src/lib/db/mikro.ts packages/shared/src/lib/db/__tests__/d1TenantIsolation.test.ts apps/mercato/cloudflare/edge-fast-paths.ts apps/mercato/cloudflare/api-entry.ts apps/mercato/cloudflare/api-ops-entry.ts apps/mercato/cloudflare/api-ext-entry.ts apps/mercato/cloudflare/ssr-entry.ts apps/mercato/cloudflare/deploy-ext-and-web.mjs docs/superpowers/plans/2026-12-06-saas-commercial-hardening-scale.md
git commit -m "feat(cloudflare): add database-per-tenant D1 router and ALS connection isolation"
```

---

### Task 8: Unified Omnichannel Webhook Router & Idempotency Guard (`apps/jobs-worker`, Subsystem 4B)

**Files:**
- Create: `apps/jobs-worker/src/webhooks/inbound-connector-router.ts`
- Modify: `packages/cloudflare-runtime/src/bindings.ts:294-313`
- Modify: `apps/jobs-worker/src/email/inbound-email.ts:106-155`
- Modify: `apps/jobs-worker/src/index.ts:97-130`
- Modify: `apps/jobs-worker/src/index.ts:167-176`
- Test: `apps/jobs-worker/src/__tests__/inbound-connector-router.test.ts`

**Interfaces:**
- Consumes: `OpenMercatoCloudflareEnv` (preserving Tasks 1, 2, 7 fields), `EdgeDirectoryRepository` (`claimWebhookDelivery`), and `resolveSecretValue` from `@open-mercato/cloudflare-runtime`; `QUEUE_DRIVER_CONTRACT_VERSION` from `@open-mercato/queue/driver`.
- Produces:
  ```ts
  // OpenMercatoCloudflareEnv additions (packages/cloudflare-runtime/src/bindings.ts):
  readonly STRIPE_WEBHOOK_SECRET?: CloudflareSecretInput; readonly SHOPIFY_WEBHOOK_SECRET?: CloudflareSecretInput; readonly MS365_WEBHOOK_CLIENT_SECRET?: CloudflareSecretInput
  // apps/jobs-worker/src/webhooks/inbound-connector-router.ts:
  export type InboundWebhookProvider = 'stripe' | 'shopify' | 'ms365' | 'email'
  export function handleInboundConnectorWebhook(request: Request, env: OpenMercatoCloudflareEnv, options?: { readonly nowMs?: number }): Promise<Response>
  ```

- [ ] **Step 1: Write the failing test**

Create `apps/jobs-worker/src/__tests__/inbound-connector-router.test.ts`:

```ts
import crypto from 'node:crypto'
import jobsWorker from '../index'

describe('Unified InboundConnectorRouter (Stripe, Shopify, MS365, Email Routing)', () => {
  it('verifies Stripe t,v1 HMAC-SHA256, rejects stale/forged signatures with 401, and suppresses replays', async () => {
    const { env, ctx, queued } = createWebhookWorkerFixture()
    const body = JSON.stringify({ id: 'evt_1001', type: 'invoice.paid' })
    const ts = Math.floor(Date.now() / 1000)
    const v1 = crypto.createHmac('sha256', String(env.STRIPE_WEBHOOK_SECRET)).update(`${ts}.${body}`).digest('hex')
    const mkReq = (tVal: number) => new Request('https://mercato-jobs.internal/webhooks/stripe', {
      method: 'POST', headers: { 'stripe-signature': `t=${tVal},v1=${v1}` }, body,
    })

    const first = await jobsWorker.fetch(mkReq(ts), env, ctx)
    await expect(first.json()).resolves.toMatchObject({ ok: true, deduplicated: false })
    const replay = await jobsWorker.fetch(mkReq(ts), env, ctx)
    await expect(replay.json()).resolves.toMatchObject({ ok: true, deduplicated: true })
    expect(queued).toHaveLength(1)
    expect((await jobsWorker.fetch(mkReq(ts - 900), env, ctx)).status).toBe(401)
  })

  it('verifies Shopify base64 HMAC, validates MS365 handshake tokens, and deduplicates inbound Email Message-IDs', async () => {
    const { env, ctx, queued, r2Keys } = createWebhookWorkerFixture()
    const shopBody = JSON.stringify({ id: 901 })
    const shopHmac = crypto.createHmac('sha256', String(env.SHOPIFY_WEBHOOK_SECRET)).update(shopBody).digest('base64')
    const shopRes = await jobsWorker.fetch(new Request('https://mercato-jobs.internal/webhooks/shopify', {
      method: 'POST', headers: { 'x-shopify-hmac-sha256': shopHmac, 'x-shopify-webhook-id': 'wh-shop-1' }, body: shopBody,
    }), env, ctx)
    expect(shopRes.status).toBe(200)
    expect(queued.some((m) => m.queueName === 'webhooks:inbound:shopify')).toBe(true)

    const msOk = await jobsWorker.fetch(new Request('https://mercato-jobs.internal/webhooks/ms365?validationToken=Validation-123', { method: 'POST' }), env, ctx)
    expect(await msOk.text()).toBe('Validation-123')
    const msBad = await jobsWorker.fetch(new Request('https://mercato-jobs.internal/webhooks/ms365?validationToken=%3Cscript%3Ex', { method: 'POST' }), env, ctx)
    expect(msBad.status).toBe(400)

    const mkMime = () => ({
      from: 'a@cliente.com', to: 'ventas@tenant-alpha.mercato.cloud', rawSize: 64, setReject: () => undefined,
      raw: new ReadableStream<Uint8Array>({ start(c) { c.enqueue(new TextEncoder().encode('Message-ID: <dup-1@cliente.com>\r\n\r\nHi')); c.close() } }),
    })
    await jobsWorker.email(mkMime(), env, ctx)
    await jobsWorker.email(mkMime(), env, ctx)
    expect(r2Keys).toHaveLength(1)

    const acked: string[] = []
    await jobsWorker.queue({
      queue: 'crm-main-queue', ackAll: () => undefined, retryAll: () => undefined,
      messages: [{
        id: 'm-side-1', timestamp: new Date(), attempts: 1, ack: () => acked.push('m-side-1'), retry: () => undefined,
        body: { version: 1, queueName: 'edge_mutation:side_effects', encoded: JSON.stringify({ id: 'e1', payload: { mutationKind: 'deal.updated', resourceKind: 'customers.deal', resourceId: 'd-1', tenantId: 't-1', organizationId: 'o-1', actorUserId: 'u-1', occurredAt: '2026-12-06T00:00:00.000Z', changes: { status: 'won' } } }) },
      }],
    }, env, ctx)
    expect(acked).toEqual(['m-side-1'])
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `yarn --cwd apps/jobs-worker test src/__tests__/inbound-connector-router.test.ts`
Expected: FAIL with `received 404` on `/webhooks/stripe`.

- [ ] **Step 3: Implement `inbound-connector-router.ts` and wire into `jobs-worker`**

1. Add `STRIPE_WEBHOOK_SECRET`, `SHOPIFY_WEBHOOK_SECRET`, and `MS365_WEBHOOK_CLIENT_SECRET` to `OpenMercatoCloudflareEnv` (`packages/cloudflare-runtime/src/bindings.ts:294-313`).
2. Create `apps/jobs-worker/src/webhooks/inbound-connector-router.ts`: validate MS365 `?validationToken=` against `/^[A-Za-z0-9._~:/?#\[\]@!$&'()*+,;=%-]{1,512}$/`; verify Stripe (`t,v1`, `<= 300s` tolerance), Shopify (`X-Shopify-Hmac-Sha256`), and MS365 (`clientState`) via constant-time Web Crypto `crypto.subtle.verify('HMAC', ...)`; claim idempotency in `CRM_EDGE_DIRECTORY` via `EdgeDirectoryRepository.claimWebhookDelivery` (`200 { ok: true, deduplicated: true }` on duplicates) and enqueue `webhooks:inbound:${provider}` to `CRM_QUEUE`.
3. Deduplicate `messageId` via `claimWebhookDelivery` in `apps/jobs-worker/src/email/inbound-email.ts:119-130`, register `'edge_mutation:side_effects'` (persisting `action_logs` audit entries to tenant D1 via `resolveTenantD1Database`) plus `'webhooks:inbound:stripe'`, `'webhooks:inbound:shopify'`, and `'webhooks:inbound:ms365'` inside `buildActiveQueueHandlers()` (`apps/jobs-worker/src/index.ts:97-111`), and mount `/webhooks/*` in `apps/jobs-worker/src/index.ts:113-130`.

- [ ] **Step 4: Run tests and repo guards to verify they pass**

Run: `yarn --cwd packages/cloudflare-runtime build && yarn --cwd apps/jobs-worker test && yarn --cwd apps/jobs-worker typecheck && yarn check:module-coupling --fail && yarn check:dep-versions`
Expected: PASS (`0` errors).

- [ ] **Step 5: Mark checkbox, update DECISIONS.md if needed, and commit**

```bash
git config user.name "David Castillo" && git config user.email "vikruzdavid@gmail.com"
git add packages/cloudflare-runtime/src/bindings.ts apps/jobs-worker/src/webhooks/inbound-connector-router.ts apps/jobs-worker/src/email/inbound-email.ts apps/jobs-worker/src/index.ts apps/jobs-worker/src/__tests__/inbound-connector-router.test.ts docs/superpowers/plans/2026-12-06-saas-commercial-hardening-scale.md
git commit -m "feat(jobs-worker): add Web Crypto HMAC webhook router with D1 idempotency"
```
