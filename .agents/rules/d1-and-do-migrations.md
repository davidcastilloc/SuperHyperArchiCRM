---
description: Inmutabilidad de migraciones SQL congeladas en D1 y Control Plane
globs: "**/migrations/*.sql"
---
1. **Migraciones Congeladas Intocables:** Prohibido modificar `0001_phase1_iam_core.sql` .. `0008_hash_chain_audit_and_cf_indexes.sql` en `packages/db-d1/migrations/`, `0001_control_plane_core.sql` en `apps/control-plane/migrations/`, ni `0001_federation_hub_core.sql` .. `0002_envelope_nonces.sql` en `apps/federation-hub/migrations/`.
2. **Evolución Ortogonal Aditiva:** Cualquier nueva evolución de esquema en D1 debe entrar exclusivamente como migración aditiva (*expand-only*, sin `DROP TABLE` ni `DROP COLUMN`) numerada desde `packages/db-d1/migrations/0009_*.sql` en adelante.
