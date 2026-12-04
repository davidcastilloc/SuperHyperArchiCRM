# Global Data-Driven Regional Commerce, Tax, Payment & Tipping Config (`US` / `VE` / `Global`)

- **Date:** 2026-12-03
- **Status:** Draft — Pending User Approval
- **Companion Documents:** `SPEC.md` (`v2.3.0`), `DATA_MODEL.md` (`v2.3.0`), `DESIGN.md` (`v2.3.0`), `AGENTS.md` (`v2.3.0`), `docs/superpowers/specs/2026-11-18-georginapos-ux-evolution-spec.md`

---

## 1. Intent & Why

**SuperHyperArchiCRM (`@shac/*`)** powers commercial operations across both the **United States (`us`)** and **Venezuela (`ve`)** — plus international deployments (`global`, `co`, `mx`) and binational groups (for example, a Miami headquarters paired with a Caracas retail branch) — from a single TypeScript monorepo.

While the backend already implements multi-country tax/ID engines (`packages/modules/regional`) and default currency packs (`editions/presets/src/region-packs.ts`), three gaps currently block operating US and Global stores cleanly alongside Venezuela:

1. **Missing Profile Propagation:** `GET /api/auth/bootstrap` (`apps/node-worker/src/auth-setup-routes.ts`) and `ActiveMarketProfile` (`apps/web-spa/src/lib/marketProfile.tsx`) expose `tenantId`, `editionPreset`, `activeModules`, and `vocabulary`, but omit `regionPack`, `currency`, and editable commerce configuration.
2. **Hardcoded Venezuelan POS UX:** `apps/web-spa/src/lib/posTaxAndTender.ts`, `PosView.tsx`, `PosReceiptPanel.tsx`, `PosTenderModal.tsx`, `PosConfirmReceiptModal.tsx`, and `PosCashClosingModal.tsx` still hardcode dual-currency `USD/VES`, `BCV` rate chrome, SENIAT `16%/8%/0%` tax labels, `Pago Móvil / BioPago` rows, and `Cédula / RIF` customer prompts even when running a US single-currency tenant.
3. **Incompatible Fiscal Drivers:**
   - **Venezuela (`ve`):** Payment- and currency-centric (`USD` + `VES` via `BCV`, national `IVA 16% / 8% / 0%`, plus optional payment-triggered **IGTF 3%** (`300 bps`) for Special Taxpayers paying in foreign currency/crypto).
   - **United States (`us`):** Location- and customer-centric (`USD` single currency, tax-exclusive State+County+City `Sales Tax`, `Tax-Exempt` resale certificates, optional **Tipping**, and optional **Card Surcharge / Cash Discount**).

---

## 2. Approaches Considered & Selected Approach

| Option | Architecture | Trade-Offs | Decision |
| :--- | :--- | :--- | :---: |
| **Option A — Fixed Country Switch** | Hardcoded UI branches `if (regionPack === 've') ... else if (regionPack === 'us') ...` | Fast to ship, zero admin UI, but breaks as soon as a merchant adds `USDT` / `CashApp` / `Venmo`, toggles `IGTF 3%`, customizes county `Sales Tax`, or mixes US/VE branches. | Rejected |
| **Option B — Global Data-Driven Engine + 1-Click Country Presets (`CONFIG_KV`)** | Open Mercato-style data-driven config (`taxRates`, `paymentMethods`, `tipping`, `localization`, `currency`) stored in `TenantMarketProfile` (`CONFIG_KV`, `0 ms` hot-switch, zero SQL migrations) with optional per-branch overrides (`branchCommerceOverrides[orgId]`). Country packs (`ve`, `us`, `co`, `mx`, `global`) act as editable 1-click starter templates. | Requires a clean Regional Commerce Settings panel and refactoring POS components away from VE literals (~2x Option A effort), but solves US, VE, Global, tipping, IGTF 3%, and binational groups permanently with zero forks. | **SELECTED** |
| **Option C — Option B + External Cloud Tax & Hardware Bridges** | Live Avalara / Stripe Tax / Vertex tax lookup, Stripe/Square Terminal EMV SDK, and LAN HKA Fiscal Printer bridge from Day 1. | Adds external paid credentials and physical hardware dependencies before core US/VE configurability works. | Deferred to v2 (behind adapter keys in Option B) |

---

## 3. Goals, Non-Goals & Anti-Goals

### Goals
1. **Zero Country Branching in POS Components:** `PosView.tsx`, `PosReceiptPanel.tsx`, `PosTenderModal.tsx`, `PosConfirmReceiptModal.tsx`, and `PosCashClosingModal.tsx` render single- vs. dual-currency, dynamic tax classes, configurable payment methods, optional tipping, and `es`/`en` labels strictly from `resolvedCommerceConfig`.
2. **1-Click Country Templates + Full Live Editing:** Both Day-1 onboarding (`SetupOnboardingCard.tsx`) and live App Store (`AppStoreView.tsx` + `RegionalCommerceSettingsPanel.tsx`) let admins apply `Venezuela (VE)`, `United States (US)`, `Global`, `Colombia (CO)`, or `México (MX)` templates in 1 click and then freely edit currencies, rates, payment methods, tips, and locale without redeploying.
3. **Tenant Defaults + Optional Per-Branch Overrides:** A company sets defaults once at tenant level, and may override any branch (`branchCommerceOverrides[orgId]`) to operate e.g. a Miami `US` warehouse/store and a Caracas `VE` store inside one tenant.
4. **Unified Payment-Triggered Tax / Surcharge (`tenderTaxBps`):** Model both Venezuela **`IGTF 3%`** (`300 bps` on foreign-currency methods when enabled, **off/`0` by default**) and US optional **Card Surcharge** through one deterministic `BigInt` calculation path.
5. **Global Optional Tipping (`tipping`, Disabled by Default):** Available in **any** market (`us`, `ve`, `global`, etc.) for hospitality, restaurants, salons, or delivery (`enabled: false` by default). When enabled, supports configurable presets (default `[1500, 1800, 2000]` = `15% / 18% / 20%`) plus custom amount, calculated on **pre-tax subtotal**, untaxed, and excluded from `changeGivenMinor`.
6. **Backend POS Settlement Accuracy (Zero SQL Migrations):** `packages/modules/pos` accepts optional `tipMinor`, `tenderSurchargeMinor`, `tenderSurchargeLabel`, `isTaxExempt`, and `taxExemptCertificateRef`, adds `tipMinor + tenderSurchargeMinor` into `grandTotalMinor` so `changeGivenMinor` stays exact to the cent, and stores the metadata in `com_orders.custom_fields` (preserving frozen migrations `0001`–`0008`).
7. **Bilingual POS & Regional UI (`es` / `en`):** Provide lightweight typed translations for POS, Regional Commerce Settings, and `/setup`, with an instant `ES | EN` toggle in `ShacAppShell`.

### Non-Goals (v1)
- Paid third-party tax APIs (Avalara AvaTax, Stripe Tax, Vertex) or physical EMV / HKA serial hardware drivers (`fiscalAdapter` and `paymentMethod.key` reserve integration hooks for v2).
- Full translation of all 20+ non-POS vertical views (`ClinicalEhrView`, `LegalPracticeView`, `HeliosSecurityView`, etc.).
- Any D1 SQL schema migrations.

### Anti-Goals (Failure Conditions)
- Displaying `BCV`, `VES`, `Pago Móvil`, `SENIAT`, or `Cédula/RIF` chrome inside a single-currency `us` branch.
- Counting `tipMinor` or `IGTF 3%` overpayment as `changeGivenMinor` or applying sales tax/IVA to tips.
- Regressing any existing Venezuelan `GeorginaPOS` flow (`16%/8%/0%`, zero-drift `Restante` in `VES`, `1024×768` zero overflow).
- Exceeding the `320`-line post-format file-size ratchet or using IEEE-754 float arithmetic for money.

---

## 4. Data Contracts (`@shac/kernel` & `@shac/editions`)

Extend `packages/kernel/src/contracts.ts` with backwards-compatible optional fields on `TenantMarketProfile`:

```ts
export interface CommerceTaxRateConfig {
  code: string; // e.g. 'VAT_16', 'US_SALES_TAX', 'EXEMPT'
  label: string; // e.g. 'IVA General (16%)', 'FL Sales Tax (7%)'
  rateBps: number; // integer basis points (700 = 7.00%, 1600 = 16.00%)
  taxClass: 'GENERAL' | 'REDUCED' | 'EXEMPT' | 'CUSTOM';
  isDefault?: boolean;
  enabled: boolean;
}

export interface CommercePaymentMethodConfig {
  key: string; // e.g. 'USD_CASH', 'CARD_EMV', 'PAGO_MOVIL', 'USDT_BINANCE'
  label: string;
  currency: string; // ISO/operating currency ('USD', 'VES', 'EUR', ...)
  enabled: boolean;
  requiresReference?: boolean;
  accountId?: string; // optional explicit fin_accounts.id binding
  tenderTaxBps?: number; // e.g. 300 for VE IGTF 3% or card surcharge (default 0)
  tenderTaxLabel?: string; // e.g. 'IGTF (3%)' or 'Card Fee (3%)'
}

export interface CommerceTippingConfig {
  enabled: boolean; // global optional, false by default
  presetsBps: number[]; // e.g. [1500, 1800, 2000]
  allowCustom: boolean;
  basis: 'pre_tax_subtotal';
}

export interface CommerceLocalizationConfig {
  locale: 'es' | 'en';
  taxInclusivePrices: boolean;
  allowTaxExemptToggle: boolean;
  taxIdLabel: string;
  taxIdPrefixes: string[];
  taxIdTypeDefault: 'RIF' | 'CEDULA' | 'EIN' | 'NIT' | 'RFC' | 'VAT' | 'PASSPORT';
  anonymousCustomerLabel: string;
  anonymousTaxId: string;
  fiscalAdapter: 've_seniat_hka' | 'us_sales_tax' | 'co_dian' | 'mx_sat' | 'none';
}

export interface RegionalCommerceConfig {
  taxRates: CommerceTaxRateConfig[];
  paymentMethods: CommercePaymentMethodConfig[];
  tipping: CommerceTippingConfig;
  localization: CommerceLocalizationConfig;
}

export interface BranchCommerceOverride {
  regionPack?: RegionPackId;
  currency?: Partial<CurrencyProfile>;
  commerce?: Partial<RegionalCommerceConfig>;
}
```

### Default Presets (`editions/presets/src/`)
Add `getDefaultRegionalCommerceConfig(regionPack: RegionPackId)` and `resolveEffectiveBranchCommerce(profile: TenantMarketProfile, orgId?: string)`:

| Preset | Currencies & FX | Default Tax Classes | Default Payment Methods | Tipping Default | Localization Defaults |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **`ve`** | `USD` + `VES` (`rateSource: 'bcv'`, `enforceAccountCurrencyMatch: true`) | `IVA General (16%)`, `IVA Reducido (8%)`, `Exento (0%)` | `USD_CASH`, `PAGO_MOVIL` (Ref), `PUNTO_VES`, `EFECTIVO_VES`, `BIOPAGO_VES`, `ZELLE` (Ref) (`tenderTaxBps: 0`; 1-click switch to `300` IGTF 3% on USD/Zelle) | `enabled: false`, `[1000, 1500, 2000]` | `locale: 'es'`, `Cédula / RIF`, prefixes `['V','E','J','G']`, `Contribuyente Anónimo` (`V-00000000-0`), `ve_seniat_hka` |
| **`us`** | `USD` only (`rateSource: 'manual'`, `enforceAccountCurrencyMatch: false`) | `Sales Tax (7.00%)` (editable), `Tax-Exempt (0%)` | `USD_CASH`, `CARD_EMV`, `TAP_PAY` (Apple/Google Pay), `ZELLE` (Ref), `CHECK_ACH` (Ref) | `enabled: false`, `[1500, 1800, 2000]` | `locale: 'en'`, `taxInclusivePrices: false`, `allowTaxExemptToggle: true`, `Phone / Email / EIN`, `['EIN']`, `Walk-in Customer` (`WALK-IN`), `us_sales_tax` |
| **`global`** | `USD` (+ optional secondary currency, `manual`) | `Standard Tax (0%)` (editable), `Exempt (0%)` | `CASH`, `CARD`, `BANK_TRANSFER` (Ref), `DIGITAL_WALLET` (Ref) | `enabled: false`, `[1000, 1500, 2000]` | `locale: 'en'`, `allowTaxExemptToggle: true`, `Tax ID / VAT / Passport`, `['VAT','PASSPORT','EIN','RIF','NIT','RFC']`, `Walk-in Customer` (`ANONYMOUS`), `none` |
| **`co` / `mx`** | `COP`/`USD` (`central_bank`); `MXN`/`USD` (`central_bank`) | `CO`: `IVA 19% / 5% / 0%`; `MX`: `IVA 16% / 8% / 0%` | Neutral country defaults matching `operatingCurrencies` | `enabled: false`, `[1000, 1500, 2000]` | `locale: 'es'`, `NIT/CC` (`co_dian`) or `RFC` (`mx_sat`) |

`resolveEffectiveBranchCommerce` merges `profile.commerce` (falling back seamlessly to `getDefaultRegionalCommerceConfig(profile.regionPack)` for legacy profiles in `CONFIG_KV`) with `profile.branchCommerceOverrides?.[orgId]` and computes `{ regionPack, currency, commerce, isDualCurrency, secondaryCurrency }`.

---

## 5. Backend API & Checkout Design

### Bootstrap & Hot-Switch API (`apps/node-worker` + `@shac/editions`)
1. **`GET /api/auth/bootstrap` (`apps/node-worker/src/auth-setup-routes.ts`):**
   - Return `regionPack`, `currency`, `commerce: resolveEffectiveBranchCommerce(active).commerce`, and `branchCommerceOverrides` alongside existing fields (`needsSetup`, `tenantId`, `editionPreset`, `activeModules`, `vocabulary`, `branches`, `catalog`).
   - Day-1 `POST /api/auth/setup` creates `fin_accounts` dynamically from `profile.currency.operatingCurrencies` (only `acc_usd_cash` when single-currency `'us'`; `acc_usd_cash` + secondary account only when a second operating currency exists).
2. **`POST /api/system/app-store/toggle` (`editions/presets/src/app-store-merger.ts` + `system-routes.ts`):**
   - Extend `AppStoreToggleSchema` with optional:
     - `regionPack?: RegionPackId`
     - `resetCommerceToRegionPreset?: boolean`
     - `currencyOverride?: Partial<CurrencyProfile>`
     - `commerceOverride?: Partial<RegionalCommerceConfig>`
     - `branchOverride?: { orgId: string; override: BranchCommerceOverride | null }`
   - Persist updated `TenantMarketProfile` in `CONFIG_KV` (`profile:current`) and invalidate `ProfileLoader` immediately (`0 ms`).

### POS Checkout Settlement (`packages/modules/pos`)
1. **`posSalesCheckoutInputSchema` (`pos-schemas.ts`):**
   - Add optional fields:
     - `tipMinor: safeNonNegIntSchema.optional().default(0)`
     - `tenderSurchargeMinor: safeNonNegIntSchema.optional().default(0)`
     - `tenderSurchargeLabel: z.string().trim().max(48).optional()`
     - `isTaxExempt: z.boolean().optional().default(false)`
     - `taxExemptCertificateRef: z.string().trim().max(80).optional()`
2. **`pos-checkout-pricing.ts` & `pos-checkout.ts`:**
   - When `input.isTaxExempt === true`, override line tax calculation to `0 bps` / `taxMinor = 0`.
   - Compute `grandTotalBig = BigInt(priced.revenueExclTaxMinor) + BigInt(priced.taxGeneralMinor) + BigInt(priced.taxReducedMinor) + BigInt(input.shippingMinor) + BigInt(input.tipMinor) + BigInt(input.tenderSurchargeMinor) - BigInt(input.withholdingIslrMinor)`.
   - Pass `grandTotalMinor` to `preparePaymentsAndSettleTender`, guaranteeing `changeDueMinor` only counts true overpayment above goods + tax + tip + surcharge.
   - Persist `{ tipMinor, tenderSurchargeMinor, tenderSurchargeLabel, isTaxExempt, taxExemptCertificateRef }` inside `com_orders.custom_fields` in `pos-checkout-db.ts` (zero SQL schema changes).

---

## 6. Frontend UX & Google Stitch Gate (`@shac/web-spa` & `@shac/ui`)

### Profile & Bilingual Context (`apps/web-spa/src/lib/`)
- Extend `ActiveMarketProfile` (`marketProfile.tsx`) with `regionPack`, `currency`, `commerce`, and `branchCommerceOverrides`.
- Export `useEffectiveCommerce()` (scoped to the active branch from header switcher + `useMarketProfile()`) and `useLocale()` (`'es' | 'en'`, defaulting from `effectiveCommerce.localization.locale` and toggleable in the `ShacAppShell` header via a compact `ES / EN` pill without forcing server round-trips).
- Extract a typed bilingual dictionary module (`apps/web-spa/src/lib/posLocale.ts`) covering POS, Regional Commerce Settings, and Onboarding `/setup`.

### Adaptive POS Architecture (`apps/web-spa/src/lib/posTaxAndTender.ts` & `src/views/Pos*.tsx`)
- **Dynamic Integer Tax Engine:** Replace the fixed 3-bucket calculation with `computeDynamicTaxBreakdownMinor(cart, taxRates, couponDiscountBps, isTaxExempt)`, grouping non-zero enabled buckets dynamically (`taxRates`) while using `BigInt` math and preserving identical SENIAT output when the `ve` pack is active.
- **Single-Currency vs. Dual-Currency Chrome (`PosView.tsx`, `PosReceiptPanel.tsx`, `PosCashClosingModal.tsx`):**
  - When `!isDualCurrency` (e.g., `us`): hide the `BCV` rate input/lock badge, hide secondary-currency conversions on catalog cards/receipt lines/grand total, omit the secondary currency row in `PosCashClosingModal` (`Reporte Z`), and calculate `Remaining` (`Restante`) purely in `baseCurrency`.
  - When `isDualCurrency` (e.g., `ve`): preserve the current dual `USD / VES` layout (`1024×768`, `64px` sidebar rail, `62% / 38%` split, zero vertical/horizontal overflow).
- **Dynamic Payment Methods, `tenderTaxBps` (`IGTF 3%`), & Global Optional Tips (`PosTenderModal.tsx`):**
  - Initialize payment method rows from `commerce.paymentMethods.filter((m) => m.enabled)`, preserving per-row `Restante` / `Remaining` `BigInt` auto-fill without `0.01` drift and resolving each payment's `financialAccountId` (method `accountId` -> currency match -> fallback).
  - Compute per-method surcharge (`tenderTaxBps`, e.g., `IGTF 3%`) cleanly when applicable.
  - When `commerce.tipping.enabled === true`, render a compact tactile Tip strip (`0% | 15% | 18% | 20% | Custom`, `min-h-10`) inside Step 1 (`PosTenderModal.tsx`) computed on `subtotalExclTaxMinor`, reflect `Tip` in `Payable Total`, and append `Tip` + any `tenderSurchargeLabel` to the 80mm `ThermalReceiptModal`.
- **Dynamic Customer Lookup & Quick Tax-Exempt (`PosConfirmReceiptModal.tsx`):**
  - Adapt placeholder (`Cédula o RIF` vs. `Phone, Email or EIN` vs. `Tax ID / VAT / Passport`), 1-click generic customer button (`Contribuyente Anónimo` vs. `Walk-in Customer`), quick-create ID selector (`taxIdPrefixes`), and optional `Tax-Exempt` toggle + certificate ref when `commerce.localization.allowTaxExemptToggle === true`.

### Regional Commerce & Tax Configuration UI (`AppStoreView.tsx` + `RegionalCommerceSettingsPanel.tsx`)
- Mount `RegionalCommerceSettingsPanel.tsx` (`<= 320` lines) as a focused section/tab inside `AppStoreView.tsx`:
  - **1-Click Template Switcher:** Apply `Venezuela (VE)`, `United States (US)`, or `Global` (`CO` / `MX` available as secondary chips), with scope selector (`Tenant Default` vs. specific branch override).
  - **Currency Editor:** Base currency, optional secondary currency, FX source (`manual` / `bcv` / `central_bank`), `taxInclusivePrices` toggle.
  - **Editable Tax Rates Table:** Add/edit/disable tax rows (`code`, `label`, `%`, `Default`), plus `allowTaxExemptToggle`.
  - **Editable Payment Methods Table:** Add/edit/disable rows (`label`, `currency`, `requiresReference`, `tenderTaxBps` + 1-click `IGTF 3%` helper).
  - **Global Optional Tipping Card:** Enable/disable `Tips / Propinas`, edit percentage presets, allow custom tip.
  - **Localization Card:** Default UI language (`ES` / `EN`), Customer Tax ID label, and Generic Walk-in Customer label.

### Stitch Visual Gate (`.agents/rules/stitch-ui-ux.md`)
Before implementing UI changes, the 3 canonical `1280×800` / `1024×768` proposal screens were generated and visually verified in Stitch project `projects/14247334433776735639` using Design System `assets/33a30b5d7f824eb1a132f26685646a8f`:
1. **`Screen 6A` — Regional Commerce, Tax, Payment Methods & Tipping Config (`PLATAFORMA → App Store & Región`):** `projects/14247334433776735639/screens/4af598b535734a5ca94d14f1ce9e89b7` (1-click `VE / US / Global / CO / MX` template cards + tenant/branch override toggle + 4 editable configuration cards).
2. **`Screen 3E` — US Single-Currency POS (`OPERACIÓN PRINCIPAL → POS · Sales Ticket`, `1024×768`):** `projects/14247334433776735639/screens/5e24d92913e74688bff0cb0c218b7a82` (single `USD` pricing, `64px` collapsed rail, zero `BCV`/`VES` chrome, `FL Sales Tax 7.00%`, `Tax-Exempt` indicator, and `ES | EN` header switch).
3. **`Screen 3F` — US 2-Step Checkout Modals with Global Optional Tips & Tax-Exempt:** `projects/14247334433776735639/screens/8800b29d877f47ac811e4178299f14e6` (Step 1 optional pre-tax Tip strip `No Tip | 15% | 18% | 20% | Custom` + `Remaining`; Step 2 `Phone/Email/EIN` search, `Walk-in Customer`, and `Tax-Exempt Certificate #` override).

### Navigation Placement & User Manual Integration
- **`apps/web-spa/src/nav.ts`:** Update the `app-store` navigation entry under `PLATAFORMA` to label `App Store & Región` (`/app-store`) and remove its `['omni-enterprise']`-only preset restriction so administrators with `iam.orgs.write` in **`retail-pos`, `hospitality-pms`, `clinic-practice`, `distro-wms`, `tech-service`, etc.** can always reach `Comercio Regional y Pagos` directly without switching presets.
- **User Manual & Printable In-App SOP (`docs/manual/configuracion-regional-impuestos-pagos-y-pos.md`):** Documents exact sidebar/header navigation locations, 1-click country templates, `IGTF 3%`, `Tax-Exempt`, optional global tipping, and binational branch overrides. During implementation, register a concise printable summary of §7 in `SOP_CHEAT_SHEETS` (`apps/web-spa/src/lib/demoScenarios.ts`) so it appears inside **`PLATAFORMA → Simulador Demo & SOP`** (`/demo-sop`).

---

## 7. Constraints & Verification Plan

- **File-Size Ratchet:** Keep every `.ts`/`.tsx` file `<= 320` lines post-format (`pos.georgina-ux` and new helpers split cleanly before hitting `320` lines).
- **Money & Migrations:** Integer/`bigint` minor units + `rateMicros` only; zero edits to frozen migrations `0001`–`0008`.
- **Verification Matrix (RDD + Live E2E QA):**
  1. Unit tests (`vitest run` across `@shac/kernel`, `@shac/editions`, `@shac/mod-pos`, `@shac/web-spa`):
     - VE `ve` preset backwards-compatibility (`16%/8%/0%`, exact `VES` `Restante`, optional `IGTF 3%`).
     - US `us` preset (`Sales Tax` tax-exclusive, `Tax-Exempt`, optional `Tip 15%/18%/20%` on pre-tax subtotal, `changeGivenMinor` accuracy).
     - `global` custom tax/payment/tip combinations + binational branch override resolution.
  2. Monorepo `pnpm typecheck`, `pnpm dlx knip --strict`, `@shac/web-spa build`, and `wrangler deploy --dry-run` (`< 1024 KiB gzip`).
  3. Live Chrome CDP Forensic QA (`1024×768` + `wrangler dev --local` + D1 + `BranchInventoryDO` + `impeccable detect`): test switching live via `AppStore` from **`VE` (bimonetario + SENIAT + IGTF 3%)** to **`US` (monomoneda `USD` + `Sales Tax` + `Tip 18%` + `Tax-Exempt` + `Walk-in`)** and completing real checkouts with `0` HTTP errors, `0` JS errors, and `0px` horizontal overflow.
