# **PLAN\_SPEC\_06 — Plan Maestro TDD \+ ODD \+ RDD: Plataforma SHAC AI Agent Provider (100% Cloudflare Native)**

* **Fecha:** 2026-12-10  
* **Ruta destino en Git:** `docs/superpowers/plans/2026-12-10-shac-ai-agent-provider-plan.md`  
* **Spec vinculado:** [SPEC\_06\_SHAC\_AI\_AGENT\_PROVIDER\_Y\_CASOS\_DE\_USO](https://docs.google.com/document/d/1ElmEeelwApkiCM-AhmEkgN_kcNzpM28sWgbRDztTC_I/edit)  
* **Validación comercial vinculada:** [VALIDACION\_NEGOCIO\_SHAC\_AI\_PROVIDER\_2026-12-10](https://docs.google.com/document/d/1w0uVfREim_oMYX9YP4EREOSaE4sS3p1fgv22lfZUpo8/edit)  
* **Manual operativo:** [AGENTS.md](https://docs.google.com/document/d/1XqstpZRXMhwR9PQ0Zy-MgCFTmoS_mNvkCVCKgdOlELw/edit)

# **1\. Asignación Oficial de Modelos en Google Antigravity 2.0 (agy \--model)**

| Nivel en Antigravity 2.0 | Modelo Oficial | Rol Exacto en Este Plan |
| :---- | :---- | :---- |
| Director por Ola | Orchestrator (Gemini 4 Neon High) | Coordina el git worktree, despacha subagentes secuenciales por tarea y exige recibos RDD reales |
| Super Modelo (Arquitectura / Seguridad / Sandbox) | Gemini 4 Carbon | Tareas críticas: T-AI-03 (proposals-decide), T-AI-06 (StaffCopilotAgent \+ Code Mode LOADER), T-AI-09 (CustomerConciergeAgent Hard Firewall), T-AI-13 (Red-Team \+ E2E Dual-Vertical) y Ola 4 (T-AI-18..20 Self-modifying / WFP / Sandbox) |
| Workhorse Agéntico y Contratos | Gemini 4 Neon | T-AI-04 (puertos \+ Semáforo \+ cuotas), T-AI-05 (AI Gateway \+ Guardrails \+ WebCrypto BYOK), T-AI-08 (AI Search multi-tenant), T-AI-10 (Handoff \+ Anillo 1\) y Ola 3 (T-AI-14..16) |
| Ejecutor Rápido (SQL / Drizzle / UI) | Gemini 4 Hydrogen | T-AI-00 (baseline), T-AI-01 (wrangler bindings), T-AI-02 (migración 0009), T-AI-07 (AiAssistantDrawer), T-AI-11 (Widget /chat /quote), T-AI-12 (Consola IA/White-Label) y T-AI-17 |
| Auditor Segunda Opinión (Etapa 2\) | Claude Opus 5.5 o Gemini 4 Carbon | Revisión de seguridad RBAC, aislamiento tenantId y presupuesto gzip al cierre de Ola 1 y Ola 2 |

# **2\. Cinco Correcciones de Auditoría Aplicadas contra AGENTS.md**

* **Cota dura de 300 líneas y máximo 3 archivos por tarea:** Todas las tareas se partieron en cortes verticales de 50–200 LOC y máximo 3 archivos de implementación \+ sus `.test.ts` (con refactor Tidy First obligatorio si se alcanzan las 260 líneas).  
* **Runner oficial Vitest 4.1+ sobre workerd:** Uso exclusivo de `@cloudflare/vitest-plugin` vía `pnpm --filter <pkg> test:run` (queda estrictamente prohibido el uso de `@cloudflare/vitest-pool-workers` y `McpAgent` legado).  
* **Presupuesto D1 (\<= 2 queries) y Web Crypto puro:** Toda lectura o listado D1 afirma `expect(queryCount).toBeLessThanOrEqual(2)` utilizando `db.batch([...])`; el cifrado opera con `crypto.subtle` bajo AES-256-GCM / HMAC-SHA256 sin dependencias de `pbkdf2Sync`.  
* **Rate-limit público nativo:** Binding nativo de Cloudflare Rate Limiting (`PUBLIC_AI_RATE_LIMITER`) en `/api/public/ai/*` en lugar de escrituras en `CONFIG_KV`.  
* **Fase 0 Bloqueante (T-AI-00):** Procedimiento Inspect First, Merge Deltas Only junto a la auditoría de salud local de auth/login, healthz y ui-freeze antes de abrir el worktree de la Ola 1\.

# **3\. Desglose Completo Punto por Punto con Tests TDD (Fase 0 \+ Olas 1 a 4\)**

| Task\_ID | Modelo | Archivos Objetivo (\<= 3 impl) | Tests Obligatorios (RED \-\> GREEN) | Recibo RDD de Cierre |
| :---- | :---- | :---- | :---- | :---- |
| T-AI-00 | Gemini 4 Hydrogen | Solo lectura / baseline | Salud local de auth/login, healthz, ui-freeze y peso base gzip | `pnpm -r typecheck && pnpm dlx knip --strict && wrangler deploy --dry-run` |
| T-AI-01 | Gemini 4 Hydrogen | `package.json`, `wrangler.jsonc`, `env.ts` | `ai-bindings-contract.test.ts`: presencia de AI, LOADER, AI\_SEARCH, PUBLIC\_AI\_RATE\_LIMITER y DOs | `dry-run < 850 KiB gzip (si supera 850 KiB, extraer apps/ai-worker)` |
| T-AI-02 | Gemini 4 Hydrogen | `0009_ai_agent_platform.sql`, `schema/ai-agents.ts`, `profile-schema.ts` | `migration-0009-ai-agents.test.ts` (5 tablas, enteros Minor, queryCount \<= 2\) \+ `ai-provider-profile.test.ts` (retrocompatibilidad KV) | `! rg -i "DROP TABLE|DROP COLUMN" packages/db-d1/migrations/ && test:run` |
| T-AI-03 | Gemini 4 Carbon | `proposal-executor.ts`, `proposals-decide.ts`, `command-registry.ts` | `proposals-decide-execution.test.ts`: ejecución real, idempotencia por proposalId, bloqueo 403 si faltan perms, bloqueo actores system/api\_key y lotes | `pnpm --filter @shac/mod-automation test:run` |
| T-AI-04 | Gemini 4 Neon | `package.json`, `ports.ts`, `risk-and-quota.ts` | `risk-and-quota.test.ts`: Semáforo Verde/Amarillo/Rojo determinista, cuotas 80%/100%, fallback determinista y bypass BYOK en \<= 2 queries | `pnpm --filter @shac/mod-ai-agents test:run` |
| T-AI-05 | Gemini 4 Neon | `ai-gateway-adapter.ts`, `byok-crypto.ts`, `index.ts` | `ai-gateway-adapter.test.ts`: cf-aig-metadata, códigos Guardrails 2016/2017 y rate-limit 2018, AES-256-GCM WebCrypto sin filtrar llaves | `pnpm --filter @shac/mod-ai-agents test:run` |
| T-AI-06 | Gemini 4 Carbon | `staff-toolset-builder.ts`, `staff-copilot-agent.ts`, `ai-staff-routes.ts` | `staff-copilot-codemode.test.ts`: filtro estricto actor.perms, globalOutbound: null bloqueando fetch externo, CSV paste en minor units, interrupt servidor YELLOW/RED y scope tenantId/orgPath | `pnpm --filter @shac/node-worker test:run staff-copilot-codemode` |
| T-AI-07 | Gemini 4 Hydrogen | `ProposalActionCard.tsx`, `BatchImportPreviewTable.tsx`, `AiAssistantDrawer.tsx` | `ai-assistant-drawer.test.tsx`: contexto ruta/sucursal, 1-clic vs diff Rojo, tabla lote y ui.navigate solo rutas internas \+ ui-freeze intacto | `pnpm --filter @shac/web-spa test:run ui-freeze && test:run ai-assistant-drawer` |
| T-AI-08 | Gemini 4 Neon | `ai-search-kb.ts`, `ai-kb-routes.ts`, `index.ts` | `ai-search-kb.test.ts`: aislamiento kb/\${tenantId}/\*\*, búsqueda híbrida RRF \~2000 tokens, PDF OCR \<= 10 MiB y fallback SQL al 100% cuota | `pnpm --filter @shac/mod-ai-agents test:run ai-search-kb` |
| T-AI-09 | Gemini 4 Carbon | `customer-public-tools.ts`, `customer-concierge-agent.ts`, `ai-public-routes.ts` | `customer-concierge-firewall.test.ts`: cero acceso a ALL\_COMMANDS/LOADER, ocultamiento cost\_minor/is\_confidential, stock cualitativo default, verificación 2 factores de orden y rate-limit/CORS | `pnpm --filter @shac/node-worker test:run customer-concierge-firewall` |
| T-AI-10 | Gemini 4 Neon | `handoff-and-learning.ts`, `customer-public-tools.ts`, `ai-staff-routes.ts` | `ai-handoff-learning.test.ts`: transcripción pública \+ resumen 3 puntos en auto\_inbox\_ops \+ sugerencia 1-clic de FAQ al cerrar hilo | `pnpm --filter @shac/node-worker test:run ai-handoff-learning` |
| T-AI-11 | Gemini 4 Hydrogen | `PublicAiChatView.tsx`, `shac-widget.js`, `PublicQuoteView.tsx` | `public-concierge-surfaces.test.tsx`: Pre-Chat Form, ExternalPortalShell, contexto /quote/\$orderNumber y shac-widget.js \< 8 KiB | `pnpm --filter @shac/web-spa test:run public-concierge-surfaces` |
| T-AI-12 | Gemini 4 Hydrogen | `AiAgentSettingsView.tsx`, `KnowledgeBaseUploader.tsx`, `WhiteLabelWidgetCard.tsx` | `ai-agent-settings.test.tsx`: personalidad, subida AI Search, BYOK enmascarado, medidor 80%/100% y branding White-Label | `pnpm --filter @shac/web-spa test:run ai-agent-settings` |
| T-AI-13 | Gemini 4 Carbon | Solo tests E2E y Red-Team | `e2e-dual-vertical-0ms.test.ts` (retail-pos \+ hospitality-pms cambiando solo CONFIG\_KV en 0 ms) \+ `redteam-prompt-injection.test.ts` (12 vectores de ataque con 0 fugas) | Batería completa RDD en todo el monorepo |
| T-AI-14 | Gemini 4 Neon | `channels/whatsapp.ts`, `channels/telegram.ts`, `ai-webhooks-routes.ts` | `ai-external-webhooks.test.ts`: firma HMAC-SHA256 e idempotencia message\_id (Post-Compuerta Etapa B) | `pnpm --filter @shac/node-worker test:run ai-external-webhooks` |
| T-AI-15 | Gemini 4 Neon | `autopilot-scheduler.ts`, `email-agent.ts` | `autopilot-and-email.test.ts`: alertas FEFO/cotizaciones/cierres Z y Cloudflare Email Service Inbox-to-Quote | `pnpm --filter @shac/mod-ai-agents test:run autopilot-and-email` |
| T-AI-16 | Gemini 4 Neon | `voice-agent.ts`, `vision-tools.ts` | `voice-and-vision.test.ts`: agents/voice \+ Deepgram Flux \+ Llama 3.2 Vision \+ Qwen3-VL-Embedding | `pnpm --filter @shac/mod-ai-agents test:run voice-and-vision` |
| T-AI-17 | Gemini 4 Hydrogen | `ai-billing-routes.ts`, `reseller-routes.ts` | Tests en apps/control-plane de alertas de cuota, top-ups y subcuentas White-Label | `pnpm --filter @shac/control-plane test:run` |
| T-AI-18 | Gemini 4 Carbon | `self-modifying-harness.ts`, `ai-custom-tools-routes.ts` | `self-modifying-revisions.test.ts`: `@cloudflare/worker-bundler` \+ `WorkerLoader.load()` con globalOutbound: null, bloqueo de System tools y rollback 1 clic (\> USD 5k MRR) | `pnpm --filter @shac/node-worker test:run self-modifying-revisions` |
| T-AI-19 | Gemini 4 Carbon | `apps/platform-dispatcher/*` | `platform-dispatcher.test.ts`: Workers for Platforms \+ Custom Hostnames \+ cotas CPU | `pnpm --filter @shac/platform-dispatcher test:run` |
| T-AI-20 | Gemini 4 Carbon | `apps/self-healing-agent/*`, `basin-pipeline.ts`, `x402-middleware.ts` | Tests de PR auto-reparador en Cloudflare Sandbox sobre `[Auto-5xx]`, Basin R2 SQL y x402 MCP | `pnpm -r test:run` |

# **4\. Compuerta Comercial Obligatoria (Etapa A \-\> Etapa B)**

Al cerrar **T-AI-13** con resultado verde satisfactorio en toda la suite de pruebas:

* **Congelamiento Operativo:** Se suspende la ejecución de las tareas **T-AI-14 a T-AI-20** durante un lapso estricto de **14 días**.  
* **Criterios de Salida Comercial:**  
  * Completar un mínimo de **10 entrevistas de validación** siguiendo la metodología *Mom Test*.  
  * Registrar al menos **30 consultas reales** procesadas en el entorno `pc911itglobal` sin discrepancias ni errores de cálculo en precios.  
  * Conseguir un mínimo de **2 cartas de intención (LOIs) o pagos en firme**: ya sea bajo la modalidad directa de **USD 149/mes** o la modalidad White-Label de **USD 399/mes**.

---

## 5. Checklist Vivo de Ejecución SDD (Fase 0 + Olas 1 a 4)

### Fase 0 y Ola 1 (Núcleo Proveedor + Clippy Operativo + Code Mode)
- [x] `T-AI-00`: Baseline solo lectura (`pnpm -r typecheck`, `pnpm test:run`, `wrangler deploy --dry-run` `282.31 KiB` gzip, guardia anti-DROP)
- [x] `T-AI-01`: Bindings Cloudflare Native (`wrangler.jsonc`, `env.ts`, `index.ts`) y compuerta `< 850 KiB` gzip (`0f4b0416d6`, `466.97 KiB` gzip)
- [x] `T-AI-02`: Extensión retrocompatible `entitlements.aiProvider` (`@shac/kernel`, `1aee73cd4c`) + Migración expand-only `0009_ai_agent_platform.sql` y Drizzle (`@shac/db-d1`, `68329c35f4`, `<= 2` D1 queries)
- [x] `T-AI-03`: Ejecución real e idempotente de `proposals-decide.ts` con RBAC y lotes (`@shac/mod-automation` + `@shac/node-worker`, `d50713666c`)
- [x] `T-AI-04`: Paquete `@shac/mod-ai-agents` (puertos limpios, Semáforo 3 niveles y cuotas D1 `<= 2` queries, `bfa80f4d9e`)
- [x] `T-AI-05`: Adaptador Cloudflare AI Gateway (`cf-aig-metadata`, Guardrails `2016`/`2017`/`2018`) y WebCrypto AES-256-GCM BYOK (`6267306c75` + `14ec11dbba`)
- [x] `T-AI-06`: `StaffCopilotAgent` SQLite DO + Code Mode `LOADER` (`globalOutbound: null`) + rutas `/api/ai/staff/*` (`64dadfb185`, `fa948c776b`, `bc4ed081ae`, `ddd162e621`, `3ac6607368` + `14ec11dbba`)
- [x] `T-AI-07`: Evolución de `AiAssistantDrawer.tsx` (contexto ruta/sucursal, `ProposalActionCard`, `BatchImportPreviewTable`, `ui.navigate` seguro y `ui-freeze` intacto, `6a27a9bc4d` + `14ec11dbba`)

### Ola 2 a Ola 4 (Pendientes Post-Ola 1 y Compuerta Comercial)
- [x] `T-AI-08`..`T-AI-13`: Customer Concierge Omnicanal + AI Search + Handoff + Red-Team (Ola 2, `60a3c6a6ec`..`006abf21d6`, Auditoría Final Aprobada; entra Compuerta Comercial Etapa A -> B)
- [ ] `T-AI-14`..`T-AI-20`: Canales externos y escala (Congelado hasta superar Compuerta Comercial Etapa A -> B)

### QA E2E en Vivo, Despliegue Productivo y Compuerta Etapa A (2026-12-11)
- [x] QA E2E en Chrome real + `wrangler dev` + Workers AI: `5` escenarios aprobados con `0` errores de consola/página/5xx y fixes TDD (`90ca5029ca`, `82b028b026`, `fd1009a27e`)
- [x] Aprovisionamiento Cloudflare en producción (`shac-kb`, `shac-ai-gateway`, `BYOK_KEK_SECRET`, migración D1 remota `0009_ai_agent_platform.sql` en `shac-pc911itglobal`, `CONFIG_KV` actualizado a `omni-enterprise` + `aiProvider: enterprise`, commits `c409ceb2ab`, `27c548cae3`)
- [x] Verificación en producción y remediaciones post-deploy sobre `https://crm.pc911itglobal.com` (`fbd72120f8` tool nativa `codemode` + síntesis en 2 pasadas; `20cbe6dc0d` `stripEmptyArgs` + `pos.sales.top_products` -> Workers Build `c3cb57a3-6642-4163-b3de-9e2420b9a212`, versión activa `7f1f90cf-bb32-450d-a2ca-0cfdf9917ace`, `120` archivos / `469` tests en verde, `544.16 KiB` gzip)
- [x] Inicio formal de la compuerta de validación comercial Etapa A de 14 días (`2026-12-11`); `T-AI-14..T-AI-20` permanecen `- [ ]` congeladas

