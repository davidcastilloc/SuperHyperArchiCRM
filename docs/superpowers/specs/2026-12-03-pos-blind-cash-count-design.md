# Design Spec: POS Blind Cash Count & Z-Report 80mm (`Pantalla #4`)

**Date:** 2026-12-03  
**Base ADR:** `ADR-107` (Global Regional Commerce Config)  
**Target Screens (Google Stitch Project `projects/14247334433776735639`, Design System `assets/33a30b5d7f824eb1a132f26685646a8f`):**
- `4A` — Blind Denomination Counter VE (`screens/d7991d85b6e74d209d4088a438d0b8b3`)
- `4B` — US Single-Currency Counter & Optional Variance Security Gate (`screens/c9d20ecfd4924a32b852a961719fc7a0`)
- `4C` — Post-Closing Z-Report Reconciliation & 80mm ESC/POS Preview (`screens/7266675eca564579ae81098c3db215ef`)

---

## 1. Goals & Invariants

1. **Zero-Trust Blind Cash Count:** Expected drawer balances and discrepancies MUST never be exposed to the browser (DOM or HTTP JSON) before the shift closes. When a discrepancy exceeds configured tolerance on the first attempt (`confirmVariance: false`), `BranchInventoryDO` aborts shift closing with HTTP `409 VARIANCE_CONFIRMATION_REQUIRED` returning only `{ exceededCurrencies, requiresReason, requiresSupervisorPin }`.
2. **Tactile Multi-Currency Denomination Engine (`BigInt` / Minor Units):** Support physical bill and coin counting (`USD`, `VES`, `COP`, `MXN`, `EUR`, and custom fallback) synced bidirectionally with `PosVirtualKeypad` plus a 1-tap Lump-Sum toggle, using exact integer arithmetic (`0` IEEE-754 float math).
3. **Configurable Security Gate (`CONFIG_KV`):** Tenant and per-branch overrideable `CommerceCashClosingConfig`:
   - `blindMode`: `boolean` (`true` default)
   - `enableRecountGate`: `boolean` (`true` default)
   - `varianceToleranceMinor`: non-negative integer minor units (`0` default)
   - `requireReasonOnVariance`: `boolean` (`true` default)
   - `requireSupervisorPinOnVariance`: `boolean` (`false` default — when enabled or when supervisor PIN is entered, verified against `iam_users.floor_pin_hash` or active `SESSION_KV` delegation PIN with branch scope & `pos.shifts.audit` / `pos.shifts.write` / `*` permission).
4. **Zero SQL Migrations:** Persist structured denomination counts, recount attempts, variance gate trigger flag, and supervisor approval display name inside `pos_cash_closings.custom_fields`, and leverage existing `audited_by_user_id`, `audit_status` (`'balanced' | 'approved_variance' | 'pending_review'`), `observations`, and `plain_text_report`.
5. **Rich Z-Report & ESC/POS 80mm Output (`4C`):** Display active operating currencies reconciliation (`Fondo | Ventas | Gastos | Esperado | Contado | Diferencia`), `salesByMethodMinor` breakdown, denomination count summary, supervisor verification badge, 80mm thermal paper preview, and real `Print 80mm` / `USB/Serial` (WebSerial) / `.bin` export (`encodeEscPosPlainText`).
6. **Bilingual ES/EN & `1024×768` Fit:** Respect `@shac/ui` semantic tokens, `<= 320` total lines per `.ts`/`.tsx` file, and `0px` horizontal overflow.

---

## 2. Architecture Breakdown

| Layer | Responsibility | Key Files |
|---|---|---|
| `@shac/kernel` & `@shac/editions` | `CommerceCashClosingConfig` contract, defaults, Zod schemas, `ProfileLoader` preservation, `applyAppStoreToggle` merge | `packages/kernel/src/contracts.ts`, `commerce-defaults.ts`, `profile-schema.ts`; `editions/presets/src/commerce-presets.ts` |
| `@shac/actor-branch` | Blind `409` pre-close variance guard, reason/PIN flags check inside SQLite TX (`BigInt`) before mutating `hot_pos_shifts` | `packages/actor-branch/src/pos-contracts.ts`, `pos-close-and-return.ts` |
| `@shac/mod-pos` | Supervisor PIN lookup (`sha256Hex` + D1/KV), rich 80mm Z-report text builder, D1 persistence (`pos_cash_closings`) | `packages/modules/pos/src/commands/pos-schemas.ts`, `pos-shift-close-helpers.ts`, `pos-shifts.ts` |
| `@shac/ui` | Plain-text ESC/POS 80mm encoder (`encodeEscPosPlainText`) | `packages/ui/src/lib/escpos-zreport.ts`, `index.ts` |
| `@shac/web-spa` | Integer denomination presets (`posCashCount.ts`), ES/EN closing dict (`posLocaleClosing.ts`), Settings policy editor, Stitch `4A/4B/4C` modal views, `/demo-sop` sync | `apps/web-spa/src/lib/posCashCount.ts`, `posLocaleClosing.ts`, `usePosShiftAndCheckout.ts`; `views/PosBlindDenominationGrid.tsx`, `PosVarianceGateCard.tsx`, `PosZReportView.tsx`, `PosCashClosingModal.tsx`, `PosView.tsx` |
