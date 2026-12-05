# Manual Operativo · Malla B2B `did:shac:*`, Buffer 24h, Cotizaciones y Órdenes

Este flujo conecta la reposición federada entre nodos (`@shac/federation-sdk`), las cotizaciones comerciales con enlace público `/quote/[nro]` y la consola unificada de órdenes B2B/POS hacia el almacén WMS.

---

## 1. Malla B2B & Buffer de Consolidación 24h (`/integrations`)

1. **Cola de Consolidación por `(Proveedor DID, GTIN)`:** Agrupa múltiples solicitudes de reabastecimiento dentro de una ventana configurable (por defecto `24h`) para optimizar flete.
2. **Evaluador de Reorden (`POST /api/federation/b2b/buffer-enqueue`):**
   - Si el stock está por debajo del punto de reorden (`availableQty <= reorderPoint`) y no es crítico, encola en estado `BUFFER_FOR_CONSOLIDATION`.
   - Si `availableQty = 0` y está marcado **Stockout Crítico (Urgente)**, o la ventana es `0h`, etiqueta la fila como `URGENT` (`DISPATCH_IMMEDIATE`).
3. **Despacho de PO Federada (`Despachar PO` / `Despachar Ya`):** Emite una orden `ORD-MESH-*` en `com_orders` (canal `b2b_mesh`) y marca los ítems agrupados como despachados. Desde la pestaña **Conectores** se gestionan pasarelas y webhooks HMAC de forma independiente.

---

## 2. Cotizaciones B2B & Conversión (`/quotes`)

1. Emite presupuestos seleccionando cliente y SKU (con cálculo entero `basePriceMinor * cantidad`), o ingresa un monto manual en USD.
2. Usa **Copiar Enlace** para compartir `/quote/[nro]`, **Imprimir PDF** mediante `@media print`, o pulsa **Convertir a Orden B2B** (`POST /api/pos/orders/:id/transition`) para promover la cotización aprobada directamente a una orden `ORD-B2B-*` en `/orders`.

---

## 3. Órdenes B2B, Canales & Cumplimiento WMS (`/orders`)

1. Filtra por estado (`SavedViewsBar`: `Todas`, `Despachadas`, `Pendientes`, `Mostrador POS`), exporta CSV o segmenta por canal (`Wholesale B2B`, `POS Sucursal`, `B2B Mesh`).
2. Selecciona cualquier orden para revisar en el inspector derecho los montos neto/impuesto/bruto/pagado, la barra de cumplimiento en 3 pasos (`Creada -> Confirmada -> Picking WMS`), saltar a `/wms` o marcar **Despachada**.
