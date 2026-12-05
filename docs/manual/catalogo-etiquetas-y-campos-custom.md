# Manual Operativo · Catálogo Maestro, Etiquetas Dual-Currency & Campos Custom (`v_cf_*`)

Este módulo unifica la gestión de SKUs, el motor tarifario 5-capas, la emisión de habladores térmicos con código de barras **Code128** y la extensión segura de tablas SQLite/D1 sin migraciones destructivas.

---

## 1. Catálogo Maestro, Tarifas y Etiquetas (`/catalog`)

1. **Tasa BCV / Tipo de Cambio Inline:** En perfiles bimonetarios (`VE`), ajusta la tasa oficial en la barra superior (`BCV`) y pulsa **Fijar Tasa** (`POST /api/catalog/rates`). Todo cálculo de conversión usa aritmética entera (`rateMicros`).
2. **Creación y Edición de SKUs (`+ Nuevo Producto` / `Editar SKU`):**
   - Registra `SKU`, `GTIN / EAN`, `Categoría`, `Precio Base`, `Costo`, **Clase Fiscal** (`IVA General 16%`, `IVA Reducido 8%`, `Exento 0%` o tasa personalizada US) y **Modo de Rastreo** (`Estándar` vs `FEFO · Lote + Vence`).
   - Los atributos configurados para `cat_products` aparecen automáticamente en el formulario y se persisten en `customFields`.
3. **Inspector de SKU & Motor 5-Capas:** Al hacer clic sobre cualquier fila de la tabla, el panel derecho muestra en tiempo real:
   - **Cotización Motor 5-Capas:** Precio base, costo, margen bruto (alerta ámbar si está por debajo del piso recomendado `15%`), **Omnibus 30d** (precio mínimo en los últimos 30 días) y total `Neto + Impuesto`.
   - **Estudio de Etiquetas Dual-Currency:** Elige plantilla (`Hablador Dual`, `Térmica 28×18`, `QR Activo`), ajusta la cantidad de copias y pulsa **Imprimir Lote Etiquetas** para guardar la instantánea con `rateMicrosSnapshot` vía `POST /api/catalog/labels/batches`.

---

## 2. Taxonomía, Variantes Multi-Empaque & Promociones (`/categories` y `/promotions`)

- **Categorías, Marcas & Diccionarios:** Organiza líneas de negocio con código único y estado activo/inactivo.
- **Variantes Multi-Empaque (UOM):** Asocia presentaciones (`Caja x 12`, `Blíster x 10`, `Bulto x 24`) a un Producto Padre y fija un precio override; la tabla calcula automáticamente el porcentaje de ahorro frente al precio lineal por unidad.
- **Promociones & Cupones:** Crea códigos de descuento (`APERTURA15`, `VIP10`) con límite máximo de redenciones integrado al motor de precios 5-capas y a la caja POS.

---

## 3. Campos Personalizados `v_cf_*` (`/custom-fields`)

Permite añadir atributos propios por tenant sobre `cat_products`, `crm_parties` e `iam_organizations` aplicando DDL **Expand-Only** en SQLite/D1:

1. Selecciona la **Tabla Troncal**, define una clave `snake_case` (ej. `registro_sanitario`) y su tipo (`text`, `number`, `boolean`, `date`, `select`).
2. Marca **Generar columna virtual indexada** para visualizar en tiempo real el comando exacto `ALTER TABLE ... GENERATED ALWAYS AS (json_extract(custom_fields, '$.clave')) VIRTUAL;` + `CREATE INDEX IF NOT EXISTS ...`.
3. Al guardar (`Guardar Campo e Indexar en D1`), la columna virtual B-Tree queda activa sin alterar las migraciones congeladas (`0001..0008`) y se renderiza dinámicamente en formularios.
