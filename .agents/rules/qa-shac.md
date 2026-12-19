---
description: Guardrails estrictos de QA E2E, protección de pantallas FROZEN v1, seguridad en producción y aislamiento para agentes Healer en SuperHyperArchiCRM
globs: "{apps/qa/**,tests/qa/**}"
---
1. **Prohibido aflojar aserciones (Bounded Healing):** Ningún agente o Healer puede debilitar, comentar o relajar aserciones sobre pantallas `FROZEN v1`, validaciones de cierre Z / stock `0` en POS, ni el bloqueo `mcp.proposal_only`. Ante una falla de negocio real, marca el caso con `test.fixme()` y repórtalo como bug P1.
2. **Producción solo lectura por defecto:** `https://crm.pc911itglobal.com` es estrictamente **read-only**. Cualquier prueba de escritura autorizada debe llevar prefijo `[QA-E2E]`, `[QA-WRITE]` o `[QA-STUDIO]` y ejecutar limpieza quirúrgica en D1/KV al finalizar.
3. **Inmutabilidad de auditoría y esquema:** Prohibido mutar `immutable_audit_chain_ledger` o ejecutar `DROP TABLE` en cualquier entorno.
4. **Cero impacto en Workers:** Prohibido importar paquetes de `apps/qa` desde `apps/node-worker` (`< 480 KiB` gzip) o `apps/ai-worker` (`< 200 KiB` gzip).
5. **Cero telemetría:** Toda ejecución de `promptfoo` debe incluir `PROMPTFOO_DISABLE_TELEMETRY=1`.
