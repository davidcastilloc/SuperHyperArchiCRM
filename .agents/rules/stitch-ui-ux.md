---
description: Protocolo UI/UX con Google Stitch MCP y Design System Industrial Tactile Precision para @shac/ui y apps/web-spa
globs: "{apps/web-spa/**,packages/ui/**,DESIGN.md}"
---
1. **Proyecto y Design System Canónicos en Stitch MCP (`stitch`):**
   - **Project ID:** `projects/14247334433776735639` (`14247334433776735639`)
   - **Design System ID:** `assets/33a30b5d7f824eb1a132f26685646a8f` (*Industrial Tactile Precision*)
   - Si actualizas tokens o reglas en `DESIGN.md`, sincroniza el Design System en Stitch con `update_design_system` o `upload_design_md`.
2. **Flujo Pantalla ↔ Código (1 vista a la vez):**
   - Antes de diseñar o rediseñar una vista de `DESIGN.md` §7, consulta el estado en Stitch (`list_screens` / `get_screen`) y aplica `assets/33a30b5d7f824eb1a132f26685646a8f` si generas o editas pantallas (`generate_screen_from_text`, `edit_screens`, `generate_variants`, `apply_design_system`).
   - **Guardrail de Renderizado Tailwind en Stitch:** Al invocar `generate_screen_from_text` o `edit_screens`, indica explícitamente en el `prompt` usar utilidades nativas de Tailwind (`p-3`, `p-4`, `gap-2.5`, `rounded-xl`, `font-mono tabular-nums`) con los tokens hexadecimales exactos de `DESIGN.md` (`bg-[#f6f7f9]`, `bg-white`, `border-[#e2e8f0]`, `bg-[#2563eb]`, `bg-[#059669]`, `bg-[#ecfdf5] text-[#065f46] border-[#a7f3d0]`, `bg-[#fffbeb] text-[#92400e] border-[#fde68a]`) en lugar de alias custom (`p-space-md`, `bg-surface-light`), porque el wrapper `web_dashboard` de Stitch puede omitir una llave `}` al final de `<script id="tailwind-config">`.
   - Al implementar en `apps/web-spa/src/views/` o `packages/ui/src/components/`, mapea la estructura hacia primitivas existentes de `@shac/ui` (`ShacAppShell`, `DataTable`, `FilterBar`, `KpiCard`, `StatusBadge`, `PosVirtualKeypad`, etc.) usando tokens semánticos de `packages/ui/src/styles/globals.css` — nunca colores hexadecimales sueltos.
3. **Invariantes React 19 + Densidad Bimodal:**
   - React 19 nativo (`ref` como prop estándar, sin `React.forwardRef`), `data-slot="..."`, `tabular-nums` en montos/SKUs/cantidades, y soporte para `data-density="touch"` (`min-h-12` / `56px` críticos) y `data-density="compact"` en temas `light` y `.dark`.
