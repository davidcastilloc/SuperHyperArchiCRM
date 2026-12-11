# SPEC 06 — Plataforma SHAC de Agentes IA Multi-Tenant (Proveedor de IA \+ Doble Agente Aislado)

**Fecha:** 2026-12-10  
**Estado:** Aprobado — Enfoque C (100% Cloudflare Native) · Alcance Enfocado Ola 1–2 (Etapa A → Etapa B)  
**Alcance:** SuperHyperArchiCRM (`shac-node-worker`, `apps/web-spa`, `apps/control-plane`, `packages/kernel`, `packages/db-d1`, `@shac/mod-automation` y futuro `@shac/mod-ai-agents`)  
**Propósito:** Documentar la arquitectura comercial, los casos de uso profundos, el modelo de seguridad y los **3 criterios/enfoques técnicos** para convertir SuperHyperArchiCRM en un **proveedor de IA multi-tenant** con dos agentes completamente aislados por negocio: uno operativo para el equipo interno ("Clippy Operativo") y otro de atención y ventas para clientes finales ("Customer Concierge").

---

## 1\. Resumen Ejecutivo y Visión de Negocio

Cuando vendes **SuperHyperArchiCRM** a un negocio, el valor diferencial no es solo entregar un CRM/ERP/POS modular, sino incluir una **capa de Inteligencia Artificial lista para usar ("CRM \+ AI-as-a-Service")** que resuelve dos frentes con necesidades y riesgos opuestos:

1. **Agente 1 — "Clippy Operativo" (Panel Interno para Dueño y Equipo):**  
   Vive dentro del panel autenticado del CRM. Recibe órdenes en lenguaje natural para organizar configuraciones ("cambia el PIN a 6 dígitos", "pon el IVA en 16%"), consultar métricas y operaciones vivas ("cuánto vendimos hoy", "qué SKUs están bajos"), crear clientes/productos/cotizaciones, importar listas pegadas desde WhatsApp o CSV, y guiar o navegar al usuario por la aplicación sin tener que buscar en menús.  
     
2. **Agente 2 — "Customer Concierge" (Atención Omnicanal a Clientes Finales):**  
   Atiende a la clientela del negocio a través de widget web embebible, página pública `/chat`, enlaces de cotización `/quote/:orderNumber`, portal `/portal`, kiosco QR (`/kiosk/price-check`) y webhooks de WhatsApp Business / Telegram. Consulta el catálogo público y la Base de Conocimiento (KB) del negocio, captura leads, genera solicitudes de cotización o tickets de soporte, verifica el estado de pedidos de forma segura y escala a un humano (*Handoff*) con resumen ejecutivo.

La regla de oro del diseño es un **muro de fuego duro en backend** entre ambos agentes: nunca comparten prompts, ni endpoints, ni sesión, ni catálogo de herramientas, ni acceso a datos confidenciales.

### 1.1 Diagnóstico Exacto del Estado Actual en el Repositorio

El código actual ya posee piezas fundacionales valiosas, pero desconectadas entre sí:

| Componente Actual | Ubicación en el Repositorio | Qué Hace Hoy | Qué Falta para la Visión de Proveedor IA |
| :---- | :---- | :---- | :---- |
| **Drawer de Chat IA** | `apps/web-spa/src/views/AiAssistantDrawer.tsx` | Panel lateral simple sin historial persistente ni contexto de ruta/sucursal. | Conocimiento de ruta actual (`pathname`), sucursal (`activeOrgId`), historial de conversación, renderizado interactivo de tarjetas de propuesta (1 clic \+ diff) y acciones de navegación. |
| **Endpoint `/automation/ai-chat`** | `apps/node-worker/src/connectors-routes.ts` | Ejecuta 3 `COUNT(*)` globales (`crm_parties`, `com_orders`, `crm_deals`) y llama a `@cf/meta/llama-3.1-8b-instruct` vía `c.env.AI` sin *tool-calling*. | Motor multi-proveedor (Workers AI \+ BYOK), *tool-calling* real, control de cuotas por tenant, memoria conversacional y aislamiento por rol. |
| **Servidor MCP y Registro de Comandos** | `apps/node-worker/src/mcp-server.ts` y `apps/node-worker/src/command-registry.ts` | Expone `ALL_COMMANDS` con esquemas Zod, permisos RBAC y soporte `executeCommand` para clientes MCP externos. | Reutilizar esos mismos comandos como herramientas internas filtradas por `actor.perms` y clasificadas por nivel de riesgo (Semáforo de 3 niveles). |
| **Tarjetas de Propuesta IA (`kernel_ai_proposals`)** | `packages/db-d1/src/schema/docs-automation.ts`, `packages/modules/automation/src/commands/proposals-decide.ts`, `apps/web-spa/src/views/AutomationView.tsx` | Permite aprobar/rechazar propuestas con `humanConfirmed: true` y bloquea actores `system`/`api_key`. **Brecha crítica:** `automation.proposals.decide` marca la fila como `EXECUTED` pero **todavía no invoca** `targetCommandId` con `proposedDiffJson`. | Conectar la aprobación `APPROVED` con la ejecución real e idempotente del comando destino vía `executeCommand`, guardando el diff antes/después y registrando auditoría. |
| **Portal Público y Cotizaciones** | `apps/node-worker/src/public-portal-routes.ts`, `apps/web-spa/src/views/PortalView.tsx`, `apps/web-spa/src/views/PublicQuoteView.tsx`, `apps/web-spa/src/views/SmartCheckKioskView.tsx` | Sirve `/api/public/forms/:slug`, `/api/public/quotes/:orderNumber` y vista `/kiosk/price-check` en `ExternalPortalShell` con filtro SQL `is_confidential = 0`. | No existe aún ningún agente público, KB por tenant, widget embebible, verificador conversacional de órdenes ni canal de *Handoff*. |
| **Perfiles y Aprovisionamiento** | `packages/kernel/src/profile-schema.ts`, `apps/control-plane/src/provisioning.ts` | Controla `entitlements.aiCopilotEnabled` (booleano único) por tenant en `CONFIG_KV`. | Extender `entitlements` con cuotas mensuales de IA, modelo asignado por plan, políticas BYOK y configuración de límites por canal. |

---

## 2\. Modelo Comercial y Motor de Proveedor de IA (Híbrido Administrado)

Para ofrecer IA a todos los clientes del CRM sin destruir el margen del SaaS ni frenar la adopción inicial, el sistema adopta un modelo **Híbrido Administrado**:

1. **Capa Administrada por Defecto (Cloudflare Workers AI):**  
   Cada tenant recién aprovisionado en `apps/control-plane` recibe IA operativa desde el minuto cero sin necesitar claves de terceros. Las llamadas pasan por el binding nativo `env.AI` (Workers AI) bajo cuotas mensuales de unidades de IA / mensajes incluidas en su plan.  
2. **Capa Pro / BYOK (*Bring Your Own Key*) Opcional:**  
   Los clientes en planes avanzados pueden registrar su propia API key de OpenAI, Google Gemini o Anthropic (o enrutar vía Cloudflare AI Gateway) en Configuración del Tenant. Las claves se almacenan cifradas en D1/KV usando secreto de servidor, nunca se devuelven al navegador y permiten usar modelos de frontera para el Clippy interno o atención masiva de alto volumen sin consumir tu cuota incluida.  
3. **Gobierno desde `control-plane` y `CONFIG_KV`:**  
   El `TenantMarketProfile` define qué cuota tiene el tenant, si BYOK está habilitado y qué modelos tiene permitidos. Un libro mayor de consumo (`ai_usage_ledger`) registra tokens de entrada/salida, herramienta invocada, proveedor y costo estimado por conversación.

### 2.1 Estructura Sugerida de Planes y Cuotas

| Nivel de Plan | Cuota Mensual Administrada (Workers AI) | BYOK (OpenAI / Gemini / Anthropic) | Canales Cliente Final Incluidos | Regla de Límite / Degradación |
| :---- | :---- | :---- | :---- | :---- |
| **Starter (Incluido)** | 500 turnos internos \+ 1.000 turnos cliente final | No | Página `/chat`, `/quote/:id`, Kiosco QR | Aviso al 80% en panel; al 100% pasa a modo FAQ determinista sin costo LLM |
| **Growth** | 2.500 turnos internos \+ 5.000 turnos cliente final | Opcional para Clippy interno | Todo Starter \+ Widget web embebible \+ Portal | Top-up de paquetes de turnos o paso a BYOK |
| **Pro / Scale** | 5.000 turnos incluidos | Completo (Clippy \+ Concierge) | Todo Growth \+ WhatsApp Business / Telegram | Sin bloqueo de flujo usando clave propia del cliente |
| **Enterprise / Custom** | Negociable o 100% BYOK dedicado | Completo \+ AI Gateway propio | Omnicanal \+ multi-sucursal \+ SLA dedicado | Telemetría exportable y auditoría extendida |

### 2.2 Controles Anti-Abuso en Rutas Públicas

Como el agente de clientes finales atiende tráfico no autenticado desde internet, toda petición pública a `/api/public/ai/*` exige:

- **Rate-limit por IP y `sessionId`** en memoria Edge / `CONFIG_KV` (ej. máx. 20 mensajes por minuto por visitante, máx. 40 turnos por conversación).  
- **Tope de tokens de salida y tope de iteraciones de herramientas** (máximo 3 *tool calls* por turno de cliente final).  
- **Corte automático (Circuit Breaker):** si el tenant agota su cuota administrada y no tiene BYOK activo, el Concierge responde con búsqueda directa de catálogo/FAQ determinista más un formulario de captura de contacto para no perder la venta.

---

## 3\. Investigación Profunda de Casos de Uso

Esta sección detalla el catálogo completo de capacidades para validar qué entra en cada Ola y qué casos generan mayor retorno para un negocio real (tomando `pc911itglobal` en `retail-pos` como cliente ancla y proyectando hacia los demás presets de SHAC).

### 3.1 Los 5 Packs del "Clippy Operativo" (Panel Interno / Equipo)

#### Pack 1 — Configuración Conversacional ("Onboarding sin Menús")

Resuelve el mayor cuello de botella de cualquier CRM nuevo: configurar sucursales, impuestos, monedas y usuarios sin perderse en formularios.

- **Casos concretos:**  
  - *"Cambia el PIN operativo del POS a 6 dígitos y exige PIN al cerrar turno."* \-\> Prepara mutación sobre `commerce.pinLength` / perfil en `CONFIG_KV` (Nivel Rojo con diff).  
  - *"Configura el IVA en 16% y activa VES como moneda secundaria contra USD."* \-\> Lee `TenantMarketProfile` actual, muestra diff y aplica cambio.  
  - *"Crea un usuario cajero llamado Carlos Pérez con correo [carlos@tienda.com](mailto:carlos@tienda.com) solo para Sucursal Centro."* \-\> Propone `iam.users.create` con permisos mínimos de POS (`pos.*`, `customers.read`) sin wildcards `*`.  
  - *"Configura mi asistente de clientes para que se llame Sofía, atienda de lunes a sábado de 9am a 6pm y diga que tenemos envío gratis desde USD 30."* \-\> Actualiza `ai_agent_profiles` y añade la política a `ai_knowledge_docs`.

#### Pack 2 — Consultas Operativas y Analítica Viva

Convierte al asistente en un analista instantáneo conectado a D1 y `BranchInventoryDO`.

- **Casos concretos:**  
  - *"¿Cuánto vendimos hoy en Casa Matriz y desglosado por efectivo vs transferencia?"* \-\> Consulta órdenes y pagos POS del día en moneda base y operativa.  
  - *"¿Qué productos están por agotarse esta semana o bajo stock mínimo?"* \-\> Cruza existencias activas en `BranchInventoryDO` / D1 con rotación reciente.  
  - *"Muéstrame el último cierre de caja Z y dime si hubo diferencia."* \-\> Resume `pos_cash_closings` sin obligar a exportar reportes.  
  - *"¿Qué cotizaciones siguen abiertas de hace más de 5 días y quién no ha respondido?"* \-\> Lista `com_orders` con `order_kind = 'quote'` pendientes y datos de contacto del cliente.

#### Pack 3 — Operación Comercial Rápida

Permite ejecutar el trabajo diario conversando mientras se atiende un mostrador o una llamada.

- **Casos concretos:**  
  - *"Crea al cliente María Gómez, RIF/VAT J-12345678, teléfono \+58 412..., y regístrale una nota diciendo que busca laptops corporativas."* \-\> Genera 1 o 2 Proposal Cards de Nivel Amarillo listas para aprobar en 1 clic.  
  - *"Hazle una cotización a David Castillo por 2 Café Gourmet Molido 500g y 1 Arroz Blanco 1kg, y dame el enlace para enviárselo por WhatsApp."* \-\> Crea la orden tipo `quote` (tras aprobación 1 clic) y devuelve la URL pública `/quote/:orderNumber`.  
  - *"Sube el precio del SKU-CAF-500 a USD 8.50."* \-\> Identifica SKU actual, calcula diff (`USD 7.50 -> USD 8.50`) y solicita confirmación de Nivel Rojo.

#### Pack 4 — Importación Inteligente de Texto / CSV Pegado

Permite que el dueño pegue una lista desordenada copiada de WhatsApp, correo o Excel y el agente la estructure antes de tocar la base de datos.

- **Casos concretos:**  
  - El usuario pega: `"Monitor 24 Dell $145 x 4 unid | Teclado Mecánico RGB $38 x 10 | Mouse Inalámbrico $15 x 20"`.  
  - El Clippy parsea SKU sugerido, nombre, precio en minor units (`14500`, `3800`, `1500` — cero aritmética `float`) y stock inicial, renderiza una **tabla de previsualización editable / Proposal Card en lote** y, al confirmar el humano, ejecuta las altas en batch manteniendo idempotencia.  
  - También aplica para pegar listas de clientes o ajustar precios de 10–50 SKUs por porcentaje con tabla comparativa antes/después.

#### Pack 5 — Tutor Contextual y Navegación Asistida

El drawer conoce en todo momento en qué ruta (`pathname`), sucursal (`activeOrgId`) y vertical (`editionPreset`) está el usuario.

- **Casos concretos:**  
  - En `/pos`: si falla un cobro o el cajero pregunta *"¿cómo aplico exención fiscal en esta factura?"*, el agente explica los pasos exactos dentro del modal actual y puede resaltar o navegar a la sección correspondiente.  
  - *"Llévame a donde configuro los formularios públicos"* \-\> Devuelve botón de navegación directa hacia `/forms` o `/custom-fields` sin depender de que el usuario memorice el menú lateral.

---

### 3.2 Los 5 Packs del "Customer Concierge" (Clientes Finales)

#### Pack 1 — Vendedor Consultivo con Catálogo Vivo

Responde preguntas de compra 24/7 con datos reales del negocio, nunca inventando precios.

- **Casos concretos:**  
  - *"¿Tienen café molido o arroz y cuánto salen?"* \-\> Invoca `catalog.public.search`, devuelve nombre público, descripción comercial, precio de venta en moneda configurada y estado de disponibilidad (`En stock` / `Pocas unidades` / `Agotado`, ocultando inventario exacto si el tenant configura modo discreto y ocultando **siempre** costos de compra y márgenes).

#### Pack 2 — Personalidad y Base de Conocimiento (KB) por Tenant

Cada negocio define cómo suena su bot y qué sabe más allá del catálogo.

- **Configuración por tenant (`ai_agent_profiles` \+ `ai_knowledge_docs`):**  
  - Nombre visible (ej. *"Asistente Virtual PC911 IT Global"*), tono (*cercano*, *técnico profesional*, *corporativo*), idioma principal/bilingüe, mensaje de bienvenida y reglas de restricción ("nunca prometas descuentos sin aprobación").  
  - Documentos/FAQs estructurados por categorías: horarios, dirección de sucursales, políticas de garantía y devolución, métodos de pago aceptados (Zelle, Pago Móvil, efectivo, tarjeta), tiempos de delivery.

#### Pack 3 — Captura de Leads, Solicitud de Cotización y Tickets de Soporte

Convierte conversaciones en oportunidades y trabajo ordenado dentro del CRM.

- **Casos concretos:**  
  - Un comprador dice *"Quiero pedir 5 monitores Dell para mi oficina, ¿me hacen factura?"* \-\> El bot pide nombre, correo/teléfono y empresa, ejecuta `lead.capture` \+ `quote.request.draft`, genera un borrador en el CRM para el vendedor humano y entrega un código de seguimiento al cliente.  
  - Un cliente reporta *"Mi laptop dejó de cargar ayer y la compré hace 2 meses"* \-\> El bot recopila modelo y descripción del fallo y abre una solicitud de servicio/garantía vinculada al cliente sin que nadie tenga que transcribir un chat largo de WhatsApp.

#### Pack 4 — Consulta Ligera y Segura de Estado de Pedido / Cotización / Servicio

Evita llamadas repetitivas preguntando *"¿cómo va mi pedido?"*.

- **Mecanismo de seguridad:** nunca basta solo el número de orden (previene enumeración). El agente solicita **dos datos coincidentes**: `orderNumber` (o código de ticket) **más** correo electrónico o los últimos 4 dígitos del teléfono registrado en la ficha del cliente.  
- Solo si ambos coinciden en D1, devuelve estado actual (`draft`, `confirmed`, `fulfilled`, `cancelled`), fecha estimada o enlace de su cotización pública, sin exponer direcciones completas ni notas internas (`is_confidential = 1`).

#### Pack 5 — Handoff Inteligente a Humano

Garantiza que el cliente nunca quede atrapado en un bucle con un bot.

- **Disparadores:** solicitud explícita (*"hablar con una persona"*), detección de frustración/reclamo crítico, o consulta fuera de cobertura de herramientas/KB.  
- **Acción:** guarda la transcripción en `ai_conversations` / `comm_threads_and_messages` (`is_confidential = 0` para historial cliente \+ nota interna de resumen), crea un ítem en la bandeja del equipo (`auto_inbox_ops` / notificación en `comm_notifications`) con un **resumen ejecutivo de 3 puntos** (quién es, qué pidió, qué propuso el bot) y confirma al cliente en qué horario será contactado.

---

### 3.3 Potencial Multi-Vertical (Por Qué Sirve para Cualquier Cliente que Compre el CRM)

| Vertical / Preset SHAC | Ejemplo de Uso del Clippy Interno (Team) | Ejemplo de Uso del Customer Concierge (Cliente Final) |
| :---- | :---- | :---- |
| **`retail-pos`** (ej. `pc911itglobal`) | Ajuste masivo de precios, resumen de cierre Z, creación rápida de combos/SKUs y cotizaciones | Consultar stock/precios, métodos de pago, pedir cotización formal, estado de envío |
| **`tech-service`** | Crear orden de diagnóstico desde texto, actualizar repuestos usados, ver garantías por vencer | Reportar falla para ticket RMA, consultar si el equipo ya está listo para retirar |
| **`distro-wms`** | Revisar lotes FEFO próximos a vencer, proponer picking de pedidos prioritarios | Pedidos B2B recurrentes, consultar disponibilidad por caja/bulto, seguimiento de despacho |
| **`hospitality-pms` / `property-condo`** | Ver check-ins del día, habitaciones pendientes de limpieza, generar cobro de cuota | Consultar disponibilidad/tarifas de estadía, reglas de acceso/amenidades, reportar avería en unidad |
| **`clinic-practice` / `legal-psa`** | Resumir agenda, preparar borrador de minuta o recordatorio administrativo (con guardrails) | Responder horarios/requisitos de cita previa, ubicación y documentos requeridos antes de asistir |

---

## 4\. Diseño de Seguridad, Aislamiento y Semáforo de 3 Niveles

### 4.1 Muro de Fuego Duro (*Hard Firewall*) entre Staff y Cliente Final

El aislamiento no se confía jamás únicamente al *system prompt* del modelo (que podría sufrir *prompt injection*):

1. **Rutas y Autenticación Disjuntas:**  
   - **Staff:** `POST /api/ai/staff/chat` y `GET /api/ai/staff/conversations` protegidos por `authenticateWorkerActor(...)` (sesión JWT staff/admin verificada en `SESSION_KV`, con permisos RBAC reales).  
   - **Customer:** `POST /api/public/ai/chat` y `GET /api/public/ai/config` identificados por `tenantId` / `widgetKey` público \+ token efímero de sesión visitante, con validación de origen permitido (*CORS / allowed domains* configurable por tenant).  
2. **Registros de Herramientas Físicamente Separados:**  
   - El `CustomerAgentRuntime` recibe **exclusivamente** un catálogo cerrado de 6 herramientas públicas (`catalog.public.search`, `kb.search`, `lead.capture`, `quote.request.draft`, `order.status.verify`, `handoff.escalate`). No tiene referencia ni importación hacia `ALL_COMMANDS`.  
   - El `StaffAgentRuntime` filtra dinámicamente `ALL_COMMANDS` según `profile.activeModules` y `actor.perms`: un cajero con permisos de POS jamás puede pedirle al Clippy que cambie permisos de administrador ni lea finanzas GAAP si su rol no lo permite.  
3. **Aislamiento SQL y de Contexto:**  
   - Toda query del Concierge fuerza `WHERE tenant_id = ?1 AND deleted_at IS NULL` y nunca lee columnas internas (`cost_minor`, notas con `is_confidential = 1`, `iam_users`, `fin_accounts`, `kernel_ai_proposals`, `immutable_audit_chain_ledger`).  
   - Los resultados de KB o catálogo se inyectan al LLM envueltos como datos no confiables, con validación Zod estricta antes y después de cada *tool call*.

### 4.2 Semáforo de 3 Niveles para el "Clippy Operativo"

| Nivel | Categoría | Qué Incluye | Comportamiento en UI y Backend |
| :---- | :---- | :---- | :---- |
| **Verde** | **Lectura y Navegación** | Consultas D1/DO, reportes de ventas/stock, búsqueda de clientes/SKUs, explicación de pantalla, links de navegación SPA | Ejecución inmediata durante el turno; muestra fuente consultada (ej. *"Consultado en POS Casa Matriz"*). |
| **Amarillo** | **Escritura Segura (Bajo Riesgo)** | Crear cliente nuevo, añadir nota/interacción, crear borrador de cotización, editar FAQ o bienvenida del bot de clientes | El agente genera una `Proposal Card` en `kernel_ai_proposals` con parámetros claros y botón **"Confirmar en 1 clic"** dentro del chat (y visible en `/automation`). |
| **Rojo** | **Escritura Crítica / Config / Masiva** | Modificar precios/márgenes, cambiar impuestos o monedas, cambiar longitud de PIN (`4`/`6`), crear/editar usuarios y permisos, importación masiva de N registros, acciones financieras/cierre | Muestra **Preview de Diff (Antes vs Después)** o tabla de lote \+ advertencia explícita \+ confirmación obligatoria (`humanConfirmed: true`), dejando rastro inmutable en auditoría. |

### 4.3 Corrección del Gap Crítico en `proposals-decide.ts`

Actualmente en `packages/modules/automation/src/commands/proposals-decide.ts`, aprobar una propuesta (`decision: 'APPROVED'`, `humanConfirmed: true`) cambia `disposition` a `'APPROVED'` y devuelve `executionStatus: 'EXECUTED'`, pero **no ejecuta el comando destino** (`targetCommandId`) ni el `proposedDiffJson`.

Para que el Semáforo de 3 niveles funcione de verdad:

1. El handler o servicio puente en el Worker (`apps/node-worker`) debe resolver `targetCommandId` contra `ALL_COMMANDS` (o acciones de configuración/KB declaradas en un registro explícito) usando la sesión del humano aprobador (`actor`) y un `clientMutationId` determinista derivado de `proposalId` para garantizar idempotencia.  
2. Si el comando destino falla validación o permisos del humano que aprueba, la propuesta no se marca ejecutada sino `FAILED` con el mensaje real de error, evitando falsos positivos de ejecución.  
3. Si se trata de una **propuesta en lote** (ej. importar 20 productos), se ejecutan con trazabilidad clara indicando cuántos registros pasaron y si alguno falló por duplicado de SKU.

---

## 5\. Estudio Comparativo de los 3 Enfoques Arquitectónicos

Esta sección expone en detalle los **3 criterios / enfoques arquitectónicos posibles** sobre el stack actual de SuperHyperArchiCRM para evaluar sus compromisos en el Gestor de Proyectos antes de pasar a un plan de implementación.

### 5.1 Enfoque A — "SHAC Edge Agent Runtime" Nativo en `shac-node-worker` \+ D1 Expand-Only (`0009`)

**Arquitectura:**  
Se crea un paquete interno `@shac/mod-ai-agents` dentro del monorepo que vive directamente dentro de `apps/node-worker`. Contiene un bucle de orquestación ligero por HTTP/SSE usando `fetch` nativo hacia Cloudflare Workers AI (`env.AI`) o APIs REST de OpenAI/Gemini/Anthropic (sin SDKs pesados de Node), persistiendo memoria y cuotas en D1 (`0009_ai_agent_platform.sql`) y leyendo perfiles desde `CONFIG_KV`.

**Flujo de turno:**  
`Cliente/Staff -> Hono Route en shac-node-worker -> Auth/RateLimit -> Quota Check -> LlmProviderAdapter -> Tool Loop (máx. 3-5 pasos) contra D1/DO/ALL_COMMANDS -> Respuesta + Proposal Cards`.

**Fortalezas:**

- Cero infraestructura nueva: sigue habiendo 1 solo Worker operativo por despliegue (`shac-node-worker`) con despliegue automático actual en Cloudflare Workers Builds.  
- Latencia mínima al ejecutar herramientas D1/DO en memoria dentro del mismo Worker, sin saltos HTTP ni Service Bindings adicionales.  
- Muy amigable con el presupuesto de tamaño del Worker (`shac-node-worker` ocupa actualmente \~282 KiB gzip-9 frente al límite de 1024 KiB).  
- Reutiliza directamente `ALL_COMMANDS`, validación Zod y auditoría SHA-256 sin serialización extra entre servicios.

**Debilidades y Riesgos:**

- Comunicación cliente\<-\>servidor basada en HTTP request/response o SSE por turno; no mantiene WebSockets persistentes propios para chat en vivo humano\<-\>cliente bidireccional durante un *Handoff*.  
- Todo el peso futuro de webhooks masivos (ej. ráfagas de WhatsApp o reintentos largos de LLMs externos lentos) consume cuota de CPU/subrequests del mismo Worker que atiende el POS.

---

### 5.2 Enfoque B — Worker Satélite Dedicado (`apps/ai-gateway-worker`) \+ Cloudflare Agents SDK (`DurableObject`)

**Arquitectura:**  
Se construye un nuevo Worker independiente (`shac-ai-agent`) basado en el paquete `agents` de Cloudflare (`Agent` Durable Object por conversación). Cada hilo tiene su propio estado persistente en SQLite del Durable Object, soporta WebSockets bidireccionales nativos y tareas programadas (*alarms/scheduling*), y se comunica con `shac-node-worker` vía Service Binding / `/mcp` para leer o mutar datos del CRM.

**Flujo de turno:**  
`Widget / WhatsApp / Drawer -> WebSocket o HTTP en shac-ai-agent (ConversationDO) -> LlmProvider -> Service Binding /mcp hacia shac-node-worker -> Streaming bidireccional al navegador`.

**Fortalezas:**

- WebSockets nativos ideales para que un asesor humano tome el control del chat de un cliente final en tiempo real (*Live Handoff*) con estado de "escribiendo..." y entregas instantáneas.  
- Aislamiento total de recursos: si un LLM externo tarda o el tráfico de WhatsApp se dispara, el POS en `shac-node-worker` no siente presión de subrequests ni tamaño de bundle.  
- Memoria de conversación ultrarrápida dentro del propio `ConversationDO` sin saturar lecturas D1 por cada evento de presencia.

**Debilidades y Riesgos:**

- Mayor complejidad operativa y de despliegue: agrega un Worker adicional al pipeline CI/CD de Cloudflare Workers Builds y requiere configurar Service Bindings, rutas/custom domains y sincronización de secretos por tenant.  
- Duplica o complejiza la capa de seguridad: hay que propagar tokens/identidad del usuario desde `ConversationDO` hacia `shac-node-worker` para respetar RBAC y permisos por sucursal al ejecutar comandos.  
- Sobredimensionado para la fase inicial si todavía no hay soporte en vivo por WebSocket atendido por agentes humanos concurrentes.

---

### 5.3 Enfoque C — Híbrido Progresivo (Núcleo `@shac/mod-ai-agents` en `shac-node-worker` con Puertos Desacoplados para Extraer a DO/Satélite)

**Arquitectura:**  
En las Olas 1 y 2, el motor completo vive en `@shac/mod-ai-agents` montado dentro de `shac-node-worker` (exactamente igual de simple de desplegar y probar que el Enfoque A), **pero** se diseña estrictamente bajo interfaces desacopladas de transporte y almacenamiento:

- `LlmProviderAdapter` (Workers AI / OpenAI / Gemini / Anthropic / AI Gateway)  
- `ConversationStore` (implementado inicialmente sobre D1 `0009`, intercambiable por `ConversationDO` SQLite)  
- `ToolExecutor` (implementado in-process para `Staff` y `Customer`, compatible con ejecución remota vía `/mcp`)  
- `ChannelAdapter` (Drawer SPA, Widget embebible, `/chat`, `/quote`, Kiosco, y adaptador futuro WhatsApp/Telegram)

**Flujo de turno:**  
Hoy ejecuta con la simplicidad de un solo Worker sobre D1/KV (`shac-node-worker`), y en Ola 3 cualquier canal en tiempo real o webhook de alto volumen puede moverse a un `DurableObject` (ya existe infraestructura DO en `wrangler.jsonc` con `BranchInventoryDO`) o a un Worker satélite sin reescribir la lógica de negocio, prompts, semáforo ni herramientas.

**Fortalezas:**

- Menor tiempo hasta tener valor real en producción (`crm.pc911itglobal.com`) sin romper ni complicar el despliegue actual.  
- Evita reescrituras futuras gracias a las fronteras limpias y archivos modulares (`<= 320` LOC por archivo).  
- Permite decidir con métricas reales de uso en clientes piloto cuándo conviene activar WebSockets en DO o AI Gateway dedicado.

**Debilidades y Riesgos:**

- En Olas 1–2 el *Handoff* a humano opera por polling/notificación dentro del CRM en lugar de WebSocket instantáneo (salvo que se apoye en el canal Realtime existente de sucursal).  
- Requiere disciplina técnica estricta en diseño de interfaces desde el día uno para que el desacoplamiento sea real y no cosmético.

---

### 5.4 Matriz Comparativa de Decisión (Los 3 Criterios / Enfoques)

| Criterio de Evaluación | Enfoque A (Nativo en `shac-node-worker`) | Enfoque B (Worker Satélite \+ Agents SDK DO) | Enfoque C (Híbrido Progresivo Desacoplado) |
| :---- | :---- | :---- | :---- |
| **Velocidad de salida a producción (MVP vendible)** | Alta (1 solo Worker, 0 infra nueva) | Baja/Media (nuevo Worker \+ bindings \+ auth inter-worker) | **Alta** (igual de rápido que A en Olas 1–2) |
| **Complejidad de despliegue multi-tenant** | Baja | Alta (orquestar 2 Workers por tenant o routing gateway) | **Baja al inicio**, escalable bajo demanda |
| **Impacto en tamaño bundle `< 1024 KiB` gzip-9** | Bajo (\~15-30 KiB extra con `fetch` limpio) | Nulo en `shac-node-worker` | **Bajo** en `shac-node-worker` (\~15-30 KiB extra) |
| **Latencia para consultar/mutar D1 y DO del CRM** | Óptima (ejecución in-process sin salto HTTP) | \+1 salto Service Binding / MCP | **Óptima** en Olas 1–2 |
| **Live Handoff por WebSocket en tiempo real** | Limitado (SSE por turno \+ polling/notificación) | Nativo con `ConversationDO` | Polling/Realtime en Ola 2; **migrable a DO en Ola 3** |
| **Aislamiento de carga de webhooks WhatsApp/alto tráfico** | Comparte Worker con POS | Aislado completamente | Comparte al inicio; **extraíble sin reescritura** |
| **Alineación con reglas del repo (`<= 320` LOC, BDD/TDD)** | Alta | Media (más superficie de integración entre apps) | **Muy Alta** |
| **Riesgo de sobreingeniería temprana** | Bajo | Alto | **Bajo** |

---

## 6\. Modelo de Datos y Contratos Propuestos (Expand-Only `0009`)

Respetando la regla de **no modificar migraciones congeladas `0001..0008`**, toda persistencia nueva entra en una migración expand-only `0009_ai_agent_platform.sql` en `packages/db-d1/migrations/`:

| Tabla Propuesta | Responsabilidad Principal | Columnas Clave |
| :---- | :---- | :---- |
| `ai_agent_profiles` | Configuración separada por tipo de agente (`staff_copilot` vs `customer_concierge`) por tenant/org | `id`, `tenant_id`, `org_id`, `agent_kind`, `display_name`, `persona_prompt`, `tone`, `provider_mode` (`managed` \| `byok`), `provider_id`, `model_id`, `api_key_enc`, `allowed_origins_json`, `is_enabled`, `config_json` |
| `ai_knowledge_docs` | Base de Conocimiento del Customer Concierge (FAQs, horarios, políticas, garantías, texto extraído) | `id`, `tenant_id`, `org_id`, `category`, `title`, `content_text`, `keywords_json`, `is_public`, `priority`, `is_active` |
| `ai_conversations` | Hilos de conversación con separación estricta de audiencia y soporte a Handoff | `id`, `tenant_id`, `org_id`, `agent_kind`, `channel` (`drawer` \| `web_widget` \| `public_chat` \| `quote` \| `portal` \| `kiosk` \| `whatsapp` \| `telegram`), `visitor_or_user_id`, `party_id`, `route_context`, `status` (`active` \| `handed_off` \| `closed`), `handoff_summary`, `assigned_user_id`, `last_message_at` |
| `ai_messages` | Mensajes por turno, herramientas invocadas y referencias a `kernel_ai_proposals` | `id`, `tenant_id`, `conversation_id`, `role` (`user` \| `assistant` \| `tool`), `content`, `tool_calls_json`, `proposal_id`, `model_id`, `input_tokens`, `output_tokens`, `created_at` |
| `ai_usage_ledger` | Contabilidad de consumo por tenant para cuotas y facturación como proveedor | `id`, `tenant_id`, `org_id`, `agent_kind`, `provider_mode`, `model_id`, `period_ym`, `turns_count`, `input_tokens`, `output_tokens`, `estimated_cost_minor`, `updated_at` |

### 6.1 Extensión de Contratos Existentes

- **`packages/kernel/src/profile-schema.ts`:** ampliar `entitlements` (manteniendo compatibilidad retroactiva con perfiles ya guardados en `CONFIG_KV`) con un bloque opcional `aiProvider?: { monthlyManagedTurnsLimit: number; allowByok: boolean; customerAgentEnabled: boolean; whatsappEnabled: boolean }`.  
- **`apps/web-spa` (Superficies UI):**  
  - Mantener intactas las pantallas congeladas `#1..#10` de `DESIGN.md` (los tests `ui-freeze-guard.test.ts` y `ui-freeze-screens-8-9-10.test.ts` deben seguir pasando).  
  - Evolucionar `AiAssistantDrawer.tsx` con contexto de ruta, badges de Semáforo y ejecución 1-clic de propuestas.  
  - Añadir pestaña o vista de **Configuración de Agentes IA & Base de Conocimiento** (donde el dueño copia su `<script>` / `<iframe>` embebible para su web, edita FAQs, consulta consumo vs cuota y configura BYOK opcional).  
  - Añadir ruta pública `/chat` y botón discreto de asistente en `/quote/$orderNumber`, `/portal` y `/kiosk/price-check`.

---

## 7\. Hoja de Ruta Sugerida en 3 Olas Verificables

### Ola 1 — Núcleo Proveedor \+ Clippy Operativo Real \+ Ejecución de Proposal Cards

1. Migración expand-only `0009_ai_agent_platform.sql` \+ extensión de `profile-schema.ts` y `apps/control-plane`.  
2. Paquete `@shac/mod-ai-agents` con `LlmProviderAdapter` (Workers AI \+ OpenAI/Gemini/Anthropic BYOK) y control de cuotas en `ai_usage_ledger`.  
3. Reparar `automation.proposals.decide` para que `APPROVED` ejecute el `targetCommandId` real de forma idempotente (incluyendo acciones de configuración `system.profile.switch` y lotes).  
4. `StaffAgentRuntime` con Semáforo de 3 niveles sobre `ALL_COMMANDS` filtrado por `actor.perms` \+ herramientas de importación texto/CSV \+ contexto de ruta en `AiAssistantDrawer.tsx`.

### Ola 2 — Customer Concierge Omnicanal (Web, Cotizaciones, Portal y Kiosco)

1. `CustomerAgentRuntime` aislado con whitelist de 6 herramientas públicas (`catalog.public.search`, `kb.search`, `lead.capture`, `quote.request.draft`, `order.status.verify`, `handoff.escalate`).  
2. CRUD de perfil de bot \+ Base de Conocimiento (KB) en el CRM (editable manualmente o pidiéndoselo al propio Clippy).  
3. Canales de atención: página `/chat`, widget embebible `<script>`/`<iframe>` por tenant, asistente contextual en `/quote/$orderNumber`, `/portal` y `/kiosk/price-check`.  
4. Flujo completo de Handoff a bandeja del equipo (`comm_threads_and_messages` \+ `auto_inbox_ops` \+ notificación in-app con resumen ejecutivo).

### Ola 3 — Canales de Mensajería Externa, Facturación de IA y Escala DO

1. Webhooks bidireccionales de **WhatsApp Business** y **Telegram** conectados al mismo `CustomerAgentRuntime`.  
2. Panel de consumo, alertas de cuota (80% / 100%) y métricas por tenant en `apps/control-plane`.  
3. Evaluación de extracción del transporte en vivo a `ConversationDO` / WebSocket para chat humano\<-\>cliente simultáneo si el volumen de tenants activos lo justifica.

---

## 8\. Decisiones Arquitectónicas y Comerciales Aprobadas (100% Cloudflare Native · 2026-12-10)

1. **Arquitectura seleccionada — Enfoque C (100% Cloudflare Native sobre `shac-node-worker`):**  
   - Runtime de agentes: [Cloudflare Agents SDK](https://github.com/cloudflare/agents) con `@cloudflare/think` montado en Hono vía `hono-agents`, usando dos clases de Durable Objects SQLite físicamente separadas (`StaffCopilotAgent` y `CustomerConciergeAgent`) para el Muro de Fuego duro.  
   - Orquestación Clippy Operativo: [Cloudflare Code Mode](https://developers.cloudflare.com/agents/tools/codemode/ai-sdk/) (`@cloudflare/codemode`) con `worker_loaders` (`LOADER`), `globalOutbound: null` obligatorio y `ToolSetConnector` (`needsApproval`) conectado a la ejecución real de `proposals-decide.ts`.  
   - Proveedor Multi-LLM, Cuotas y Seguridad: [Cloudflare AI Gateway Dynamic Routing](https://developers.cloudflare.com/ai-gateway/features/routing/dynamic-routing/) \+ [BYOK Stored Keys](https://developers.cloudflare.com/ai-gateway/configuration/bring-your-own-keys/) (Secrets Store) \+ [AI Gateway Guardrails](https://developers.cloudflare.com/ai-gateway/features/guardrails/) (`@cf/meta/prompt-guard-2-86m` contra prompt injection \+ `@cf/meta/llama-guard-3-8b` \+ DLP gratis).  
   - Base de Conocimiento (KB): [Cloudflare AI Search](https://developers.cloudflare.com/ai-search/how-to/per-tenant-search/) (`ai_search_namespaces`) con aislamiento físico por tenant, búsqueda híbrida (vector \+ BM25 \+ RRF), crawler web y OCR nativo de PDFs hasta 10 MiB.  
   - Anti-abuso público: Binding nativo de Cloudflare Rate Limiting en `/api/public/ai/*` (prohibido usar `CONFIG_KV` para contadores de escritura por request).  
2. **Modelos y cuotas aprobadas:**  
   - Clippy Operativo: `@cf/meta/llama-3.3-70b-instruct-fp8-fast` (precisión en Code Mode/Zod). Customer Concierge: modelo rápido con tope `max_tokens: 512` y degradación determinista a FAQ/catálogo al 100% de cuota.  
   - Cuotas administradas: Starter (300 internos \+ 1,000 cliente final), Growth (2,000 \+ 5,000 \+ BYOK opcional), Pro (5,000 \+ BYOK completo).  
3. **Posicionamiento Comercial Validado (Ver documento [VALIDACION\_NEGOCIO\_SHAC\_AI\_PROVIDER\_2026-12-10](https://docs.google.com/document/d/1w0uVfREim_oMYX9YP4EREOSaE4sS3p1fgv22lfZUpo8/edit)):**  
   - Cabeza de playa enfocada: `retail-pos` y `tech-service` multi-SKU (ancla: `pc911itglobal`) \+ canal White-Label para integradores IT / agencias (USD 399–499/mes con subcuentas sobre Cloudflare for SaaS).  
   - Ticket recomendado con IA incluida: USD 149–249/mes directo (evitando la trampa de CAC de USD 49/mes con venta consultiva).  
   - Cuña de posicionamiento en LATAM: resolver las 3 causas del 82% de rollback de agentes IA en producción (fuga de datos, alucinaciones de precio y falta de auditoría).  
4. **Política de Stock al Cliente Final:** Cualitativo por defecto ("Disponible" / "Quedan pocas unidades" / "Agotado") con flag opcional `exposeExactStock: false` en `ai_agent_profiles.config_json`. Costos y márgenes prohibidos por SQL en todos los casos.  
5. **Semáforo Rojo vs Amarillo y Prioridad de Canales:**  
   - Rojo (diff explícito \+ `humanConfirmed: true` \+ auditoría SHA-256): precios unitarios/lote, descuentos \> 10%, impuestos/monedas, PIN, usuarios/permisos, importaciones \> 1 registro, finanzas/cierres.  
   - Amarillo (1 clic): alta de 1 cliente, nota/interacción, borrador de cotización, edición de FAQs/bienvenida.  
   - Ola 2 sale con Widget web \+ `/chat` \+ `/quote` \+ Kiosco (sin bloquearse por aprobaciones de Meta), dejando ChannelAdapter listo para WhatsApp Business en Ola 3\.

---

## 9\. Plan ODD / Handoff Tareas\_TDD — Ola 1 (Antigravity · Nodo beast)

- **Outcome:** OUT-AI-01 — Fundación 100% Cloudflare Native (D1 0009, AI Gateway \+ BYOK \+ Prompt Guard/DLP, reparación real de `proposals-decide.ts` y StaffCopilotAgent con Code Mode en `AiAssistantDrawer.tsx`).  
- **Invariantes obligatorios:** No modificar migraciones congeladas 0001..0008; mantener en verde `ui-freeze-guard.test.ts` y `ui-freeze-screens-8-9-10.test.ts`; tope \<= 320 LOC por archivo; `globalOutbound: null` en DynamicWorkerExecutor; cero rutas absolutas de OS; bundle `shac-node-worker` \< 1024 KiB gzip-9 (si supera 850 KiB, extraer DOs a `apps/ai-worker` vía Service Binding); cero aritmética float (`*_minor`).

| Task\_ID | Outcome\_ID | Tarea\_Atomica | Archivos\_Objetivo | Verification Command (RDD) |
| :---- | :---- | :---- | :---- | :---- |
| `T-AI-01` | `OUT-AI-01` | Agregar bindings `worker_loaders` (`LOADER`), `durable_objects` (`StaffCopilotAgent`, `CustomerConciergeAgent`) y `ai_search_namespaces` (`AI_SEARCH`) en `wrangler.jsonc` \+ dependencias `@cloudflare/codemode`, `agents`, `@cloudflare/think`, `hono-agents` y validar bundle \< 1024 KiB gzip-9 | `apps/node-worker/wrangler.jsonc`, `apps/node-worker/package.json`, `apps/node-worker/src/env.ts` | `pnpm -r typecheck && pnpm --filter @shac/node-worker exec wrangler deploy --dry-run` |
| `T-AI-02` | `OUT-AI-01` | Crear migración expand-only `0009_ai_agent_platform.sql` (5 tablas) \+ esquema Drizzle y extensión retrocompatible `entitlements.aiProvider` en `profile-schema.ts` | `packages/db-d1/migrations/0009_ai_agent_platform.sql`, `packages/db-d1/src/schema/ai-agents.ts`, `packages/kernel/src/profile-schema.ts` | `pnpm --filter @shac/db-d1 test && pnpm --filter @shac/kernel test` |
| `T-AI-03` | `OUT-AI-01` | Reparar gap crítico en `proposals-decide.ts`: al aprobar (`APPROVED` \+ `humanConfirmed: true`), ejecutar `targetCommandId` real de forma idempotente (`clientMutationId = proposalId`) respetando `actor.perms`, registrando `FAILED` si falla y soportando lotes | `packages/modules/automation/src/commands/proposals-decide.ts`, `apps/node-worker/src/command-registry.ts`, `packages/modules/automation/src/__tests__/proposals-decide.test.ts` | `pnpm --filter @shac/mod-automation test && pnpm --filter @shac/node-worker test proposals-decide` |
| `T-AI-04` | `OUT-AI-01` | Crear paquete `@shac/mod-ai-agents` con puertos limpios (`LlmProviderAdapter` sobre Cloudflare AI Gateway con metadata `tenantId/plan` \+ BYOK Stored Keys, `UsageLedger` y clasificador Semáforo Verde/Amarillo/Rojo) | `packages/modules/ai-agents/src/ports.ts`, `packages/modules/ai-agents/src/gateway-adapter.ts`, `packages/modules/ai-agents/src/risk-classifier.ts`, `packages/modules/ai-agents/src/__tests__/risk-classifier.test.ts` | `pnpm --filter @shac/mod-ai-agents test` |
| `T-AI-05` | `OUT-AI-01` | Implementar `StaffCopilotAgent` (DO sobre `@cloudflare/think` montado vía `hono-agents` en `/api/ai/staff/*`) con `DynamicWorkerExecutor` (`LOADER`, `globalOutbound: null`) y `ToolSetConnector` filtrado por `actor.perms` \+ `needsApproval` automático para Nivel Rojo/Amarillo | `packages/modules/ai-agents/src/staff-copilot-agent.ts`, `apps/node-worker/src/ai-staff-routes.ts`, `apps/node-worker/src/__tests__/staff-copilot.test.ts` | `pnpm --filter @shac/node-worker test staff-copilot` |
| `T-AI-06` | `OUT-AI-01` | Evolucionar `AiAssistantDrawer.tsx` en `apps/web-spa` con contexto de ruta (`pathname`, `activeOrgId`), badges de Semáforo, aprobación 1-clic / preview de diff conectado a `proposals-decide` y acciones client-side (`ui.navigate`) sin romper pantallas congeladas | `apps/web-spa/src/views/AiAssistantDrawer.tsx`, `apps/web-spa/src/components/ai/ProposalActionCard.tsx`, `apps/web-spa/src/__tests__/ai-assistant-drawer.test.tsx` | `pnpm --filter @shac/web-spa test ui-freeze && pnpm --filter @shac/web-spa test ai-assistant-drawer` |

---

## 10\. Apéndice de Escala — CONGELADO hasta Etapa B (\> USD 5,000 MRR)

Para evitar sobreingeniería temprana antes de validar pagos externos, los siguientes bloques quedan definidos como horizonte técnico pero **estrictamente congelados** hasta cerrar al menos 5 clientes pagos o 2 integradores White-Label:

- **Anillo 2 (Auto-creación de herramientas por tenant):** Patrón [Self-modifying](https://developers.cloudflare.com/agents/harnesses/self-modifying/) (`@cloudflare/worker-bundler` \+ `WorkerLoader.load()` \+ revisiones/rollback sobre workspace SQLite o Cloudflare Artifacts) y micro-apps aisladas en [Workers for Platforms](https://developers.cloudflare.com/cloudflare-for-platforms/workers-for-platforms/).  
- **Anillo 3 (Self-Healing Repo):** Conexión de telemetría \[Auto-5xx\] en GitHub Issues a agente forense en [Cloudflare Sandbox](https://developers.cloudflare.com/agents/tools/sandbox/) (`this.ctx.container`) para abrir PRs verificados con tests Red→Green.  
- **Packs Add-on de Ola 3–4:** Agente de Voz/Teléfono unificado (`agents/voice` \+ Deepgram Flux), Inbox-to-Quote vía Cloudflare Email Service, Autopilot programado (Scheduling \+ Workflows), Visión/Catálogo multimodal (Llama 3.2 Vision \+ FLUX.1 \+ búsqueda por imagen Qwen3-VL-Embedding) y BI/detección de fraude sobre Basin Pipelines \+ R2 SQL.