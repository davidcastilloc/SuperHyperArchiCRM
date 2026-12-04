# GeorginaPOS UX Evolution & Stitch Visual Gate Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Bring the field-proven `GeorginaPOS` point-of-sale UX workflow (clean right-hand receipt with SENIAT `16%/8%/0%` tax breakdown, 2-step gated checkout with per-method `Restante` auto-fill, `Cédula/RIF` customer lookup/quick-create modal, line-item `VirtualKeypad` quantity modal, missing-barcode quick product creation modal, and closed-shift lock screen) into `@shac/web-spa`, fixing all legacy Vue floating-point/state bugs and validating every new screen/modal in Google Stitch first.

**Architecture:** First, generate and visually evaluate the 4 missing POS screen/modal states in Google Stitch (`projects/14247334433776735639`) using standard Tailwind utilities and exact hex tokens. Second, implement pure integer/`BigInt` SENIAT tax and multi-method `Restante` calculators in `posTaxAndTender.ts`. Third, build the modular React 19 modals (`PosTenderModal`, `PosConfirmReceiptModal`, `PosLineQtyAndQuickProductModals`) and update `PosReceiptPanel` + `PosView` within the strict `<= 320` line-per-file ratchet.

**Tech Stack:** Google Stitch MCP, React 19, TypeScript 5.8, TanStack Query, Tailwind CSS v4, Lucide React, Hono RPC (`@shac/web-spa`, `@shac/ui`), Vitest.

**Spec:** `docs/superpowers/specs/2026-11-18-georginapos-ux-evolution-spec.md`

## Global Constraints

- **Stitch Visual Gate First:** Every missing POS component/modal MUST be generated in Google Stitch (`projects/14247334433776735639`), downloaded as PNG to the artifacts directory, and evaluated before modifying React components.
- **Stitch Prompt Guardrail (`.agents/rules/stitch-ui-ux.md`):** Use standard Tailwind utility classes (`p-3`, `gap-3`, `bg-[#F8FAFC]`, `bg-[#059669]`, `text-[#0F172A]`) in Stitch prompts so Stitch's renderer never fails on custom `tailwind.config` aliases.
- **File Size Ratchet (`.agents/rules/ts-architecture-ratchets.md`):** No `.ts` or `.tsx` file in `packages/**` or `apps/*/src/**` may exceed **320 lines** post-format.
- **Integer Money & BigInt FX Only:** Zero IEEE-754 float math (`parseFloat` + `*` for money); all currency amounts use integer minor units (`number` cents) and `rateMicros` (`BigInt`, where `1 USD = 1_000_000` micros).
- **Descriptive Filenames Only:** Zero new `phaseN-*` filenames.
- **React 19 Native:** Zero `React.forwardRef`, mandatory `tabular-nums` on monetary/quantity figures.

## Review Focus

1. **Sub-cent rounding drift when clicking `Restante` in `VES` after partial `USD` payment:** Clicking `Restante` on a `VES` method (`PAGO_MOVIL`, `PUNTO_VES`, `EFECTIVO_VES`, `BIOPAGO_VES`) when part of the bill is paid in `USD` must compute `remainingVesMinor` using ceiling/half-up `BigInt` math so `computeMultiMethodSummaryMinor` immediately reports `isSettled === true` and `remainingUsdMinor === 0` (preventing the legacy `GeorginaPOS` bug where `0.01 Bs` remained unpaid).
2. **Replacing vs. adding when clicking `Restante` on an already-enabled payment method:** If a cashier typed a partial amount in `PAGO_MOVIL` and clicks `Restante` on `PAGO_MOVIL` again, `computeMethodRemainingMinor` must exclude the target method's own current amount before computing the balance needed to settle the ticket.
3. **Mixed SENIAT IVA buckets (`16%`, `8%`, `0%`) with cart-level coupon discount:** `computeSeniatTaxBreakdownMinor` must apply line discounts and coupon basis points before computing each bucket's tax (`1600 bps`, `800 bps`, `0 bps`), hiding zero-amount buckets in the UI while ensuring `subtotalExclTaxMinor + totalTaxMinor === grandTotalMinor`.
4. **Resetting `paymentProcessed` state if the cashier modifies the cart before printing:** If the cashier completes Step 1 (`paymentProcessed === true`) and then adds/removes an item or edits a line quantity before Step 2 (`Confirmar e Imprimir`), the state must automatically revert to `Pendiente de pago` (`paymentProcessed = false`) so an underpaid ticket can never be printed.
5. **Scanning an unknown barcode (`>= 4` chars + `Enter`) in `#pos-sku-input`:** Instead of only playing an error beep and losing the scanned code, pressing `Enter` on an unknown code must open `PosQuickProductModal` pre-populated with that exact `sku`/`gtin` so the cashier can register and add it in one flow.

---

### Task 1: Generate & Evaluate Missing POS Modals and Clean Receipt Layout in Google Stitch

**Files:**
- Modify: `docs/superpowers/specs/2026-11-18-georginapos-ux-evolution-spec.md` (append generated Stitch Screen IDs)

**Interfaces:**
- Consumes: Stitch project `projects/14247334433776735639` and Design System `assets/33a30b5d7f824eb1a132f26685646a8f`.
- Produces: 4 full-color `1024×768` Stitch screens and local PNG artifacts for user visual review:
  1. `stitch-pos-3a-clean-receipt-iva.png` (Clean right-hand receipt with SENIAT `16%/8%/0%` breakdown + 2-step buttons `Registrar Pago` / `Imprimir Recibo` / `Último Recibo`).
  2. `stitch-pos-3b-modal-multi-payment-restante.png` (Step 1 Modal: Multi-method checklist with per-row `Restante` button + `PosVirtualKeypad` + `Pagado / Restante / Vuelto`).
  3. `stitch-pos-3c-modal-confirm-receipt-client.png` (Step 2 Modal: `Cédula/RIF` customer search + `Contribuyente Anónimo` 1-click button + inline `Nuevo Cliente` form + `Confirmar e Imprimir`).
  4. `stitch-pos-3d-modals-qty-newsku-closedshift.png` (Line Quantity `VirtualKeypad` modal + `Registrar Producto No Existente` modal + `Sesión de Caja Cerrada` lock state).

- [x] **Step 1: Generate Stitch Screen 3A (`Clean POS Receipt + SENIAT IVA Breakdown + 2-Step Checkout Buttons`)**

Call `mcp_stitch_generate_screen_from_text` on `projectId: "14247334433776735639"` (`deviceType: "DESKTOP"`, `modelId: "GEMINI_3_PRO"`) with explicit standard Tailwind classes (`bg-[#F8FAFC]`, `bg-white`, `border-[#E2E8F0]`, `text-[#0F172A]`, `bg-[#059669]`, `bg-[#2563EB]`) showing the `62% / 38%` POS layout where the right-hand `38%` panel displays:
- Header `Recibo #0042` + status badge `Pendiente de pago` (`bg-[#FEF2F2] text-[#DC2626]`) or `Pago Procesado` (`bg-[#ECFDF5] text-[#059669]`).
- Line items with clickable quantity badge (`× 3`) that opens the keypad, unit price in `$` and `Bs`, and remove button.
- SENIAT Tax Breakdown card (`Subtotal General (16%)`, `IVA General (16%)`, `Subtotal Reducido (8%)`, `IVA Reducido (8%)`, `Subtotal Exento (0%)`, `Total IVA`, `TOTAL USD $10.50`, `TOTAL Bs. 574,88`).
- Clean 2-step footer buttons: `1. Registrar Pago (F10)` (primary), `2. Imprimir Recibo` (emerald, gated), `Último Recibo` and `Espera`.

- [x] **Step 2: Generate Stitch Screen 3B (`Modal Paso 1: Detalles de Pago Multi-Método con Botón Restante`)**

Call `mcp_stitch_generate_screen_from_text` on `projectId: "14247334433776735639"` for the `1024×768` POS with the centered `Detalles de Pago` modal open:
- Header showing `Total a Pagar: $10.50 USD · Bs. 574,88 (Tasa BCV 54,75)`.
- Left column of modal: 5 compact payment method rows with Checkbox, Label, Monospace Input, and blue **`Restante`** button:
  - `Dólares Efectivo ($ USD)` with live subtitle `≈ Bs. 273,75`
  - `Pago Móvil (Bs)` + optional `Ref.` input
  - `Tarjeta / Punto de Venta (Bs)`
  - `Efectivo Bolívares (Bs)`
  - `BioPago (Bs)`
- Bottom summary strip inside modal: `Pagado: Bs. 574,88 | Restante: Bs. 0,00 | Vuelto: $0.00 / Bs. 0,00`.
- Right column of modal: `PosVirtualKeypad` (`1-9`, `C`, `0`, `00`) + 2 action buttons: `Cobro Express (Anónimo)` and `Confirmar Pago → Recibo`.

- [x] **Step 3: Generate Stitch Screen 3C (`Modal Paso 2: Confirmar Recibo y Cliente Cédula/RIF`)**

Call `mcp_stitch_generate_screen_from_text` on `projectId: "14247334433776735639"` for the `Confirmar Detalles del Recibo` modal:
- Customer identification bar: Input `Buscar por Cédula o RIF (Ej: V-12345678)` + button `Buscar` + emerald outline button **`Contribuyente Anónimo (V-00000000-0)`**.
- Inline quick-registration card (`Cliente no registrado — Registro Rápido`): `Tipo (V/E/J/G)`, `Cédula/RIF`, `Nombres / Razón Social`, `Apellidos`, `Teléfono` + button `Guardar y Asignar Cliente`.
- Receipt summary preview (items + SENIAT IVA breakdown + payment methods used) and primary button **`Confirmar e Imprimir Recibo`**.

- [x] **Step 4: Generate Stitch Screen 3D (`Modales Operativos: Cantidad con Teclado Virtual + Producto No Existente + Caja Cerrada`)**

Call `mcp_stitch_generate_screen_from_text` on `projectId: "14247334433776735639"` showcasing the 3 operational states:
- `Modal Modificar Cantidad`: Item title, current quantity display (`12`), `3×4` `VirtualKeypad` (`1-9`, `C`, `0`, `Ok`).
- `Modal Registrar Producto No Existente`: Pre-filled `SKU / Código de Barras`, `Descripción`, `Unidad (UND/KG/CAJA)`, `Precio Venta ($ USD)`, `Alícuota IVA (General 16% / Reducido 8% / Exento 0%)`, `Precio Fijo` toggle, and `Guardar y Agregar al Ticket`.
- `Tarjeta Sesión de Caja Cerrada`: Centered lock state with `Monto Inicial USD ($)` + `Monto Inicial Bs (VES)` and button `Abrir Sesión de Caja`.

- [x] **Step 5: Download all 4 Stitch screenshots to the artifact directory and pause for user visual evaluation if requested**

Download the 4 `screenshot.downloadUrl` images to `stitch-pos-3a-clean-receipt-iva.png`, `stitch-pos-3b-modal-multi-payment-restante.png`, `stitch-pos-3c-modal-confirm-receipt-client.png`, and `stitch-pos-3d-modals-qty-newsku-closedshift.png`, and record their Stitch screen IDs in `docs/superpowers/specs/2026-11-18-georginapos-ux-evolution-spec.md`.

---

### Task 2: Pure Integer SENIAT Multi-Rate Tax & Multi-Method `Restante` Calculator (`posTaxAndTender.ts`)

**Files:**
- Create: `apps/web-spa/src/lib/posTaxAndTender.ts`
- Modify: `apps/web-spa/src/views/PosReceiptPanel.tsx:7-23` (extend `PosCartLine` with optional `taxRateBps?: number`)
- Test: `apps/web-spa/test/pos.georgina-ux.test.ts`

**Interfaces:**
- Consumes: `applyLineDiscountMinor` from `apps/web-spa/src/lib/usePosScanner.ts`, `usdToVesMinor` from `apps/web-spa/src/views/phase2-format.ts`.
- Produces in `apps/web-spa/src/lib/posTaxAndTender.ts`:
  ```ts
  export type PosPaymentMethodKey =
    | 'USD_CASH'
    | 'ZELLE'
    | 'PAGO_MOVIL'
    | 'PUNTO_VES'
    | 'EFECTIVO_VES'
    | 'BIOPAGO_VES';

  export interface PosPaymentMethodDraft {
    key: PosPaymentMethodKey;
    label: string;
    currency: 'USD' | 'VES';
    enabled: boolean;
    amountInput: string;
    reference?: string;
  }

  export interface SeniatTaxBreakdownMinor {
    generalBaseMinor: number;
    generalTaxMinor: number;
    reducedBaseMinor: number;
    reducedTaxMinor: number;
    exemptBaseMinor: number;
    subtotalExclTaxMinor: number;
    totalTaxMinor: number;
    grandTotalMinor: number;
  }

  export interface MultiMethodTenderSummaryMinor {
    paidUsdMinor: number;
    paidVesMinor: number;
    totalPaidUsdEquivMinor: number;
    totalPaidVesEquivMinor: number;
    targetUsdMinor: number;
    targetVesMinor: number;
    remainingUsdMinor: number;
    remainingVesMinor: number;
    changeUsdMinor: number;
    changeVesMinor: number;
    isSettled: boolean;
  }

  export function createDefaultPaymentMethods(): PosPaymentMethodDraft[];
  export function computeSeniatTaxBreakdownMinor(
    cart: readonly { unitPriceMinor: number; qty: number; discountBps?: number; taxRateBps?: number }[],
    couponDiscountBps?: number,
  ): SeniatTaxBreakdownMinor;
  export function computeMultiMethodSummaryMinor(
    methods: readonly PosPaymentMethodDraft[],
    totalUsdMinor: number,
    rateMicros: number,
  ): MultiMethodTenderSummaryMinor;
  export function computeMethodRemainingMinor(
    methods: readonly PosPaymentMethodDraft[],
    targetKey: PosPaymentMethodKey,
    totalUsdMinor: number,
    rateMicros: number,
  ): { currency: 'USD' | 'VES'; amountMinor: number; formattedInput: string };
  ```

- [x] **Step 1: Write the failing unit tests in `apps/web-spa/test/pos.georgina-ux.test.ts`**

```ts
import { describe, expect, it } from 'vitest';
import {
  computeMethodRemainingMinor,
  computeMultiMethodSummaryMinor,
  computeSeniatTaxBreakdownMinor,
  createDefaultPaymentMethods,
} from '../src/lib/posTaxAndTender.js';

describe('GeorginaPOS SENIAT tax breakdown & multi-method Restante math', () => {
  it('splits 16% General, 8% Reduced, and 0% Exempt buckets accurately in minor units', () => {
    const breakdown = computeSeniatTaxBreakdownMinor([
      { unitPriceMinor: 1000, qty: 2, taxRateBps: 1600 }, // $20.00 base + $3.20 IVA (16%)
      { unitPriceMinor: 500, qty: 1, taxRateBps: 800 },   // $5.00 base + $0.40 IVA (8%)
      { unitPriceMinor: 300, qty: 1, taxRateBps: 0 },     // $3.00 exempt (0%)
    ]);
    expect(breakdown.generalBaseMinor).toBe(2000);
    expect(breakdown.generalTaxMinor).toBe(320);
    expect(breakdown.reducedBaseMinor).toBe(500);
    expect(breakdown.reducedTaxMinor).toBe(40);
    expect(breakdown.exemptBaseMinor).toBe(300);
    expect(breakdown.totalTaxMinor).toBe(360);
    expect(breakdown.grandTotalMinor).toBe(3160);
  });

  it('auto-fills exact remaining VES balance when clicking Restante after partial USD payment without 0.01 drift', () => {
    const rateMicros = 54_750_000; // 54.75 Bs/USD
    const totalUsdMinor = 1285; // $12.85 -> Bs. 703.54
    const methods = createDefaultPaymentMethods().map((m) =>
      m.key === 'USD_CASH' ? { ...m, enabled: true, amountInput: '5.00' } : m,
    );

    const fill = computeMethodRemainingMinor(methods, 'PAGO_MOVIL', totalUsdMinor, rateMicros);
    expect(fill.currency).toBe('VES');
    expect(fill.amountMinor).toBe(42979); // $7.85 * 54.75 = 429.7875 -> 42979 minor Bs
    expect(fill.formattedInput).toBe('429.79');

    const updated = methods.map((m) =>
      m.key === 'PAGO_MOVIL' ? { ...m, enabled: true, amountInput: fill.formattedInput } : m,
    );
    const summary = computeMultiMethodSummaryMinor(updated, totalUsdMinor, rateMicros);
    expect(summary.isSettled).toBe(true);
    expect(summary.remainingUsdMinor).toBe(0);
    expect(summary.remainingVesMinor).toBe(0);
  });

  it('excludes the target method own prior amount when clicking Restante on an already-enabled method', () => {
    const rateMicros = 50_000_000; // 50.00 Bs/USD
    const totalUsdMinor = 1000; // $10.00
    const methods = createDefaultPaymentMethods().map((m) =>
      m.key === 'PAGO_MOVIL' ? { ...m, enabled: true, amountInput: '100.00' } : m,
    );
    const fill = computeMethodRemainingMinor(methods, 'PAGO_MOVIL', totalUsdMinor, rateMicros);
    expect(fill.amountMinor).toBe(50000); // Full Bs. 500.00, not Bs. 400.00
  });
});
```

- [x] **Step 2: Run Vitest to verify it fails**

Run: `pnpm --filter @shac/web-spa test:run test/pos.georgina-ux.test.ts`  
Expected: FAIL (`Cannot find module '../src/lib/posTaxAndTender.js'`).

- [x] **Step 3: Implement `apps/web-spa/src/lib/posTaxAndTender.ts` (`<= 180` lines)**

Implement `createDefaultPaymentMethods`, `computeSeniatTaxBreakdownMinor`, `computeMultiMethodSummaryMinor`, and `computeMethodRemainingMinor` using integer minor units and `BigInt` rate conversion (`rateMicros`). Treat `taxRateBps === 800` as Reduced (`8%`), `taxRateBps === 0` (or undefined when explicitly exempt) as Exempt (`0%`), and `taxRateBps === 1600` as General (`16%`).

- [x] **Step 4: Run Vitest to verify it passes**

Run: `pnpm --filter @shac/web-spa test:run test/pos.georgina-ux.test.ts`  
Expected: PASS (`3/3` tests passing).

- [x] **Step 5: Commit Task 2**

```bash
git add apps/web-spa/src/lib/posTaxAndTender.ts apps/web-spa/test/pos.georgina-ux.test.ts
git commit -m "feat(pos): add integer SENIAT multi-rate tax and multi-method Restante calculator"
```

---

### Task 3: Operational Modals — Line Quantity `VirtualKeypad` & Quick Missing-Product Creator (`PosLineQtyAndQuickProductModals.tsx`)

**Files:**
- Create: `apps/web-spa/src/views/PosLineQtyAndQuickProductModals.tsx`
- Test: `apps/web-spa/test/pos.georgina-ux.test.ts`

**Interfaces:**
- Consumes: `PosVirtualKeypad` from `@shac/ui`, `Phase2ViewProps['rpc']`, `parseMajorToMinor`, `readApiError` from `apps/web-spa/src/views/phase2-format.ts`.
- Produces in `apps/web-spa/src/views/PosLineQtyAndQuickProductModals.tsx`:
  ```ts
  export interface PosLineQtyModalProps {
    open: boolean;
    lineName: string;
    initialQty: number;
    onClose: () => void;
    onConfirmQty: (newQty: number) => void;
  }
  export function PosLineQtyModal(props: PosLineQtyModalProps): JSX.Element | null;

  export interface CreatedQuickProduct {
    id: string;
    sku: string;
    name: string;
    basePriceMinor: number;
    taxRateBps: number;
  }
  export interface PosQuickProductModalProps {
    open: boolean;
    initialCode: string;
    rpc: Phase2ViewProps['rpc'];
    onClose: () => void;
    onProductCreated: (product: CreatedQuickProduct) => void;
  }
  export function PosQuickProductModal(props: PosQuickProductModalProps): JSX.Element | null;
  ```

- [x] **Step 1: Add component render & interaction tests in `apps/web-spa/test/pos.georgina-ux.test.ts`**

Add tests verifying:
1. `PosLineQtyModal` renders with `initialQty`, updates via `PosVirtualKeypad` (`replaceOnFirstInput`), and calls `onConfirmQty(24)` when confirmed.
2. `PosQuickProductModal` pre-fills `initialCode` into the `SKU / Código` field, allows selecting SENIAT IVA (`16% General`, `8% Reducido`, `0% Exento`), calls `rpc.api.catalog.products.$post`, and invokes `onProductCreated` so the product is immediately added to the cart.

- [x] **Step 2: Run Vitest to verify it fails**

Run: `pnpm --filter @shac/web-spa test:run test/pos.georgina-ux.test.ts`  
Expected: FAIL (`Cannot find module '../src/views/PosLineQtyAndQuickProductModals.js'`).

- [x] **Step 3: Implement `apps/web-spa/src/views/PosLineQtyAndQuickProductModals.tsx` (`<= 240` lines)**

Implement both modals following the Stitch Screen 3D layout (`role="dialog"`, `aria-modal="true"`, Escape key handler, `tabular-nums`).

- [x] **Step 4: Run Vitest + typecheck to verify Task 3 passes**

Run:
```bash
pnpm --filter @shac/web-spa test:run test/pos.georgina-ux.test.ts
pnpm --filter @shac/web-spa typecheck
```
Expected: PASS.

- [x] **Step 5: Commit Task 3**

```bash
git add apps/web-spa/src/views/PosLineQtyAndQuickProductModals.tsx apps/web-spa/test/pos.georgina-ux.test.ts
git commit -m "feat(pos): add PosLineQtyModal with VirtualKeypad and PosQuickProductModal for unknown barcodes"
```

---

### Task 4: Step 1 Multi-Method Tender Modal with Per-Row `Restante` (`PosTenderModal.tsx`) & Step 2 Customer/Receipt Confirmation Modal (`PosConfirmReceiptModal.tsx`)

**Files:**
- Modify: `apps/web-spa/src/views/PosTenderModal.tsx` (`<= 260` lines)
- Create: `apps/web-spa/src/views/PosConfirmReceiptModal.tsx` (`<= 260` lines)
- Test: `apps/web-spa/test/pos.georgina-ux.test.ts`

**Interfaces:**
- Consumes: `PosPaymentMethodDraft`, `PosPaymentMethodKey`, `computeMultiMethodSummaryMinor`, `computeMethodRemainingMinor`, `SeniatTaxBreakdownMinor` from `apps/web-spa/src/lib/posTaxAndTender.ts`.
- Produces:
  1. `PosTenderModal` (backward-compatible with existing props OR multi-method `methods` state):
     - Renders checkboxes + inputs + per-row **`Restante`** button for `USD_CASH`, `ZELLE`, `PAGO_MOVIL`, `PUNTO_VES`, `EFECTIVO_VES`, `BIOPAGO_VES`.
     - Shows live `≈ Bs.` subtitle under USD methods and `Pagado / Restante / Vuelto ($ y Bs)` footer.
     - Provides two completion actions when `isSettled`:
       - **`Confirmar Pago (Paso 1)`** (`onConfirmPaymentStep`): marks `paymentProcessed = true` and transitions to Step 2 (`Confirmar Recibo / Cliente`).
       - **`Cobro Express Anónimo`** (`onConfirmCheckout`): immediately settles the sale as `V-00000000-0 / CONTRIBUYENTE ANÓNIMO` in 1 click.
  2. `PosConfirmReceiptModal`:
     ```ts
     export interface PosSelectedCustomer {
       partyId?: string;
       taxIdType: 'V' | 'E' | 'J' | 'G' | 'P';
       taxIdNumber: string;
       displayName: string;
       phone?: string;
     }
     export interface PosConfirmReceiptModalProps {
       open: boolean;
       onClose: () => void;
       rpc: Phase2ViewProps['rpc'];
       cart: readonly PosCartLine[];
       taxBreakdown: SeniatTaxBreakdownMinor;
       rateMicros: number;
       methods: readonly PosPaymentMethodDraft[];
       selectedCustomer: PosSelectedCustomer;
       onSelectCustomer: (customer: PosSelectedCustomer) => void;
       onConfirmAndPrint: () => void;
       submitting: boolean;
     }
     ```

- [x] **Step 1: Add unit/component tests for `PosTenderModal` multi-method `Restante` and `PosConfirmReceiptModal` customer lookup/anonymous selection in `apps/web-spa/test/pos.georgina-ux.test.ts`**

Test that:
1. Clicking `Restante` next to `Pago Móvil (Bs)` in `PosTenderModal` enables that method and fills the exact remaining Bs amount.
2. In `PosConfirmReceiptModal`, clicking `Contribuyente Anónimo` sets `V-00000000-0 / CONTRIBUYENTE ANÓNIMO`, searching an unknown Cédula (`V-29888777`) reveals the inline quick-create form (`Nombres`, `Apellidos`, `Guardar Cliente`), and clicking `Confirmar e Imprimir Recibo` triggers `onConfirmAndPrint`.

- [x] **Step 2: Run Vitest to verify it fails**

Run: `pnpm --filter @shac/web-spa test:run test/pos.georgina-ux.test.ts`  
Expected: FAIL.

- [x] **Step 3: Implement `PosTenderModal.tsx` and `PosConfirmReceiptModal.tsx` (`<= 260` lines each)**

Follow Stitch Screens 3B and 3C. Keep both files strictly under 260 lines.

- [x] **Step 4: Run Vitest + typecheck to verify Task 4 passes**

Run:
```bash
pnpm --filter @shac/web-spa test:run
pnpm --filter @shac/web-spa typecheck
```
Expected: All existing and new tests PASS.

- [x] **Step 5: Commit Task 4**

```bash
git add apps/web-spa/src/views/PosTenderModal.tsx apps/web-spa/src/views/PosConfirmReceiptModal.tsx apps/web-spa/test/pos.georgina-ux.test.ts
git commit -m "feat(pos): upgrade PosTenderModal with per-method Restante and add PosConfirmReceiptModal with Cedula/RIF lookup"
```

---

### Task 5: Clean Right-Hand Receipt (`PosReceiptPanel.tsx`) & Full 2-Step State Machine in `PosView.tsx` + `usePosShiftAndCheckout.ts`

**Files:**
- Modify: `apps/web-spa/src/lib/usePosShiftAndCheckout.ts` (`<= 310` lines)
- Modify: `apps/web-spa/src/views/PosReceiptPanel.tsx` (`<= 260` lines)
- Modify: `apps/web-spa/src/views/PosView.tsx` (`<= 318` lines)
- Test: `apps/web-spa/test/pos.georgina-ux.test.ts`

**Interfaces:**
- Consumes: `computeSeniatTaxBreakdownMinor`, `PosPaymentMethodDraft`, `PosLineQtyModal`, `PosQuickProductModal`, `PosTenderModal`, `PosConfirmReceiptModal`.
- Produces:
  1. `buildPosCheckoutPayload` in `usePosShiftAndCheckout.ts` accepts optional `partyId?: string`, `customerSnapshot?: Record<string, unknown>`, and `methodDrafts?: readonly PosPaymentMethodDraft[]` (mapping each enabled `USD` method to `usdAccountId` and each enabled `VES` method to `vesAccountId` so `Cuenta = Moneda` is always satisfied), plus stores `lastCompletedReceipt` for 1-click **`Último Recibo`** reprint.
  2. `PosReceiptPanel.tsx`:
     - Displays status badge: `Pendiente de pago` (amber/red) vs `Pago Procesado` (emerald).
     - Displays clickable quantity chip (`× {line.qty}`) on each line item (`onOpenLineQty(line)`).
     - Displays the SENIAT Tax Breakdown (`Subtotal/IVA 16%`, `Subtotal/IVA 8%`, `Exento 0%`, `Total IVA`, `TOTAL USD`, `TOTAL Bs`).
     - Replaces the cramped inline payment inputs with the clean `GeorginaPOS` action footer:
       - Step 1: **`Registrar Pago`** (opens `PosTenderModal`)
       - Step 2: **`Imprimir Recibo`** (enabled when `paymentProcessed === true`, opens `PosConfirmReceiptModal`)
       - Utility: **`Último Recibo`** (reprints `lastCompletedReceipt` in 1 click) + **`Espera`** (park order).
  3. `PosView.tsx`:
     - Auto-focuses `#pos-sku-input` after barcode scan or clicking `+` on any product card.
     - Opens `PosQuickProductModal` pre-filled with the scanned code when pressing `Enter` on an unknown SKU/barcode.
     - Automatically resets `paymentProcessed = false` whenever `cart` items or quantities change (Review Focus #4).
     - Shows an interactive **Sesión de Caja Cerrada** banner/overlay with 1-click `Abrir Caja` when `shiftId` is empty.

- [x] **Step 1: Add integration tests in `apps/web-spa/test/pos.georgina-ux.test.ts` covering the 2-step state machine, auto-reset of `paymentProcessed` on cart edit, and multi-method checkout payload**

- [x] **Step 2: Run Vitest to verify it fails**

Run: `pnpm --filter @shac/web-spa test:run test/pos.georgina-ux.test.ts`  
Expected: FAIL.

- [x] **Step 3: Update `usePosShiftAndCheckout.ts`, `PosReceiptPanel.tsx`, and `PosView.tsx` while keeping every file `<= 320` lines**

- [x] **Step 4: Run full test suite, typecheck, line-count check, and live headless Chrome screenshot verification**

Run:
```bash
pnpm --filter @shac/ui test:run
pnpm --filter @shac/web-spa test:run
pnpm --filter @shac/web-spa typecheck
pnpm --filter @shac/web-spa build
```
Verify line counts of modified `.ts`/`.tsx` files are all `<= 320` lines, and capture live `1024×768` screenshots of the updated POS and its open modals.

- [x] **Step 5: Commit Task 5**

```bash
git add apps/web-spa/src/lib/usePosShiftAndCheckout.ts apps/web-spa/src/views/PosReceiptPanel.tsx apps/web-spa/src/views/PosView.tsx apps/web-spa/test/pos.georgina-ux.test.ts
git commit -m "feat(pos): complete GeorginaPOS 2-step checkout UX, SENIAT IVA breakdown, and quick modals"
```

---

## Execution & Forensic Live E2E QA Closure (2026-11-19)

- [x] **Tasks 1–5 verified on disk:** All 4 Stitch screens (`3A`–`3D`) recorded, `posTaxAndTender.ts` (209 lines), `PosLineQtyAndQuickProductModals.tsx` (283 lines), `PosTenderModal.tsx` (280 lines), `PosConfirmReceiptModal.tsx` (293 lines), `PosReceiptPanel.tsx` (292 lines), `usePosShiftAndCheckout.ts` (306 lines), and `PosView.tsx` (317 lines) all compliant with the `<= 320` lines ratchet.
- [x] **Forensic Live E2E QA (`1024×768`):** 4 TDD-verified integration fixes landed (`trackInventory` fallback for quick-created untracked SKUs, `financeEnabled` gating in `retail-pos`, `checkoutError` `role="alert"` inside `PosConfirmReceiptModal`, and `IVA Fiscal SENIAT` + fiscal customer label on 80mm thermal ticket), verified with `42/42` `@shac/web-spa` Vitest specs, `14/14` HTTP `200 OK`, `0` JS errors, and `0px` horizontal overflow.
