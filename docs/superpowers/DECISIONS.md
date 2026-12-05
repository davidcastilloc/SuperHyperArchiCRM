# DECISIONS.md — Registro de Decisiones Arquitectónicas (SuperHyperArchiCRM)

Registro cronológico destilado para sincronización entre sesiones e instancias (Antigravity, Claude Code, Gemini CLI, Codex).

---

## ADR-001 (2026-11-16): Limpieza de `main` y Separación de Fuentes de Cosecha

- **Contexto:** `SuperHyperArchiCRM` se creó inicialmente como fork de `open-mercato/open-mercato` (Next.js + PostgreSQL + MikroORM + Awilix). Mantener ese árbol en `main` entraba en conflicto directo con el stack 100% Cloudflare Workers + D1 + Durable Objects SQLite + SvelteKit definido en `SPEC.md`.
- **Decisión:** Limpiar la rama `main` de `SuperHyperArchiCRM` para arrancar el monorepo `@shac/*` en sala limpia (*clean-room*), conservando `open-mercato` y los otros 8 repositorios auditados como referencias locales de solo lectura.

## ADR-002 (2026-11-16): Arquitectura Núcleo Universal + 4 Packs Compilables por Familia

- **Contexto:** Al fusionar las funcionalidades de 9 repositorios en una sola línea de productos (9 mercados verticales y 12 motores de dominio), compilar absolutamente todos los adaptadores verticales dentro de un único binario desde el primer día arriesga acercarse prematuramente al límite de `1 MiB gzip` (y `3 MiB gzip` en Cloudflare Free).
- **Alternativas Evaluadas:**
  1. *Núcleo Universal + Packs Compilables por Familia* (`commerce-wms`, `spaces-stays`, `cases-practice`, `physical-iot`) con `"sideEffects": false`.
  2. *Super-Binario Único Todo-en-Uno* con los 12 motores siempre presentes en el mismo bundle.
  3. *Postergar los verticales no comerciales* (Hoteles, Condominios, Salud, Legal, Garitas IoT) fuera de `SPEC.md`.
- **Decisión:** Se aprobó la **Opción 1 (Núcleo Universal + Packs por Familia)**. Cada edición vertical compila únicamente sus packs necesarios (`< 500 KiB gzip`), mientras `omni-enterprise` une los 4 packs bajo `< 1024 KiB gzip`.

## ADR-003 (2026-11-16): Unificación de Estado Caliente en `BranchInventoryDO`

- **Contexto:** Tantear stock por lote FEFO en retail/farmacia, abrir turnos de caja multi-divisa, evitar dobles reservas de habitaciones/unidades/consultorios y validar pases QR/LPR en garitas comparten el mismo requisito físico: serialización transaccional sub-milisegundo por sede física sin `SELECT ... FOR UPDATE`.
- **Decisión:** Extender el Durable Object `BranchInventoryDO` (`${tenantId}:${branchOrgId}`) con dos tablas calientes adicionales (`hot_space_locks` y `hot_access_passes`) junto a `hot_bin_balances`, `hot_inventory_lots`, `hot_pos_shifts`, `hot_idempotency_log` y `hot_outbox`.

## ADR-004 (2026-11-16): Regla Monetaria Entera y Conciliación Cuenta=Moneda

- **Contexto:** La experiencia real en `open-pos`, `GeorginaPOS` y `CRMWarehouse-Stores` demostró dos fuentes recurrentes de descuadre en calle: redondeos IEEE-754 en conversiones cambiarias (`USD`/`VES`/`EUR`/`COP`/`MXN`) y cajeros registrando pagos electrónicos locales dentro de cuentas en divisas.
- **Decisión:** Prohibir `number` decimal para montos/tasas en todo `@shac/*` (usar `basePriceMinor`, `taxRateBps`, `exchangeRateMicros`) e imponer validación transaccional `account.currency === payment.currency` en cada cobro mixto.

## ADR-005 (2026-11-16): Espejo Documental Git <-> Google Drive

- **Contexto:** El equipo coordina especificaciones estratégicas en la carpeta compartida de Google Drive (`SuperHyperArchiCRM`: subcarpetas `01` a `04`) y ejecuta código desde Git multi-instancia.
- **Decisión:** Mantener paridad entre la raíz/`docs/superpowers/` del repositorio Git y las 4 carpetas de Google Drive (`01_Specs_y_Agentes`, `02_Micro-Core_POS_y_WMS`, `03_Control_Plane_y_Perfiles_KV`, `04_Hub_Federado_B2B_y_Marketplace`), sin incluir jamás rutas absolutas de sistema operativo.

## ADR-006 (2026-11-16): Auditoría Columna por Columna (711 -> 116 Tablas) y Consolidación True All-in-One

- **Contexto:** Al auditar columna por columna los 9 repositorios locales más la instancia viva de Supabase (`PC911 IT GLOBAL / doctors-ehr` Postgres 17), se contabilizaron **711 tablas/modelos y más de 10,000 columnas** (incluyendo 22 tablas en vivo `therapist_*` / `therapy_*` con Verificación Electrónica de Visitas `EVV` geocercada, terapia grupal y ensayos conductuales ABA).
- **Decisión:**
  1. Unificar las 711 tablas fuente en **116 tablas canónicas sin duplicación ni pérdida de columnas** (`108` en Cloudflare D1 + `8` calientes en `BranchInventoryDO`), documentadas en `DATA_MODEL.md`.
  2. Adoptar el modelo **True All-in-One (`SPEC.md` v2.1.0)**: dado que la UI hace *code-splitting* estático (`0 KiB` en el Worker) y las 116 tablas Drizzle + Zod pesan `~145 KiB gzip` (dejando el binario completo bajo `< 900 KiB gzip`), un único motor incluye todos los dominios de fábrica y `CONFIG_KV` opera como un **App Store interno instantáneo (`0 ms`)** manteniendo a la vez la posibilidad de compilar ediciones recortadas si algún entorno embebido lo requiere.

## ADR-007 (2026-11-16): Armonización de Frontend (`React 19 + Vite + TanStack + shadcn/ui`) y Plan de Almacenamiento en 5 Capas

- **Contexto:** En `DESIGN.md` y `AGENTS.md` se estableció el sistema visual *Industrial Tactile Precision* sobre **React 19 + Vite (`@cloudflare/vite-plugin`) + TanStack Router + TanStack Query (`offlineFirst` sobre IndexedDB) + Tailwind CSS v4 + `shadcn/ui` (`new-york`)** para reutilizar directamente componentes MIT de `@open-mercato/ui` (`DataTable`, `CrudForm`, `FieldDefinitionsEditor`, `AiChat`) y diseñar pantallas con Google Stitch. Adicionalmente, se requirió formalizar la arquitectura física de persistencia multi-mercado antes de iniciar la Fase 1.
- **Decisión:**
  1. Unificar todos los documentos raíz y de fases (`v2.2.0`) alrededor del stack frontend React 19 + Vite + TanStack Router/Query + `@shac/ui`.
  2. Formalizar `STORAGE_ARCHITECTURE_PLAN.md` (`docs/superpowers/specs/2026-11-16-multi-market-storage-architecture.md`) estableciendo las 3 reglas de almacenamiento multi-mercado: **(a)** `1 Empresa = 1 Base D1 Física Aislada`, **(b)** `Tronco Universal (~35 tablas) + Satélites Tipados (~73 tablas) + Columnas Virtuales Indexadas v_cf_*`, y **(c)** separación estricta en **5 Cajas Físicas** (`KV`, `BranchInventoryDO`, `D1`, `R2` e `IndexedDB/Tauri`).

## ADR-008 (2026-11-16): Fase 2 — Idempotencia Compartida en `@shac/db-d1`, Aritmética BigInt/Entera en Catálogo y Serialización FEFO en `BranchInventoryDO`

- **Contexto:** Al implementar el Tronco Universal (`crm_parties`, `cat_products`, `v_cf_*` + `FTS5`) y el actor transaccional por sede (`BranchInventoryDO`) en la Fase 2, se necesitó evitar duplicación entre `@shac/mod-customers` y `@shac/mod-catalog`, prevenir desbordamientos o redondeos IEEE-754 al multiplicar montos *minor* por tasas `rateMicros` (ej. `USD -> VES`), y probar serialización real de las 8 tablas calientes sobre `workerd`.
- **Decisión:**
  1. Centralizar `checkIdempotency`, `buildIdempotencyInsert` y `buildActionLogInsert` dentro de `@shac/db-d1` (`packages/db-d1/src/idempotency.ts`) para reutilización directa en todos los módulos D1 (`@shac/mod-customers`, `@shac/mod-catalog` y sucesivos).
  2. Ejecutar las conversiones de precios 5 capas (`CONTRACT_1TO1 -> GROUP_TARIFF -> PROMOTION_CHANNEL -> VARIANT_UOM -> BASE_PRICE`), margen mínimo (`marginBps`) y conversión cambiaria (`rateMicros`) con aritmética entera `BigInt` sin punto flotante en `@shac/mod-catalog`.
  3. Mantener cada operación de inventario, bloqueo de espacios y turno de caja dentro de `ctx.storage.transactionSync(...)` en `BranchInventoryDO` (`@shac/actor-branch`), validado con la prueba de ráfaga concurrente de 50 descuentos FEFO (`40` exitosos en orden `LOT-EARLY` -> `LOT-LATE`, `10` rechazos `409 INSUFFICIENT_STOCK` y cero duplicados de `hot_outbox`).

## ADR-009 (2026-11-16): Fase 3 — Puerto `branchDo` en Kernel, Alias Explícitos en `d1.batch()` JOIN y Motor `Cuenta=Moneda` / GS1 / Landed Costs

- **Contexto:** Al extender el núcleo hacia POS multimoneda (`@shac/mod-pos`), WMS de doble partida (`@shac/mod-wms`) y packs fiscales (`@shac/mod-regional`), los comandos necesitaban invocar de forma tipada y verificable sobre `workerd` a `BranchInventoryDO`, proteger los listados con `LEFT JOIN` dentro de `d1.batch()` ante la colisión de columnas homónimas detectada en vivo en Fase 2 y garantizar exactitud sin decimales en cobros mixtos `"Restante"`, parser GS1-128 Modulo-10 y prorrateo de *Landed Costs*.
- **Decisión:**
  1. Incorporar el puerto opcional `branchDo?: BranchActorResolver` dentro de `ExecutionContext` en `@shac/kernel` (`packages/kernel/src/contracts.ts`) para desacoplar `@shac/mod-pos` y `@shac/mod-wms` del `Env` del Worker.
  2. Exigir proyecciones explícitas y alias `.as(...)` sin columnas homónimas en toda consulta `JOIN` ejecutada dentro de `ctx.db.batch()` (aplicado en `pos.kiosk.smartcheck`, `wms.pickings.list` y `regional.fiscal.stamp`).
  3. Validar `fin_accounts.currency === payment.currency` (`422 ERR_CURRENCY_ACCOUNT_MISMATCH`) tanto en los comandos `@shac/mod-pos` (antes de tocar DO/D1) como dentro de `ctx.storage.transactionSync` en `BranchInventoryDO`, manteniendo todas las operaciones bajo idempotencia por `clientMutationId`.

## ADR-010 (2026-11-16): Fase 4 — App Store en Vivo (`CONFIG_KV` `0 ms`), 9 Presets `@shac/editions` y Control Plane con Licencias `HMAC-SHA256`

- **Contexto:** La arquitectura All-in-One requiere encender/apagar módulos o fusionar mercados verticales en vivo (`0 ms`) sobre un nodo activo sin migrar ni perder registros existentes en D1 / `BranchInventoryDO`, además de contar con un Control Plane multi-D1 capaz de emitir licencias offline/híbridas firmadas y monitorear cuotas del plan `BYOC_FREE`.
- **Decisión:**
  1. Ampliar `KvStore` en `@shac/kernel` (`put?`) para que los comandos del sistema actualicen `CONFIG_KV` (`profile:current`) e invaliden el caché en memoria del isolate (`ProfileLoader.invalidate()`) en el mismo request (`0 ms`).
  2. Mantener los 4 Packs de Familia y 9 Presets canónicos en `@shac/editions` (`editions/presets`) con guardias que protegen `core` e `iam` y fusionan vocabularios sin tocar datos transaccionales.
  3. Implementar `@shac/control-plane` (`apps/control-plane`) con las 5 tablas `cp_*`, firma y verificación WebCrypto `HMAC-SHA256` en tiempo constante (`crypto.subtle`), alertas tempranas `WARN_75` en cuentas `BYOC_FREE` y planificación de rollouts por anillos (`<= 1,200 req / 5 min`).

## ADR-011 (2026-11-16): Fase 5 — Federación Ed25519 (`FederationEnvelope`), Buffer 24h y Recepción ASN Automática

- **Contexto:** Conectar nodos independientes (`Tienda D1 A` y `Distribuidora D1 B`) con un Hub federado B2B/B2C exige aislamiento estricto de datos privados (costos, márgenes, consumidores finales), prevención de replays y consolidación de reabastecimiento sin micro-órdenes.
- **Decisión:**
  1. Estandarizar `@shac/federation-sdk` con `FederationEnvelope` firmado vía WebCrypto `Ed25519` + `SHA-256(canonicalJson)` y ventana anti-replay de `300_000 ms`, más matcher determinista GTIN/UOM y buffer de consolidación 24h (`consolidateLowStockHours`).
  2. Aislar `@shac/federation-hub` (`apps/federation-hub`) en su propia base D1 (`hub_nodes`, `hub_public_offers`, `hub_envelopes_idempotency`, `hub_b2b_orders`, `hub_inventory_holds`) exponiendo `findBestOffers`, búsqueda B2C y reserva temporal `holdInventoryTTL`.
  3. Exponer `/api/federation/b2b/{reorder-evaluate,asn-receive}` en `@shac/node-worker` creando automáticamente recepciones `asn_receipt` en D1 ante sobres `B2B_SHIPMENT_DISPATCHED` / `B2B_EPOD_CONFIRMED` verificados.

## ADR-012 (2026-11-16): Fase 6 — Bloqueo Atómico de Espacios en `BranchInventoryDO`, ADR/RevPAR y Split Rent Exacto

- **Contexto:** Evitar dobles reservas de habitaciones, consultorios o unidades ante ráfagas concurrentes (OTAs + mostrador) y calcular prorrateos de renta (`Split Rent`) y métricas hoteleras (`ADR`, `RevPAR`) sin errores de redondeo IEEE-754.
- **Decisión:**
  1. Serializar cada reserva en `spaces.bookings.reserve` adquiriendo primero el lock en `BranchInventoryDO` (`/space-lock` sobre `hot_space_locks` dentro de `ctx.storage.transactionSync`) antes de persistir `spc_bookings_and_appointments` y `spc_folios` en D1 (`30` reservas concurrentes -> `1` exitosa, `29` `409 SPACE_ALREADY_LOCKED`).
  2. Implementar `computeAdrAndRevParMinor` (`@shac/mod-spaces`) y `computeSplitRentShares` (`@shac/mod-leases`, `sum(shareBps) === 10_000` con distribución determinista del residuo) íntegramente en `BigInt`.

## ADR-013 (2026-11-16): Fase 7 — 101 Tablas D1, Custodia IOLTA (`CHECK balance_minor >= 0`), Co-Firma Clínica y Proposal Cards

- **Contexto:** Completar las verticales de Servicios de Campo & RMA (`@shac/mod-services`), Casos Clínicos/ABA & Legales (`@shac/mod-cases`), Finanzas GAAP & Fideicomisos Trust/IOLTA (`@shac/mod-finance`), Portal Externo (`@shac/mod-portal`) y Automatización (`@shac/mod-automation`) alcanzando los 101 esquemas en `@shac/db-d1` sin romper el presupuesto de tamaño del Worker All-in-One (`< 1024 KiB` gzip).
- **Decisión:**
  1. Garantizar en SQL (`CHECK (balance_minor >= 0)` en `fin_trust_escrow_ledgers`) y en dominio (`422 TRUST_OVERDRAFT_BLOCKED` y `UNBALANCED_JOURNAL_ENTRY` en `BigInt`) la imposibilidad de sobregiros Trust/IOLTA o asientos desbalanceados.
  2. Aislar datos confidenciales en `@shac/mod-portal` mediante filtro SQL obligatorio `is_confidential = 0` (`eq(isConfidential, false)`) en D1, y exigir aprobación humana explícita en *Proposal Cards* (`automation.proposals.decide`) antes de ejecutar acciones sugeridas por reglas.
  3. Desplegar los 5 módulos en `@shac/node-worker` (REST + `/mcp`) y `@shac/web-spa` (`/cases`, `/finance`, `/portal`, `/automation`) manteniendo todos los archivos `<= 300` líneas y el bundle del Worker en `230.41 KiB` gzip.

## ADR-014 (2026-11-16): Fase 8 — Control Físico IoT (`@shac/mod-physical`), Validación en Tiempo Constante y Cierre de Presupuesto Global

- **Contexto:** Cerrar la arquitectura All-in-One incorporando el Dominio 12 (cerraduras inteligentes, casilleros QR, garitas LPR, clips `SHA-256` en R2 y alertas anti-sabotaje) sin exceder el presupuesto de `1024 KiB` gzip del Worker.
- **Decisión:**
  1. Almacenar credenciales de acceso (`phy_access_passes`) como hashes `SHA-256` y validarlas en tiempo constante (`timingSafeEqual` XOR sobre bytes en `@shac/mod-physical`), rechazando pases inválidos/expirados/revocados con `403`.
  2. Implementar lectura LPR (`< 15 ms`), registro de clips R2 con hash `SHA-256` y alertas anti-sabotaje `CRITICAL` (`phy_tamper_alerts`), conectados en `@shac/node-worker` (REST + `/mcp`) y `@shac/web-spa` (`/physical`).
  3. Cerrar el binario completo All-in-One en `235.45 KiB` gzip (`< 1024 KiB`) con `0` issues en `knip --strict` y `109` tablas en `@shac/db-d1`.


## ADR-015 (2026-11-16): Auditoría Forense Multi-Vertical (`14/40` -> Plan Maestro en 4 Olas), `DESIGN.md` v2.2.0 Estricto y Aislamiento `presetMode: 'replace'`

- **Contexto:** Una auditoría híbrida en 2 capas (barrido Chrome CDP en vivo sobre `wrangler dev --local` en `360x800`, `1024x768` y `1440x900` + `impeccable detect` + 4 directores UX/dominio aislados) evaluó las 9 verticales y 38 rutas bajo el estándar *Operación Real Día 1 + Demo Comercial*. Aunque el motor backend (`@shac/mod-*`, `@shac/actor-branch`, `110` tablas/vistas D1) está operativo, `apps/web-spa` puntuó `14/40` en heurísticas de Nielsen y `6/20` en auditoría técnica por 7 cortocircuitos: bloqueo Día 1 sin `/setup`, `applyAppStoreToggle` aditivo sin apagar módulos ajenos ni propagar vocabulario, sidebar móvil de `1,745px` apilado arriba del contenido, fuga del ERP en rutas públicas (`/f/$slug`, `/quote/$orderNumber`), divergencia visual frente a `DESIGN.md`, IDs quemados (`pty_pat_1`, `pty_cli_1`, `acc_usd_cash`, `veh_cold`) y tabla SQL inexistente (`wms_warehouses_and_locations`).
- **Decisión:**
  1. Hacer cumplir estrictamente **`DESIGN.md` v2.2.0** (`Plus Jakarta Sans` + `JetBrains Mono`, azul cobalto `#2563EB`, lienzo `#F6F7F9` con tarjetas `#FFFFFF` en claro y `#0C0E12`/`#141820` en oscuro, `data-density="touch"` de `48–56px` en superficies táctiles y cero gradientes neón).
  2. Extender `@shac/editions` con `presetMode: 'merge' | 'replace'` (conservando `'merge'` por defecto programático y usando `'replace'` en App Store y Personas) y estructurar la navegación en **5 Estaciones de Trabajo colapsables** filtradas por `moduleId` + `allowedPresets` (`8–12` ítems por vertical) con `MarketProfileContext` reactivo y `React.lazy` por ruta.
  3. Aislar `/auth` sin sesión, `/kiosk/price-check` (modo kiosco bloqueado con salida por PIN de 4 dígitos), `/f/$slug` y `/quote/$orderNumber` en `<ExternalPortalShell>`, implementar `POST /api/auth/setup` preservando perfiles previos de Control Plane (manteniendo `503` *fail-closed* si `iam_users > 0` y falta `profile:current`) y aplicar techo jerárquico `orgPath` (`defaultOrgId`) en `login`, `pin` y `switch-branch`.
  4. Ejecutar la remediación completa mediante las 26 tareas atómicas TDD de `docs/superpowers/plans/2026-11-16-omni-vertical-usability-remediation-master-plan.md`.

## ADR-016 (2026-11-17): Cierre de Remediación Omni-Vertical (27 Tareas), Endurecimiento Post-Revisión y Despliegue a Producción

- **Contexto:** Tras ejecutar las 4 olas (27 tareas: `Tasks 1–26` + `Task 5B`) del Plan Maestro de Remediación Omni-Vertical, la revisión de rama completa verificó cero hallazgos críticos y detectó 4 mejoras importantes antes de integrar a `main` y desplegar a Cloudflare Workers: validación de alcance/privilegios en `POST /api/iam/users`, `onError` faltante en `syncMutation`, 1 archivo sin confirmar (`HospitalityPmsView.tsx`) y 12 archivos fuente sobre el límite de `300` LOC (`AGENTS.md` §3).
- **Decisión:**
  1. Endurecer `POST /api/iam/users` (`apps/node-worker/src/iam-admin-routes.ts`) bloqueando con `403` la escalación a `perms: ['*']` sin poseer wildcard previo y validando que `defaultOrgId` y `allowedOrgIds` pertenezcan a `auth.actor.tenantId` en `iam_organizations`, respaldado por pruebas de integración en `auth.routes.worker.test.ts` (`6/6` passing).
  2. Modularizar los 12 archivos que superaban `300` LOC extrayendo `lazyViews.ts`, `PublicQuoteView.tsx`, `FleetDispatchPanel.tsx` y `ClinicalLabsRcmPanel.tsx`, eliminando barriles legados (`CasesView.tsx`, `Phase2Views.tsx`, `PosWmsViews.tsx`) y cerrando `pnpm -r typecheck` (`0` errores), `pnpm dlx knip --strict` (`0` problemas), `pnpm -r test:run` (`49` tests en `node-worker`, `32` en `web-spa`), `vite build` (`97.44 kB` gzip inicial) y `wrangler deploy` (`267.73 KiB` gzip total).
  3. Integrar en `main` (`747eef9`) y desplegar a producción en `https://shac-node-worker.pc911itservices.workers.dev` (Version ID `34885324-a0a6-4e44-b66c-f5285b952bd0`), verificado con `GET /` (`200`) y `GET /api/auth/bootstrap` (`200`).


## ADR-101 (2026-11-17): Primitiva Universal `Money` (`BigInt` Half-Even) y Aislamiento Multi-Tenant `ScopedD1Database`

- **Contexto:** Eliminar discrepancias de centavos IEEE-754 entre contabilidad, POS, WMS, precios y rentas, y consolidar la verificación multi-tenant.
- **Decisión:** Estandarizar `roundHalfEvenBigInt`, `allocateByRatios` y `assertZeroSumBalanced` en `@shac/kernel` (`packages/kernel/src/money.ts`) y centralizar `assertTenantScope`/`assertBranchScope` junto con `assertOrgScope` en `@shac/db-d1` (`packages/db-d1/src/scope.ts`).

## ADR-102 (2026-11-17): Outbox con Alarma, Backoff Exponencial, DLQ y Fencing Tokens en `BranchInventoryDO`

- **Contexto:** Evitar eventos huérfanos en la sincronización `BranchInventoryDO` -> D1 y prevenir condiciones de carrera por expiración de locks de espacios.
- **Decisión:** Incorporar `computeOutboxBackoffMs`, transición a `DLQ` tras `OUTBOX_MAX_ATTEMPTS = 8` y barrido autónomo en `alarm()` (`packages/actor-branch/src/outbox.ts`, `index.ts`), más `validateFencingToken` en `space-lock.ts` y cuarentena anti-bloqueo (`400`/`409`/`422`) en `apps/web-spa/src/lib/offlineQueue.ts`.

## ADR-103 (2026-11-17): Chunker D1 ($\le 90$ Parámetros), Paginación Keyset $O(1)$ y Ledger Criptográfico SHA-256

- **Contexto:** Respetar el límite físico de 100 variables SQL ligadas en Cloudflare D1, eliminar scans lineales por `OFFSET` y dotar de evidencia criptográfica anti-manipulación a flujos clínicos, fiduciarios, legales y físicos.
- **Decisión:** Implementar `chunkRowsForD1Insert` / `chunkIdsForD1InClause` (`SAFE_D1_PARAMETER_CEILING = 90`) en `@shac/db-d1`, `encodeKeysetCursor`/`buildCursorPage` y `computeAuditEntryHashHex`/`verifyAuditHashChain` en `@shac/kernel`, y la migración ortogonal `0008_hash_chain_audit_and_cf_indexes.sql` (`immutable_audit_chain_ledger`, `custom_field_search_projections`).

## ADR-104 (2026-11-17): WebSockets Hibernados con `sinceSeq` y Virtualización Automática en `DataTable`

- **Contexto:** Sincronizar cajas POS, recepción y despacho en $< 15\text{ ms}$ sin costo en reposo y mantener 60 FPS en tablas de $+10,000$ filas.
- **Decisión:** Implementar `realtime-hub.ts` en `@shac/actor-branch` con tags por tópico (`topic:*`) y replay desde `sinceSeq` sobre `/api/branch/:branchId/realtime/ws` (con fallback a polling 30s en `useBranchRealtimeSync.ts`), y activar `computeVirtualWindowSlice` + navegación por teclado en `DataTable.tsx` cuando `rows.length > 80`.


## ADR-105 (2026-11-17): Proyecciones Vivas de Custom Fields, Herramienta MCP de Auditoría SHA-256 y Enlace Multi-Worker en Producción

- **Contexto:** Cerrar los 4 deltas finales del Milestone M4: indexación en vivo de `customFields`, techo de 90 parámetros en `pickings-process`, verificación de auditoría vía MCP y enlace explícito entre `shac-node-worker`, `shac-federation-hub` y `shac-control-plane`.
- **Decisión:**
  1. Conectar `buildPartyCustomFieldProjectionStatements` (`parties-upsert.ts`) y `cfFilter` indexado (`parties-list.ts`) sobre `custom_field_search_projections`.
  2. Aplicar `chunkPickingIdsForD1` y `chunkWmsBatchOpsForD1` en `pickings-batch-ops.ts` y `pickings-process.ts`.
  3. Exponer `audit_verify_hash_chain` en `mcp-server.ts` compartiendo `verifyAuditChainStream` (`audit-chain-routes.ts`), y configurar `FEDERATION_HUB_URL` + `CONTROL_PLANE_URL` en `apps/node-worker/wrangler.jsonc`.

## ADR-106 (2026-11-19): Evolución UX GeorginaPOS en 2 Pasos, Gate Visual Google Stitch v2.3 y QA Forense E2E (1024×768)

- **Contexto:** Portar la ergonomía probada en mostrador de `GeorginaPOS` (recibo derecho limpio con desglose SENIAT, cobro guiado en 2 pasos, botón `Restante` por método de pago, búsqueda/alta rápida de clientes `Cédula/RIF`, edición de cantidad con `VirtualKeypad` y alta de códigos escaneados no existentes) hacia `@shac/web-spa` eliminando los descuadres IEEE-754 y fricciones heredadas de Vue/Nuxt, validado primero en Google Stitch y sometido a QA E2E en vivo sobre `1024×768`.
- **Decisión:**
  1. **Gate Visual en Google Stitch MCP y Guardrail Tailwind:** Consolidar en `.agents/rules/stitch-ui-ux.md` y `DESIGN.md` §8 el proyecto canónico (`projects/14247334433776735639`), el Design System (`assets/33a30b5d7f824eb1a132f26685646a8f`) y las 4 pantallas aprobadas (`3A`: `screens/471a4a3ee3d143f9984ef35556c5a384`, `3B`: `screens/713e6ae1012e41f2854b9ef402d1ddfe`, `3C`: `screens/94495e6aa3c74b8db088dfd7629d94b6`, `3D`: `screens/defe8794e55b4e95987b45ecf77fbd92`), imponiendo el guardrail de utilidades estándar Tailwind en prompts de Stitch.
  2. **Motor Entero/`BigInt` SENIAT + Cobro en 2 Pasos y Modales Táctiles:** Implementar en `apps/web-spa/src/lib/posTaxAndTender.ts` el cálculo entero de alícuotas SENIAT (`16%` General / `8%` Reducido / `0%` Exento) y el cálculo multi-método `Restante` en `BigInt` (`rateMicros`) sin deriva de `0.01 Bs`. Orquestar el flujo guiado en 2 pasos (`1. Registrar Pago` en `PosTenderModal.tsx` con `Cobro Express` -> `2. Imprimir Recibo` en `PosConfirmReceiptModal.tsx` con `Contribuyente Anónimo` y búsqueda/alta `Cédula/RIF`), añadir `PosLineQtyModal` + `PosQuickProductModal` (`PosLineQtyAndQuickProductModals.tsx`), activar la guardia anti-subpago que revierte `paymentProcessed = false` al modificar el carrito, y auto-colapsar `ShacAppShell` al rail de `64px` en `data-density="touch"`.
  3. **QA Forense E2E en Vivo (`wrangler dev --local` + D1 + `BranchInventoryDO` + Chrome CDP `1024×768` + `impeccable detect`):** Cerrar 4 correcciones de integración demostradas con TDD en `apps/web-spa/test/pos.georgina-ux.test.ts`: **(a)** respaldo `trackInventory = false` para SKUs creados al vuelo sin lotes previos en almacén, **(b)** gating de `financeEnabled` en el preset `retail-pos` para evitar consultas innecesarias, **(c)** alerta `role="alert"` dentro de `PosConfirmReceiptModal` ante errores de checkout, y **(d)** línea `IVA Fiscal SENIAT` + etiqueta de cliente fiscal en el ticket térmico de `80mm` (`usePosShiftAndCheckout.ts`). Verificado en disco con `42/42` tests en `@shac/web-spa`, `14/14` rutas HTTP `200 OK`, `0` errores JS y `0px` de desbordamiento horizontal.


## ADR-107 (2026-12-03): Configuración Regional Global Data-Driven (`US` / `VE` / `Global`), Propinas Opcionales, `IGTF 3%`, Exoneración Fiscal y QA E2E Dual (`1024×768`)

- **Contexto:** Un solo binario Multi-Tenant (`SuperHyperArchiCRM`) debe operar indistintamente en **Estados Unidos (`us`, monomoneda USD, precios sin impuesto incluido, `Sales Tax`, propinas opcionales pre-impuesto, exoneración con certificado y cierre Z solo USD)**, **Venezuela (`ve`, bimonetario USD/VES con tasa BCV, IVA SENIAT `16%`/`8%`/`0%` e `IGTF 3%` opcional por método en divisa)**, **Colombia (`co`)**, **México (`mx`)**, **Global neutral (`global`)**, y empresas binacionales con overrides por sucursal (`Miami HQ` + `Caracas Store`), sin bifurcar el repositorio ni añadir migraciones SQL sobre el tronco congelado `0001..0008`.
- **Decisión:**
  1. **Perfil Regional Data-Driven en `CONFIG_KV` + Overrides por Sucursal (`@shac/kernel` & `@shac/editions`):** Extender `TenantMarketProfile` con `commerce?: RegionalCommerceConfig` (`taxRates`, `paymentMethods` con `tenderTaxBps`, `tipping` global opcional apagado por defecto, `localization`) y `branchCommerceOverrides?: Record<string, BranchCommerceOverride>`, resueltos dinámicamente por `resolveEffectiveBranchCommerce(profile, orgId)` e hidratados sin ruptura para perfiles legados. Preservar `commerce` y `branchCommerceOverrides` al leer `CONFIG_KV` mediante `packages/kernel/src/profile-schema.ts`.
  2. **Liquidación Entera/`BigInt` sin Migraciones SQL y Guardias de Política (`@shac/mod-pos` & `@shac/node-worker`):** Persistir `tipMinor`, `tenderSurchargeMinor`, `tenderSurchargeLabel`, `isTaxExempt` y `taxExemptCertificateRef` dentro de `com_orders.custom_fields` en `pos-checkout-db.ts`. En `pos-checkout-pricing.ts` / `pos-checkout.ts`, mantener redondeo `BigInt` estricto sin gravar propinas (`computePreTaxTipMinor`), validar `assertRegionalCheckoutPolicy` (`FORBIDDEN_TAX_EXEMPT`, `TIPPING_DISABLED`, `TENDER_SURCHARGE_REQUIRED` cuando hay política explícita) y filtrar monedas inactivas en ceros en el reporte texto del Z-Report (`pos-shifts.ts`).
  3. **Gate Visual Google Stitch (`6A` / `3E` / `3F`), POS Adaptativo Bilingüe (`ES|EN`) y Cierre Z Multi-Moneda (`@shac/web-spa` & `@shac/ui`):** Implementar `RegionalCommerceSettingsPanel` (`Stitch 6A`) en `/app-store` (visible universalmente desde `nav.ts`), switch `ES|EN` en cabecera (`HeaderLocaleSwitch`), lienzo POS limpio (`Stitch 3E`), modales guiados de 2 pasos con propinas pre-impuesto, `IGTF (3%)`, `Walk-in` / `Tax-Exempt` e invalidación automática al cambiar exoneración (`Stitch 3F`), `PosCashClosingModal` con claves dinámicas `{ [activeBase], [activeSec] }` por región y actualización del manual (`docs/manual/configuracion-regional-impuestos-pagos-y-pos.md`) + `/demo-sop`.
  4. **Verificación Monorepo + QA Forense E2E Dual (`US` + `VE` a `1024×768`):** Aprobar `pnpm -r typecheck` (`24/24`), `pnpm -r test:run` (`24/24` paquetes, incluyendo `60/60` `@shac/web-spa` y `15/15` `@shac/mod-pos`), `vite build`, `wrangler deploy --dry-run` (`275.45 KiB` gzipped), ratchet `<= 320` líneas en los `46` archivos `.ts`/`.tsx` tocados (máx. `311`), `0` rutas absolutas de OS y `5/5` flujos E2E en vivo en Chrome CDP (`0` errores API/JS, `0px` desbordamiento horizontal).

## ADR-108 (2026-12-04): Arqueo Ciego POS (`Pantalla #4`), Compuerta Zero-Trust `409`/PIN Supervisor Configurable e Impresión Z `80mm` ESC/POS

- **Contexto:** Sustituir el cierre de caja básico con montos globales por un flujo completo de **Arqueo Ciego por Denominaciones físicas** (`USD`, `VES`, `COP`, `MXN`, `EUR`), compuerta de seguridad configurable contra manipulación de caja (reconteo obligatorio, motivo y PIN de supervisor/delegación sin filtrar saldos esperados antes del bloqueo final), reconciliación completa en Reporte Z e impresión térmica `80mm` (`Print`, `WebSerial`, `.bin` ESC/POS), con `0` migraciones SQL nuevas y soporte adaptativo `VE` bimonetario (`ES`) y `US` monomoneda (`EN`).
- **Decisión:**
  1. **Política Configurable `cashClosing` en `CONFIG_KV` (`@shac/kernel` & `@shac/editions`):** Añadir `CommerceCashClosingConfig` (`blindMode`, `enableRecountGate`, `varianceToleranceMinor`, `requireReasonOnVariance`, `requireSupervisorPinOnVariance`) en `TenantMarketProfile.commerce` y overrides por sucursal, preservado en `ProfileLoader` (`profile-schema.ts`) y editable desde Regional Settings (`RegionalCommercePayCards.tsx` / `regionalCommerceDraft.ts`).
  2. **Compuerta Zero-Trust en `BranchInventoryDO` + Autenticación de Supervisor (`@shac/actor-branch`, `@shac/mod-pos` & `@shac/web-spa`):**
     - `enforceBlindVarianceGate` (`pos-close-and-return.ts`) compara en `BigInt` los saldos declarados vs esperados dentro de `transactionSync`. Si supera tolerancia sin confirmación, aborta antes de mutar `hot_pos_shifts` devolviendo `409 VARIANCE_CONFIRMATION_REQUIRED` **únicamente** con `{ exceededCurrencies, requiresReason, requiresSupervisorPin }` (cero fuga de `expectedBalancesMinor` o `discrepancyBalancesMinor`).
     - `verifySupervisorClosingPin` (`pos-shift-close-helpers.ts`) valida con `sha256Hex` tanto PINs de piso de 4 dígitos (`iam_users.floor_pin_hash`) como PINs temporales de delegación de 6 dígitos (`SESSION_KV` `delegation:<pinHash>`), verificando sucursal/permisos y persistiendo en columnas existentes de `pos_cash_closings` (`audit_status`, `audited_by_user_id`, `observations`, `plain_text_report`, `custom_fields`) sin migraciones SQL.
     - En `@shac/web-spa`, `usePosShiftAndCheckout.ts` desactiva reintentos (`retry: false`) en apertura/cierre para respuesta inmediata en `4xx`, y `rpc.ts` aísla los `401` de PIN secundario (`INVALID_SUPERVISOR_PIN`, `SUPERVISOR_PIN_REQUIRED`) para evitar cerrar la sesión del cajero, mientras `posShiftsCloseCommand` y `parseVarianceChallengeError` soportan también puertas directas `401`/`400` cuando `enableRecountGate` está desactivado.
  3. **UI Stitch `4A`/`4B`/`4C`, Motor Entero por Denominación y Salida ESC/POS `80mm` (`@shac/ui` & `@shac/web-spa`):** Implementar `PosBlindDenominationGrid.tsx` (`Stitch 4A`), `PosVarianceGateCard.tsx` (`Stitch 4B`, soporte `4–6` dígitos y botón `Recontar` preservando conteos), `PosZReportView.tsx` (`Stitch 4C`, tabla 7 columnas + métodos + resumen de denominaciones + `VISTA PREVIA TÉRMICA 80MM` + `encodeEscPosPlainText` en `@shac/ui`), reseteo limpio de estado transitorio en `PosCashClosingModal.tsx`, manual `docs/manual/arqueo-ciego-y-reporte-z.md` y sincronización de `/demo-sop` (`demoScenarios.ts`).
  4. **Verificación Monorepo, Revisión `pro` y QA Forense E2E Dual (`1024×768`):** Aprobado por `PlanReviewer (pro)` tras verificar `pnpm -r typecheck` (`24/24`), `pnpm -r test:run` (`24/24` paquetes: `77/77` archivos, `318/318` tests, incluyendo `18/18` `@shac/mod-pos` y `75/75` `@shac/web-spa`), `vite build` (`2.64s`), `wrangler deploy --dry-run` (`1108.96 KiB / 277.98 KiB` gzip), ratchet `<= 320` líneas en los `36` `.ts`/`.tsx` de la rama (máx. `317`), `0` rutas absolutas de OS y `4/4` flujos E2E en Chrome CDP (`0` errores API/JS, `0px` desbordamiento horizontal).

## ADR-109 (2026-12-04): Consola WMS FEFO, Topología Code128 y Despacho Flota e-POD (`Pantalla #5`)

- **Contexto:** Consolidar el módulo logístico (`WMS & Fleet Console`: Vistas Stitch `5A`, `5B` y `5C`) sobre `BranchInventoryDO`, Cloudflare D1 y `@shac/web-spa` con **0 migraciones SQL** (`0001..0008` congeladas), operación bilingüe adaptable (`ES | EN`), lectura HID GS1-128 en navegador, control de cadena de frío por ubicación y cumplimiento estricto de capacidad/refrigeración `422` en entregas e-POD móviles (`360px`) y escritorio (`1280×800`).
- **Decisión:**
  1. **Cuarentena y Transferencia Atómica por Bin en `BranchInventoryDO` (`@shac/actor-branch` & `@shac/node-worker`):** Implementado `packages/actor-branch/src/wms-lot-ops.ts` (`quarantineLotInTx` con transición bidireccional `RELEASED <-> QUARANTINE`, motivo auditado `>= 3` caracteres y bloqueo `409 EXPIRED_LOT_CANNOT_RELEASE`; `transferLotInTx` con conservación de `lot_id` y `unit_cost_minor`, `400 SAME_BIN_TRANSFER` y `409 INSUFFICIENT_BIN_STOCK`) dentro de `storage.transactionSync`, registro en `hot_idempotency_log`, `hot_outbox` y difusión WebSocket `wms.inventory_changed`, expuesto en `/api/branch/inventory/quarantine-lot` y `/transfer-lot` (`branch-routes.ts`, RBAC `branch.inventory.write`).
  2. **Cadena de Frío en `wms_locations` y Límites Reales de Flota en D1 (`@shac/node-worker`):** Ampliado `wms-vehicles-locations-routes.ts` para persistir `{ isColdChain, targetTempC }` en `wms_locations.custom_fields`, exponer `PATCH /api/wms/locations/:id` (alternar estado operativo/bloqueado y temperatura) y grabar `maxWeightGrams`, `maxPallets` e `isColdChain` reales en `wms_fleet_and_deliveries`, validados con `422 COLD_CHAIN_REQUIRED` y `422 VEHICLE_CAPACITY_EXCEEDED` por `wmsFleetCompleteEpodCommand`.
  3. **Parser GS1-128 Modulo-10, Matemática Entera e Interfaz Stitch `5A/5B/5C` (`@shac/web-spa`):** Creados `wmsHelpers.ts` (GS1-128 `(01)(10)(17)(21)` + `rankFefoLots` + `computeFleetCapacityMetrics` + `buildMultiLinePickingSummary`) y `wmsLocale.ts` (`ES | EN`); construidos `WmsFefoInspectorCard.tsx`, `WmsPickingWorkbench.tsx`, `WmsView.tsx` (preservando `export { classifyFefoLotStatus }`), `WmsLocationsView.tsx` (Code128 `<svg>` y filtro frío), `FleetDispatchPanel.tsx` (canvas `#2563eb`, GPS, R2 y alertas `422`) y `LabelsAndFleetView.tsx` (mapeo `vehicle_code`/`product_id` y conmutador handheld `360px`), junto con manual `docs/manual/almacen-wms-fefo-y-flota-epod.md` y escenario `/demo-sop` (`sop-wms`).
  4. **Verificación Monorepo, Revisión `pro` y QA E2E (`1280×800` + `360×780`):** Aprobado por `PlanReviewer (pro)` tras verificar `pnpm -r typecheck` (`24/25` proyectos), `pnpm -r test:run` (`89/89` archivos, `344/344` tests pasando), `vite build` (`2.67s`, `2387` módulos), `wrangler deploy --dry-run` (`1117.63 KiB` / `279.62 KiB` gzip), ratchet `<= 320` líneas en los `19` archivos `.ts`/`.tsx` modificados (máx. `317`), `0` rutas absolutas de OS y `4/4` flujos E2E en Chrome CDP (`0` errores API/JS, `0px` desbordamiento horizontal).

## ADR-110 (2026-12-05): Sellado de Inmutabilidad UI/UX (`Screens #1, #3, #4, #5, #6A`) y Guardias de Contrato

- **Contexto:** Tras completar la auditoría integral con `/browser` (`1280×800` y `360×780`) sobre `Auth`, `Dashboard`, `App Store & Región`, `POS` (`2` pasos + `Arqueo Ciego`), `WMS FEFO`, `Bins Code128` y `Flota e-POD`, se detectaron y resolvieron dos lotes consecutivos de pulido visual/responsive (`34d3115787`, `666dbc8175`, `be4125ba49`) dejando los 6 hallazgos verificados en verde con `0` errores de consola y `0px` de desbordamiento. Para avanzar con seguridad hacia las siguientes pantallas (`#2`, `#7–#10`) sin regresiones sobre lo ya validado, el usuario instruyó ir sellando como inmutables las fases aprobadas.
- **Decisión:**
  1. **Correcciones Estructurales de Pulido Verificadas en Navegador Real:** Eliminado el SVG duplicado sobre `<select>` en `globals.css`, centrado vertical en selectores altos (`AuthBranchGate.tsx`, `FleetDispatchPanel.tsx`, `WmsView.tsx`), eliminado el parpadeo inicial `/hq` en `AuthPage.tsx`, cabecera móvil `360px` sin solapamiento (`ShacAppShell.tsx`, `RootShellFrame.tsx`), rejilla GPS `grid-cols-2` y etiqueta compacta `Flota e-POD` / `Fleet e-POD`, columna combinada `Lote / Bin` para encajar las 6 columnas FEFO a `1280×800` (`655px <= 657px`), fila superior de píldoras en línea única sin desborde vertical en tarjetas POS (`PosTipAndHeaderStrip.tsx`: `343 <= 354`, `11px` de holgura inferior), `aria-label` en `UnitStepper` (`WmsPickingWorkbench.tsx`) y traducción completa `ES | EN` en `nav.ts` y `DashboardView.tsx`.
  2. **Candado Automatizado (`apps/web-spa/test/ui-freeze-guard.test.ts`):** Suite de regresión en Vitest que bloquea cualquier cambio que reintroduzca el doble chevron en `<select>`, solape cabeceras/inputs móviles `360px`, rompa las tarjetas POS o tabla FEFO `1280px`, omita `aria-label` en steppers, exponga saldos esperados en `VARIANCE_CONFIRMATION_REQUIRED`, rompa la traducción `EN` del sidebar/dashboard o supere `320` líneas en los archivos sellados.
  3. **Gobierno de Inmutabilidad (`DESIGN.md` §7/§7.1 + `AGENTS.md` §6.5 + Tag `ui-freeze-screens-1-3-4-5-6a`):** Quedan selladas como **`FROZEN (v1)`** las pantallas **#1, #3, #4, #5 y #6A** y establecido el ciclo obligatorio por fase hasta el fin del roadmap (`Stitch → Plan/TDD → /browser QA 1280×800 & 360×780 → Pulido → Freeze Guard + Tag`).

## ADR-111 (2026-12-05): Estudio de Catálogo 5-Capas, Lotes de Etiquetas Dual-Currency y Campos Custom `v_cf_*` (`Pantalla #2`)

- **Contexto:** Implementar **Pantalla `#2` (`Catalog, Labels & Custom Fields Studio`: Vistas Stitch `2A`, `2B` y `2C`)** con **0 migraciones SQL** (`0001..0008` congeladas), corrigiendo el payload `customAttributes -> customFields` en `CatalogView`, integrando la emisión de lotes de etiquetas `Code128` sin modificar `LabelsAndFleetView.tsx` (`#5 FROZEN`) y asegurando `0px` de recorte interno de tablas ni desbordamiento en `<select>` tanto en `1280×800` como en móvil `360×780`.
- **Decisión:**
  1. **Rutas de Lectura Aditivas (`apps/node-worker/src/catalog-ext-routes.ts`):** Expuestas `GET /api/catalog/rates/latest` (tasa vigente por par `from`/`to` aislada por `tenant_id`) y `GET /api/catalog/labels/batches` (lotes recientes y contador `count30d` sobre `cat_label_print_batches`), cubiertas por `apps/node-worker/test/catalog-ext-routes.test.ts` sin cambios de esquema SQL.
  2. **Helpers Enteros `BigInt` + Vocabulario `ES|EN` (`@shac/web-spa`):** Creados `catalogHelpers.ts` (`computeMarginBps`, `classifyMarginTone`, `computeVariantSavingsBps`, `formatRateMicrosDecimal`, `buildCustomFieldDdlPreview`, `computeCatalogKpis`, `parseCatalogCsvText`) y `catalogLocale.ts` bajo TDD (`catalog.studio-helpers.test.ts`).
  3. **Modularización `2A / 2B / 2C` (`<= 300L` por archivo):** `CatalogView.tsx` (5 columnas sin clip + 4 KPIs + tasa BCV inline), `CatalogProductFormPanel.tsx` (creación/edición completa con `taxClass`, `trackingMode` FEFO y `customFields`), `CatalogSkuInspectorCard.tsx` (`320px`, cotización Motor 5-Capas + Omnibus 30d + preview térmico `Code128` conectado a `POST /api/catalog/labels/batches`), `CatalogStructureView.tsx` + `CatalogPromotionsPanel.tsx` (variantes multi-empaque con ahorro porcentual y cupones), y `CustomFieldsView.tsx` (tabla 4 columnas, preview vivo `CustomFieldsSection` y DDL `ALTER TABLE ... VIRTUAL` + `CREATE INDEX` en tiempo real), más manual `docs/manual/catalogo-etiquetas-y-campos-custom.md`.
  4. **Verificación `/browser` Dual (`1280×800` + `360×780`) y Sellado `FROZEN (v1)`:** Tras 4 pasadas de QA E2E (`SKU-QA-2A`, lote `4e0026b8`, variante `SKU-QA-CAJA12 -6.7%`, cupón `QA15` y columna virtual real `v_cf_lote_sanitario_qa` en D1) y pulido visual (`SELECT_CLS` en `h-9` truncado, `320px` inspector sin clip, tabs responsivos móviles a `360px`, `0` errores JS/HTTP), **Pantalla `#2`** queda protegida por `ui-freeze-guard.test.ts`, documentada en `DESIGN.md` §7/§7.1/§8 y sellada con tag **`ui-freeze-screen-2-catalog-studio`**.

## ADR-112 (2026-12-05): Malla B2B Federada, Buffer 24h, Cotizaciones PDF y Órdenes Multicanal (`Pantalla #7`)

- **Contexto:** Implementar **Pantalla `#7` (`B2B Mesh & Buffer 24h`: Vistas Stitch `7A`, `7B` y `7C`)** con **0 migraciones SQL** (`0001..0008` congeladas), conectando el evaluador de reabastecimiento y consolidación Buffer 24h del `@shac/federation-sdk` con D1, habilitando cotizaciones B2B con enlace público y conversión 1-clic, e integrando las órdenes multicanal (`Wholesale B2B`, `POS Sucursal`, `B2B Mesh`) con transición directa a `fulfilled` y enlace a picking WMS sin regresionar las pantallas `#1–#6A` selladas.
- **Decisión:**
  1. **Rutas Backend Aditivas (`@shac/node-worker`):** Creado `b2b-mesh-routes.ts` (`GET /api/federation/b2b/state`, `POST /api/federation/b2b/buffer-enqueue`, `POST /api/federation/b2b/buffer-dispatch` con despacho urgente / consolidación 24h sobre `int_webhooks_and_sync_jobs`), montado en `federation-routes.ts`; filtrado `record_kind != 'b2b_buffer_item'` en `connectors-routes.ts`; extendido `catalog-ext-routes.ts` con `orderKind`/`channelId` + `subtotal_exempt_minor` en `POST /api/pos/quotes` y `POST /api/pos/orders/:id/transition` (`b2b-mesh-orders.test.ts`).
  2. **Helpers Puros `BigInt` + Vocabulario `ES|EN` (`@shac/web-spa`):** Creados `b2bMeshHelpers.ts` (`classifyOrderChannel`, `computeQuotesKpis`, `computeOrdersKpis`, `computeMeshKpis`, `formatWindowRemaining`, `isBufferUrgent`) y `b2bMeshLocale.ts` bajo TDD (`b2b-mesh.helpers.test.ts` + `b2b-mesh.ui.test.ts`).
  3. **Modularización Stitch `7A / 7B / 7C` (`<= 300L` por archivo):** `IntegrationsHubView.tsx` + `B2bReorderEvaluatorCard.tsx` (`7A`: KPIs de malla, cola agrupada Buffer 24h, evaluación/despacho en vivo y pestaña de conectores con `<select>` `SELECT_CLS`), `QuotesView.tsx` + `QuoteInspectorCard.tsx` (`7B`: emisión de cotizaciones B2B, copia de enlace público `/quote/[no]`, conversión 1-clic a `ORD-B2B-*` e impresión PDF), y `SalesOrdersView.tsx` + `OrderInspectorCard.tsx` (`7C`: chips multicanal, KPIs entero/bruto, inspector de 3 pasos `1. Creada → 2. Lista → 3. En WMS`, despacho directo y salto a WMS/POS), más manual `docs/manual/b2b-mesh-cotizaciones-y-ordenes.md`.
  4. **Verificación `/browser` Dual (`1280×800` + `360×780`) y Sellado `FROZEN (v1)`:** Tras 5 pasadas de QA E2E (`enqueue` BUFFERED/URGENT, `dispatch` -> `ORD-MESH-9529388`, emisión `QT-959106` / `QT-96095D`, conversión `ORD-B2B-06FB75`, despacho `fulfilled`, vista móvil `360px` sin desbordes y pulido final de botones `Despachar` / `Venta POS` en `OrderInspectorCard`, `0` errores JS/HTTP), **Pantalla `#7`** queda protegida por `ui-freeze-guard.test.ts`, documentada en `DESIGN.md` §7/§7.1/§8 y sellada con tag **`ui-freeze-screen-7-b2b-mesh`**.
