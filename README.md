# SuperHyperArchiCRM (`@shac/*`)

**Versión de Arquitectura:** 2.3.0 (True All-in-One + Almacenamiento en 5 Capas + App Store en KV + Hardening / Scale / Realtime / GeorginaPOS UX v2.3)
**Stack Backend:** 100% Cloudflare Developer Platform (Workers, Static Assets, D1, Durable Objects SQLite, KV, Queues, R2, Vectorize, Workers AI).  
**Stack Frontend:** React 19 + Vite (`@cloudflare/vite-plugin`) + TanStack Router + TanStack Query (`offlineFirst` + IndexedDB) + Tailwind CSS v4 + `shadcn/ui` (`@shac/ui`).

Plataforma empresarial **All-in-One** multi-mercado y multi-situación capaz de operar **Retail POS**, **Almacenes Mayoristas (WMS)**, **Servicio Técnico / RMA**, **Hotelería (PMS)**, **Administración de Condominios / Real Estate**, **Clínicas Médicas y Terapias ABA**, **Despachos Legales / Consultoría PSA** y **Control Físico / Garitas IoT** desde un único monorepo TypeScript, con aislamiento físico de 1 base D1 por cliente, operación offline-first, multimoneda resiliente y Red Comercial Federada B2B/B2C.

---

## Estado Actual e Hitos Desplegados (`v2.3.0`)

- **Fases 1–8 (Motor Completo All-in-One):** `@shac/kernel`, `@shac/db-d1`, `@shac/actor-branch` (`BranchInventoryDO`), `@shac/editions` (4 packs + 9 presets), `@shac/federation-sdk`, 14 módulos de dominio en `packages/modules/*`, `@shac/control-plane`, `@shac/federation-hub`, `@shac/node-worker` (REST + `/mcp`) y `@shac/web-spa` + `@shac/ui`.
- **Remediación Omni-Vertical (4 Olas / 27 Tareas):** Flujo Día 1 `/setup`, `presetMode: 'replace'`, 5 Estaciones de Trabajo colapsables, `<ExternalPortalShell>` para rutas públicas/kiosco, endurecimiento de privilegios IAM y modularización (`ADR-015`, `ADR-016`).
- **Architectural Hardening:** Aritmética monetaria `BigInt` Half-Even (`MoneySnapshot` / `roundHalfEvenBigInt` / `allocateByRatios` / `assertZeroSumBalanced` en `packages/kernel/src/money.ts`), aislamiento único (`assertTenantScope` / `assertOrgScope` / `assertBranchScope` / `ShacD1Database` en `packages/db-d1/src/scope.ts`), Outbox `BranchInventoryDO` con backoff exponencial, `OUTBOX_MAX_ATTEMPTS = 8`, `alarm()`, DLQ (`branch_outbox_dlq_audit`), fencing tokens en `hot_space_locks`, `kernel_idempotency_locks` (`0007`) y cuarentena de cola offline (`400/409/422`).
- **Phase 2 Scale, Realtime & Audit:** Particionamiento D1 `<= 90` parámetros (`SAFE_D1_PARAMETER_CEILING = 90`, `chunkRowsForD1Insert` / `chunkIdsForD1InClause`), paginación keyset $O(1)$ (`encodeKeysetCursor` / `buildCursorPage`), migración `0008_hash_chain_audit_and_cf_indexes.sql` (`immutable_audit_chain_ledger` SHA-256 y `custom_field_search_projections`), WebSockets hibernados en `/api/branch/:branchId/realtime/ws` (`sinceSeq` + fallback 30s) y virtualización automática en `DataTable` (`> 80` filas).
- **Phase 3 Convergence & M4 Surgical Closure:** Proyecciones vivas `cfFilter` sobre `custom_field_search_projections`, chunking `<= 90` en pickings WMS (`pickings-batch-ops.ts` / `pickings-process.ts`), herramienta MCP `audit_verify_hash_chain` (`POST /api/audit-chain/verify`) y enlace multi-worker en producción (`FEDERATION_HUB_URL` + `CONTROL_PLANE_URL`).
- **GeorginaPOS Tactile 2-Step UX + Stitch v2.3:** Desglose SENIAT `16% / 8% / 0%` en enteros/`BigInt` (`posTaxAndTender.ts`), calculadora multi-método con botón `Restante`, cobro guiado en 2 pasos (`1. Registrar Pago` -> `2. Imprimir Recibo` + `Cobro Express`), modales táctiles `PosLineQtyModal` / `PosQuickProductModal`, auto-colapso `64px` en `ShacAppShell` táctil, 4 pantallas aprobadas en Stitch (`3A`–`3D`) y QA forense E2E en vivo (`1024×768`).
- **Corte Productivo `pc911itglobal` & Certificación UI `#1–#10` (`ADR-113`–`ADR-114`):** Despliegue dedicado en `https://crm.pc911itglobal.com` (`shac-pc911itglobal` D1 + `CONFIG_KV` + `SESSION_KV`, CI/CD en Cloudflare Workers Builds), PIN operativo configurable `4|6` en caliente, certificación QA 100% en Chrome real (`10` Olas / `31` Casos) y sellado `FROZEN (v1)` de las 10 pantallas estructurales en `DESIGN.md`.
- **Plataforma SHAC AI Agent Provider Dual (`ADR-115`, `Olas 1–2` en Producción):** Núcleo `@shac/mod-ai-agents`, migración D1 `0009_ai_agent_platform.sql`, `StaffCopilotAgent` DO con sandbox `LOADER` (`globalOutbound: null`), Semáforo de riesgo + `proposals-decide` idempotente, `CustomerConciergeAgent` con Hard Firewall público, AI Search híbrido (`shac-kb`), AI Gateway (`shac-ai-gateway`) + BYOK AES-256-GCM (`BYOK_KEK_SECRET`), widget `<shac-widget>` (`< 8 KiB`) y ranking `pos.sales.top_products` activos en producción (`544.16 KiB` gzip).

---

## Documentación Maestra y Reglas (`.agents/rules/`)

| Documento | Rol / Alcance |
| :--- | :--- |
| [`SPEC.md`](./SPEC.md) | Arquitectura maestra **v2.3.0** (Motor Único All-in-One, 5 Capas Físicas, 9 Presets en KV, Hardening, Realtime, Control Plane y Hub Federado). |
| [`DATA_MODEL.md`](./DATA_MODEL.md) | Diccionario canónico **v2.3.0** de **120 tablas de nodo** (`112` D1 = `108` dominio + `4` hardening/escala `0007`/`0008` + `8` `BranchInventoryDO`), más `5` Control Plane y `6` Federation Hub. |
| [`DESIGN.md`](./DESIGN.md) | Sistema visual *Industrial Tactile Precision* **v2.3.0** (React 19, Vite, TanStack, Tailwind v4, `@shac/ui` y pantallas Stitch `3A`–`3D`). |
| [`AGENTS.md`](./AGENTS.md) | Manual operativo **v2.3.0** (SDD + ODD/RDD, techo `320` líneas post-format, anti-patrones prohibidos y recibos de verificación). |
| [`.agents/rules/ts-architecture-ratchets.md`](./.agents/rules/ts-architecture-ratchets.md) | Ratchets TypeScript: `<= 320` líneas, `scope.ts` único, `BigInt` sin IEEE-754, cero nuevos `phaseN-*`, `<= 90` parámetros D1 y `buildCursorPage`. |
| [`.agents/rules/d1-and-do-migrations.md`](./.agents/rules/d1-and-do-migrations.md) | Congela `0001`–`0008` en D1 (`packages/db-d1/migrations/`), `0001` en Control Plane y `0001`–`0002` en Federation Hub; nuevas adiciones desde `0009_*.sql`+. |
| [`.agents/rules/stitch-ui-ux.md`](./.agents/rules/stitch-ui-ux.md) | Proyecto Stitch (`projects/14247334433776735639`), Design System (`assets/33a30b5d7f824eb1a132f26685646a8f`) y guardrails Tailwind / React 19. |
| [`docs/superpowers/DECISIONS.md`](./docs/superpowers/DECISIONS.md) | Registro cronológico de decisiones arquitectónicas (`ADR-001`–`ADR-016` y `ADR-101`–`ADR-115`). |
| [`docs/superpowers/specs/2026-11-16-multi-market-storage-architecture.md`](./docs/superpowers/specs/2026-11-16-multi-market-storage-architecture.md) | Especificación de almacenamiento multi-mercado en 5 capas (Tronco + Satélites + `v_cf_*`). |
| [`docs/superpowers/specs/2026-11-18-georginapos-ux-evolution-spec.md`](./docs/superpowers/specs/2026-11-18-georginapos-ux-evolution-spec.md) | Especificación UX de GeorginaPOS en 2 pasos, desglose SENIAT y gate visual en Google Stitch (`3A`–`3D`). |
| [`docs/superpowers/plans/2026-11-18-georginapos-ux-evolution-plan.md`](./docs/superpowers/plans/2026-11-18-georginapos-ux-evolution-plan.md) | Plan ejecutable TDD/RDD para la evolución UX de GeorginaPOS. |
| [`docs/superpowers/plans/2026-11-16-omni-vertical-usability-remediation-master-plan.md`](./docs/superpowers/plans/2026-11-16-omni-vertical-usability-remediation-master-plan.md) | Plan maestro de remediación omni-vertical (4 olas, 26+1 tareas). |
| [`docs/superpowers/plans/2026-11-16-phase-1-micro-core-foundation.md`](./docs/superpowers/plans/2026-11-16-phase-1-micro-core-foundation.md) | Plan ejecutable TDD/RDD fundacional de la Fase 1. |

---

## Mapa del Monorepo (`pnpm-workspace.yaml`)

| Espacio | Ruta | Paquete(s) | Responsabilidad Principal |
| :--- | :--- | :--- | :--- |
| **Apps (`apps/*`)** | `apps/node-worker` | `@shac/node-worker` | Worker All-in-One (Hono API, `/mcp` stateless, Static Assets SPA, binding `BranchInventoryDO`). |
| | `apps/web-spa` | `@shac/web-spa` | SPA React 19 + Vite + TanStack Router/Query (`offlineFirst`) + vistas POS/WMS/EHR/Legal/IoT. |
| | `apps/control-plane` | `@shac/control-plane` | Control Plane de flota (`5` tablas `cp_*`), licencias `HMAC-SHA256`, cuotas y rollouts. |
| | `apps/federation-hub` | `@shac/federation-hub` | Hub Federado B2B/B2C (`6` tablas `hub_*` + `federation_envelope_nonces`), ofertas y holds TTL. |
| **Core (`packages/*`)** | `packages/kernel` | `@shac/kernel` | Contratos `CommandSpec`/`ExecutionContext`, `MoneySnapshot`/`BigInt` Half-Even, `buildCursorPage`, `audit-chain`. |
| | `packages/db-d1` | `@shac/db-d1` | Esquema Drizzle D1, migraciones `0001`–`0008`, `scope.ts`, `d1-batch-chunker.ts`, `idempotency.ts`. |
| | `packages/actor-branch` | `@shac/actor-branch` | Durable Object `BranchInventoryDO` (`8` tablas calientes, FEFO, `space-lock`, `outbox` + `alarm()`, WS hibernado). |
| | `packages/federation-sdk` | `@shac/federation-sdk` | `FederationEnvelope` Ed25519 + SHA-256, anti-replay `300_000 ms`, matcher GTIN/UOM y buffer 24h. |
| | `packages/ui` | `@shac/ui` | Sistema de componentes React 19 + Tailwind v4 + `shadcn/ui` (`ShacAppShell`, `DataTable`, `PosVirtualKeypad`). |
| **Módulos (`packages/modules/*`)** | `packages/modules/*` | `@shac/mod-{automation,cases,catalog,customers,finance,iam,leases,physical,portal,pos,regional,services,spaces,wms}` | 14 módulos de dominio con `"sideEffects": false`, comandos puros y pruebas en `workerd`. |
| **Ediciones (`editions/*`)** | `editions/presets` | `@shac/editions` | 4 packs por familia y 9 presets de mercado con `presetMode: 'merge' \| 'replace'` en `CONFIG_KV`. |

---

## Topología de Producción en Cloudflare Workers (`wrangler.jsonc`)

| Worker | Configuración | URL de Producción | Bindings Verificados |
| :--- | :--- | :--- | :--- |
| `shac-node-worker` | [`apps/node-worker/wrangler.jsonc`](./apps/node-worker/wrangler.jsonc) | `https://shac-node-worker.pc911itservices.workers.dev` | `DB` (`shac-primary`), `BRANCH_DO` (`BranchInventoryDO`), `CONFIG_KV`, `SESSION_KV`, `AI`, Static Assets (`../web-spa/dist`), `FEDERATION_HUB_URL`, `CONTROL_PLANE_URL`. |
| `shac-control-plane` | [`apps/control-plane/wrangler.jsonc`](./apps/control-plane/wrangler.jsonc) | `https://shac-control-plane.pc911itservices.workers.dev` | `CP_DB` (`shac-primary`, `migrations/`), `CP_KV`. |
| `shac-federation-hub` | [`apps/federation-hub/wrangler.jsonc`](./apps/federation-hub/wrangler.jsonc) | `https://shac-federation-hub.pc911itservices.workers.dev` | `HUB_DB` (`shac-primary`, `migrations/`), `HUB_KV`. |

---

## Comandos Verificados de Desarrollo y Verificación

Los siguientes scripts están definidos directamente en el [`package.json`](./package.json) raíz:

```sh
# Verificación estricta de tipos en todo el monorepo (pnpm -r typecheck)
pnpm typecheck

# Ejecución de la suite de pruebas en todo el monorepo (pnpm -r test:run)
pnpm test:run
```

Comandos adicionales disponibles en los paquetes de aplicación ([`apps/web-spa/package.json`](./apps/web-spa/package.json) y [`apps/node-worker/package.json`](./apps/node-worker/package.json)):

```sh
# Desarrollo local del frontend Vite (@shac/web-spa)
pnpm --filter @shac/web-spa dev

# Build de producción de la SPA hacia apps/web-spa/dist
pnpm --filter @shac/web-spa build

# Worker local con D1 y Durable Objects vía Wrangler (@shac/node-worker)
pnpm --filter @shac/node-worker exec wrangler dev --local

# Auditoría de peso y empaquetado del Worker All-in-One (< 1024 KiB gzip)
pnpm --filter @shac/node-worker exec wrangler deploy --dry-run --outdir .wrangler/dist

# Build y despliegue Cloudflare Workers Builds (CI/CD + companion workers)
pnpm cloudflare:build
pnpm cloudflare:deploy

# Preflight QA no destructivo (public/bootstrap + Zero-Trust 401 + read-only autenticado opcional)
pnpm qa:preflight
```
