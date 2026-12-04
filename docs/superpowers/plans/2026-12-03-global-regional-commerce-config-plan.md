# Global Regional Commerce Config (`US` / `VE` / `Global`), Optional Tipping & Adaptive POS Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Deliver a single data-driven Global Regional Commerce, Tax, Payment & Optional Tipping configuration on `CONFIG_KV` (with 1-click `VE` / `US` / `Global` / `CO` / `MX` presets and per-branch overrides) and refactor `@shac/mod-pos` + `@shac/web-spa` so POS, 2-step checkout, Z-Report, and bilingual `ES/EN` UI adapt automatically across United States, Venezuela, and Global stores.

**Architecture:** Extend `TenantMarketProfile` in `@shac/kernel` with backwards-compatible `commerce` and `branchCommerceOverrides` contracts, implement country preset defaults and live App Store merging in `@shac/editions`, upgrade backend POS settlement (`@shac/mod-pos`) and bootstrap/setup (`@shac/node-worker`) for `tipMinor`, `tenderSurchargeMinor` (`IGTF 3%`), and `isTaxExempt` inside `com_orders.custom_fields`, and adapt `@shac/web-spa` (`AppStoreView`, `RegionalCommerceSettingsPanel`, `Pos*`, `SetupOnboardingCard`, `demoScenarios`) faithfully matching Stitch `Screen 6A`, `Screen 3E`, and `Screen 3F`.

**Tech Stack:** TypeScript 5.8, Zod, Cloudflare Workers (`CONFIG_KV`, D1, `BranchInventoryDO`), Hono RPC, React 19, TanStack Query, Tailwind CSS v4, `@shac/ui`, Vitest 4.1, Google Stitch v2.3.

**Spec & Manual:** `docs/superpowers/specs/2026-12-03-global-regional-commerce-config-design.md` and `docs/manual/configuracion-regional-impuestos-pagos-y-pos.md`.

---

## Global Constraints

- **Stitch Visual Fidelity:** Match approved Stitch `Screen 6A` (`projects/14247334433776735639/screens/4af598b535734a5ca94d14f1ce9e89b7`), `Screen 3E` (`screens/5e24d92913e74688bff0cb0c218b7a82`), and `Screen 3F` (`screens/8800b29d877f47ac811e4178299f14e6`), respecting `.agents/rules/stitch-ui-ux.md`, semantic tokens from `packages/ui/src/styles/globals.css`, React 19 native (`ref` as prop, zero `forwardRef`), and `tabular-nums` in light + `.dark`.
- **File-Size Ratchet (`.agents/rules/ts-architecture-ratchets.md`):** No `.ts` or `.tsx` file in `packages/**` or `apps/*/src/**` may exceed **320 lines** post-format (soft Tidy-First trigger at `260`).
- **Integer / `BigInt` Money Only:** Zero IEEE-754 floating-point math for money, taxes, tips, or surcharges; use integer minor units (`*_minor`), basis points (`*_bps`), and `rateMicros` (`BigInt`).
- **Frozen Migrations (`.agents/rules/d1-and-do-migrations.md`):** Zero modifications to `packages/db-d1/migrations/0001..0008` and zero new SQL migrations (`tipMinor`, `tenderSurchargeMinor`, `isTaxExempt` persist in `com_orders.custom_fields`).
- **Zero New `phaseN-*` Filenames & Zero OS Absolute Paths** in any repository file.
- **Backwards Compatibility:** Existing `ve` tenants lacking `profile.commerce` in `CONFIG_KV` hydrate seamlessly to `USD/VES`, `BCV`, `IVA 16%/8%/0%`, and exact `VES` `Restante` (`42/42` `@shac/web-spa` tests stay green).

## Review Focus

1. **Tip & `IGTF 3%` never inflate `changeGivenMinor` or get taxed:** Paying exact `subtotal + tax + tipMinor + tenderSurchargeMinor` settles with `changeGivenMinor === 0`, and tip computes strictly on `subtotalExclTaxMinor` (pinned in Task 2 & Task 3 tests).
2. **Legacy `CONFIG_KV` profiles lacking `commerce`:** `resolveEffectiveBranchCommerce` seamlessly falls back to `getDefaultRegionalCommerceConfig(profile.regionPack)` without dropping `activeModules` (pinned in Task 1 tests).
3. **Mutating `Tax-Exempt` or switching active branch invalidates `paymentProcessed`:** Changing `isTaxExempt` or active branch resets `paymentProcessed = false` so underpaid/overpaid receipts cannot print (pinned in Task 6 tests).
4. **Custom payment method `accountId` resolution preserves `Cuenta = Moneda`:** Newly added `USD` or `VES` methods without explicit `accountId` resolve automatically to a matching currency account so `ERR_CURRENCY_ACCOUNT_MISMATCH` never triggers (pinned in Task 2 & Task 6 tests).
5. **Zero `BCV`/`VES`/`SENIAT`/`Pago Móvil` leakage in US single-currency mode:** Under `regionPack: 'us'`, `PosView`, `PosReceiptPanel`, `PosTenderModal`, `PosConfirmReceiptModal`, and `PosCashClosingModal` render zero `BCV`/`VES`/`SENIAT` copy and `0px` horizontal overflow at `1024×768` (pinned in Task 5 & Task 7 checks).

---

### Task 1: Kernel Commerce Contracts, Default Presets & Branch Resolver (`@shac/kernel` + `@shac/editions`)

**Files:**
- Modify: `packages/kernel/src/contracts.ts`
- Create: `editions/presets/src/commerce-presets.ts`
- Modify: `editions/presets/src/app-store-merger.ts`
- Modify: `editions/presets/src/index.ts`
- Test: `editions/presets/test/commerce-presets.test.ts`

**Interfaces:**
- Produces in `@shac/kernel`: `CommerceTaxRateConfig`, `CommercePaymentMethodConfig`, `CommerceTippingConfig`, `CommerceLocalizationConfig`, `RegionalCommerceConfig`, `BranchCommerceOverride`, optional `commerce?` and `branchCommerceOverrides?` on `TenantMarketProfile`.
- Produces in `@shac/editions`: `getDefaultRegionalCommerceConfig(regionPack)`, `resolveEffectiveBranchCommerce(profile, orgId?)` -> `{ regionPack, currency, commerce, isDualCurrency, secondaryCurrency }`, Zod schemas `RegionalCommerceConfigSchema`, `BranchCommerceOverrideSchema`, and extended `AppStoreToggleSchema`.

- [ ] **Step 1: Add the commerce contract interfaces to `packages/kernel/src/contracts.ts` (`<= 260` lines total)**

Add `CommerceTaxRateConfig`, `CommercePaymentMethodConfig`, `CommerceTippingConfig`, `CommerceLocalizationConfig`, `RegionalCommerceConfig`, and `BranchCommerceOverride` right below `CurrencyProfile`, and add optional `commerce?: RegionalCommerceConfig` + `branchCommerceOverrides?: Record<string, BranchCommerceOverride>` to `TenantMarketProfile`.

- [ ] **Step 2: Write the failing preset & resolver test suite `editions/presets/test/commerce-presets.test.ts`**

```ts
import { describe, expect, it } from 'vitest';
import {
  applyAppStoreToggle,
  buildMarketProfileFromPreset,
  getDefaultRegionalCommerceConfig,
  resolveEffectiveBranchCommerce,
} from '../src/index.js';

describe('Regional commerce presets & branch overrides', () => {
  it('provides single-currency tax-exclusive defaults for US and dual-currency defaults for VE with global tips disabled', () => {
    const us = getDefaultRegionalCommerceConfig('us');
    const ve = getDefaultRegionalCommerceConfig('ve');
    expect(us.localization.locale).toBe('en');
    expect(us.localization.taxInclusivePrices).toBe(false);
    expect(us.tipping.enabled).toBe(false);
    expect(us.tipping.presetsBps).toEqual([1500, 1800, 2000]);
    expect(ve.taxRates.map((t) => t.rateBps)).toEqual([1600, 800, 0]);
    expect(ve.paymentMethods.every((m) => (m.tenderTaxBps ?? 0) === 0)).toBe(true);
  });

  it('hydrates legacy TenantMarketProfile without commerce and resolves binational branch overrides', () => {
    const legacy = buildMarketProfileFromPreset({ deploymentId: 'd1', tenantId: 't1', editionPreset: 'retail-pos', regionPack: 've' });
    delete legacy.commerce;
    const veResolved = resolveEffectiveBranchCommerce(legacy, 'branch-ccs');
    expect(veResolved.isDualCurrency).toBe(true);
    expect(veResolved.secondaryCurrency).toBe('VES');

    const withOverride = applyAppStoreToggle(legacy, {
      branchOverride: {
        orgId: 'branch-mia',
        override: {
          regionPack: 'us',
          currency: { operatingCurrencies: ['USD'], rateSource: 'manual', enforceAccountCurrencyMatch: false },
          commerce: getDefaultRegionalCommerceConfig('us'),
        },
      },
    });
    const mia = resolveEffectiveBranchCommerce(withOverride, 'branch-mia');
    expect(mia.isDualCurrency).toBe(false);
    expect(mia.commerce.localization.anonymousCustomerLabel).toBe('Walk-in Customer');
    expect(resolveEffectiveBranchCommerce(withOverride, 'branch-ccs').isDualCurrency).toBe(true);
  });

  it('switches tenant regionPack and resets commerce when resetCommerceToRegionPreset is true', () => {
    const base = buildMarketProfileFromPreset({ deploymentId: 'd1', tenantId: 't1', editionPreset: 'retail-pos', regionPack: 've' });
    const switched = applyAppStoreToggle(base, {
      regionPack: 'us',
      resetCommerceToRegionPreset: true,
      commerceOverride: { tipping: { enabled: true, presetsBps: [1500, 1800, 2000], allowCustom: true, basis: 'pre_tax_subtotal' } },
    });
    expect(switched.regionPack).toBe('us');
    expect(switched.currency.operatingCurrencies).toEqual(['USD']);
    expect(switched.commerce?.tipping.enabled).toBe(true);
  });
});
```

- [ ] **Step 3: Run test to verify it fails**

Run: `pnpm --filter @shac/editions test:run`
Expected: FAIL because `getDefaultRegionalCommerceConfig` and `resolveEffectiveBranchCommerce` are not exported yet.

- [ ] **Step 4: Create `editions/presets/src/commerce-presets.ts` and wire `app-store-merger.ts` + `index.ts`**

Implement `RegionalCommerceConfigSchema`, `BranchCommerceOverrideSchema`, `getDefaultRegionalCommerceConfig(regionPack)` for `'ve' | 'us' | 'co' | 'mx' | 'global'`, and `resolveEffectiveBranchCommerce(profile, orgId?)`. Extend `AppStoreToggleSchema`, `buildMarketProfileFromPreset`, and `applyAppStoreToggle` to populate `commerce`, handle `regionPack` + `resetCommerceToRegionPreset`, `currencyOverride`, `commerceOverride`, and `branchOverride` (`null` deletes branch key), keeping every edited file `<= 300` lines.

- [ ] **Step 5: Run `@shac/kernel` typecheck and `@shac/editions` tests + commit**

Run: `pnpm --filter @shac/kernel typecheck; if ($LASTEXITCODE -eq 0) { pnpm --filter @shac/editions typecheck }; if ($LASTEXITCODE -eq 0) { pnpm --filter @shac/editions test:run }`
Expected: PASS (`0` type errors, all preset/override tests pass).
Commit: `feat(kernel,editions): add data-driven regional commerce contracts, country presets and branch overrides`

---

### Task 2: Backend POS Checkout (`tipMinor`, `tenderSurchargeMinor`, `isTaxExempt`) & Bootstrap/Setup Profile Wiring (`@shac/mod-pos` + `@shac/node-worker`)

**Files:**
- Modify: `packages/modules/pos/src/commands/pos-schemas.ts`
- Modify: `packages/modules/pos/src/commands/pos-checkout-pricing.ts`
- Modify: `packages/modules/pos/src/commands/pos-checkout.ts`
- Modify: `packages/modules/pos/src/commands/pos-checkout-db.ts`
- Modify: `apps/node-worker/src/auth-setup-routes.ts`
- Test: `packages/modules/pos/test/pos.regional-checkout.test.ts`

**Interfaces:**
- Consumes: `resolveEffectiveBranchCommerce` from `@shac/editions`.
- Produces: extended `posSalesCheckoutInputSchema` (`tipMinor`, `tenderSurchargeMinor`, `tenderSurchargeLabel`, `isTaxExempt`, `taxExemptCertificateRef`), exact `grandTotalMinor` settlement in `pos-checkout.ts`, and `handleBootstrap` returning `{ regionPack, currency, commerce, branchCommerceOverrides }`.

- [ ] **Step 1: Write failing test in `packages/modules/pos/test/pos.regional-checkout.test.ts`**

Write a unit/worker test verifying:
1. `posSalesCheckoutInputSchema.parse(...)` accepts optional `tipMinor: 466`, `tenderSurchargeMinor: 0`, `isTaxExempt: true`, `taxExemptCertificateRef: 'FL-88-9021'`, and rejects negative `tipMinor` (`-1`).
2. `prepareCheckoutLines` with `isTaxExempt: true` forces `line.taxMinor === 0`, `taxGeneralMinor === 0`, and `taxReducedMinor === 0`.
3. Passing exact `revenueExclTaxMinor + taxTotalMinor + tipMinor + tenderSurchargeMinor` to `preparePaymentsAndSettleTender` yields `changeDueMinor === 0` (Review Focus #1).

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @shac/mod-pos test:run`
Expected: FAIL (`isTaxExempt` not accepted/zeroed yet).

- [ ] **Step 3: Implement backend POS checkout & setup/bootstrap enhancements**

- In `pos-schemas.ts`: add optional `tipMinor`, `tenderSurchargeMinor` (default `0`), `tenderSurchargeLabel?`, `isTaxExempt` (default `false`), and `taxExemptCertificateRef?`.
- In `pos-checkout-pricing.ts`: accept optional `isTaxExempt?: boolean` inside `prepareCheckoutLines`; when `true`, clamp effective line `taxRateBps = 0`.
- In `pos-checkout.ts`: pass `isTaxExempt: input.isTaxExempt` into `prepareCheckoutLines`; add `BigInt(input.tipMinor) + BigInt(input.tenderSurchargeMinor)` into `grandTotalBig`.
- In `pos-checkout-db.ts`: persist `{ tipMinor, tenderSurchargeMinor, tenderSurchargeLabel, isTaxExempt, taxExemptCertificateRef }` inside `comOrders.customFieldsJson` (schema field `customFieldsJson` on `comOrders`).
- In `apps/node-worker/src/auth-setup-routes.ts`: include `regionPack`, `currency`, `commerce: resolveEffectiveBranchCommerce(active).commerce`, and `branchCommerceOverrides: active.branchCommerceOverrides ?? {}` in `handleBootstrap`; in `handleInitialSetup`, insert `acc_usd_cash` using `baseCurrency` (e.g., `Caja Principal ${baseCurrency}`) and only insert `acc_ves_pm` when `secondaryCurrency` exists (still respecting single `db.batch()`, Review Focus #4). Keep `auth-setup-routes.ts <= 315` lines.

- [ ] **Step 4: Run `@shac/mod-pos` & `@shac/node-worker` suites + commit**

Run: `pnpm --filter @shac/mod-pos typecheck; if ($LASTEXITCODE -eq 0) { pnpm --filter @shac/mod-pos test:run }; if ($LASTEXITCODE -eq 0) { pnpm --filter @shac/node-worker typecheck }; if ($LASTEXITCODE -eq 0) { pnpm --filter @shac/node-worker test:run }`
Expected: PASS (`0` failures across both suites).
Commit: `feat(pos,node-worker): support tips, tender surcharges, tax-exempt checkout and regional bootstrap`

---

### Task 3: SPA Market Context, Bilingual Dictionary, Nav Visibility & Dynamic Integer Math (`@shac/web-spa`)

**Files:**
- Create: `apps/web-spa/src/lib/posLocale.ts`
- Modify: `apps/web-spa/src/lib/marketProfile.tsx`
- Modify: `apps/web-spa/src/nav.ts`
- Modify: `apps/web-spa/src/lib/posTaxAndTender.ts`
- Test: `apps/web-spa/test/pos.regional-commerce.test.ts`

**Interfaces:**
- Consumes: `RegionalCommerceConfig`, `CurrencyProfile`, `RegionPackId` from `@shac/kernel` & `resolveEffectiveBranchCommerce` from `@shac/editions`.
- Produces:
  - `posLocale.ts`: `UiLocale = 'es' | 'en'`, `getPosStrings(locale: UiLocale)`.
  - `marketProfile.tsx`: extended `ActiveMarketProfile`, `useEffectiveCommerce()`, `useLocale()` (`[locale, setLocale]` persisted in `localStorage`).
  - `posTaxAndTender.ts`: `DynamicTaxBucketBreakdown`, `DynamicTaxBreakdownResult`, `computeDynamicTaxBreakdownMinor(cart, taxRates, couponDiscountBps, isTaxExempt)`, `computePreTaxTipMinor(subtotalMinor, tipBps, customTipMinor)`, `computeTenderSurchargeMinor(methods, rateMicros, baseCurrency)`, `createPaymentMethodDraftsFromConfig(methods)`, updated `computeMultiMethodSummaryMinor(..., payableOverrideMinor?)` & `computeMethodRemainingMinor(..., payableOverrideMinor?)` (keeping `computeSeniatTaxBreakdownMinor` exported).

- [ ] **Step 1: Write failing tests in `apps/web-spa/test/pos.regional-commerce.test.ts`**

Test:
1. `computeDynamicTaxBreakdownMinor` with US `Sales Tax 7.00%` tax-exclusive cart (`$25.90` subtotal) returns `totalTaxMinor === 181`, `grandTotalMinor === 2771`; with `isTaxExempt === true` returns `totalTaxMinor === 0`, `grandTotalMinor === 2590`.
2. `computePreTaxTipMinor(2590, 1800, 0)` returns `466` (`18%` on pre-tax subtotal, not `$27.71`).
3. `computeTenderSurchargeMinor` computes exact `300 bps` (`IGTF 3%`) only on methods carrying `tenderTaxBps: 300` (USD cash / Zelle), leaving `VES` methods at `0`, using `BigInt` rate conversion with `0` drift in `computeMethodRemainingMinor`.
4. `buildNavItems` includes `app-store` (`App Store & Región`) for `'retail-pos'` preset as well as `'omni-enterprise'`.

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @shac/web-spa exec vitest run test/pos.regional-commerce.test.ts`
Expected: FAIL because `computeDynamicTaxBreakdownMinor` and `computePreTaxTipMinor` do not exist yet.

- [ ] **Step 3: Implement `posLocale.ts`, `marketProfile.tsx`, `nav.ts`, and `posTaxAndTender.ts`**

Ensure every file stays `<= 295` lines post-format, all numeric math stays in integers / `BigInt`, and `computeSeniatTaxBreakdownMinor` stays intact so all existing `test/pos.georgina-ux.test.ts` tests remain green.

- [ ] **Step 4: Run `@shac/web-spa` unit tests + commit**

Run: `pnpm --filter @shac/web-spa typecheck; if ($LASTEXITCODE -eq 0) { pnpm --filter @shac/web-spa test:run }`
Expected: PASS (`pos.georgina-ux.test.ts`, `pos.regional-commerce.test.ts`, and all existing tests pass).
Commit: `feat(web-spa): add dynamic regional tax/tip/surcharge math, ES/EN locale and universal App Store nav`

---

### Task 4: Regional Commerce Settings Panel (Stitch `Screen 6A`), Header `ES|EN` Switch & Onboarding Setup (`@shac/web-spa`)

**Files:**
- Create: `apps/web-spa/src/views/RegionalCommerceSettingsPanel.tsx` (`<= 310` lines)
- Modify: `apps/web-spa/src/views/AppStoreView.tsx`
- Modify: `apps/web-spa/src/main.tsx` (`<= 315` lines)
- Modify: `apps/web-spa/src/views/SetupOnboardingCard.tsx`
- Test: `apps/web-spa/test/regional-settings-ui.test.ts`

**Interfaces:**
- Consumes: `useMarketProfile`, `useLocale`, `resolveEffectiveBranchCommerce`, `getDefaultRegionalCommerceConfig`, `AppStoreViewProps`.
- Produces: `RegionalCommerceSettingsPanel` implementing Stitch `Screen 6A` (`Módulos & Verticales | Comercio Regional y Pagos` segmented tabs, 1-click `VE / US / Global / CO / MX` template cards, `Alcance: Toda la Empresa` vs `Override Sucursal` dropdown, 2×2 grid of the 4 editable cards, 1-click `IGTF 3%` toggle for foreign-currency VE methods, global optional Tips toggle & preset chips, Save to `CONFIG_KV`) + header `ES | EN` compact switcher in `main.tsx`.

- [ ] **Step 1: Write failing UI render & interaction test in `apps/web-spa/test/regional-settings-ui.test.ts`**

Render `AppStoreView` (switching to `Comercio Regional y Pagos`), click the `United States (US · USD)` template card, enable `Propinas Globales`, click `Save to CONFIG_KV`, and assert `POST /api/system/app-store/toggle` receives `{ regionPack: 'us', resetCommerceToRegionPreset: true, commerceOverride: ... }` with `tipping.enabled === true`. Also test saving a per-branch override (`branchOverride: { orgId: 'branch-mia', ... }`).

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @shac/web-spa exec vitest run test/regional-settings-ui.test.ts`
Expected: FAIL because `Comercio Regional y Pagos` tab / `RegionalCommerceSettingsPanel` is not implemented.

- [ ] **Step 3: Implement `RegionalCommerceSettingsPanel.tsx`, update `AppStoreView.tsx`, `main.tsx`, and `SetupOnboardingCard.tsx`**

Match Stitch `Screen 6A` structure, semantic tokens (`bg-card`, `border-border`, `bg-primary`, `bg-checkout`, `bg-status-success-bg`), bilingual labels via `getPosStrings(locale)`, and pass full bootstrap fields (`regionPack`, `currency`, `commerce`, `branchCommerceOverrides`, `activeOrgId`, `branches`) through `MarketProfileProvider` in `main.tsx` while keeping `main.tsx <= 315` lines (extracting header lang/sync helpers cleanly if needed). In `SetupOnboardingCard.tsx`, adjust default labels cleanly when selecting `'us'` or `'global'`.

- [ ] **Step 4: Run tests + verify line counts + commit**

Run: `pnpm --filter @shac/web-spa exec vitest run test/regional-settings-ui.test.ts test/market-nav.test.ts`
Expected: PASS, and all modified files `<= 320` lines.
Commit: `feat(web-spa): implement RegionalCommerceSettingsPanel (Stitch 6A), ES/EN header switch and branch overrides`

---

### Task 5: Adaptive `US / VE / Global` POS Canvas, Clean Receipt & Z-Report (Stitch `Screen 3E`, `@shac/web-spa`)

**Files:**
- Create: `apps/web-spa/src/views/PosTipAndHeaderStrip.tsx` (`PosToolbar` + `PosTipSelectorStrip`, `<= 250` lines)
- Modify: `apps/web-spa/src/views/PosView.tsx` (`<= 295` lines)
- Modify: `apps/web-spa/src/views/PosReceiptPanel.tsx` (`<= 300` lines)
- Modify: `apps/web-spa/src/views/PosCashClosingModal.tsx` (`<= 200` lines)
- Modify: `apps/web-spa/src/views/PosLineQtyAndQuickProductModals.tsx` (`<= 295` lines)
- Test: `apps/web-spa/test/pos.regional-commerce.test.ts` (append US vs VE render tests)

**Interfaces:**
- Consumes: `useEffectiveCommerce()`, `useLocale()`, `computeDynamicTaxBreakdownMinor`.
- Produces: Stitch `Screen 3E` layout on `/pos` when `isDualCurrency === false` (`us`): single-currency USD pricing, zero `BCV`/`VES` text in toolbar/catalog/receipt/quick-product modal/Z-Report (Review Focus #5), dynamic tax filter chips from `commerce.taxRates`, interactive `Tax-Exempt: OFF/ON` badge, and bilingual copy — while keeping `ve` (`isDualCurrency === true`) visually identical.

- [ ] **Step 1: Add failing React render assertions in `apps/web-spa/test/pos.regional-commerce.test.ts`**

Render `PosView` + `PosCashClosingModal` inside `MarketProfileProvider` configured for `regionPack: 'us'` (`USD` only, `FL Sales Tax 7.00%`, `locale: 'en'`):
- Assert rendered text includes `POS · Sales Ticket`, `$` USD amounts, `FL Sales Tax`, `Tax-Exempt`, and **`not.toMatch(/BCV|VES|Bs\.|SENIAT/i)`** (Review Focus #5).
- Assert Z-Report (`PosCashClosingModal`) asks only for `USD` counted when `!isDualCurrency`.

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @shac/web-spa exec vitest run test/pos.regional-commerce.test.ts`
Expected: FAIL because `PosView` / `PosReceiptPanel` / `PosCashClosingModal` still render `BCV` and `VES`.

- [ ] **Step 3: Implement `PosTipAndHeaderStrip.tsx` and update `PosView.tsx`, `PosReceiptPanel.tsx`, `PosCashClosingModal.tsx`, `PosLineQtyAndQuickProductModals.tsx`**

Use `effectiveCommerce = useEffectiveCommerce()` throughout (never `if (country === 've')`). Conditionally render `BCV` pill & secondary-currency totals on `effectiveCommerce.isDualCurrency` and `secondaryCurrency`. Drive `PosQuickProductModal` tax rate chips dynamically from `effectiveCommerce.commerce.taxRates`.

- [ ] **Step 4: Run `@shac/web-spa` suite + line-count ratchet + commit**

Run: `pnpm --filter @shac/web-spa typecheck; if ($LASTEXITCODE -eq 0) { pnpm --filter @shac/web-spa test:run }`
Expected: PASS (`pos.georgina-ux.test.ts` + `pos.regional-commerce.test.ts` + all suites green; every file `<= 320` lines).
Commit: `feat(web-spa): adapt PosView, PosReceiptPanel and Z-Report to Stitch 3E single- and dual-currency modes`

---

### Task 6: Adaptive 2-Step Checkout Modals (Optional Tips, `IGTF 3%`, `Walk-in/EIN`, `Tax-Exempt`, Stitch `Screen 3F`) & `/demo-sop` Manual Sync (`@shac/web-spa`)

**Files:**
- Modify: `apps/web-spa/src/views/PosTenderModal.tsx` (`<= 305` lines)
- Modify: `apps/web-spa/src/views/PosConfirmReceiptModal.tsx` (`<= 310` lines)
- Modify: `apps/web-spa/src/lib/usePosShiftAndCheckout.ts` (`<= 315` lines)
- Modify: `apps/web-spa/src/lib/demoScenarios.ts` (`<= 285` lines)
- Test: `apps/web-spa/test/pos.regional-commerce.test.ts`

**Interfaces:**
- Consumes: `PosTipSelectorStrip`, `computePreTaxTipMinor`, `computeTenderSurchargeMinor`, `createPaymentMethodDraftsFromConfig`, `useEffectiveCommerce()`, `posSalesCheckoutInputSchema`.
- Produces: Complete Stitch `Screen 3F` Step 1 (`Tip` selector when `commerce.tipping.enabled` + dynamic payment rows + `tenderTaxBps` surcharge + `Remaining`) and Step 2 (`Tax-Exempt` override + certificate # + dynamic `taxIdLabel`/`taxIdPrefixes`/`anonymousCustomerLabel` + 80mm thermal lines for `Tax`, `Tip`, `IGTF/Surcharge`), plus updated `/demo-sop` SOP cheat-sheets matching `docs/manual/configuracion-regional-impuestos-pagos-y-pos.md`.

- [ ] **Step 1: Add failing modal, guard & checkout payload assertions in `apps/web-spa/test/pos.regional-commerce.test.ts`**

Assert:
1. With `commerce.tipping.enabled === true` in US mode (`$25.90` subtotal, `$1.81` tax), clicking `18%` Tip updates Payable Total to `$32.37` (`$4.66` tip), clicking `Remaining` on `CARD_EMV` fills `32.37` (`Remaining: $0.00`), and submitted checkout JSON carries `tipMinor: 466`, matching currency `financialAccountId`, and `payments[0].amountMinor === 3237` (Review Focus #1 & #4).
2. Toggling `Tax-Exempt` in Step 2 resets `paymentProcessed` to `false` when Step 1 was already paid with tax, preventing under/over-paid receipt printing (Review Focus #3).
3. Under VE with `IGTF 3%` enabled on `USD_CASH`, paying `$10.00` USD computes `tenderSurchargeMinor: 30` (`$0.30`).

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @shac/web-spa exec vitest run test/pos.regional-commerce.test.ts`
Expected: FAIL on missing Tip strip / Tax-Exempt reset / `IGTF 3%` surcharge handling.

- [ ] **Step 3: Implement `PosTenderModal.tsx`, `PosConfirmReceiptModal.tsx`, `usePosShiftAndCheckout.ts`, and `demoScenarios.ts`**

Keep `PosConfirmReceiptModal.tsx` `<= 310` lines and `usePosShiftAndCheckout.ts <= 315` lines. Reset `paymentProcessed` automatically on `isTaxExempt` changes or `activeBranchId` changes. Add the concise printable `sop-regional` card & updated `sop-pos` shortcuts into `SOP_CHEAT_SHEETS` inside `demoScenarios.ts`.

- [ ] **Step 4: Run full `@shac/web-spa` suite + line-count ratchet + commit**

Run: `pnpm --filter @shac/web-spa typecheck; if ($LASTEXITCODE -eq 0) { pnpm --filter @shac/web-spa test:run }`
Expected: PASS (all `@shac/web-spa` unit & component tests green; every file `<= 320` lines).
Commit: `feat(web-spa): complete adaptive 2-step checkout (tips, IGTF 3%, Walk-in/Tax-Exempt) and sync /demo-sop manual`

---

### Task 7: Monorepo Quality Gate, Dual-Country Live Forensic E2E QA (`VE` + `US` at `1024×768`) & `ADR-107`

**Files:**
- Modify: `docs/superpowers/DECISIONS.md` (append `ADR-107` after all checks pass)
- Modify: `docs/superpowers/plans/2026-12-03-global-regional-commerce-config-plan.md` (mark `- [x]` upon completion)

- [ ] **Step 1: Enforce file-size ratchet (`<= 320` lines), zero OS paths, typecheck, unit tests, `knip`, Vite build & Worker gzip budget**

Run in PowerShell from repo root:
- Check `Get-ChildItem packages\**\*.ts*, apps\*\src\**\*.ts* -Recurse | Where-Object { (Get-Content $_.FullName).Count -gt 320 }` -> `0` files.
- `pnpm typecheck` -> exit `0`.
- `pnpm test:run` -> exit `0` across all workspace packages.
- `pnpm dlx knip --strict` -> exit `0` (`0` unused exports/files).
- `pnpm --filter @shac/web-spa build` -> exit `0`.
- `pnpm --filter @shac/node-worker exec wrangler deploy --dry-run --outdir .wrangler/dist` -> `< 1024 KiB` gzip.

- [ ] **Step 2: Run Live Forensic E2E QA (`wrangler dev --local` + D1 + `BranchInventoryDO` + Chrome CDP `1024×768` + `impeccable detect`) for BOTH `VE` and `US`**

Verify end-to-end against real built `dist/` + local Worker:
1. Open `/app-store` -> switch to **`Comercio Regional y Pagos`** tab -> apply **`United States (US · USD)`** preset -> enable **`Global Optional Tips (15% / 18% / 20%)`** -> click **Save (`POST /api/system/app-store/toggle`)** (`200 OK`).
2. Navigate to `/pos` (`1024×768`): confirm `sidebar: 64px`, `horizOverflow: 0`, zero `BCV`/`VES`/`SENIAT` text anywhere, add taxable & exempt SKUs, verify `FL Sales Tax (7.00%)`.
3. Open Step 1 (`PosTenderModal`): pick **`18%` Tip**, click **`Remaining`** on Card, advance to Step 2 (`Walk-in Customer`), click **`Confirm & Print Receipt`** -> confirm `200 OK`, 80mm receipt shows `Tax` + `Tip` summing cleanly, close shift -> US `Reporte Z` shows USD only.
4. Execute a second US ticket testing **`Tax-Exempt` toggle + `FL-88-9021`** -> confirm tax drops to `$0.00` and checkout settles cleanly (`200 OK`).
5. Switch preset back to **`Venezuela (VE)`**, toggle `IGTF 3%` on `USD_CASH`, verify bimonetario `USD/VES`, `BCV`, `IVA 16%/8%/0%`, and exact `Restante` still settle cleanly with `0` HTTP/JS errors and `0` severe `impeccable detect` findings.

- [ ] **Step 3: Record `ADR-107` in `docs/superpowers/DECISIONS.md` and mark plan checkboxes `- [x]` + commit**

Commit: `docs(decisions): record ADR-107 for global US/VE/Global commerce config, optional tipping and dual E2E QA`

---

## Self-Review Check (Completed Against `2026-12-03-global-regional-commerce-config-design.md`)
- **Spec Coverage:** Every requirement in `2026-12-03-global-regional-commerce-config-design.md` (kernel types, 5 country presets, branch overrides, `tipMinor`/`tenderSurchargeMinor`/`isTaxExempt` backend settlement, bootstrap/setup currency accounts, Stitch `6A`/`3E`/`3F` views, `ES/EN` header toggle, `/app-store` universal admin nav access, `/demo-sop` manual cheat-sheets, zero migrations, and dual `VE`/`US` live QA) maps cleanly to Tasks 1–7.
- **Type & Symbol Consistency:** Names (`CommerceTaxRateConfig`, `CommercePaymentMethodConfig`, `CommerceTippingConfig`, `CommerceLocalizationConfig`, `RegionalCommerceConfig`, `BranchCommerceOverride`, `getDefaultRegionalCommerceConfig`, `resolveEffectiveBranchCommerce`, `computeDynamicTaxBreakdownMinor`, `computePreTaxTipMinor`, `computeTenderSurchargeMinor`, `useEffectiveCommerce`, `useLocale`) match identically across Tasks 1–6.
- **Review Focus Pinned:** All 5 edge cases are pinned to concrete failing assertions in Tasks 1, 2, 3, 5, 6, and 7.
