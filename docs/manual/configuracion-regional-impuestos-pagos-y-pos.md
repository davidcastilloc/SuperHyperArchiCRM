# Manual de Usuario y Administrador — Configuración Regional, Impuestos, Pagos, Propinas y POS (`VE` / `US` / `Global`)

- **Versión de Plataforma:** `SuperHyperArchiCRM v2.3.0+`
- **Audiencia:** Administradores de Empresa, Gerentes de Sucursal y Cajeros POS (`retail-pos`, `hospitality-pms`, `tech-service`, `distro-wms`, `omni-enterprise`)
- **Idiomas cubiertos en interfaz (`ES | EN`):** Español (`es`) e Inglés (`en`)

---

## 1. Mapa de Navegación — ¿En qué sección está cada pantalla?

Todas las pantallas de configuración regional y cobro viven dentro del menú lateral (`ShacSidebar`) y la barra superior (`ShacAppShell`), con permisos separados para **Administradores** (`iam.orgs.write`) y **Cajeros** (`pos`):

| Función / Pantalla | Sección en Menú Lateral (`ShacSidebar`) o Barra Superior | Ruta | Pestaña / Ubicación Exacta | Quién la usa |
| :--- | :--- | :--- | :--- | :--- |
| **Configuración Regional, Impuestos, Pagos y Propinas** | **`PLATAFORMA → App Store & Región`** | `/app-store` | Pestaña **`Comercio Regional y Pagos`** *(junto a `Módulos & Verticales`; visible para admins en cualquier vertical)* | Administrador / Dueño |
| **POS Táctil (`VE` Bimonetario / `US` Monomoneda / `Global`)** | **`OPERACIÓN PRINCIPAL → POS · Ticket de Venta`** *(Atajo `F2`)* | `/pos` | Lienzo táctil `62% / 38%` con riel lateral colapsado a `64px` | Cajero / Supervisor |
| **Cambiar Sucursal Activa (`Miami HQ` vs. `Caracas`)** | **Barra Superior (`Header`) → Selector de Sucursal** | Todas las vistas | Menú desplegable junto al buscador global `Cmd/Ctrl + K` | Todos los usuarios autorizados |
| **Cambiar Idioma de Operación (`ES | EN`)** | **Barra Superior (`Header`) → Selector `ES | EN`** | Todas las vistas POS/Admin | Botón compacto junto al indicador de red (`En línea`) | Cajero / Admin |
| **Guías Imprimibles y Escenarios Demo en Vivo** | **`PLATAFORMA → Simulador Demo & SOP`** | `/demo-sop` | Pestaña **`SOP Cheat-Sheets (Imprimible)`** | Capacitación y Supervisor |
| **Módulo de Arranque Día 1 (Tenant Nuevo)** | Pantalla inicial sin sesión | `/setup` | Tarjeta **`SetupOnboardingCard`** (elige país inicial `VE`, `US`, `Global`, `CO` o `MX`) | Instalador / Primer Admin |

---

## 2. Arranque Rápido por País (Plantillas 1-Clic)

Para cambiar o inicializar el comportamiento comercial sin editar código ni reiniciar servidores:

1. Entra a **`PLATAFORMA → App Store & Región`** (`/app-store`) y abre la pestaña **`Comercio Regional y Pagos`**.
2. En la franja superior **`Plantillas Regionales 1-Clic`**, selecciona el país base:
   - **`Venezuela (VE · USD/VES BCV)`:** Configura modo bimonetario (`USD` base + `VES` secundaria con tasa `BCV`), impuestos SENIAT (`IVA General 16%`, `IVA Reducido 8%`, `Exento 0%`), 6 métodos locales (`Dólares Efectivo`, `Pago Móvil`, `Punto Bs`, `Efectivo Bs`, `BioPago BDV`, `Zelle`), `IGTF 3%` opcional apagado por defecto, idioma `ES` y cliente `Cédula / RIF` (`Contribuyente Anónimo`).
   - **`United States (US · USD)`:** Configura monomoneda (`USD`), precios *antes de impuesto* (`Tax-Exclusive`), `Sales Tax` editable por estado/condado (default `7.00%`) + `Tax-Exempt (0%)`, 5 métodos (`Cash`, `Credit/Debit Card`, `Apple/Google Pay`, `Zelle`, `Check/ACH`), botón `Tax-Exempt` habilitado en caja, idioma `EN` y cliente `Phone / Email / EIN` (`Walk-in Customer`).
   - **`Global (Neutral)`:** Arranca neutro en `USD` (con moneda secundaria opcional), impuestos y métodos editables desde cero y aceptación de documentos internacionales (`VAT / Passport / EIN / RIF / NIT / RFC`).
   - *(También disponibles como plantilla 1-clic: **`Colombia (CO)`** e **`México (MX)`**).*
3. Personaliza cualquiera de las 4 tarjetas inferiores según tu negocio y haz clic en **`Guardar en CONFIG_KV (0 ms)`**. El cambio se propaga al instante a las cajas sin reiniciar ni perder datos.

---

## 3. Monedas, Impuestos y Exención en Caja (`Sales Tax` / `IVA` / `Tax-Exempt`)

### Tarjeta 1 — `Monedas y Precios`
- **Moneda Base y Moneda Secundaria:** Si eliges `Ninguna (Monomoneda)`, el POS oculta automáticamente la caja de tasa `BCV`, las etiquetas secundarias `VES` en tarjetas/recibo y la fila de bolívares en el Reporte Z de cierre. Si eliges una moneda secundaria (ej. `VES` o `EUR`), la UI vuelve a mostrar conversión dual instantánea.
- **Precios antes de impuesto (`Tax-Exclusive`):** Activado por defecto en `Estados Unidos` (`$10.00 + Tax`), opcional en `Global` y `Venezuela`.

### Tarjeta 2 — `Clases de Impuesto Editables`
- Crea, edita o desactiva tus tasas (`+ Agregar Tasa / Add Tax Rate`): por ejemplo `FL Sales Tax (7.00%)`, `TX Sales Tax (8.25%)` o `Zero / Tax-Exempt (0.00%)`.
- **`Permitir Exención en Caja (Tax-Exempt Toggle)`:** Cuando está activo (estándar en EE. UU.), el cajero o supervisor puede marcar un ticket como exento de impuestos en el Paso 2 registrando el número de certificado de reventa/entidad (ej. `FL-88-9021`), recalculando el impuesto a `$0.00` antes de imprimir.

---

## 4. Métodos de Pago, `IGTF 3%` (`VE`) y Recargos Opcionales

En la Tarjeta 3 (**`Métodos de Pago en Caja (POS)`**) cada negocio controla su propia lista de cobros sin depender de listas fijas:

- **Activar / Agregar / Renombrar:** Agrega métodos locales como `Binance Pay (USDT)` o `Cashea` en Venezuela, o `CashApp` y `Venmo` en Estados Unidos, indicando moneda (`USD` o `VES`) y si exige número de referencia (`Pago Móvil`, `Zelle`, `Transferencia`).
- **Impuesto / Recargo por Método (`tenderTaxBps`, `0%` por defecto):**
  - **En Venezuela (`Contribuyente Especial`):** Activa con 1 clic **`IGTF (3%)`** sobre métodos pagados en divisa/cripto (`USD_CASH`, `ZELLE`, `USDT`). Los pagos en bolívares (`PAGO_MOVIL`, `PUNTO_VES`, `EFECTIVO_VES`, `BIOPAGO_VES`) quedan en `0%`. Si el comercio es *Contribuyente Ordinario*, déjalo apagado (`0%`).
  - **En EE. UU. / Global:** De forma opcional puedes configurar un recargo porcentual por tarjeta (*Card Surcharge*) si aplica por política estatal.

---

## 5. Propinas Globales Opcionales (`Tips / Propinas`)

La Tarjeta 4 incluye el interruptor global **`Habilitar Propinas en Caja (Global Optional)`** (**apagado por defecto** para comercios retail tradicionales):

1. Enciéndelo si operas restaurantes, cafeterías, bares, barberías/salones, spa, hotelería o entregas tanto en **EE. UU.** como en **Venezuela** o **Global**.
2. Edita los botones porcentuales rápidos sugeridos (por defecto **`15%`**, **`18%`**, **`20%`** en EE. UU. / **`10%`**, **`15%`**, **`20%`** en VE) y deja habilitado el campo de monto libre (**`Custom`**).
3. **Regla contable y fiscal:**
   - El porcentaje se calcula siempre sobre el **subtotal neto antes de impuestos (`pre-tax subtotal`)**.
   - **No genera IVA ni Sales Tax** sobre la propina.
   - Se suma al **Total a Cobrar (`Payable Total`)** en el Paso 1 para que nunca distorsione el vuelto (`Change / Vuelto`) y quede impresa como renglón independiente en el ticket térmico de `80mm` y en `com_orders.custom_fields`.

---

## 6. Operación Binacional (Empresas con Sedes en EE. UU. y Venezuela)

Si una misma empresa opera sucursales en ambos países (por ejemplo, **`Miami HQ`** en EE. UU. y **`Sucursal Caracas`** en Venezuela):

1. Define la configuración base de la empresa en **`Alcance: Toda la Empresa`**.
2. Cambia el interruptor a **`Override por Sucursal`**, selecciona **`Miami HQ`** y aplica la plantilla **`United States (US)`** (`USD` único, `Sales Tax`, inglés).
3. Selecciona **`Caracas`** (o déjala heredando **`Venezuela (VE)`**) con `USD/VES`, `BCV`, `IVA 16%/8%/0%`, `IGTF 3%` (si aplica) y español.
4. Cada vez que un usuario cambia de sucursal en el selector superior del header, el POS adapta monedas, impuestos, métodos de pago, propinas e idioma en `0 ms`.

---

## 7. Guía Diaria Rápida de Caja (2 Pasos) — Referencia Imprimible (`/demo-sop`)

1. **Escanear o tocar productos (`[F2]`):** Si un código de barras no existe, presiona `Enter` para crearlo al vuelo (`PosQuickProductModal`) con su clase fiscal. Toca el botón **`Cant:` (`Qty:`)** en cualquier línea para ajustar cantidades con el teclado táctil.
2. **Paso 1 — Registrar Pago (`[F10]`):**
   - *(Si Propinas está activo)* Elige `No Tip`, `15%`, `18%`, `20%` o monto libre.
   - Marca uno o varios métodos de pago y presiona **`Restante` / `Remaining`** para cuadrar el saldo al centavo (o usa **`Cobro Express`** para cliente anónimo en 1 clic).
   - Presiona **`Confirmar Pago → Paso 2`**. Si modificas el carrito antes de imprimir, el ticket vuelve automáticamente a **`Pendiente de Pago`** para evitar cobros incompletos.
3. **Paso 2 — Confirmar Recibo y Cliente:**
   - **En Venezuela (`VE`):** Busca por `Cédula / RIF`, usa **`Contribuyente Anónimo (V-00000000-0)`** en 1 clic o registra al cliente al instante.
   - **En EE. UU. (`US`):** Busca por `Phone / Email / EIN`, elige **`Walk-in Customer`** en 1 clic o activa **`Tax-Exempt`** con # de certificado si aplica.
   - Presiona **`Confirmar e Imprimir Recibo`** (`80mm`). Para reimprimir en cualquier momento usa **`Último Recibo`**.
4. **Cierre de Turno (`Reporte Z`):** Presiona **`Cerrar Caja`**, declara el efectivo contado (`USD` en US; `USD + VES` en VE) y revisa el cuadre exacto esperado vs. contado.
