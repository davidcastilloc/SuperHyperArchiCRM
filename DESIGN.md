# DESIGN.md — Design System de SuperHyperArchiCRM

- **Versión:** 2.3.0
- **Documentos Compañeros:** `SPEC.md` (v2.3.0), `DATA_MODEL.md` (v2.3.0) y `AGENTS.md` (v2.3.0)
- **Herramientas de Destino:** [Google Stitch](https://stitch.withgoogle.com/) ([Stitch Agent Skills](https://github.com/google-labs-code/stitch-skills)), Google Antigravity 2.0, `@shac/ui` (`packages/ui`) y `apps/web-spa`
- **Stack Frontend Real (`package.json`):** **React 19 + Vite 6 + [TanStack Router](https://tanstack.com/router/latest/docs/overview) + [TanStack Query (`offlineFirst` + `idb-keyval`)](https://tanstack.com/query/latest/docs/framework/react/guides/network-mode) + [Tailwind CSS v4 (`@theme inline` + `tw-animate-css`)](https://tailwindcss.com/) + `lucide-react` + Hono RPC (`hc<AppType>`)** con tokens compatibles con `shadcn/ui` (`new-york`) y primitivas propias sin dependencias pesadas de runtime.

---

## 1. Dirección Visual y Concepto

- **Estética y tono:** *Precisión Industrial Táctil* (*Industrial Tactile Precision*). Combina la claridad inmediata libre de ruido de una caja registradora moderna con la densidad estructurada de los tokens `shadcn/ui` (`new-york`), evitando degradados decorativos, sombras difusas excesivas o tarjetas infladas.
- **Modo de color:** `Adaptativo` controlado por clase `.dark` (`color-scheme: light | dark` en `packages/ui/src/styles/globals.css`):
  - `Light` (Predeterminado en mostradores POS iluminados, consultorios y pisos de recepción WMS con luz cenital intensa).
  - `Dark` (Optimizado para turnos nocturnos, garitas de seguridad LPR, monitoreo continuo del Control Plane y ahorro de batería en tablets o colectores de mano).
- **Plataforma y densidad bimodal (`data-density`):** Una misma SPA en React 19 + Vite responde a dos ergonomías físicas distintas mediante el atributo `data-density` y la variante `@custom-variant touch`:
  - **Modo Táctil (`data-density="touch"`, POS, Kiosco `SmartCheck`, Colector Móvil WMS y Consola de Garita):** Controles con altura mínima `min-h-12` (`48x48px`, `56px` en teclado numérico `PosVirtualKeypad`, apertura de portón y cierre de venta), lectura a brazo extendido (`60–80 cm`) y operación híbrida dedo + lector de barras HID + teclas `F1–F12`.
  - **Modo Operativo Denso (`data-density="compact"`, Consola WMS, CRM, PMS Hotelero, Condominios, Estación Clínica/Legal, Servicios Técnicos, Control Plane y Hub B2B):** Basado en `DataTable` virtualizable (`computeVirtualWindowSlice`), `FilterBar`, `SavedViewsBar`, `SegmentedTabs` y `CommandPalette` (`Cmd/Ctrl + K`).

---

## 2. Tokens de Color

Valores deterministas de alto contraste (WCAG AA/AAA) definidos en `packages/ui/src/styles/globals.css` y listos para Google Stitch:

| Token Semántico | Rol en POS, WMS, Verticales y Control Plane | Modo Claro (`:root`) | Modo Oscuro (`.dark`) |
| :--- | :--- | :--- | :--- |
| `--background` | Lienzo base de aplicación detrás de paneles | `#f6f7f9` | `#0c0e12` |
| `--card` / `--surface` | Tarjetas `Card`, `DataTable` WMS, *Room Rack* y grilla POS | `#ffffff` | `#141820` |
| `--popover` | Ticket activo POS, modales de arqueo y cajón `AiAssistantDrawer` | `#ffffff` | `#1c222d` |
| `--secondary` / `--muted` | Fondos de filtros, `SegmentedTabs` y filas alternas | `#eceef2` | `#1c222d` / `#0f131a` |
| `--border` | Divisores estructurales `1px` y bordes de contenedores | `#e2e8f0` | `#262e3d` |
| `--input` | Borde de controles de formulario e inputs | `#cbd5e1` | `#334155` |
| `--foreground` | Títulos, nombres de producto/tercero y montos monetarios | `#0f172a` | `#f1f5f9` |
| `--muted-foreground` | Etiquetas `Label`, metadatos de sucursal y cabeceras de tabla | `#475569` | `#94a3b8` |
| `--primary` (`--primary-hover`) | Navegación activa, anillo `--ring` de escáner y CTA WMS/CRM | `#2563eb` (`#1d4ed8`) | `#60a5fa` (`#3b82f6`) |
| `--sidebar` / `--sidebar-accent` | Fondo y estado activo de `ShacSidebar` | `#ffffff` / `#f1f5f9` | `#141820` / `#1c222d` |
| `--checkout` | Acción primaria de cobro POS (`Cobrar / Emitir Ticket`) | `#059669` | `#34d399` |
| `--status-success` (`-bg` / `-text` / `-border`) | Nodo en línea, habitación libre, lote vigente (> 90 días) | `#059669` (`#ecfdf5` / `#065f46` / `#a7f3d0`) | `#34d399` (`#062e22` / `#a7f3d0` / `#047857`) |
| `--status-warning` (`-bg` / `-text` / `-border`) | POS Offline con cola, lote FEFO (< 30 días), cuota D1 > 75% | `#d97706` (`#fffbeb` / `#92400e` / `#fde68a`) | `#fbbf24` (`#332107` / `#fde68a` / `#b45309`) |
| `--destructive` / `--status-error` (`-bg` / `-text` / `-border`) | Sin stock, lote vencido/cuarentena, plazo fatal vencido, descuadre | `#dc2626` (`#fef2f2` / `#991b1b` / `#fecaca`) | `#f87171` (`#381012` / `#fecaca` / `#b91c1c`) |
| `--status-federation` / `--status-info-*` | Hub Federado B2B, nodos `did:shac:*` y *Proposal Cards* IA | `#4f46e5` (`#eef2ff` / `#3730a3` / `#c7d2fe`) | `#818cf8` (`#1e1b4b` / `#c7d2fe` / `#4338ca`) |
| `--status-neutral-*` | Estados neutros, borradores e historial | `#f1f5f9` / `#334155` / `#e2e8f0` | `#1c222d` / `#cbd5e1` / `#262e3d` |

> **Regla de contraste:** En texto pequeño (`text-xs` / `StatusBadge`) nunca uses `--status-warning` (`#d97706`) directo sobre blanco; usa siempre el par `--status-warning-text` (`#92400e`) sobre `--status-warning-bg` (`#fffbeb`).

---

## 3. Tipografía y Escala

- **Fuente UI principal:** `"Plus Jakarta Sans", "Inter", system-ui, -apple-system, sans-serif`.
- **Fuente datos / SKUs / moneda / lotes / expedientes:** `"JetBrains Mono", ui-monospace, SFMono-Regular, monospace` aplicando obligatoriamente `tabular-nums` (`font-variant-numeric: tabular-nums`) en precios (`basePriceMinor`), tasas cambiarias, cantidades de *bins*, conteos regresivos FEFO, números de serie, placas vehiculares y relojes de turno.
- **Carga Offline-First:** Dado que el POS y el colector WMS operan sin conexión (`offlineFirst`), las fuentes deben servirse localmente (empaquetadas en `apps/web-spa` vía `@fontsource` o `public/fonts`) con fallback limpio a `system-ui` / `ui-monospace`, sin bloquear el primer render en CDNs externos.
- **Escala tipográfica y utilidades:**
  - `11px / 16px` (`@utility text-overline`, `letter-spacing: 0.04em`): Etiquetas de sección en `SectionHeader` y `ShacSidebar`.
  - `12px / 16px` (`text-xs`): `StatusBadge`, atajos `F1–F12`, códigos `ZONA-PASILLO-BIN` y fechas de lote.
  - `14px / 20px` (`text-sm`): Cuerpo estándar en `DataTable`, formularios, expedientes clínicos/legales y órdenes técnicas.
  - `16px / 24px` (`text-base`): Cuerpo táctil en tarjetas POS y líneas del carrito de mostrador.
  - `20px / 28px` (`text-xl`): Títulos de vista activa, encabezados de pago y KPIs secundarios.
  - `28px / 34px` (`text-2xl`, semibold): Subtotales, cambio a entregar en caja y contadores de recepción ASN.
  - `36px / 40px` (`text-4xl`, bold monoespaciado): **Gran Total a Cobrar** en el panel derecho del POS y precio principal en Kiosco `SmartCheck`.

---

## 4. Geometría, Layout, Elevación e Impresión

- **Unidad base de espaciado:** Múltiplos estrictos de `4px` (`4px`, `8px`, `12px`, `16px`, `24px`).
- **Radio de bordes (`--radius: 0.5rem`):**
  - `--radius-sm` (`6px`): insignias y badges.
  - `--radius-md` (`8px`): inputs, botones densos y filas interactivas.
  - `--radius-lg` (`12px`): tarjetas `KpiCard` y paneles.
  - `--radius-xl` (`16px`): modales (`PosTenderModal`, `ThermalReceiptModal`) y drawers.
- **Escala de elevación (`--shadow-*`):** `--shadow-xs` (controles), `--shadow-sm` (tarjetas en reposo), `--shadow-md` (popovers/dropdowns) y `--shadow-lg` (modales y `CommandPalette`), con opacidad calibrada por tema (`rgb(15 23 42 / ...)` en claro y `rgb(0 0 0 / ...)` en oscuro).
- **Reglas de impresión (`@media print`):** Oculta automáticamente `[data-slot="app-shell-sidebar"]`, `[data-slot="app-shell-header"]` y `.no-print`, y fuerza fondo `#ffffff` y altura automática en `[data-slot="app-shell-main"]` para tickets térmicos y reportes.
- **Breakpoints responsivos y superficies objetivo:**
  - `360px – 639px` (Colector portátil Android WMS / App móvil EVV y e-POD): Una sola columna vertical centrada en tarea única (*Scan -> Confirm -> Next*).
  - `640px – 1023px` (Tablet vertical / Kiosco `SmartCheck`): Carrito POS en panel inferior o visor de precios autoatendido con autocierre en 10s.
  - `1024px – 1279px` (Terminal táctil POS `1024x768` / Tablet de Garita LPR): División fija **62% Catálogo + Buscador FTS5** a la izquierda y **38% Ticket Activo + Cobro** a la derecha con scroll independiente (`no-scrollbar` opcional).
  - `1280px+` (Escritorio WMS, PMS, Clínica, Bufete, Control Plane y Hub B2B): `ShacSidebar` colapsable, cabecera contextual (`ShacAppShell`) y panel lateral de inspección.

---

## 5. Integración en `@shac/ui` (`packages/ui`) y `apps/web-spa`

La fuente de verdad CSS vive en `packages/ui/src/styles/globals.css` (exportada como `@shac/ui/globals.css`). Todo componente nuevo debe respetar:
1. Tokens definidos en `:root`, `.dark` y `@theme inline` de `packages/ui/src/styles/globals.css` (incluyendo `--status-*-bg/text/border/icon`, `--sidebar*`, `--shadow-*` y `--radius-*`).
2. `@source "../components";` para que Tailwind v4 escanee las clases de `@shac/ui`.
3. React 19 nativo (`ref` como prop estándar, **sin** `React.forwardRef`) y atributos `data-slot="..."` para hooks de estilo e impresión.

### Inventario Real de Primitivas en `@shac/ui` y `apps/web-spa`

| Concepto de Diseño | Implementación Real en el Repo | Ubicación |
| :--- | :--- | :--- |
| Shell de aplicación y barra lateral | `ShacAppShell` (auto-colapso a rail `64px` en `data-density="touch"`), `ShacSidebar`, `SyncStatusPill` | `packages/ui/src/components/ShacAppShell.tsx`, `ShacSidebar.tsx` |
| Portal externo (clientes/residentes) | `ExternalPortalShell` | `packages/ui/src/components/ExternalPortalShell.tsx` |
| Acceso bimodal + PIN de sucursal | `AuthBranchGate` | `packages/ui/src/components/AuthBranchGate.tsx` |
| Tablas densas, filtros y vistas | `DataTable` (`computeVirtualWindowSlice`), `FilterBar`, `SavedViewsBar` | `packages/ui/src/components/DataTable.tsx`, `FilterBar.tsx`, `SavedViewsBar.tsx` |
| Navegación rápida y pestañas | `CommandPalette` (`Cmd/Ctrl + K`), `SegmentedTabs`, `SectionHeader`, `PageHeader` | `packages/ui/src/components/CommandPalette.tsx`, `SegmentedTabs.tsx`, `SectionHeader.tsx` |
| KPIs, gráficas y estados | `KpiCard`, `StatusBadge`, `TimeSeriesChart`, `EmptyState`, `ViewErrorBoundary` | `packages/ui/src/components/KpiCard.tsx`, `StatusBadge.tsx`, `TimeSeriesChart.tsx` |
| Hardware POS / Impresión | `PosVirtualKeypad`, `BarcodeSvg` (`encodeCode128Bars`), `ThermalReceiptModal` (`encodeEscPosReceipt`) | `packages/ui/src/components/PosVirtualKeypad.tsx`, `BarcodeSvg.tsx`, `ThermalReceiptModal.tsx` |
| Copiloto IA | `AiCopilotBanner` + `AiAssistantDrawer` | `packages/ui/src/components/AiCopilotBanner.tsx`, `apps/web-spa/src/views/AiAssistantDrawer.tsx` |
| Campos dinámicos `cf_*` | `CustomFieldsSection` + `CustomFieldsView` | `apps/web-spa/src/views/CustomFieldsSection.tsx`, `CustomFieldsView.tsx` |
| Auditoría criptográfica | `AuditLogsView` (verificador Hash-Chain `SHA-256` multi-stream vía `/api/audit-chain/verify`) | `apps/web-spa/src/views/AuditLogsView.tsx` |

*(Nota: Al portar pantallas adicionales desde `../base/open-mercato/packages/ui` (MIT), seguir el protocolo de `AGENTS.md` §7.1: sustituir `next/link` por `@tanstack/react-router`, eliminar `forwardRef` y conectar al cliente `hc<AppType>` + TanStack Query).*

---

## 6. Reglas de Componentes, Resiliencia Offline y Vocabulario Camaleón

- **Persistencia Offline-First con TanStack Query + IndexedDB (`SyncStatusPill`):** El `QueryClient` (`apps/web-spa/src/lib/queryClient.ts`) usa `networkMode: 'offlineFirst'`, persistencia sobre `idb-keyval` y cola offline (`apps/web-spa/src/lib/offlineQueue.ts`). `SyncStatusPill` muestra: `En línea · Tiempo real` (verde), `Offline · X mutaciones en cola` (ámbar), `Sincronizando...` y `Revisión pendiente` (rojo).
- **Ergonomía Táctil Bimodal (`ShacAppShell`):** Cuando `data-density="touch"` está activo (`/pos`, `/kiosk/price-check`, `/physical`), `ShacAppShell` colapsa automáticamente `ShacSidebar` al rail de iconos de `64px` (`lg:w-16`), maximizando el lienzo útil `62% / 38%` en terminales `1024×768`.
- **Disciplina Barcode & Keyboard First y Flujo `GeorginaPOS` en 2 Pasos:** `useGlobalBarcodeHid()` (`apps/web-spa/src/lib/usePosScanner.ts`) captura ráfagas HID terminadas en `Enter` (incluyendo GS1-128) y despacha directo al carrito o abre `PosQuickProductModal` si el código no existe. Atajos reales de `PosView.tsx`: `F2 Buscar`, `F8 Espera`, `F9 Descuento` (10% al último ítem) y `F10 Cobrar`. El cobro sigue una máquina de estados de 2 pasos (`1. Registrar Pago` en `PosTenderModal` con checklist multi-método + botón `Restante` en enteros/`BigInt` + acción directa `Cobro Express` -> `2. Imprimir Recibo` en `PosConfirmReceiptModal` con búsqueda/alta `Cédula/RIF`, `Contribuyente Anónimo`, desglose SENIAT `16%/8%/0%` y reimpresión `Último Recibo`), revirtiendo automáticamente `paymentProcessed = false` si se edita el carrito antes de imprimir.
- **Verificador Multi-Stream `SHA-256` en `AuditLogsView`:** `AuditLogsView.tsx` permite seleccionar entre los 5 streams criptográficos (`finance:trust`, `finance:journal`, `clinical:soap`, `legal:docket`, `physical:tamper`) y ejecutar verificación de integridad vía `POST /api/audit-chain/verify`.
- **Semáforo Visual FEFO en Almacén y Farmacia:** Ordenamiento automático *First-Expired, First-Out* con `StatusBadge` en tonos `warning` (`FEFO #1 · Vence 18d`), `success` (`Vigente`) y `error` (`BLOQUEADO · Vencido / Cuarentena`, inseleccionable).
- **Adaptación Semántica por Perfil de Mercado (`useMarketVocabulary()` + `cf_*`):** Ningún componente `.tsx` escribe sustantivos fijos; consume `useMarketVocabulary()` (`apps/web-spa/src/lib/marketProfile.tsx`) (`Cliente` vs. `Paciente` vs. `Huésped` vs. `Residente` vs. `Representado`) y monta `<CustomFieldsSection />` dinámicamente.
- **Matriz obligatoria de estados:** Todo componente React 19 (`data-slot` sin `forwardRef`) contempla `default`, `hover`, `focus` (`focus-visible:ring-2`), `loading`, `offline-cached`, `empty` y `error`.

---

## 7. Inventario Maestro de Pantallas para Google Stitch (All-in-One)

| # | Pantalla Stitch | Vista Real en `apps/web-spa/src/views/` | Densidad | Estado |
| :--- | :--- | :--- | :--- | :--- |
| 1 | `Auth, Floor PIN & Delegation Gate` | `AuthPage.tsx` (`AuthBranchGate`) | Bimodal (`touch` PIN `56px` + `compact`) | `FROZEN (v1)` |
| 2 | `Catalog, Labels & Custom Fields Studio` | `CatalogView.tsx`, `CatalogSkuInspectorCard.tsx`, `CatalogProductFormPanel.tsx`, `catalogTableColumns.tsx`, `CatalogStructureView.tsx`, `CatalogPromotionsPanel.tsx`, `PromotionsView.tsx`, `CustomFieldsView.tsx`, `CustomFieldsSection.tsx` | `compact` | `FROZEN (v1)` |
| 3 | `Tactile Multi-Currency POS` (`VE` + `US` + `Global`) | `PosView.tsx`, `PosReceiptPanel.tsx`, `PosTenderModal.tsx`, `PosConfirmReceiptModal.tsx`, `PosLineQtyAndQuickProductModals.tsx`, `PosHoldOrdersModal.tsx`, `PosProModals.tsx` | `touch` (62% / 38%, rail `64px`) | `FROZEN (v1)` |
| 4 | `POS Blind Cash Count` | `PosCashClosingModal.tsx`, `PosReceiptPanel.tsx` | `touch` | `FROZEN (v1)` |
| 5 | `WMS & Fleet Console` | `WmsView.tsx`, `WmsFefoInspectorCard.tsx`, `WmsPickingWorkbench.tsx`, `WmsLocationsView.tsx`, `FleetDispatchPanel.tsx`, `LabelsAndFleetView.tsx` | `compact` (`1280×800`) + móvil `360px` (`touch`) | `FROZEN (v1)` |
| 6 | `Control Plane, Market App Store & Regional Commerce` | `AppStoreView.tsx`, `RegionalCommerceSettingsPanel.tsx`, `IamAdminView.tsx`, `AuditLogsView.tsx` | `compact` (`.dark` o `light`) | **`6A` `FROZEN (v1)`** |
| 7 | `B2B Mesh & Buffer 24h` | `IntegrationsHubView.tsx`, `B2bReorderEvaluatorCard.tsx`, `QuotesView.tsx`, `QuoteInspectorCard.tsx`, `SalesOrdersView.tsx`, `OrderInspectorCard.tsx` | `compact` (`1280×800`) + móvil `360px` | `FROZEN (v1)` |
| 8 | `Live Space Rack & Lease Desk` | `HospitalityPmsView.tsx`, `SpaceBookingAndFolioModal.tsx`, `SplitRentLeaseModal.tsx`, `CondoResidentHubView.tsx` | `compact` (`1280×800`) + móvil `360px` | `FROZEN (v1)` |
| 9 | `Case, EHR & RMA Workstation` | `ClinicalEhrView.tsx`, `ClinicalAiScribeModal.tsx`, `LegalPracticeView.tsx`, `ClaimsAndServicesView.tsx` | `compact` (`1280×800`) + móvil `360px` | `FROZEN (v1)` |
| 10 | `Tactile Gatehouse & Smart Locks Deck` | `HeliosSecurityView.tsx`, `HeliosPassAndLprModal.tsx`, `SmartCheckKioskView.tsx` | `touch` (`56px`) + móvil `360px` | `FROZEN (v1)` |

### 7.1 Registro de Pantallas Selladas (`FROZEN / IMMUTABLE`)

Las pantallas marcadas **`FROZEN (v1)`** quedaron verificadas en navegador real (`/browser` a `1280×800` y `360×780`), selladas en código por [`apps/web-spa/test/ui-freeze-guard.test.ts`](apps/web-spa/test/ui-freeze-guard.test.ts) y [`apps/web-spa/test/ui-freeze-screens-8-9-10.test.ts`](apps/web-spa/test/ui-freeze-screens-8-9-10.test.ts), y etiquetadas en los hitos Git **`ui-freeze-screens-1-3-4-5-6a`**, **`ui-freeze-screen-2-catalog-studio`** y **`ui-freeze-screen-7-b2b-mesh`**. Queda prohibido modificar su layout, densidad, contratos o copiar reglas CSS conflictivas sin petición explícita del usuario y re-verificación completa en `/browser`:

- **Shell Común (`FROZEN (v1)`):** `ShacAppShell.tsx`, `RootShellFrame.tsx`, `DashboardView.tsx`, `nav.ts`, `globals.css`.
- **#1 Auth & Gate:** `AuthPage.tsx`, `AuthBranchGate.tsx` (selector nativo único centrado sin parpadeo `/hq`).
- **#2 Catalog, Labels & Custom Fields Studio (`2A–2C`):** `CatalogView.tsx`, `CatalogSkuInspectorCard.tsx`, `CatalogProductFormPanel.tsx`, `catalogTableColumns.tsx`, `CatalogStructureView.tsx`, `CatalogPromotionsPanel.tsx`, `PromotionsView.tsx`, `CustomFieldsView.tsx`, `CustomFieldsSection.tsx`, `catalogHelpers.ts`, `catalogLocale.ts`.
- **#3 Tactile POS Multi-Moneda (`3A–3F`):** `PosView.tsx`, `PosTipAndHeaderStrip.tsx`, `PosReceiptPanel.tsx`, `PosTenderModal.tsx`, `PosConfirmReceiptModal.tsx`, `PosLineQtyAndQuickProductModals.tsx`, `PosHoldOrdersModal.tsx`, `PosProModals.tsx`.
- **#4 POS Blind Cash Count (`4A–4C`):** `PosBlindDenominationGrid.tsx`, `PosVarianceGateCard.tsx`, `PosZReportView.tsx`, `PosCashClosingModal.tsx`.
- **#5 WMS FEFO, Bins Code128 & Flota e-POD (`5A–5C`):** `WmsView.tsx`, `WmsFefoInspectorCard.tsx`, `WmsPickingWorkbench.tsx`, `WmsLocationsView.tsx`, `FleetDispatchPanel.tsx`, `LabelsAndFleetView.tsx`, `wmsLocale.ts`.
- **#6A App Store & Comercio Regional:** `AppStoreView.tsx`, `RegionalCommerceSettingsPanel.tsx`.
- **#7 B2B Mesh, Cotizaciones & Órdenes (`7A–7C`):** `IntegrationsHubView.tsx`, `B2bReorderEvaluatorCard.tsx`, `QuotesView.tsx`, `QuoteInspectorCard.tsx`, `SalesOrdersView.tsx`, `OrderInspectorCard.tsx`, `b2bMeshHelpers.ts`, `b2bMeshLocale.ts`.
- **#8 Live Space Rack & Lease Desk (`8A–8B`):** `HospitalityPmsView.tsx`, `SpaceBookingAndFolioModal.tsx`, `CondoResidentHubView.tsx`, `SplitRentLeaseModal.tsx` (`ui-freeze-screens-8-9-10.test.ts`).
- **#9 Case, EHR & RMA Workstation (`9A–9C`):** `ClinicalEhrView.tsx`, `ClinicalAiScribeModal.tsx`, `ClinicalLabsRcmPanel.tsx`, `LegalPracticeView.tsx`, `LegalEdiscoveryAndEthicsPanel.tsx`, `ClaimsAndServicesView.tsx` (`ui-freeze-screens-8-9-10.test.ts`).
- **#10 Tactile Gatehouse & Smart Locks Deck (`10A–10B`):** `HeliosSecurityView.tsx`, `HeliosPassAndLprModal.tsx`, `SmartCheckKioskView.tsx` (`ui-freeze-screens-8-9-10.test.ts`).

---

## 8. Protocolo de Conexión con Google Stitch (MCP + Stitch Skills)

- **Proyecto Stitch:** `projects/14247334433776735639` (*SuperHyperArchiCRM Design System*)
- **Design System Activo:** `assets/33a30b5d7f824eb1a132f26685646a8f` (*Industrial Tactile Precision*)
- **Regla Operativa y Guardrail Tailwind:** [`.agents/rules/stitch-ui-ux.md`](.agents/rules/stitch-ui-ux.md) (exige usar utilidades estándar de Tailwind + hex exactos de `DESIGN.md` en prompts de Stitch para evitar fallos del wrapper `web_dashboard` en `<script id="tailwind-config">`).
- **Pantallas POS y Comercio Regional Aprobadas en Stitch (`1024×768` / `1280×800`):**
  - `3A` (*Recibo Limpio + IVA SENIAT 16%/8%/0% + Botonera 2 Pasos*): `projects/14247334433776735639/screens/471a4a3ee3d143f9984ef35556c5a384`
  - `3B` (*Modal Paso 1: Pago Multi-Método + Restante + VirtualKeypad*): `projects/14247334433776735639/screens/713e6ae1012e41f2854b9ef402d1ddfe`
  - `3C` (*Modal Paso 2: Confirmar Recibo + Cliente Cédula/RIF*): `projects/14247334433776735639/screens/94495e6aa3c74b8db088dfd7629d94b6`
  - `3D` (*Modales Operativos: Cantidad VirtualKeypad + Producto No Existente + Caja Cerrada*): `projects/14247334433776735639/screens/defe8794e55b4e95987b45ecf77fbd92`
  - `6A` (*Propuesta UX: Configuración Regional, Impuestos, Pagos y Propinas* — `PLATAFORMA → App Store & Región`): `projects/14247334433776735639/screens/4af598b535734a5ca94d14f1ce9e89b7`
  - `3E` (*Propuesta UX: POS EE. UU. Monomoneda USD + Sales Tax* — `OPERACIÓN PRINCIPAL → POS`): `projects/14247334433776735639/screens/5e24d92913e74688bff0cb0c218b7a82`
  - `3F` (*Propuesta UX: Paso 1 Propinas Opcionales + Paso 2 Walk-in / Tax-Exempt*): `projects/14247334433776735639/screens/8800b29d877f47ac811e4178299f14e6`
  - `4A` (*POS Blind Cash Count — Conteo Ciego por Denominaciones VE Bimonetario* — `OPERACIÓN PRINCIPAL → POS → Cierre Z`): `projects/14247334433776735639/screens/d7991d85b6e74d209d4088a438d0b8b3`
  - `4B` (*POS Blind Cash Count — EE. UU. USD Billetes/Monedas y Guardia Opcional de Descuadre*): `projects/14247334433776735639/screens/c9d20ecfd4924a32b852a961719fc7a0`
  - `4C` (*Reporte Z Post-Cierre — Reconciliación Completa y Ticket ESC/POS 80mm*): `projects/14247334433776735639/screens/7266675eca564579ae81098c3db215ef`
  - `5A` (*Consola WMS & Semáforo FEFO — Inspector Code128 y Cuarentena/Transferencia* — `OPERACIÓN PRINCIPAL → WMS Almacén`): `projects/14247334433776735639/screens/e21333ce4c6d4631ba3f0f95f814e637`
  - `5B` (*Topología Física, Bins Code128 y Picking Doble Partida con Backorder* — `OPERACIÓN PRINCIPAL → Ubicaciones & Bins`): `projects/14247334433776735639/screens/70c7f9909b9e4aa68c6a8aa5ea6e067b`
  - `5C` (*Colector Móvil WMS & Entrega Flota e-POD `360px` Touch* — `MÓVIL 360px → WMS Colector / Flota`): `projects/14247334433776735639/screens/fd66ab01160b4f1f97c6719fdd2184b7`
  - `2A` (*Catálogo Maestro, Motor de Precios 5-Capas & Estudio de Etiquetas Dual-Currency* — `CATÁLOGO & LOGÍSTICA → Productos y Tarifas`): `projects/14247334433776735639/screens/4721af86b636478aa7e0680fcab991ed`
  - `2B` (*Estructura de Catálogo, Variantes Multi-Empaque UOM & Promociones* — `CATÁLOGO & LOGÍSTICA → Categorías & Variantes`): `projects/14247334433776735639/screens/4d99d803be2b491aa910fe98ae52064d`
  - `2C` (*Estudio de Campos Personalizados `v_cf_*` & Esquema Expand-Only* — `PLATAFORMA → Campos Custom (v_cf)`): `projects/14247334433776735639/screens/60661d050cac491fafcc18f43e691d54`
  - `7A` (*Malla B2B Federada, Buffer 24h & Conectores* — `OPERACIÓN B2B → Integraciones & Malla`): `projects/14247334433776735639/screens/141e7ac56de049e5b2fa049ee0dae5b0`
  - `7B` (*Cotizaciones B2B, Enlace Público & Conversión 1-Clic* — `OPERACIÓN B2B → Cotizaciones`): `projects/14247334433776735639/screens/23060417a415445089a82447cd08ceec`
  - `7C` (*Órdenes de Venta Multicanal & Despacho WMS* — `OPERACIÓN B2B → Órdenes de Venta`): `projects/14247334433776735639/screens/d0b03094b188428398af97ee1dd40ddd`
- **Documentación de Manual de Usuario:** [`docs/manual/configuracion-regional-impuestos-pagos-y-pos.md`](docs/manual/configuracion-regional-impuestos-pagos-y-pos.md) (configuración regional global, propinas, `IGTF 3%` y `Tax-Exempt`), [`docs/manual/arqueo-ciego-y-reporte-z.md`](docs/manual/arqueo-ciego-y-reporte-z.md) (arqueo ciego por denominaciones, guardia de descuadre con PIN y Reporte Z 80mm), [`docs/manual/almacen-wms-fefo-y-flota-epod.md`](docs/manual/almacen-wms-fefo-y-flota-epod.md) (escáner GS1-128, semáforo FEFO, cuarentena/transferencia de lotes, bins Code128 y flota e-POD `360px`), [`docs/manual/catalogo-etiquetas-y-campos-custom.md`](docs/manual/catalogo-etiquetas-y-campos-custom.md) (catálogo maestro 5-capas, habladores Dual-Currency Code128, variantes/cupones y estudio DDL `v_cf_*`) y [`docs/manual/b2b-mesh-cotizaciones-y-ordenes.md`](docs/manual/b2b-mesh-cotizaciones-y-ordenes.md) (malla B2B `did:shac:*`, consolidación Buffer 24h / despacho urgente, cotizaciones con enlace `/quote/[no]` y órdenes multicanal hacia WMS).

Para mantener sincronizado el diseño visual en **Google Stitch** con el código de `@shac/ui` y `apps/web-spa`:

1. **Fuente Única de Verdad (`DESIGN.md`):** Stitch lee este archivo como *Design System Specification* (colores hexadecimales exactos, escala tipográfica, radios, sombras y densidad bimodal `touch` vs `compact`).
2. **Instalación de Stitch Skills / MCP y Guardrail de Prompt:**
   - Instalar las skills oficiales de Stitch (`google-labs-code/stitch-skills`) o conectar el servidor MCP de Stitch en el cliente IDE/CLI (`get_screen`, `generate_screen_from_text`, `edit_screens`, `list_projects`).
   - **Guardrail de utilidades Tailwind (`.agents/rules/stitch-ui-ux.md`):** En los prompts hacia Stitch usar únicamente clases utilitarias estándar de Tailwind (`p-3`, `gap-2.5`, `rounded-xl`, `font-mono tabular-nums`) con valores hexadecimales explícitos (`bg-[#f6f7f9]`, `bg-white`, `bg-[#2563eb]`, `bg-[#059669]`) y nunca alias custom (`p-space-md`, `bg-surface-light`).
3. **Flujo bidireccional Pantalla ↔ Código (1 vista a la vez, según `AGENTS.md` §7.1.4):**
   - **Diseño en Stitch:** Generar o iterar una pantalla del inventario (Sección 7) inyectando las secciones 1–4 de `DESIGN.md` como prompt de sistema visual.
   - **Extracción a React 19 (`apps/web-spa`):** Mapear la estructura visual entregada por Stitch únicamente hacia los componentes existentes de `@shac/ui` (`ShacAppShell`, `DataTable`, `FilterBar`, `KpiCard`, `StatusBadge`, `PosVirtualKeypad`, etc.) usando tokens de `@theme inline` (`bg-card`, `text-foreground`, `bg-checkout`, `touch:min-h-12`) y nunca colores hexadecimales sueltos.
   - **Validación:** Verificar en navegador real las dos densidades (`data-density="touch"` y `data-density="compact"`) y ambos temas (`light` y `.dark`).
