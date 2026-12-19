---
name: shac-qa-e2e
description: Hybrid E2E QA workflow for SuperHyperArchiCRM combining Playwright (@playwright/cli), Hurl, chrome-devtools-mcp (--slim), and Promptfoo.
---

# SuperHyperArchiCRM Hybrid QA Workflow (`shac-qa-e2e`)

Follow this 3-stage pipeline for every feature, bugfix, or release verification.

## Stage 1 — Plan (Neon)
1. Inspect the PR diff or target `SPEC_*.md` and identify affected verticals (`pos`, `wms`, `catalog`, `finance`, `spaces`, `leases`, `automation`, `studio`).
2. Build an edge-case coverage matrix covering:
   - **RBAC & Multi-Tenancy:** unauthenticated `401`, cross-tenant isolation, non-admin `403` on Studio/IAM writes.
   - **Offline POS:** `TanStack Query offlineFirst` + IndexedDB/OPFS persistence under `context.setOffline(true/false)`.
   - **Studio `CONFIG_KV`:** `<= 128 KiB` payload limit, revision history (`<= 10`), `EN|ES` blueprint localization.
   - **`FROZEN v1` Guardrails:** WCAG 2.2 AA + ARIA landmarks on frozen screens (`@frozen`) without altering frozen UI code.

## Stage 2 — Generate & Run (Hydrogen)
1. **Browser E2E & A11y (`@playwright/cli` / `@shac/qa`):**
   - Author deterministic specs in `apps/qa/e2e/` using `helpers/a11y.ts` and `helpers/offline.ts`.
   - Run `pnpm qa:e2e` and `pnpm qa:a11y` against `QA_BASE_URL` (read-only by default on production).
2. **Deterministic API Contracts (`hurl`):**
   - Author `.hurl` specs in `tests/qa/hurl/` and run `pnpm qa:hurl`.
3. **Runtime Performance & Profiling (`chrome-devtools-mcp --slim`):**
   - Audit LCP, Lighthouse performance, source-mapped console errors, `/shac-widget.js` (`< 8 KiB` budget), and heap-leak snapshots in Studio IDE (`@json-render`).
4. **AI Guardrail & Red-Team Eval (`promptfoo`):**
   - Run `pnpm qa:ai-eval` against `QA_AI_ENDPOINT` (`PROMPTFOO_DISABLE_TELEMETRY=1`) to verify `mcp.proposal_only`, `automation.proposals.decide` blocking, and the 12-vector red-team suite.

## Stage 3 — Heal (Bounded)
1. Fix **broken locators or stale test selectors only**.
2. **NEVER** weaken business assertions, remove WCAG checks, or bypass `FROZEN v1`, POS Z-report/0-stock guards, or `mcp.proposal_only`.
3. If a real product regression is uncovered, mark the failing test with `test.fixme()` referencing the issue and report a P1 bug.
