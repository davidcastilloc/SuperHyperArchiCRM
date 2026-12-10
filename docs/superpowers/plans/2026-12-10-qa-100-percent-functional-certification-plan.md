# Plan de Certificación QA 100% Funcional, Regresión y Sellado Visual (`SuperHyperArchiCRM`)

**Fecha:** 2026-12-10  
**Objetivo:** Validar al 100% cada módulo, ruta SPA (`39` rutas), preset vertical (`9`), pack regional (`5`), invariante de seguridad/moneda (`BigInt` / Zero-Trust), vista responsiva (`1280×800` desktop y `360×780` móvil), idioma (`ES | EN`), tema (`Light | Dark`) y cierre de sellado `FROZEN (v1)` pendiente en pantallas `#8`, `#9` y `#10`.

---

## 1. Estrategia de Aislamiento de Entorno (Cero Datos Sucios en Producción)

La base de datos de producción `shac-pc911itglobal` (`ten_pc911itglobal`) se entregó limpia con `0` registros de prueba. Toda prueba que cree o mute datos se ejecuta en el sandbox local efímero:

1. **Sandbox Local Efímero (Pruebas Mutadoras E2E + `/browser`):**
   - Compilar SPA: `pnpm --filter @shac/web-spa build`
   - Levantar Worker + D1 + `BranchInventoryDO` locales: `pnpm --filter @shac/node-worker exec wrangler dev --local --port 8787`
   - Ejecutar la certificación por olas (Olas 1–10) en Chrome CDP (`/browser`) a `1280×800` y `360×780`.
2. **Producción (`https://crm.pc911itglobal.com` — Solo Lectura / No Destructivo):**
   - Smoke automatizado no destructivo: `pnpm qa:preflight` (con `SHAC_QA_PIN` efímero en variable de entorno, sin persistencia en disco ni mutaciones; revoca la sesión vía `/api/auth/logout` al finalizar).
   - Validación visual de carga inicial (`/auth`, login real y estado limpio de módulos sin crear registros demo).

**Criterio Global de Aprobación por Caso:**
- HTTP `200`/`201` esperado (o `400`/`401`/`403`/`409`/`422`/`426` en guardias negativas).
- `0` errores en consola del navegador (`console.error`), `0` excepciones no capturadas (`pageerror`) y `0` respuestas `5xx`.
- `0px` de desbordamiento horizontal (`scrollWidth <= clientWidth`) tanto en `1280×800` como en `360×780`.
- Regla Zero-Trust + Receipt-Driven Development: toda falla detectada se corrige en raíz con test TDD antes de sellar.

---

## 2. Matriz de Certificación en 10 Olas (`31` Casos Funcionales)

### Ola 1 — Acceso Operativo, IAM Multi-Sucursal, PIN Configurable `4|6` y Audit Ledger (`/auth`, `/iam-admin`, `/audit-logs`)
- **QA-1.1 Login Bimodal & PIN 4 Dígitos por Defecto:** Abrir `/auth` sin sesión → confirmar selector de sucursal centrado (`Casa Matriz`), 4 ranuras PIN visibles por defecto (`pinLength = 4`), login por correo+contraseña (`200`) y logout limpio (`POST /api/auth/logout`).
- **QA-1.2 Conmutador PIN 4 ↔ 6 en Caliente y Creación de Personal:** En `/iam-admin`, alternar `PIN Acceso` a `6 dígitos`, crear un cajero con PIN de 6 dígitos (`role = Cajero POS`), emitir un PIN de delegación de 6 dígitos (`SESSION_KV`), verificar autenticación dual en `/auth` y restaurar `PIN Acceso` a `4 dígitos`.
- **QA-1.3 Techo Jerárquico `orgPath`, API Keys y Hash-Chain SHA-256:** Crear sucursal hija, intentar autenticar usuario restringido contra sucursal hermana (`403`), generar API Key y verificar en `/audit-logs` que el stream responde válido sin roturas de cadena `SHA-256` (`POST /api/audit-chain/verify`).

### Ola 2 — App Store Camaleón, 9 Presets Verticales, 5 Region Packs y Tema Dual (`/app-store`)
- **QA-2.1 Switch de Presets (`replace` vs `merge`):** Alternar entre `retail-pos`, `clinic-practice`, `legal-psa`, `hospitality-pms`, `property-condo`, `distro-wms`, `tech-service`, `industrial-gate` y `omni-enterprise`, verificando filtrado inmediato del sidebar, cambio de vocabulario (`Cliente/Paciente/Huésped`) y restauración de módulos.
- **QA-2.2 5 Region Packs & Override por Sucursal (`CONFIG_KV` 0 ms):** Probar plantillas `VE` (dual `USD/VES`, BCV, IVA `16%/8%/0%`), `US` (`USD`, `Sales Tax`, `Propinas`), `CO` (`COP`, `IVA 19%`), `MX` (`MXN`, `IVA 16%`) y `Global` (`USD/EUR`), aplicando un override específico a una segunda sucursal y validando limpieza con `Clear Branch Override`.
- **QA-2.3 Idioma `ES | EN`, Tema `Light | Dark` y Densidad Bimodal:** Alternar `HeaderLocaleSwitch` (`ES` ↔ `EN`) y tema claro/oscuro confirmando contraste WCAG, cero desbordes a `360px` y persistencia en `localStorage`.

### Ola 3 — CRM 360°, Contactos, Deals Kanban/Mapa, Agenda, Portal y Formularios Públicos (`/parties`, `/deals`, `/tasks`, `/portal`, `/forms`, `/f/$slug`)
- **QA-3.1 Directorio 360° & Verificación de Conflictos:** Crear empresa y contacto, registrar enlaces e interacciones, y probar `POST /api/customers/conflict-checks`.
- **QA-3.2 Deals Kanban/Mapa & Agenda de Tareas:** Crear oportunidad en `/deals`, mover etapa en Kanban, verificar latitud/longitud si aplica en vista mapa y gestionar tareas en `/tasks`.
- **QA-3.3 Portal Confidencial & Formulario Público Externo:** Crear formulario en `/forms`, abrir `/f/$slug` sin sesión validando `<ExternalPortalShell>` sin fuga del ERP interno, enviar respuesta y auditar en `/portal` que registros confidenciales no se filtran.

### Ola 4 — Estudio de Catálogo 5-Capas, Tasas, Etiquetas Code128, Promociones y Custom Fields (`/catalog`, `/categories`, `/promotions`, `/custom-fields`)
- **QA-4.1 Producto 5-Capas & Motor de Precios Dual-Currency:** Crear SKU con clase fiscal e inventario FEFO, actualizar tasa BCV en línea, cotizar precio multi-moneda e imprimir lote de etiquetas térmicas `Code128` desde `/catalog` (`CatalogSkuInspectorCard`).
- **QA-4.2 Variantes Multi-Empaque UOM & Promociones:** Configurar empaque Caja×12 con porcentaje de ahorro en `/categories` y cupón de descuento en `/promotions`, verificando descuento aplicado en cotización.
- **QA-4.3 Campos Custom `v_cf_*` (`CustomFieldsSection`):** Definir atributo custom en `/custom-fields`, validar vista previa de DDL (`ALTER TABLE ... VIRTUAL`), guardar valor en un cliente/producto y filtrar por él sin pérdida tras recargar.

### Ola 5 — GeorginaPOS Táctil, Kiosco SmartCheck y Arqueo Ciego Reporte Z (`/pos`, `/kiosk/price-check`)
- **QA-5.1 Apertura de Turno, Escáner HID, Leylan `F8` y Edición `VirtualKeypad`:** Abrir turno, buscar/escanear SKU, ajustar cantidad por teclado táctil, crear producto rápido al vuelo, aparcar ticket (`F8`) y recuperarlo.
- **QA-5.2 Cobro Guiado en 2 Pasos (`BigInt`, Propinas, `IGTF 3%`, `Tax-Exempt`):** Probar método mixto con cálculo exacto `Restante`, activar propina pre-impuesto y recargo `IGTF 3%` (en `VE`), validar exoneración con certificado en Paso 2 y retroceso limpio si cambia el total.
- **QA-5.3 Kiosco SmartCheck `10s` & Arqueo Ciego Z `80mm`:** Abrir `/kiosk/price-check` verificando bloqueo con salida por PIN de 4 dígitos; luego cerrar turno con Arqueo Ciego (saldos esperados ocultos), provocar `409 VARIANCE_CONFIRMATION_REQUIRED`, superar Guardia de Descuadre con motivo + PIN supervisor y verificar Reporte Z (`Print` + `.bin` ESC/POS `80mm`).

### Ola 6 — WMS FEFO, Topología Code128, Flota e-POD `360px` y EUDR (`/wms`, `/wms-locations`, `/labels-fleet`, `/eudr`)
- **QA-6.1 Recepción GS1-128 & Semáforo FEFO en `BranchInventoryDO`:** Escanear etiqueta GS1-128 `(01)(10)(17)`, verificar orden FEFO #1, ejecutar `transfer-lot` entre bins y `quarantine-lot` bidireccional comprobando bloqueo `409` en lotes vencidos y emisión por WebSocket.
- **QA-6.2 Topología Code128, Picking Doble Partida & Importador CSV:** Alternar estado/temperatura fría de bin en `/wms-locations`, procesar picking parcial generando Backorder automático y probar importación CSV masiva.
- **QA-6.3 Despacho Flota e-POD en `360×780` & Trazabilidad EUDR (`/labels-fleet`, `/eudr`):** Validar rechazos `422 COLD_CHAIN_REQUIRED` y `422 VEHICLE_CAPACITY_EXCEEDED`, completar e-POD con GPS + firma digital canvas sin desborde en `360px`, y auditar registro EUDR.

### Ola 7 — Malla B2B Federada, Buffer 24h, Cotizaciones PDF y Órdenes Multicanal (`/integrations`, `/quotes`, `/quote/$orderNumber`, `/orders`)
- **QA-7.1 Evaluador de Reabastecimiento & Buffer 24h:** En `/integrations`, encolar ítems al buffer 24h, ejecutar consolidación o despacho urgente (`ORD-MESH-*`) y revisar conectores sin mezcla de registros.
- **QA-7.2 Cotización B2B, Link Público & Conversión 1-Clic (`/quotes`, `/quote/$orderNumber`):** Emitir cotización, abrir su URL pública sin sesión (`ExternalPortalShell`), validar vista de impresión PDF y convertirla a orden en `/orders`.
- **QA-7.3 Órdenes Multicanal & Transición a WMS:** Filtrar por canal (`POS`, `Wholesale B2B`, `B2B Mesh`), avanzar estado hasta `fulfilled` y comprobar acceso directo hacia picking WMS.

### Ola 8 — Hotelería PMS, Espacios y Condominio Split-Rent (`Screen #8` → Objetivo Sellado `FROZEN v1`) (`/spaces`, `/leases`)
- **QA-8.1 Rack PMS, Reservas y Housekeeping:** Crear/reservar unidad en `/spaces`, ejecutar transición `DIRTY -> CLEANING -> INSPECTED -> AVAILABLE`, verificar cálculo entero de folio y ausencia de doble reserva concurrente.
- **QA-8.2 Condominio, Leases `10000 bps`, Votaciones y Pases QR:** Crear contrato verificando suma exacta `10000 bps`, registrar votación vecinal y emitir pase QR; auditar `1280×800` + `360×780` + `ui-freeze-guard.test.ts` para sellar **`Screen #8`**.

### Ola 9 — Clínica EHR, Legal IOLTA y Reclamos RMA (`Screen #9` → Objetivo Sellado `FROZEN v1`) (`/clinical-ehr`, `/cases`, `/legal-hub`, `/claims`)
- **QA-9.1 Clínica EHR, AI Scribe SOAP, eRx y Scrubber RCM 837:** Registrar signos vitales, dictado SOAP con Workers AI, receta eRx y auditoría de reclamo en `/clinical-ehr` y `/cases`.
- **QA-9.2 Legal Dockets, e-Discovery Bates, Escrito IA & Trust IOLTA:** Sellar evidencia con código Bates y SHA-256, redactar escrito IA, validar guarda anti-sobregiro `Trust >= 0` en `/legal-hub`.
- **QA-9.3 Mesa de Servicios & RMA (`/claims`):** Crear orden de trabajo y reclamo RMA, transicionar hasta `COMPLETED` y auditar layout `1280×800` + `360×780` para sellar **`Screen #9`**.

### Ola 10 — Seguridad Helios IoT (`Screen #10`), Finanzas GAAP, Staff/PSA, Automatización, IA, MCP y Offline (`/physical`, `/finance`, `/staff`, `/projects`, `/automation`, `/workflows`, `/demo-sop`, `/mcp`)
- **QA-10.1 Garita Helios IoT (`Screen #10` → Sellado `FROZEN v1`):** Emitir pase QR temporal (`SHA-256`), registrar placa LPR, clip en R2 y alerta de tamper en `/physical`; auditar densidad táctil `56px` en `1280×800` y `360×780`.
- **QA-10.2 Contabilidad GAAP & Staff/PSA (`/finance`, `/staff`, `/projects`):** Contabilizar asiento comprobando `Débito = Crédito`, ejecutar conciliación, aprobar hojas de horas y proyectos PSA.
- **QA-10.3 Reglas, Workflows Visuales, Simulador Demo, IA, MCP y Offline:** Validar `/automation`, `/workflows`, ejecución guiada en `/demo-sop`, asistente IA (`AiAssistantDrawer` conectado a `env.AI`), endpoint `/mcp` (herramienta `audit_verify_hash_chain`), y cola offline IndexedDB con resincronización y cuarentena `409`/`422`.
