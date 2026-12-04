# Spec — Pantalla #5: Consola WMS FEFO, Topología Code128 & Flota e-POD

- **Fecha:** 2026-12-04
- **Rama base / destino:** `main` (`357265de66`) -> `feat/wms-fefo-fleet-console`
- **Referencias Stitch (`projects/14247334433776735639`, `assets/33a30b5d7f824eb1a132f26685646a8f`):**
  - `5A` (*Consola WMS & Semáforo FEFO*, `1280×800`): `screens/e21333ce4c6d4631ba3f0f95f814e637`
  - `5B` (*Topología de Almacén, Bins Code128 y Picking Doble Partida*, `1280×800`): `screens/70c7f9909b9e4aa68c6a8aa5ea6e067b`
  - `5C` (*Colector Móvil WMS & Entrega Flota e-POD*, `360px` Touch): `screens/fd66ab01160b4f1f97c6719fdd2184b7`

---

## 1. Arquitectura y Reglas Invariantes (Opción A · `0` Migraciones SQL)

1. **Sin migraciones SQL (`packages/db-d1/migrations/0001..0008` congeladas):**
   - `BranchInventoryDO` (`hot_inventory_lots` + `hot_bin_balances` + `hot_outbox`) ya almacena `quarantine_status`, `expiry_epoch_ms`, `bin_code`, `available_qty` y `unit_cost_minor`.
   - D1 `wms_locations.custom_fields` almacena `{ isColdChain, targetTempC }` y `wms_locations.is_active` soporta activación/bloqueo (`PATCH /api/wms/locations/:id`).
   - D1 `wms_fleet_and_deliveries` ya posee `max_weight_grams`, `max_pallets`, `is_refrigerated`, `epod_recipient_name`, `epod_signature_svg`, `epod_photo_r2_key`, `epod_lat`, `epod_lng`.
2. **Operaciones Atómicas en `BranchInventoryDO` (`packages/actor-branch`):**
   - `POST /api/branch/inventory/quarantine-lot` (`quarantineLotInTx`): cambio atómico `RELEASED ↔ QUARANTINE` con motivo auditado obligatorio (`min 3` chars), idempotente por `clientMutationId`. Rechaza con `409 EXPIRED_LOT_CANNOT_RELEASE` si se intenta liberar un lote con `expiry_epoch_ms <= nowMs`. Emite evento `INVENTORY_LOT_QUARANTINED` / `INVENTORY_LOT_RELEASED` al `hot_outbox` y transmite evento realtime `wms.inventory_changed`.
   - `POST /api/branch/inventory/transfer-lot` (`transferLotInTx`): transferencia atómica entera de `sourceBinCode → destBinCode` (`400 SAME_BIN_TRANSFER` si coinciden, `409 INSUFFICIENT_BIN_STOCK` si saldo insuficiente), preservando `lot_id` y `unit_cost_minor` originales.
3. **Topología, Flota y Capacidad (`@shac/node-worker` + `@shac/mod-wms`):**
   - `GET/POST /api/wms/vehicles` expone y persiste `maxWeightGrams`, `maxPallets`, `isColdChain` reales para alimentar las barras visuales de carga en `5C` y la guardia `422 COLD_CHAIN_REQUIRED` / `422 VEHICLE_CAPACITY_EXCEEDED` en `POST /api/wms/fleet/epod`.
4. **Frontend Bimodal `ES | EN` (`@shac/web-spa`, ratchet `<= 320` líneas/archivo):**
   - `5A` (`/wms`): 4 `KpiCard`, escáner HID GS1-128 (`(01)` GTIN Modulo-10, `(10)` Lote, `(17)` Vencimiento `YYMMDD`, `(21)` Serie), filtros FEFO/Frío, tabla FEFO ordenada y sticky **Inspector de Lote** (`WmsFefoInspectorCard.tsx`) con acciones reales (despachar, transferir bin, cuarentena/liberar).
   - `5B` (`/wms-locations` + `WmsPickingWorkbench.tsx`): Tarjetas de zona/bin con `BarcodeSvg` Code128, filtro por tipo, insignia `Cadena de Frío` y toggle operativa/bloqueada; Picking multi-línea doble partida con steppers `− / +` y callout automático de **Backorder**.
   - `5C` (`FleetDispatchPanel.tsx` / colector móvil `360px` en `/wms` y `/labels-fleet`): Tarjetas de unidad con barras de peso (`kg`) y paletas, insignia frío `4°C`, validación previa y manejo `422`, captura GPS (`navigator.geolocation` + respaldo), firma SVG `#2563eb` y botón fijo `56px` `Confirmar Entrega e-POD`.
5. **Seguridad de Código y Compatibilidad:**
   - Todo archivo `.ts`/`.tsx` modificado/creado `<= 320` líneas.
   - Mantener `export { classifyFefoLotStatus }` en `WmsView.tsx` compatible con llamadas existentes de 2–3 argumentos (locale por defecto `'es'`).
