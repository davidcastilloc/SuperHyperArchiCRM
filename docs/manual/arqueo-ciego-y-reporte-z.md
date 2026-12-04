# Manual de Usuario — Arqueo Ciego de Caja (`Blind Cash Count`) y Reporte Z (`80mm`)

Esta guía describe cómo configurar, ejecutar y auditar el **Arqueo Ciego de Caja** y el **Reporte Z térmico (80mm)** en `SuperHyperArchiCRM` para operaciones en **Estados Unidos (`US`)**, **Venezuela (`VE`)** y **Global**.

---

## 1. Dónde configurar las reglas de seguridad (`App Store & Región`)

1. Ve a **PLATAFORMA → App Store & Región → Comercio Regional y Pagos**.
2. En la tarjeta **4. Arqueo Ciego, Tolerancia y Localización** (editable por empresa o por sucursal mediante **Override Sucursal**) configura:
   - **Modo Ciego (`Blind Mode`):** oculta el saldo esperado del sistema hasta confirmar el cierre definitivo del turno.
   - **Guardia de Reconteo / Descuadre:** si al cerrar hay diferencia superior a la tolerancia, el servidor frena el cierre (`409`) y ofrece reconteo antes de bloquear el turno.
   - **Tolerancia de Descuadre (`USD` / moneda base):** margen permitido en centavos (por ejemplo `0.00` estricto o `1.00`) antes de exigir justificación.
   - **Motivo Obligatorio en Descuadre:** solicita una observación del cajero (ej. pago de mensajero o vuelto menor).
   - **PIN de Supervisor en Descuadre (Opcional):** exige un **PIN de piso (4 dígitos)** válido de un supervisor o delegación activa para autorizar el cierre con diferencia.
3. Haz clic en **Save to CONFIG_KV (0 ms Hot-Switch)** para aplicar el cambio en vivo sin reiniciar el sistema.

---

## 2. Cómo realizar el Arqueo Ciego al cerrar caja (`4A`)

1. En **OPERACIÓN PRINCIPAL → POS · Ticket de Venta**, pulsa **Cierre Z** (o **Z-Report** en inglés).
2. Verás la insignia **`Modo Ciego · Esperado Oculto`**: en ningún momento se muestra cuánto dinero espera el sistema mientras cuentas.
3. Selecciona la pestaña de la moneda activa (`Efectivo USD ($)` y, en modo bimonetario, `Efectivo VES (Bs)`), o alterna a **Monto Directo** si cuentas un sobre cerrado:
   - Toca cada denominación de billete o moneda (`$100`, `$50`, `$20`, ..., `25¢`, `10¢`, `5¢`, `1¢` o billetes `Bs.`) y ajusta con **`−` / `+`** o digitando la cantidad en el teclado táctil derecho.
   - El sistema calcula el **Total Declarado (Ciego)** con precisión exacta sin decimales flotantes.
4. Escribe una nota en **Observaciones** si corresponde y pulsa **Cerrar Turno y Revelar Reporte Z**.

---

## 3. Paso de Seguridad ante Descuadre (`4B`)

Si la diferencia entre lo contado y lo esperado supera la tolerancia configurada:

1. El turno **permanece abierto** y aparece la tarjeta ámbar de verificación (aún sin revelar cuánto faltó o sobró, para proteger el arqueo ciego).
2. El cajero tiene dos opciones:
   - **Recount Drawer / Recontar:** vuelve al contador manteniendo intactas las denominaciones ya ingresadas para revisar billetes o monedas.
   - **Confirmar y Bloquear Reporte Z:** ingresa el motivo requerido (y el **PIN de Supervisor** de 4 dígitos si está activo en configuración) y confirma el cierre definitivo.

---

## 4. Reporte Z Post-Cierre e Impresión Térmica 80mm (`4C`)

Una vez bloqueado el cierre, se muestra el **Reporte Z**:

- **Encabezado:** Total de tickets emitidos, duración exacta del turno y estado (`Cuadrado ✓`, `Descuadre Aprobado` o `Descuadre`).
- **Reconciliación por Moneda:** `Fondo Inicial | Ventas | Gastos | Esperado | Contado | Diferencia` filtrado únicamente a las monedas activas de la región/sucursal.
- **Desglose por Método de Pago y Denominaciones:** totales vendidos por efectivo, tarjeta, Pago Móvil, Zelle, etc., junto al resumen exacto de billetes declarados y quién aprobó por PIN.
- **Impresión 80mm:** usa **`Imprimir 80mm`** (navegador), **`USB/Serial`** (puerto directo WebSerial ESC/POS) o descarga **`.bin`** listo para impresora térmica.
