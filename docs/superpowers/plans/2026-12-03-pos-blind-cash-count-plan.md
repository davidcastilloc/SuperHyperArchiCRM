# POS Blind Cash Count (`Pantalla #4`) & Z-Report 80mm Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to execute Tasks 1–6 atomically on `feat/pos-blind-cash-count`. Every `.ts`/`.tsx` file under `packages/`, `editions/`, and `apps/*/src/` MUST stay strictly `<= 320` total lines.

**Goal:** Deliver tactile multi-currency blind cash drawer counting by physical denominations, zero-trust backend variance recount & optional supervisor PIN gate, full Z-Report reconciliation (`Fondo | Ventas | Gastos | Esperado | Contado | Diferencia`, payment methods, denominations), and ESC/POS 80mm thermal printing (`Print / USB-Serial / .bin`), with zero SQL migrations.

**Spec & Manual:** `docs/superpowers/specs/2026-12-03-pos-blind-cash-count-design.md` and `docs/manual/arqueo-ciego-y-reporte-z.md`.

---

## Global Invariants

- **File-Size Ratchet:** Every `.ts`/`.tsx` file under `packages/`, `editions/`, and `apps/*/src/` `<= 320` total lines.
- **Integer / `BigInt` Money Only:** Zero floats anywhere in denomination math, tolerance comparison, or ESC/POS formatting.
- **Zero SQL Migrations:** Frozen `0001..0008` untouched; extra metadata persists in `pos_cash_closings.custom_fields` (`audited_by_user_id`, `audit_status`, `observations`, `plain_text_report` already exist).
- **Blind Zero-Trust Guarantee:** HTTP `409 VARIANCE_CONFIRMATION_REQUIRED` NEVER emits `expectedBalancesMinor` or `discrepancyBalancesMinor`.
- **Stitch Visual Fidelity:** Match `4A`, `4B`, `4C` using semantic `@shac/ui` tokens, `tabular-nums`, functional text `>= 11px`, light + `.dark`, `1024×768` (`0px` overflow).

---

### Task 1: Kernel & Editions Configurable `cashClosing` Policy (`@shac/kernel` + `@shac/editions`)

- [ ] **Step 1:** Add failing tests in `packages/kernel/test/pipeline.test.ts` and `editions/presets/test/commerce-presets.test.ts` checking `DEFAULT_CASH_CLOSING_CONFIG`, `ProfileLoader` preservation of `commerce.cashClosing`, and per-branch override merge.
- [ ] **Step 2:** Verify tests fail (`cashClosing` missing from schema/defaults).
- [ ] **Step 3:** Update `packages/kernel/src/contracts.ts`, `commerce-defaults.ts`, `profile-schema.ts`, `index.ts`, and `editions/presets/src/commerce-presets.ts`.
- [ ] **Step 4:** Verify `pnpm --filter @shac/kernel typecheck`, `pnpm --filter @shac/kernel test:run`, `pnpm --filter @shac/editions typecheck`, `pnpm --filter @shac/editions test:run`, line counts `<= 320`, commit atomically.

---

### Task 2: Zero-Trust Blind Variance Gate & Supervisor PIN Auth (`@shac/actor-branch` + `@shac/mod-pos`)

- [ ] **Step 1:** Create failing TDD suites `packages/actor-branch/test/pos-blind-close.test.ts` and `packages/modules/pos/test/pos.blind-cash-count.test.ts` (covering 1-step balanced close, `409 VARIANCE_CONFIRMATION_REQUIRED` without expected leak while keeping shift `OPEN`, `400 VARIANCE_REASON_REQUIRED`, `401 INVALID_SUPERVISOR_PIN`, and `200` closure with supervisor PIN + `denominationCounts` in `pos_cash_closings.custom_fields`).
- [ ] **Step 2:** Verify both suites fail before implementation.
- [ ] **Step 3:** Update `packages/actor-branch/src/pos-contracts.ts`, `pos-close-and-return.ts`, `packages/modules/pos/src/commands/pos-schemas.ts`, create `pos-shift-close-helpers.ts`, and update `pos-shifts.ts`.
- [ ] **Step 4:** Verify `@shac/actor-branch` and `@shac/mod-pos` typecheck + tests + line counts `<= 320`, commit atomically.

---

### Task 3: ESC/POS Encoder (`@shac/ui`), Integer Denomination Engine, Bilingual Dict & Settings Policy (`@shac/web-spa`)

- [ ] **Step 1:** Add failing tests in `packages/ui/test/pos-locale-components.test.tsx` (`encodeEscPosPlainText`) and `apps/web-spa/test/pos.blind-cash-count.test.ts` (`computeDenominationsTotalMinor`, presets `USD/VES/COP/MXN/EUR`, `parseVarianceChallengeError`, `cashClosing` Settings draft).
- [ ] **Step 2:** Verify tests fail.
- [ ] **Step 3:** Create `packages/ui/src/lib/escpos-zreport.ts`, `apps/web-spa/src/lib/posCashCount.ts`, `posLocaleClosing.ts`, export in `@shac/ui`, and add configurable Cash Closing policy controls inside Regional Settings (`RegionalCommercePayCards.tsx` + `regionalCommerceDraft.ts`).
- [ ] **Step 4:** Verify `@shac/ui` & `@shac/web-spa` typecheck + tests + line counts `<= 320`, commit atomically.

---

### Task 4: Stitch `4A` & `4B` Tactile Blind Counter & Variance Gate Components (`@shac/web-spa`)

- [ ] **Step 1:** Add failing tests for `PosBlindDenominationGrid`, `PosVarianceGateCard`, and `usePosShiftAndCheckout` (`409` variance challenge handling + `Recount` preservation).
- [ ] **Step 2:** Verify tests fail.
- [ ] **Step 3:** Create `apps/web-spa/src/views/PosBlindDenominationGrid.tsx` and `PosVarianceGateCard.tsx`; update `apps/web-spa/src/lib/usePosShiftAndCheckout.ts` and `posCheckoutHelpers.ts`.
- [ ] **Step 4:** Verify `@shac/web-spa` typecheck + tests + line counts `<= 320`, commit atomically.

---

### Task 5: Stitch `4C` Z-Report Dashboard, ESC/POS 80mm Printing, Modal Orchestration & `/demo-sop` Sync (`@shac/web-spa`)

- [ ] **Step 1:** Create failing component tests in `apps/web-spa/test/pos.blind-cash-ui.test.ts` covering `4A` VE bimonetary, `4B` US single-currency + variance gate, and `4C` Z-Report reconciliation + 80mm preview + `.bin` export.
- [ ] **Step 2:** Verify tests fail.
- [ ] **Step 3:** Create `apps/web-spa/src/views/PosZReportView.tsx`; refactor `PosCashClosingModal.tsx`; wire `PosView.tsx` and update `demoScenarios.ts`.
- [ ] **Step 4:** Verify `@shac/web-spa` typecheck + all tests + `vite build` + line counts `<= 320`, commit atomically.

---

### Task 6: Monorepo Static Gate, Live Dual-Country E2E QA (`1024×768`), Whole-Branch `pro` Review & `ADR-108`

- [ ] **Step 1:** Pass `<= 320` line ratchet, 0 OS path leaks, 0 SQL migrations, `pnpm typecheck`, `pnpm test:run`, `vite build`, and `wrangler deploy --dry-run` (`< 1024 KiB` gzip).
- [ ] **Step 2:** Execute live E2E script (`qa-blind-cash-count-e2e.mjs` at `1024×768` against local `wrangler dev` + D1 + `BranchInventoryDO`) covering `4A` VE blind count, `4B` configurable variance gate (`409` blind check -> wrong `401` PIN -> valid `1234` PIN `200`), `4C` VE Z-Report + 80mm, and US single-currency balanced close (`0` unexpected API/JS errors, `0px` overflow), inspecting all PNGs via `read_file`.
- [ ] **Step 3:** Pass Whole-Branch Final `PlanReviewer` (`Model: pro`), append `ADR-108` in `docs/superpowers/DECISIONS.md`, check off plan steps, and publish comparison carousel report.
