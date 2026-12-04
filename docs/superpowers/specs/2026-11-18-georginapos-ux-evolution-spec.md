# Spec: Evolución UX de GeorginaPOS en SuperHyperArchiCRM + Gate Visual en Google Stitch

**Fecha:** 2026-11-18  
**Proyecto Stitch:** `projects/14247334433776735639` (*SuperHyperArchiCRM Design System*)  
**Design System Stitch:** `assets/33a30b5d7f824eb1a132f26685646a8f` (*Industrial Tactile Precision v2.3*)

---

## 1. Diagnóstico de la Implementación Anterior (`GeorginaPOS` en Vue 3 / Nuxt 3)

### 1.1 Lo que `GeorginaPOS` hacía muy bien (A conservar y traer a `@shac/web-spa`)
1. **Recibo Derecho Limpio (`OrderSummary.vue` + `pos.vue`):**
   - No incrustaba inputs de pago dentro de la columna derecha del carrito. Eso dejaba espacio para ver claramente los ítems, el **desglose SENIAT multi-alícuota** (`Subtotal/IVA 16%`, `Subtotal/IVA 8%`, `Exento 0%`, `Total IVA`, `TOTAL USD` y `TOTAL Bs`) y los botones de acción guiados por estado.
2. **Máquina de Estados de Cobro en 2 Pasos (`Pendiente de pago` → `Pago Procesado`):**
   - **Paso 1 (`Registrar Pago`):** Abre el modal dedicado de métodos de pago.
   - **Paso 2 (`Imprimir Recibo`):** Se habilita cuando el pago está completo o permite flujo directo, abriendo el modal de **Confirmación de Recibo y Cliente (`Cédula/RIF`)**.
   - **Utilidad (`Último Recibo`):** Reimprime el último ticket emitido en 1 clic sin abrir modales intermedios.
3. **Botón `Restante` por Método de Pago (`modalContent.vue` + `methodCompact.vue`):**
   - Cada fila de método (`Efectivo Bs`, `Punto/Tarjeta Bs`, `Pago Móvil Bs`, `BioPago Bs`, `Dólares $`) tiene su propio checkbox y un botón **`Restante`** que calcula y autocompleta el saldo faltante exacto en la moneda de ese método (`VES` o `USD`).
4. **Identificación Rápida de Cliente en Caja (`confirmateReceipt.vue` + `PosClient.vue`):**
   - Búsqueda instantánea por `Cédula o RIF` (`V-12345678` + `Enter`), botón de 1 clic **`Contribuyente Anónimo`** (`V-00000000-0 / CONTRIBUYENTE`) para no frenar la fila, y formulario inline de creación rápida si la cédula no existe en base de datos.
5. **Edición de Cantidad con `VirtualKeypad` (`OrderItem.vue`) y Alta Rápida de SKU No Encontrado (`UiModalProductNoExistForm.vue`):**
   - Tocar la cantidad de una línea abre un teclado numérico táctil (`1-9`, `C`, `Ok`) para digitar cajas o bultos (`12`, `24`) sin pulsar `+` 24 veces.
   - Si un código de barras escaneado no existe, ofrece registrarlo al vuelo sin salir de `/pos`.

### 1.2 Puntos Débiles de `GeorginaPOS` (A corregir y superar en `SuperHyperArchiCRM`)
1. **Aritmética en coma flotante (`parseFloat` / `.toFixed(2)` en `stores/orders.ts` y `modalContent.vue`):**
   - *Problema en Vue:* Causaba descuadres de `0.01 Bs` al combinar `USD` + `VES` (`totalPaid < total` por `0.0000001`), bloqueando el botón `Confirmar Pago`.
   - *Mejora en SHAC:* Toda la matemática de subtotales, alícuotas IVA (`1600 bps`, `800 bps`, `0 bps`), pagos multi-método y botón `Restante` opera en **enteros menores (`minor units`) y `BigInt` (`rateMicros`)** con tolerancia cero a errores IEEE-754.
2. **Doble fricción obligatoria cuando el cliente paga rápido ("Consumidor Final"):**
   - *Problema en Vue:* Incluso para una venta rápida en efectivo de 1 producto, obligaba a abrir Modal 1 (`Registrar Pago`), cerrarlo, hacer clic en `Imprimir Recibo`, abrir Modal 2 (`Confirmar Recibo`), clicar `Contribuyente Anónimo` y luego `Confirmar e Imprimir` (6+ clics).
   - *Mejora en SHAC:*
     - Mantenemos el **estado guiado en 2 pasos** (`1. Registrar Pago` → `2. Confirmar Recibo / Cliente`), **pero** dentro del Modal 1 (`Detalles de Pago`) agregamos un botón secundario **`Cobro Express (Anónimo)`** junto a **`Continuar a Recibo / Cliente`**, permitiendo liquidar en 1 paso cuando no se requiere factura nominativa o pasar al Paso 2 (`Cédula/RIF`) con transición automática sin cerrar/abrir manualmente.
3. **Pérdida del carrito al recargar o caer el internet (`resetAllTemporalData` en memoria):**
   - *Problema en Vue:* Si se refrescaba el navegador entre `Pago Procesado` y `Confirmar e Imprimir`, el pago quedaba huérfano en backend y el carrito se perdía.
   - *Mejora en SHAC:* El estado del pago preparado (`preparedPayments`) y el cliente seleccionado (`selectedParty`) persisten en `PersistedPosState` (`localStorage` por `tenantId:orgId`) y se envían en **una sola transacción atómica e idempotente** (`pos.sales.checkout` con `clientMutationId` + cola offline IndexedDB).
4. **Falta de `Pago Móvil` y `Zelle` con referencia opcional en el checklist de métodos:**
   - *Problema en Vue:* Solo tenía `cash`, `card`, `biopago` y `usd`.
   - *Mejora en SHAC:* Soportamos los 5 métodos reales del comercio venezolano (`EFECTIVO_VES`, `PUNTO_VES`, `PAGO_MOVIL`, `BIOPAGO_VES`, `USD_CASH`, `ZELLE`) respetando la regla `Cuenta = Moneda` (`usdAccountId` vs `vesAccountId`) y permitiendo número de referencia corto opcional en `Pago Móvil` / `Zelle`.
5. **Bloqueo de Sesión Cerrada sin formulario directo:**
   - *Problema en Vue:* Cuando la caja estaba cerrada, mostraba un aviso central diciendo *"abre una sesión desde el botón superior"*, obligando a buscar el botón pequeño en el header.
   - *Mejora en SHAC:* La tarjeta central de **Sesión de Caja Cerrada** incluye directamente los inputs táctiles de `Fondo Inicial USD ($)` y `Fondo Inicial Bs (VES)` + el botón grande **`Abrir Sesión de Caja Ahora`**.

---

## 2. Componentes Faltantes en Google Stitch (Gate Visual Pre-Código)

Antes de modificar los componentes React en `apps/web-spa`, debemos diseñar y validar en el proyecto de Google Stitch (`projects/14247334433776735639`) las **4 pantallas/estados de modales faltantes** sobre el lienzo `1024×768`:

1. **Stitch Screen 3A — `POS Panel Limpio + Desglose IVA SENIAT (16%/8%/0%) + Botones 2 Pasos` (`projects/14247334433776735639/screens/471a4a3ee3d143f9984ef35556c5a384`):**
   - Panel derecho sin inputs de cobro incrustados: muestra lista de ítems con chip de cantidad tocable, bloque de desglose fiscal (`Subtotal 16%`, `IVA 16%`, `Subtotal 8%`, `IVA 8%`, `Exento 0%`, `Total IVA`, `TOTAL USD`, `TOTAL Bs`), badge `Pendiente de pago` / `Pago Procesado`, y botonera (`1. Registrar Pago`, `2. Confirmar e Imprimir`, `Último Recibo`, `Espera`).
2. **Stitch Screen 3B — `Modal Paso 1: Detalles de Pago Multi-Método con Botón Restante` (`projects/14247334433776735639/screens/713e6ae1012e41f2854b9ef402d1ddfe`):**
   - Cabecera con `Total a Pagar: $25.80 / Bs. 1.412,55`.
   - Filas con checkbox + monto + botón **`Restante`** para: `Dólares ($ USD)` (con `≈ Bs.` en vivo), `Pago Móvil (Bs)`, `Punto / Tarjeta (Bs)`, `Efectivo (Bs)` y `BioPago (Bs)` + `PosVirtualKeypad` lateral.
   - Footer con `Pagado`, `Restante`, `Vuelto ($ / Bs)` y acciones `Cobro Express (Anónimo)` + `Continuar a Cliente / Recibo`.
3. **Stitch Screen 3C — `Modal Paso 2: Confirmar Recibo + Buscador/Alta Rápida de Cliente Cédula/RIF` (`projects/14247334433776735639/screens/94495e6aa3c74b8db088dfd7629d94b6`):**
   - Buscador `Cédula o RIF` (`V-12345678`) + botón rápido **`Contribuyente Anónimo (V-00000000-0)`**.
   - Estado expandido de **Alta Rápida de Cliente** (`Nacionalidad V/E/J`, `Nombres`, `Apellidos`, `Teléfono opcional`, `Guardar Cliente`).
   - Resumen compacto de líneas + IVA y botón esmeralda **`Confirmar e Imprimir Recibo`**.
4. **Stitch Screen 3D — `Modales Operativos: Teclado de Cantidad por Línea + Producto No Encontrado + Caja Cerrada` (`projects/14247334433776735639/screens/defe8794e55b4e95987b45ecf77fbd92`):**
   - Vista compuesta mostrando el modal compacto `Modificar Cantidad` con `VirtualKeypad`, el modal `Registrar Producto No Existente` (`SKU`, `Descripción`, `Precio USD`, `Alícuota IVA 16%/8%/0%`), y el estado de `Sesión de Caja Cerrada`.

---

## 3. Arquitectura de Archivos y Límites (`<= 320` líneas por archivo)

Para cumplir estrictamente `.agents/rules/ts-architecture-ratchets.md` (`<= 320` líneas por archivo `.ts`/`.tsx` y cero nombres `phaseN-*` nuevos):

- `apps/web-spa/src/lib/posTaxAndTender.ts` (**Nuevo**, `<= 180` líneas):
  - Funciones puras en enteros menores (`minor units`) y `BigInt` (`rateMicros`):
    - `computeSeniatTaxBreakdownMinor(cart, couponDiscountBps)` -> `{ generalBaseMinor, generalTaxMinor, reducedBaseMinor, reducedTaxMinor, exemptBaseMinor, totalTaxMinor, subtotalExclTaxMinor, grandTotalMinor }`.
    - `computeMultiMethodSummaryMinor(methods, totalUsdMinor, rateMicros)` -> `{ paidUsdMinor, paidVesMinor, totalPaidVesMinor, totalTargetVesMinor, remainingUsdMinor, remainingVesMinor, changeUsdMinor, changeVesMinor, isSettled }`.
    - `computeMethodRemainingMinor(methods, targetMethodKey, totalUsdMinor, rateMicros)` -> devuelve el monto exacto en unidades menores (`USD` o `VES`) para autocompletar ese método con el botón `Restante`.
- `apps/web-spa/src/views/PosTenderModal.tsx` (**Modificar**, `<= 320` líneas — real: `280` líneas):
  - Evoluciona al **Modal Paso 1 (`Detalles de Pago Multi-Método`)** con checkboxes por método (`USD_CASH`, `ZELLE`, `PAGO_MOVIL`, `PUNTO_VES`, `EFECTIVO_VES`, `BIOPAGO_VES`), botón **`Restante`** en cada fila, `PosVirtualKeypad` conectado al método activo, resumen `Pagado / Restante / Vuelto`, y botones `Cobro Express (Anónimo)` y `Confirmar Pago -> Recibo`.
- `apps/web-spa/src/views/PosConfirmReceiptModal.tsx` (**Nuevo**, `<= 320` líneas — real: `293` líneas):
  - **Modal Paso 2 (`Confirmar Detalles del Recibo y Cliente Cédula/RIF`)**: busca en `rpc.api.customers.parties.$get`, botón 1-clic `Contribuyente Anónimo`, formulario inline para crear cliente nuevo vía `rpc.api.customers.parties.$post`, vista previa del desglose SENIAT y botón `Confirmar e Imprimir`.
- `apps/web-spa/src/views/PosLineQtyAndQuickProductModals.tsx` (**Nuevo**, `<= 320` líneas — real: `283` líneas):
  - Contiene:
    1. `PosLineQtyModal`: Modal con `PosVirtualKeypad` al tocar la cantidad de un ítem en el recibo.
    2. `PosQuickProductModal`: Modal `Registrar Producto No Existente` (`SKU`, `Nombre`, `Precio USD`, `Alícuota IVA: 16% General / 8% Reducido / 0% Exento`) conectado a `rpc.api.catalog.products.$post`.
- `apps/web-spa/src/views/PosReceiptPanel.tsx` (**Modificar**, `<= 320` líneas — real: `292` líneas):
  - Elimina los inputs de pago amontonados; agrega badge de estado (`Pendiente de pago` / `Pago Procesado`), chip de cliente asignado, clic en cantidad para abrir `PosLineQtyModal`, tabla compacta de **Desglose IVA SENIAT (`16% / 8% / 0%`)**, y la botonera de 2 pasos (`Registrar Pago`, `Imprimir Recibo`, `Último Recibo`, `Espera`).
- `apps/web-spa/src/views/PosView.tsx` (**Modificar**, `<= 320` líneas — real: `317` líneas):
  - Integra el bloqueo visual de **Sesión de Caja Cerrada** con apertura directa, el auto-focus permanente al input `#pos-sku-input` tras escanear o clicar `+`, la apertura automática de `PosQuickProductModal` cuando un código escaneado no existe, y la orquestación de los 2 pasos de cobro + `Imprimir Último Recibo`.

---

## 4. Cierre de Implementación y QA Forense E2E en Vivo (`1024×768`)

- **Gate Visual Stitch Completado:** Las 4 pantallas (`3A` `screens/471a4a3ee3d143f9984ef35556c5a384`, `3B` `screens/713e6ae1012e41f2854b9ef402d1ddfe`, `3C` `screens/94495e6aa3c74b8db088dfd7629d94b6`, `3D` `screens/defe8794e55b4e95987b45ecf77fbd92`) quedaron validadas bajo el proyecto `projects/14247334433776735639` y el Design System `assets/33a30b5d7f824eb1a132f26685646a8f` siguiendo `.agents/rules/stitch-ui-ux.md`.
- **QA Forense E2E (`wrangler dev --local` + D1 + `BranchInventoryDO` + Chrome CDP `1024×768` + `impeccable detect`):** Se cerraron 4 correcciones de integración con TDD (`trackInventory = false` para SKUs creados al vuelo sin inventario previo, gating de `financeEnabled` en `retail-pos`, alerta `role="alert"` dentro de `PosConfirmReceiptModal`, e `IVA Fiscal SENIAT` + cliente fiscal en el ticket térmico de `80mm`), con verificación final de `42/42` tests en `@shac/web-spa` (`8` tests en `apps/web-spa/test/pos.georgina-ux.test.ts`), `14/14` rutas HTTP `200 OK`, `0` errores JS y `0px` de desbordamiento horizontal.
