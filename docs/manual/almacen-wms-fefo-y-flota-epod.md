# Manual Operativo: Almacén WMS, Semáforo FEFO, Topología Code128 y Flota e-POD

Este manual describe la operación diaria del módulo **WMS & Flota** en SuperHyperArchiCRM para mostradores de bodega (`1280×800`), estaciones de etiquetado y colectores portátiles de mano (`360px`).

---

## 1. Consola WMS y Semáforo FEFO (`/wms` · `F6`)

El panel superior muestra cuatro indicadores en vivo: **Lotes Activos**, **FEFO ≤ 30d**, **Cuarentena / Vencidos** y **Pickings Pendientes**.

### Escaneo HID y Códigos GS1-128
- Al escanear con lector de barras en modo teclado (HID) desde cualquier punto de `/wms`:
  - Un código SKU/GTIN selecciona automáticamente el producto correspondiente.
  - Un código **GS1-128** estándar como `(01)07501234567893(10)LOT-26-04A(17)261218` extrae de forma automática el producto (por dígito verificador Modulo-10), el **Código de Lote (`LOT-26-04A`)** y la **Fecha de Vencimiento (`2026-12-18`)**, prellenando los formularios de **Recepción** o **Picking**.

### Interpretación del Semáforo FEFO (*First-Expired, First-Out*)
La tabla principal ordena estrictamente por fecha de vencimiento ascendente:

| Estado | Significado | Comportamiento en Despacho |
| :--- | :--- | :--- |
| **Vigente** (Verde) | Vencimiento superior a 30 días | Disponible para picking tras agotar FEFO ≤ 30d |
| **FEFO · Vence Xd** (Ámbar) | Vence en `<= 30 días` | Prioridad `#1`, `#2`... de salida obligatoria |
| **BLOQUEADO · Vencido** (Rojo) | Fecha vencida (`<= hoy`) | Excluido de asignación FEFO automática |
| **BLOQUEADO · Cuarentena** (Rojo) | Bloqueado manualmente por calidad | Excluido de picking/ventas POS hasta su liberación |

### Inspector Lateral de Lote (`Despachar`, `Transferir Bin`, `Cuarentena`)
Al hacer clic sobre cualquier fila se abre su código **Code128** e información de costo/ubicación con tres acciones directas:
1. **Despachar en Picking:** carga ese SKU y lote directamente en la pestaña *3. Picking & Despacho*.
2. **Transferir de Bin:** mueve una cantidad entera desde el bin actual hacia otra ubicación (por ejemplo, de `BIN-RECEP-01` a `BIN-A1-02` o `BIN-FRIO-01`) conservando el mismo `lot_id` y costo unitario histórico.
3. **Enviar a Cuarentena / Liberar:** solicita un motivo obligatorio de auditoría (ej. *"Empaque húmedo"* o *"Inspección QA aprobada"*). El sistema impide liberar lotes cuya fecha de vencimiento ya expiró (`EXPIRED_LOT_CANNOT_RELEASE`).

---

## 2. Topología Física, Bins Code128 y Cadena de Frío (`/wms-locations`)

1. Cree ubicaciones con tipo **Almacén**, **Zona**, **Estante / Bin**, **Muelle (`dock`)**, **Pre-Recepción (`ASN`)** o **Cuarentena**.
2. Active **Cadena de Frío (`isColdChain`)** e indique la temperatura objetivo (ej. `4 °C`) para zonas refrigeradas como `BIN-FRIO-01`.
3. Cada tarjeta genera su código de barras **Code128** y un botón de copia rápida del identificador. Use **Imprimir Etiquetas de Bins** para rotular estanterías o **Bloquear / Activar** para sacar un estante temporalmente de operación.

---

## 3. Picking Doble Partida y Backorder Automático (`/wms` → `3. Picking & Despacho`)

1. Elija el tipo de operación (**Salida Despacho**, **Transferencia** o **Recepción ASN**) y las ubicaciones de **Origen** y **Destino**.
2. Agregue una o varias líneas (o escanee lotes GS1) y ajuste las cantidades preparadas (`Listo`) con los botones táctiles `−` / `+`.
3. Si alguna línea tiene `Listo < Demandado`, aparece un aviso ámbar indicando que el servidor generará automáticamente un documento de **Backorder** por la diferencia al confirmar la orden.

---

## 4. Colector Móvil `360px` y Entrega de Flota e-POD (`/wms` móvil y `/labels-fleet`)

En pantallas estrechas (`360px`), la interfaz cambia a flujo vertical táctil de una sola columna (*Escáner FEFO* ↔ *Entrega Flota e-POD*):

1. **Registro y Límites de Unidad:** cada vehículo registra **Capacidad Máxima (`kg`)**, **Paletas Máximas** y si posee **Refrigeración (`Cadena de Frío`)**.
2. **Validación en Tiempo Real:** antes de enviar la entrega, el colector calcula el porcentaje de peso y paletas usadas e impide despachar carga refrigerada en una unidad seca (`COLD_CHAIN_REQUIRED` `422`) o con sobrepeso (`VEHICLE_CAPACITY_EXCEEDED` `422`).
3. **Evidencia e-POD:** capture coordenadas GPS del dispositivo (o ingrese coordenadas verificadas de respaldo), nombre del receptor, firma digital en pantalla y clave de foto R2, y pulse el botón táctil inferior **Confirmar Entrega e-POD**.
