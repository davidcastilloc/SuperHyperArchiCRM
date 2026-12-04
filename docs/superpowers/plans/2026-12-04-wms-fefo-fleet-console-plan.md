# WMS FEFO Console, Bin Code128 Topology & Fleet e-POD Implementation Plan

> **For agentic workers:** Execute Tasks 1–6 via `superpowers:subagent-driven-development` on `feat/wms-fefo-fleet-console`. Every `.ts`/`.tsx` file under `packages/`, `editions/`, `apps/*/src/`, and `apps/*/test/` MUST remain strictly `<= 320` total lines.

**Goal:** Deliver Stitch `5A`, `5B`, and `5C` end-to-end with zero SQL migrations (`0001..0008` frozen): atomic `BranchInventoryDO` lot quarantine & bin transfer, cold-chain locations + location active toggle, real vehicle weight/pallet capacity & cold-chain e-POD enforcement, client GS1-128 parser, bilingual ES/EN `5A/5B/5C` views, user manual, `/demo-sop` sync, and live Desktop (`1280×800`) + Mobile (`360×780`) E2E QA.

**Spec & Manual:** `docs/superpowers/specs/2026-12-04-wms-fefo-fleet-console-design.md` and `docs/manual/almacen-wms-fefo-y-flota-epod.md`.

---

### Task 1: `BranchInventoryDO` Atomic Lot Quarantine & Bin Transfer (`@shac/actor-branch` + `@shac/node-worker`)
- [ ] **Step 1:** Create failing TDD test suite `packages/actor-branch/test/wms-lot-ops.test.ts` covering quarantine/release blocking FEFO allocation, `409 EXPIRED_LOT_CANNOT_RELEASE`, `transferLotInTx` preserving `unitCostMinor`, `400 SAME_BIN_TRANSFER`, `409 INSUFFICIENT_BIN_STOCK`, and idempotency replay.
- [ ] **Step 2:** Verify tests fail before implementation.
- [ ] **Step 3:** Create `packages/actor-branch/src/wms-lot-ops.ts`, update `http-router.ts`, `index.ts` (compact `export *` re-exports + DO methods), and mount `/api/branch/inventory/quarantine-lot` and `/transfer-lot` in `apps/node-worker/src/branch-routes.ts`.
- [ ] **Step 4:** Verify `@shac/actor-branch` & `@shac/node-worker` typecheck + tests + line counts `<= 320`, commit atomically.

---

### Task 2: WMS Locations Cold-Chain/Toggle & Fleet Vehicle Capacity (`@shac/node-worker`)
- [ ] **Step 1:** Create failing TDD suite `apps/node-worker/test/wms-fleet-locations.test.ts` covering `isColdChain`/`targetTempC` location metadata, `PATCH /api/wms/locations/:id`, real `maxWeightGrams`/`maxPallets` on `/api/wms/vehicles`, and `422 COLD_CHAIN_REQUIRED` / `422 VEHICLE_CAPACITY_EXCEEDED` on `/api/wms/fleet/epod`.
- [ ] **Step 2:** Verify tests fail before implementation.
- [ ] **Step 3:** Update `apps/node-worker/src/wms-vehicles-locations-routes.ts` (`<= 280` lines).
- [ ] **Step 4:** Verify `@shac/node-worker` typecheck + tests + line counts `<= 320`, commit atomically.

---

### Task 3: Client GS1-128 Parser, Bilingual Copy (`ES | EN`) & FEFO/Capacity Helpers (`@shac/web-spa`)
- [ ] **Step 1:** Create failing TDD tests `apps/web-spa/test/wms.console-helpers.test.ts` for `parseWmsGs1Scan`, `classifyFefoLotStatus`, `rankFefoLots`, `computeWmsFefoKpis`, `computeFleetCapacityMetrics`, and `buildMultiLinePickingSummary`.
- [ ] **Step 2:** Verify tests fail.
- [ ] **Step 3:** Create `apps/web-spa/src/lib/wmsHelpers.ts` and `apps/web-spa/src/lib/wmsLocale.ts`.
- [ ] **Step 4:** Verify `@shac/web-spa` typecheck + tests + line counts `<= 320`, commit atomically.

---

### Task 4: Stitch `5A` Consola WMS & Semáforo FEFO + Inspector + Picking Multi-Línea (`@shac/web-spa`)
- [ ] **Step 1:** Create `apps/web-spa/src/views/WmsFefoInspectorCard.tsx` and `apps/web-spa/src/views/WmsPickingWorkbench.tsx`.
- [ ] **Step 2:** Refactor `apps/web-spa/src/views/WmsView.tsx` preserving `export { classifyFefoLotStatus }`, wiring 4 KPIs, HID GS1-128 scan bar, FEFO table, Inspector actions (`transfer-lot`, `quarantine-lot`, dispatch), `WmsPickingWorkbench`, and `360px` handheld mode.
- [ ] **Step 3:** Verify `@shac/web-spa` typecheck + existing tests (`wms-rma-ux.test.ts`, `wms.console-helpers.test.ts`) + line counts `<= 320`, commit atomically.

---

### Task 5: Stitch `5B` Topología Code128, Stitch `5C` Flota e-POD (`360px` + Desktop) & `/demo-sop` Sync (`@shac/web-spa`)
- [ ] **Step 1:** Create failing tests in `apps/web-spa/test/wms.console-ui.test.ts` covering Stitch `5A`, `5B`, and `5C` SSR rendering, interactions, `ES`/`EN` copy, and capacity/cold-chain validation.
- [ ] **Step 2:** Refactor `WmsLocationsView.tsx`, `FleetDispatchPanel.tsx`, polish `LabelsAndFleetView.tsx`, and sync `demoScenarios.ts` `sop-wms`.
- [ ] **Step 3:** Verify `@shac/web-spa` typecheck + all tests + `vite build` + line counts `<= 320`, commit atomically.

---

### Task 6: Monorepo Gate, Live Desktop (`1280×800`) + Mobile (`360×780`) E2E QA, Whole-Branch `pro` Review & `ADR-109`
- [ ] **Step 1:** Pass `<= 320` line ratchet across all branch `.ts`/`.tsx` files, 0 OS path leaks, 0 SQL migrations, `pnpm -r typecheck`, `pnpm -r test:run`, `vite build`, and `wrangler deploy --dry-run`.
- [ ] **Step 2:** Execute live E2E (`qa-wms-fleet-e2e.mjs` against local `wrangler dev`) across all 4 flows (`5B` locations Code128, `5A` GS1/FEFO/transfer/quarantine, `5B` multi-line picking + backorder, `5C` `360px` cold-chain/capacity + signed e-POD), verify `0` unexpected API/JS errors & `0px` horizontal overflow, and inspect all 4 PNGs via `read_file`.
- [ ] **Step 3:** Pass Whole-Branch Final `PlanReviewer` (`Model: pro`), append `ADR-109` in `docs/superpowers/DECISIONS.md`, check off plan steps, and publish comparison carousel report.
