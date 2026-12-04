# SPEC.md — Arquitectura Maestra de SuperHyperArchiCRM

**Versión:** 2.3.0 (True All-in-One — Motor Único Unificado + Almacenamiento en 5 Capas + App Store en KV + Endurecimiento Producción)
**Documentos Compañeros Obligatorios:**
- `DATA_MODEL.md` (v2.3.0) — Diccionario canónico de **120 tablas de nodo** (`112` D1 = `108` de dominio + `4` ortogonales de endurecimiento/escala en migraciones `0007`–`0008`, más `8` `BranchInventoryDO`), además de `5` tablas en `control-plane` y `6` tablas en `federation-hub`, destilado columna por columna desde **711 tablas/modelos reales**.
- `DESIGN.md` (v2.3.0) — Sistema de diseño *Industrial Tactile Precision* en **React 19 + Vite + TanStack Router/Query (`offlineFirst`) + Tailwind CSS v4 + `shadcn/ui`**.
- `AGENTS.md` (v2.3.0) — Manual operativo SDD + ODD/RDD para agentes de código y ratchets en `.agents/rules/ts-architecture-ratchets.md`.
- `docs/superpowers/specs/2026-11-16-multi-market-storage-architecture.md` (`STORAGE_ARCHITECTURE_PLAN.md` en Drive) — Arquitectura física y lógica de almacenamiento multi-mercado.

**Repositorio Oficial:** `https://github.com/davidcastilloc/SuperHyperArchiCRM.git` (scope `@shac/*`)  
**Stack Objetivo:** 100% Cloudflare Developer Platform (Workers, Static Assets, D1, Durable Objects SQLite, KV, Queues, R2, Vectorize, Workers AI) + SPA React 19 / Vite (`@cloudflare/vite-plugin`).

---

## 1. Propósito y Principios Invariantes de Ingeniería

**SuperHyperArchiCRM** es una plataforma empresarial **All-in-One** multi-mercado y multi-situación capaz de operar **Punto de Venta (POS)**, **Gestión de Almacenes (WMS)**, **CRM Comercial**, **Servicio Técnico / RMA**, **Hotelería (PMS)**, **Administración Inmobiliaria / Condominios**, **Clínicas Médicas y Terapias Conductuales**, **Despachos Legales / Consultoría PSA** y **Control Físico / Garitas IoT** desde **una única base de código en TypeScript**, desplegable en miles de instancias físicamente aisladas a costo marginal cercano a cero y conectable nativamente en una **Red Comercial Federada B2B/B2C**.

Todo ingeniero o agente de código que contribuya al repositorio debe respetar siete invariantes estrictas:

1. **Motor Único All-in-One con App Store Instantáneo en KV (*True All-in-One, Zero-Fork*):** Queda prohibido crear ramas Git por cliente o escribir condicionales `if (tenant === 'cliente_x')` en código fuente. El Worker incorpora los **12 Dominios Canónicos (`DATA_MODEL.md`)** dentro de un único binario modular bajo `< 1024 KiB gzip` (permitiendo además builds recortados `< 500 KiB gzip` cuando un entorno embebido lo requiera). `CONFIG_KV` opera como un **App Store interno de 1 clic** que activa u oculta módulos, menús y vocabulario en `0 ms` sin migraciones bloqueantes ni redespliegues.
2. **Aislamiento Físico por Cliente + Modelo Tronco y Satélites en D1:** Cada empresa cliente (`tenant`) posee **su propia base SQLite física aislada en Cloudflare D1**. Dentro de esa base conviven `~35` tablas de **Tronco Universal** (terceros `crm_parties`, productos/servicios `cat_products`, espacios `spc_units`, órdenes/facturas/pagos `com_*`, cuentas `fin_accounts`), `~73` **Tablas Satélite Tipadas** por industria, **4 tablas ortogonales de endurecimiento y escala** (`kernel_idempotency_locks`, `branch_outbox_dlq_audit`, `immutable_audit_chain_ledger`, `custom_field_search_projections`), columnas virtuales `v_cf_*` + `FTS5` e índices en `custom_field_search_projections` (`cfFilter`), logrando cero duplicación de entidades, cero pérdida de integridad relacional y aislamiento multi-tenant centralizado en `packages/db-d1/src/scope.ts`.
3. **Cumplimiento Estricto de Presupuestos del Borde (*Edge Budgets*):** Ningún endpoint HTTP puede superar **5 ms de CPU** en el percentil 99 ni generar un artefacto Worker mayor a **1 MiB gzip** (dentro de los topes reales de `10 ms CPU / 3 MiB gzip` en Free y `30 s CPU / 10 MiB gzip` en Paid). Quedan prohibidos contenedores DI dinámicos (`awilix`, `tsyringe`) y funciones criptográficas bloqueantes (`pbkdf2Sync`). Toda sentencia D1 respeta el techo de **90 parámetros ligados** (`SAFE_D1_PARAMETER_CEILING = 90`) y los listados de alto volumen usan paginación keyset $O(1)$ sin `OFFSET`.
4. **Separación en 5 Capas Físicas según Temperatura y Peso del Dato:**
   - **Capa 1 (`CONFIG_KV` + `SESSION_KV`):** Perfil de mercado activo (`< 0.5 ms`) y sesiones/PINs temporales.
   - **Capa 2 (`BranchInventoryDO` SQLite por Sede):** Las **8 tablas calientes** serializadas en `< 1 ms` sin `SELECT ... FOR UPDATE` (stock por lote **FEFO**, turnos POS abiertos, bloqueo de habitaciones/unidades/consultorios con fencing tokens `validateFencingToken`, cola TV `/lobby`, pases QR/PIN/LPR, idempotencia y `hot_outbox` con backoff exponencial + `alarm()` + DLQ tras `OUTBOX_MAX_ATTEMPTS = 8`), además de Hibernatable WebSockets (`/api/branch/:branchId/realtime/ws`) con tags por tópico y replay `sinceSeq`.
   - **Capa 3 (`Cloudflare D1` por Empresa):** Las **112 tablas canónicas de nodo** (`108` de dominio + `4` de endurecimiento/escala en migraciones `0001`–`0008`), consultadas por lotes `db.batch()` respetando `SAFE_D1_PARAMETER_CEILING = 90` (`chunkRowsForD1Insert` / `chunkIdsForD1InClause`), paginación keyset $O(1)$ (`encodeKeysetCursor` / `buildCursorPage`), auditoría SHA-256 encadenada (`immutable_audit_chain_ledger`) y proyecciones indexadas `custom_field_search_projections`.
   - **Capa 4 (`Cloudflare R2` Zero-Egress):** Archivos binarios pesados (PDFs fiscales, fotos/firmas `e-POD`, estudios DICOM, audios del Escriba IA, contratos y clips de video con hash `SHA-256`).
   - **Capa 5 (`TanStack Query offlineFirst + IndexedDB / Tauri SQLite`):** Espejo local de catálogo/tasas cambiarias y cola de mutaciones desconectadas (`offlineQueue.ts`) con encabezado automático `Idempotency-Key` (`rpc.ts`), reconciliada contra `hot_idempotency_log` / `kernel_idempotency_locks` y cuarentena de rechazos permanentes `400/409/422` sin bloquear la cola válida.
5. **Simetría Humana y Agéntica (`1 Comando = Hono RPC + MCP Tool`):** Cada caso de uso se declara una sola vez con Zod y se expone simultáneamente en Hono RPC (`/api/*`) y en `/mcp` mediante `createMcpHandler` stateless (incluyendo verificación criptográfica de auditoría en `POST /api/audit-chain/verify` y la herramienta MCP `audit_verify_hash_chain`), exigiendo *Proposal Cards* con `diff` para mutaciones iniciadas por IA cuando el perfil lo indique.
6. **Interfaz React 19 Offline-First a Costo Cero de Worker:** La aplicación `apps/web-spa` (**React 19 + Vite + TanStack Router + TanStack Query + Tailwind v4 + `shadcn/ui`** en `packages/ui`) se sirve desde **Workers Static Assets** con *code-splitting* automático por pantalla, aislamiento de fallos con `ViewErrorBoundary`, virtualización automática de `DataTable` (`> 80` filas vía `computeVirtualWindowSlice`), sincronización en tiempo real `useBranchRealtimeSync` (WebSocket + fallback polling cada `30s`) y UX táctil `GeorginaPOS` en 2 pasos multimoneda SENIAT (`16% / 8% / 0%`).
7. **Regla Monetaria Entera (`BigInt`), Conciliación Cuenta=Moneda y Ratchets:** Todos los montos y repartos se calculan en unidades menores enteras / `bigint` Half-Even (`roundHalfEvenBigInt`, `allocateByRatios`, `assertZeroSumBalanced`, `MoneySnapshot` / `Money` en `@shac/kernel`, prohibido IEEE-754), puntos básicos (`taxRateBps`) y micro-tasas (`exchangeRateMicros`), exigiendo `financial_account.currency === payment.currency` en cada asiento y cumpliendo `.agents/rules/ts-architecture-ratchets.md`: máximo **`<= 320` líneas** por archivo `.ts`/`.tsx` post-format (disparador suave *Tidy-First* en **`260` líneas**) con `"sideEffects": false`.

---

## 2. Presupuestos Operativos en Cloudflare (Free vs. SaaS Paid vs. Híbrido Local)

| Recurso Cloudflare | Cuenta Workers Free (Modo 1-Clic BYOC) | Cuenta Workers Paid (USD 5/mes Modo SaaS Flota) | Regla de Arquitectura en SuperHyperArchiCRM |
| :--- | :--- | :--- | :--- |
| **Cómputo Worker** | 100,000 req/día, 10 ms CPU/invocación, bundle máx. 3 MiB gzip | 10 millones req/mes incluidos, 30 s CPU máx., bundle máx. 10 MiB gzip | Activar Worker solo en `/api/*`, `/mcp` y `/ws/*`; UI React 19 + Vite servida gratis por CDN con *code-splitting* (`0 KiB` en Worker; Worker All-in-One `< 1024 KiB gzip`) |
| **Bases de Datos D1** | 10 bases/cuenta (500 MB c/u), 5M lecturas/día, 100k escrituras/día | **100,000 bases D1 aisladas incluidas**, 10 GB c/u, 25B lecturas/mes y 50M escrituras/mes | **1 base D1 física por cliente (`tenant`)**; las 112 tablas canónicas de nodo (`0001`–`0008`) vacías ocupan solo `~640 KB` (`< 0.15%` en Free) con D1 Time Travel independiente |
| **Durable Objects SQLite** | Disponible en plan Free con cuotas equivalentes a D1 | Escalado elástico por sucursal/edificio con hibernación WebSocket | 1 instancia `BranchInventoryDO` por sede activa (`${tenantId}:${branchOrgId}`) |
| **Almacenamiento R2 y PDF** | Cuota gratuita inicial con *zero egress* + 10 min/día Browser Rendering | 10 horas/mes Browser Rendering incluidas; cero cargo de salida en R2 | Tickets térmicos y habladores renderizados en cliente; Browser Rendering y R2 reservados para PDFs legales, DICOM, audios y clips forenses |
| **Modo Local / Appliance** | Nodos Tauri SQLite o puente LAN sincronizados contra el borde | Licencia perpetua opcional firmada con `HMAC-SHA256` verificable offline | Permite compra única (*Appliance Buyout*) u operación indefinida sin internet |

---

## 3. Topología del Monorepo Único (`pnpm` Workspaces)

| Ruta en el Monorepo | Nombre del Paquete | Responsabilidad Única (Mapeada a `DATA_MODEL.md`) |
| :--- | :--- | :--- |
| `packages/kernel` | `@shac/kernel` | `defineCommand`, `defineModule`, Auth WebCrypto + KV, PINs de piso (4 dígitos) y delegación (6 dígitos), `moduleGate`, aritmética monetaria `bigint` Half-Even (`roundHalfEvenBigInt`, `allocateByRatios`, `assertZeroSumBalanced`, `Money`), `audit-chain.ts`, `cursor-pagination.ts` (`encodeKeysetCursor` / `buildCursorPage`), `verifyHmacSha256ConstantTime`, `verifyTimestampWindow`, Hono RPC y `createMcpHandler` |
| `packages/db-d1` | `@shac/db-d1` | Las **112 tablas canónicas D1 de nodo** (`108` dominio + `4` endurecimiento/escala en `0001`–`0008`), aislamiento centralizado en `scope.ts` (`assertOrgScope`, `assertTenantScope`, `assertBranchScope`, `createD1Client` / `ScopedD1Database`), `d1-batch-chunker.ts` (`SAFE_D1_PARAMETER_CEILING = 90`, `chunkRowsForD1Insert`, `chunkIdsForD1InClause`), `audit-chain-writer.ts`, columnas virtuales `v_cf_*`, `custom_field_search_projections` y `FTS5` |
| `packages/actor-branch` | `@shac/actor-branch` | Clase `BranchInventoryDO` con las **8 tablas calientes SQLite** (stock FEFO, turnos POS, bloqueo de espacios con `validateFencingToken`, cola `/lobby`, pases QR/LPR, idempotencia, `hot_outbox` con backoff exponencial + `OUTBOX_MAX_ATTEMPTS = 8` + `alarm()`, y Hibernatable WebSockets `realtime-hub.ts` con replay `sinceSeq`) |
| `packages/ui` | `@shac/ui` | Sistema de diseño `DESIGN.md` en React 19 + Tailwind v4 + `shadcn/ui` (`ShacAppShell`, `DataTable` virtualizado `> 80` filas vía `computeVirtualWindowSlice`, `ViewErrorBoundary`, `ThermalReceiptModal`, `TimeSeriesChart`) |
| `packages/modules/iam` | `@shac/mod-iam` | Dominio 1: Tenants, árbol `iam_organizations`, staff vs. portal externo, RBAC/ACLs, MFA/SSO, llaves API, perspectivas UI y turnos/reloj checador |
| `packages/modules/customers` | `@shac/mod-customers` | Dominio 2: Terceros unificados `crm_parties`, vínculos (empresas, tutores, *roommates*), grupos B2B, pipelines Kanban, admisión OCR/KYC, conflictos de interés, padrón Cédula/RIF/NIT/RFC y nómina |
| `packages/modules/catalog` | `@shac/mod-catalog` | Dominio 3: Productos/servicios/tarifas CPT, variantes/presentaciones UOM, cascada de precios 5 capas + guardarraíl de margen, promociones, Omnibus, tasas BCV y carrito de habladores |
| `packages/modules/pos` | `@shac/mod-pos` | Dominio 5: Candado de sesión de caja, conciliación Cuenta=Moneda, cobro mixto con botón `"Restante"`, arqueo ciego, devoluciones en 2 fases, Kiosco `SmartCheck` (10s) y links de cobro |
| `packages/modules/regional` | `@shac/mod-regional` | Dominio 5: Reglas fiscales y conectores de pago para Venezuela (`ve`), Colombia (`co`), México (`mx`), EE. UU. (`us`) e Internacional (`global`) |
| `packages/modules/wms` | `@shac/mod-wms` | Dominio 6: Almacenes/zonas térmicas, doble partida, parser **GS1-128** FEFO, AVCO/FIFO, *landed costs*, *wave picking*, `-BACKORDER`, buffer B2B 24h y flota GPS con `e-POD` |
| `packages/modules/spaces` | `@shac/mod-spaces` | Dominio 7: *Live Space Rack*, reservas multi-canal OTA, *Quick Check-In*, Folios abiertos, *Housekeeping*, ADR/RevPAR, agenda multi-especialista y `WaitlistManager` |
| `packages/modules/leases` | `@shac/mod-leases` | Dominio 7: Solicitudes de renta con *screening*, contratos `Lease` + depósito *escrow*, *Autopay*, **Split Rent**, renovaciones con incentivos, `VacateNotice` y hub comunitario |
| `packages/modules/services` | `@shac/mod-services` | Dominio 8: Órdenes de taller por serial, tickets correctivos de edificio/hotel, mantenimiento preventivo, garantías RMA con recobro a proveedor y verificación GPS en campo (**EVV**) |
| `packages/modules/cases` | `@shac/mod-cases` | Dominios 8 y 9: Expedientes legales (`matters` + `dockets` + plazos fatales), proyectos PSA, historia clínica completa (`SOAP`, co-firma, `eRx`/`EPCS`, Labs/DICOM, terapias ABA/grupales y RCM EDI 837/835) |
| `packages/modules/finance` | `@shac/mod-finance` | Dominio 10: Cuentas por moneda, cuentas fiduciarias aisladas **Trust/IOLTA**, plan de cuentas GAAP, libro diario, CxP/gastos/`1099`, conciliación bancaria, activos fijos y presupuestos |
| `packages/modules/portal` | `@shac/mod-portal` | Dominios 10 y 11: Portal camaleónico `/[orgSlug]/portal` (Mayorista B2B, Huésped/Inquilino, Paciente/Tutor con filtro `is_confidential = 0` y Cliente Legal) |
| `packages/modules/automation` | `@shac/mod-automation` | Dominio 11: Documentos colaborativos Yjs, formularios GDPR, canales omnicanal, agentes de voz IA, `business_rules`, `workflows` BPM e `InboxOps` (*Proposal Cards*) |
| `packages/modules/physical` | `@shac/mod-physical` | Dominio 12: Cerraduras inteligentes con PIN temporal, casilleros QR de paquetes, portones/barreras LPR offline `< 15 ms`, aprobación por WhatsApp/Telegram y clips `SHA-256` en R2 |
| `packages/federation-sdk` | `@shac/federation-sdk` | Identidad `did:shac:*`, firmas Ed25519/HMAC y `FederationEnvelope` |
| `editions/*` | `@shac/editions` | Configuración All-in-One predeterminada y los 9 presets iniciales de arranque rápido |
| `apps/node-worker` | `@shac/node-worker` | Worker de cada cliente (`shac-node-worker`: Hono RPC + MCP stateless + `audit_verify_hash_chain` + `/api/audit-chain/verify` + `/api/branch/:branchId/realtime/ws` + `wrangler.jsonc`) |
| `apps/web-spa` | `@shac/web-spa` | SPA React 19 + Vite + TanStack Router/Query (`offlineFirst`) + `offlineQueue.ts` (cuarentena `400/409/422`) + `rpc.ts` (`Idempotency-Key`) + `useBranchRealtimeSync` (`30s` fallback) + UX `GeorginaPOS` en 2 pasos |
| `apps/control-plane` | `@shac/control-plane` | Torre maestra (`shac-control-plane`, 5 tablas D1): aprovisionamiento 1-clic, App Store de perfiles KV, licencias `HMAC-SHA256` en tiempo constante, telemetría de cuotas y anillos `canary` -> `stable` |
| `apps/federation-hub` | `@shac/federation-hub` | Enrutador B2B inter-empresa (`shac-federation-hub`, 6 tablas D1): malla MCP, validación Ed25519 + ventana `300s` + nonces anti-replay `federation_envelope_nonces` e índice B2C |

---

## 4. Contrato Nuclear de Ejecución y Perfil Camaleón (`@shac/kernel`)

```ts
// packages/kernel/src/contracts.ts
import type { z } from 'zod';
import type { DrizzleD1Database } from 'drizzle-orm/d1';

export type EditionPresetId =
  | 'retail-pos'
  | 'distro-wms'
  | 'tech-service'
  | 'hospitality-pms'
  | 'property-condo'
  | 'clinic-practice'
  | 'legal-psa'
  | 'industrial-gate'
  | 'omni-enterprise';

export type RegionPackId = 've' | 'co' | 'mx' | 'us' | 'global';

export interface MarketVocabulary {
  partySingular: string;
  partyPlural: string;
  orderSingular: string;
  branchSingular: string;
  spaceSingular: string;
  caseSingular: string;
}

export interface CurrencyProfile {
  baseCurrency: string; // e.g. 'USD'
  operatingCurrencies: string[]; // e.g. ['USD', 'VES', 'EUR']
  rateSource: 'bcv' | 'central_bank' | 'manual';
  enforceAccountCurrencyMatch: boolean;
}

export interface TenantMarketProfile {
  deploymentId: string;
  tenantId: string;
  editionPreset: EditionPresetId;
  regionPack: RegionPackId;
  activeModules: string[]; // Encendidos/apagados en 0 ms como App Store en CONFIG_KV
  vocabulary: MarketVocabulary;
  currency: CurrencyProfile;
  entitlements: {
    maxBranches: number;
    maxPosRegisters: number;
    maxSpacesOrUnits: number;
    aiCopilotEnabled: boolean;
    customEntitiesLimit: number;
  };
  federation: {
    enabled: boolean;
    nodeDid: string;
    publishPublicCatalog: boolean;
    acceptPeerB2BOrders: boolean;
    consolidateLowStockHours: number; // 24 para consolidación diaria, 0 para inmediato
    allowedSupplierDids: string[];
  };
  updatedAt: string;
}
```

---

## 5. Los 9 Presets Iniciales del App Store en `CONFIG_KV`

Cualquier cliente arranca con el preset de su industria principal y puede encender módulos adicionales de cualquier otro preset en cualquier momento sin migrar de servidor ni duplicar registros:

| Preset ID | Mercado Objetivo | Módulos Iniciales Encendidos | Vocabulario (`Party` / `Order` / `Space` / `Case`) |
| :--- | :--- | :--- | :--- |
| `retail-pos` | Minimarkets, farmacias, ferreterías, tiendas | `iam, customers, catalog, pos, regional, wms(lite)` | Cliente / Ticket de Venta / Tienda / Reclamo |
| `distro-wms` | Mayoristas, importadoras, distribuidoras, 3PL | `iam, customers, catalog, wms, regional, finance, portal` | Cuenta Mayorista / Orden de Despacho / CEDI / RMA |
| `tech-service` | Talleres técnicos, integradores IT, soporte | `iam, customers, catalog, pos, wms, services, portal` | Cliente / Orden de Servicio / Sede Técnica / Garantía RMA |
| `hospitality-pms` | Hoteles, posadas, resorts, apart-hoteles | `iam, customers, catalog, spaces, pos, services, portal, physical` | Huésped / Reserva & Folio / Habitación / Housekeeping |
| `property-condo` | Condominios, edificios en renta, centros comerciales | `iam, customers, spaces, leases, services, finance, portal, physical` | Residente-Inquilino / Estado de Cuenta / Unidad / Ticket Mant. |
| `clinic-practice` | Clínicas, consultorios, odontología, salud mental/ABA | `iam, customers, catalog, spaces, cases, services(evv), finance, portal, automation` | Paciente / Superbill-Consulta / Consultorio / Historia Clínica |
| `legal-psa` | Bufetes de abogados, contadores, agencias, consultoras | `iam, customers, spaces(agenda), cases, finance(iolta), portal, automation` | Representado / Minuta Honorarios / Despacho / Expediente |
| `industrial-gate` | Parques industriales, estacionamientos, clubes, flotas | `iam, customers, spaces(pases), services(evv), physical, automation` | Residente-Chofer / Pase de Acceso / Garita-Muelle / Incidente |
| `omni-enterprise` | Grupos empresariales híbridos multi-unidad | Todos los módulos habilitados o segmentados por `orgId` | Adaptativo según el `orgId` activo |

---

## 6. Plan Maestro de Construcción Incremental (8 Fases ODD / RDD)

| Fase | Alcance de Construcción (Iteraciones de 50–200 LOC) | Recibo Obligatorio de Verificación (RDD) |
| :--- | :--- | :--- |
| **Fase 1: Cimientos del Micro-Core y Shell `@shac/ui`** | Monorepo `pnpm`, `@shac/kernel` (`defineCommand`, WebCrypto + KV, PINs 4/6 dígitos, `moduleGate`, Hono RPC + `createMcpHandler`), `@shac/db-d1` (Dominio 1), `@shac/mod-iam` y base `@shac/ui` / `@shac/web-spa` (React 19 + Vite + TanStack) | Suite `@cloudflare/vitest-plugin` 100% verde; Worker `< 200 KiB gzip`; auth `< 1.5 ms` CPU; build estático Vite limpio |
| **Fase 2: Tronco Universal (`Parties`, Catálogo, `v_cf_*`) y `BranchInventoryDO`** | `@shac/mod-customers` (Dominio 2: `crm_parties`, Cédula/RIF, vínculos, pipelines), `@shac/mod-catalog` (Dominio 3: precios 5 capas, UOM, tasas BCV, habladores), `v_cf_*` + `FTS5` y las 8 tablas calientes de `BranchInventoryDO` (Dominio 4) | Ráfaga de 50 descuentos concurrentes sobre último lote en `BranchInventoryDO` con 0 sobregiros, orden **FEFO** exacto y `<= 2` queries D1 por listado |
| **Fase 3: POS Todo-Terreno, WMS Industrial y Packs Regionales** | `@shac/mod-pos`, `@shac/mod-regional` (`ve`/`co`/`mx`/`us`) y `@shac/mod-wms` (Dominios 5 y 6: sesión de caja, Cuenta=Moneda, botón `"Restante"`, Kiosco `SmartCheck`, GS1-128, AVCO/FIFO, *landed costs*, `-BACKORDER`, flota `e-POD`) + cola offline TanStack Query/IndexedDB | 20 ventas multimoneda desconectadas + 3 reintentos de reconexión con 0 duplicados en `hot_idempotency_log` |
| **Fase 4: Control Plane, App Store KV y Licencias Híbridas** | `editions/*`, `apps/control-plane`, aprovisionamiento 1 base D1 por cliente, telemetría de cuotas, licencias `HMAC` y encendido en `0 ms` de módulos desde `CONFIG_KV` | Encendido en vivo de nuevos mercados sobre un nodo `retail-pos` activo sin pérdida de datos ni reinicio |
| **Fase 5: Hub Federado B2B, Buffer 24h y Marketplace B2C** | `@shac/federation-sdk` (Ed25519), `apps/federation-hub`, buffer de consolidación de 24h, flujo `B2B_PO_SUBMITTED -> e-POD -> ASN` e índice global D1 Read Replicas + Vectorize | Integración extremo a extremo entre Nodo Tienda (D1 A) y Nodo Distribuidora (D1 B) generando ASN automático |
| **Fase 6: Espacios, Hotelería (PMS), Condominios y Agenda** | `@shac/mod-spaces` y `@shac/mod-leases` (Dominio 7: *Live Rack*, reservas OTA, Folio, *Housekeeping*, contratos `Lease` + *escrow*, *Autopay*, **Split Rent**, renovaciones y `Waitlist`) | Ráfaga de 30 reservas simultáneas contra la misma habitación/unidad en `hot_space_locks` con 0 dobles reservas |
| **Fase 7: Taller/RMA, Salud/EHR/ABA, Legal/IOLTA, Finanzas y Portal** | `@shac/mod-services` (**EVV**, RMA), `@shac/mod-cases` (`SOAP`, co-firma, terapias ABA, `matters`/`dockets`), `@shac/mod-finance` (**Trust/IOLTA**, GAAP), `@shac/mod-portal` y `@shac/mod-automation` (`InboxOps` + BPM) | Bloqueo de sobregiro en `Trust/IOLTA`, filtro SQL estricto `is_confidential = 0` en portal y aprobación humana de *Proposal Cards* |
| **Fase 8: Control Físico IoT, Cerraduras, Casilleros y Garitas LPR** | `@shac/mod-physical` (Dominio 12: PINs temporales al Check-In, casilleros QR, LPR `< 15 ms`, portero WhatsApp/Telegram y clips `SHA-256` en R2) + cierre de presupuesto global | Validación de pase en tiempo constante, alerta anti-sabotaje y binario completo All-in-One `< 1024 KiB gzip` |

---

## 7. Arquitectura de Endurecimiento, Escala D1, Tiempo Real y Seguridad en Producción

Tras el cierre de las 8 fases base, los ciclos de **Hardening**, **Fases 2–3 de escala**, **M4** y **GeorginaPOS UX** consolidaron las siguientes garantías verificadas en producción y pruebas automatizadas:

1. **Precisión Financiera Entera (`BigInt`) y Aislamiento Multi-Tenant Único:**
   - Todo cálculo de prorrateo, impuestos o balance contable prohíbe aritmética IEEE-754 y opera en `packages/kernel/src/money.ts` mediante `bigint` Half-Even (`roundHalfEvenBigInt`, `allocateByRatios` con residuo exacto sin pérdida de centavos, `assertZeroSumBalanced`, `MoneySnapshot` / `Money` en `@shac/kernel`).
   - El aislamiento multi-tenant y jerárquico por árbol de organizaciones vive centralizado exclusivamente en `packages/db-d1/src/scope.ts` (`assertOrgScope`, `assertTenantScope`, `assertBranchScope`, `createD1Client` / `ShacD1Database`, referido en `.agents/rules/ts-architecture-ratchets.md` como `ScopedD1Database`), prohibiendo implementaciones locales en módulos.
2. **Escala D1 (`<= 90` Parámetros), Paginación Keyset $O(1)$ y Proyecciones `cfFilter`:**
   - `packages/db-d1/src/d1-batch-chunker.ts` impone `SAFE_D1_PARAMETER_CEILING = 90`, partiendo lotes masivos con `chunkRowsForD1Insert` y cláusulas `IN (...)` con `chunkIdsForD1InClause` para respetar el límite físico de SQLite/D1.
   - `packages/kernel/src/cursor-pagination.ts` reemplaza `OFFSET` en listados de alto volumen con cursores keyset $O(1)$ (`encodeKeysetCursor`, `decodeKeysetCursor`, `buildCursorPage` con techo `250` filas).
   - La migración `0008_hash_chain_audit_and_cf_indexes.sql` introduce `custom_field_search_projections` (`WITHOUT ROWID`), proyectada al guardar y consultada vía `cfFilter` (`textEquals`, `numMin`, `numMax`) sobre índices compuestos `(org_id, entity_type, field_key, text_val|num_val)`.
3. **Auditoría Criptográfica Inmutable SHA-256 (`immutable_audit_chain_ledger`):**
   - `packages/kernel/src/audit-chain.ts` (`computeAuditEntryHashHex`, `verifyAuditHashChain`, `GENESIS_AUDIT_HASH`) y `packages/db-d1/src/audit-chain-writer.ts` (`buildNextAuditChainInsert`) encadenan cada registro regulado mediante `SHA-256` determinista por `(org_id, stream_key, seq_no)`.
   - `apps/node-worker/src/audit-chain-routes.ts` expone `GET /api/audit-chain/streams` y `POST /api/audit-chain/verify` sobre 5 flujos regulados (`finance:trust`, `finance:journal`, `clinical:soap`, `legal:docket`, `physical:tamper`), reflejados simétricamente en la herramienta MCP `audit_verify_hash_chain` (`apps/node-worker/src/mcp-server.ts`).
4. **Resiliencia `BranchInventoryDO`: Outbox Backoff + DLQ + Fencing + Realtime Hibernatable:**
   - `packages/actor-branch/src/outbox.ts` define `OUTBOX_MAX_ATTEMPTS = 8`, `computeOutboxBackoffMs` (backoff exponencial acotado a `60_000 ms` con jitter) y `classifyOutboxFailure` (`PENDING` vs `DLQ`), respaldado en D1 por `branch_outbox_dlq_audit` (`0007_hardening_outbox_and_audit.sql`) y barrido programado en `BranchInventoryDO.alarm()`.
   - `packages/actor-branch/src/space-lock.ts` añade fencing tokens monotónicos (`validateFencingToken`, `SpaceLockGrant`) contra escrituras tardías.
   - `packages/actor-branch/src/realtime-hub.ts` y `BranchInventoryDO.acceptBranchWebSocket` implementan WebSockets hibernables en `/api/branch/:branchId/realtime/ws` con suscripción por tags (`topic:pos`, `topic:spaces`, `topic:wms`, `topic:helios`, `topic:all`), buffer de replay incremental `sinceSeq` (últimos 100 eventos) y reconexión con backoff + fallback polling cada `30s` en `apps/web-spa/src/lib/useBranchRealtimeSync.ts`.
5. **Seguridad Criptográfica Unificada y Topología Multi-Worker de Producción:**
   - Verificación HMAC-SHA256 en tiempo constante vía WebCrypto (`verifyHmacSha256ConstantTime` en `@shac/kernel`, usada en licencias de `apps/control-plane` y webhooks), validación de ventana temporal de `300s` (`verifyTimestampWindow` / `ANTI_REPLAY_WINDOW_MS = 300_000`), nonces anti-replay en D1 (`federation_envelope_nonces` en `apps/federation-hub/migrations/0002_envelope_nonces.sql`) y CORS adaptativo vía `CORS_ALLOWED_ORIGINS`.
   - Despliegue multi-worker verificado en los manifiestos `wrangler.jsonc` (`account_id: aedd0159259bcb5220041dfe0f088976`, `compatibility_date: 2026-11-01`):
     - `shac-node-worker` (`apps/node-worker/wrangler.jsonc`) -> enlazado con `DB` (`shac-primary`), `BRANCH_DO` (`BranchInventoryDO`), `CONFIG_KV`, `SESSION_KV`, `AI` y Workers Static Assets.
     - `shac-control-plane` (`apps/control-plane/wrangler.jsonc`) -> `https://shac-control-plane.pc911itservices.workers.dev` (configurado en `CONTROL_PLANE_URL`).
     - `shac-federation-hub` (`apps/federation-hub/wrangler.jsonc`) -> `https://shac-federation-hub.pc911itservices.workers.dev` (configurado en `FEDERATION_HUB_URL`).
6. **Resiliencia Frontend & Evolución UX `GeorginaPOS`:**
   - `ViewErrorBoundary` (`packages/ui/src/components/ViewErrorBoundary.tsx`) aísla errores de renderizado por módulo en `apps/web-spa/src/main.tsx` sin derribar la sesión ni el shell.
   - `offlineQueue.ts` envía mutaciones con encabezado automático `Idempotency-Key` (`apps/web-spa/src/lib/rpc.ts`) y mueve rechazos de dominio permanentes (`400`, `409`, `422`) a una lista de cuarentena (`QuarantinedOfflineMutation`) para no bloquear la cola FIFO ante fallos transitorios.
   - `DataTable` (`packages/ui/src/components/DataTable.tsx`) activa virtualización por ventana (`computeVirtualWindowSlice`) automáticamente cuando `data.length > 80`.
   - `GeorginaPOS` (`PosView.tsx`, `posTaxAndTender.ts`, `PosTenderModal.tsx`, `PosConfirmReceiptModal.tsx`) implementa cálculo entero multimoneda USD/VES y desglose fiscal SENIAT (`16%` General, `8%` Reducido, `0%` Exento), flujo de cobro guiado en 2 pasos (`1. Registrar Pago` -> `2. Imprimir Recibo` + `Cobro Express`), guardia anti-subpago al editar carrito y botón `"Restante"` exacto sin deriva de centavos.
7. **Gobernanza de Tamaño de Archivo (`.agents/rules/ts-architecture-ratchets.md`):**
   - Límite estricto **`<= 320` líneas** post-format para todo archivo `.ts` o `.tsx` en `packages/**` y `apps/*/src/**`, con disparador suave *Tidy-First* en **`260` líneas** (`AGENTS.md`) para extraer submódulos cohesivos antes de agregar nueva lógica.
