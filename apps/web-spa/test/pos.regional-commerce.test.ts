import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { getDefaultRegionalCommerceConfig } from '@shac/kernel';
import { describe, expect, it } from 'vitest';
import {
  MarketProfileProvider,
  useEffectiveCommerce,
  useLocale,
  type ActiveMarketProfile,
} from '../src/lib/marketProfile';
import { getPosStrings } from '../src/lib/posLocale';
import {
  computeDynamicTaxBreakdownMinor,
  computeMethodRemainingMinor,
  computeMultiMethodSummaryMinor,
  computePreTaxTipMinor,
  computeTenderSurchargeMinor,
  createPaymentMethodDraftsFromConfig,
} from '../src/lib/posTaxAndTender';
import { buildNavItems } from '../src/nav';

describe('Regional Commerce Dynamic Tax, Tip, IGTF Surcharge, Locale & Branch Resolution', () => {
  it('computes dynamic tax breakdown for US 7% taxable, US tax-exempt 0%, and VE 16%/8%/0% with coupon discount', () => {
    const usCommerce = getDefaultRegionalCommerceConfig('us');
    const usTaxed = computeDynamicTaxBreakdownMinor(
      [
        { unitPriceMinor: 1295, qty: 2, taxRateBps: 700 }, // $25.90 * 7% = 1.813 -> 181
        { unitPriceMinor: 500, qty: 1, taxRateBps: 0 },
      ],
      usCommerce.taxRates,
      0,
      false,
    );
    expect(usTaxed.subtotalExclTaxMinor).toBe(3090);
    expect(usTaxed.totalTaxMinor).toBe(181);
    expect(usTaxed.grandTotalMinor).toBe(3271);
    expect(usTaxed.buckets.find((b) => b.code === 'US_SALES_TAX')?.taxMinor).toBe(181);

    const usExempt = computeDynamicTaxBreakdownMinor(
      [
        { unitPriceMinor: 1295, qty: 2, taxRateBps: 700 },
        { unitPriceMinor: 500, qty: 1, taxRateBps: 0 },
      ],
      usCommerce.taxRates,
      0,
      true,
    );
    expect(usExempt.subtotalExclTaxMinor).toBe(3090);
    expect(usExempt.totalTaxMinor).toBe(0);
    expect(usExempt.grandTotalMinor).toBe(3090);
    expect(usExempt.seniatCompat.exemptBaseMinor).toBe(3090);

    const veCommerce = getDefaultRegionalCommerceConfig('ve');
    const veCoupon = computeDynamicTaxBreakdownMinor(
      [
        { unitPriceMinor: 1000, qty: 1, discountBps: 1000, taxRateBps: 1600 }, // $9.00 -> $8.10 after 10% coupon -> 130 IVA
        { unitPriceMinor: 500, qty: 1, taxRateBps: 800 }, // $5.00 -> $4.50 -> 36 IVA
        { unitPriceMinor: 1000, qty: 1, taxRateBps: 0 }, // $10.00 -> $9.00 -> 0 IVA
      ],
      veCommerce.taxRates,
      1000,
      false,
    );
    expect(veCoupon.subtotalExclTaxMinor).toBe(2160);
    expect(veCoupon.totalTaxMinor).toBe(166);
    expect(veCoupon.grandTotalMinor).toBe(2326);
    expect(veCoupon.seniatCompat.generalBaseMinor).toBe(810);
    expect(veCoupon.seniatCompat.generalTaxMinor).toBe(130);
    expect(veCoupon.seniatCompat.reducedBaseMinor).toBe(450);
    expect(veCoupon.seniatCompat.reducedTaxMinor).toBe(36);
    expect(veCoupon.seniatCompat.exemptBaseMinor).toBe(900);
  });

  it('computes pre-tax tip strictly on subtotal without taxing tips and supports custom tip override', () => {
    // 18% of $25.90 (2590) = 466.2 -> 466
    expect(computePreTaxTipMinor(2590, 1800)).toBe(466);
    expect(computePreTaxTipMinor(2590, 0)).toBe(0);
    // Custom tip overrides percentage bps
    expect(computePreTaxTipMinor(2590, 1800, 750)).toBe(750);
  });

  it('computes VE IGTF 3% (300 bps) only on enabled USD/Zelle methods and settles exact Tip + Surcharge remaining balance', () => {
    const veCommerce = getDefaultRegionalCommerceConfig('ve');
    const configuredMethods = veCommerce.paymentMethods.map((m) =>
      m.key === 'USD_CASH' || m.key === 'ZELLE'
        ? { ...m, tenderTaxBps: 300, tenderTaxLabel: 'IGTF 3%' }
        : m,
    );

    const drafts = createPaymentMethodDraftsFromConfig(configuredMethods).map((d) => {
      if (d.key === 'USD_CASH') return { ...d, enabled: true, amountInput: '10.00' };
      if (d.key === 'ZELLE') return { ...d, enabled: false, amountInput: '5.00' }; // disabled -> 0 IGTF
      if (d.key === 'PAGO_MOVIL') return { ...d, enabled: true, amountInput: '0.00' };
      return d;
    });

    const surcharge = computeTenderSurchargeMinor(drafts, 54_750_000, 'USD');
    expect(surcharge.totalSurchargeBaseMinor).toBe(30); // 3% of $10.00
    expect(surcharge.byMethod).toHaveLength(1);
    expect(surcharge.byMethod[0]?.key).toBe('USD_CASH');
    expect(surcharge.byMethod.find((b) => b.key === 'PAGO_MOVIL')).toBeUndefined();

    // Order total $20.00 + Tip $3.00 + IGTF $0.30 = $23.30 (2330)
    const payableTotalMinor = 2000 + 300 + surcharge.totalSurchargeBaseMinor;
    const rateMicros = 54_750_000;
    const fill = computeMethodRemainingMinor(drafts, 'PAGO_MOVIL', payableTotalMinor, rateMicros, 'USD');
    expect(fill.currency).toBe('VES');
    // $13.30 * 54.75 = 728.175 -> 72818 minor Bs (targetVes=127568, paidUsdInVes=54750 -> remainingVes=72818)
    expect(fill.amountMinor).toBe(72818);
    expect(fill.formattedInput).toBe('728.18');

    const settledDrafts = drafts.map((d) =>
      d.key === 'PAGO_MOVIL' ? { ...d, enabled: true, amountInput: fill.formattedInput } : d,
    );
    const summary = computeMultiMethodSummaryMinor(settledDrafts, payableTotalMinor, rateMicros, 'USD');
    expect(summary.isSettled).toBe(true);
    expect(summary.remainingUsdMinor).toBe(0);
    expect(summary.remainingVesMinor).toBe(0);

    // Single-currency US Restante settlement with tip
    const usCommerce = getDefaultRegionalCommerceConfig('us');
    const usDrafts = createPaymentMethodDraftsFromConfig(usCommerce.paymentMethods).map((d) =>
      d.key === 'USD_CASH' ? { ...d, enabled: true, amountInput: '10.00' } : d,
    );
    const usPayableMinor = 3236; // e.g. $27.70 + $4.66 tip
    const usFill = computeMethodRemainingMinor(usDrafts, 'CARD_EMV', usPayableMinor, 1_000_000, 'USD');
    expect(usFill.currency).toBe('USD');
    expect(usFill.amountMinor).toBe(2236);
    expect(usFill.formattedInput).toBe('22.36');
  });

  it('creates payment method drafts from config preserving metadata and resolves binational branch commerce & locale', () => {
    const veCommerce = getDefaultRegionalCommerceConfig('ve');
    const customMethods = [
      { ...veCommerce.paymentMethods[0]!, accountId: 'acc-usd-1', tenderTaxBps: 300, tenderTaxLabel: 'IGTF 3%' },
      { ...veCommerce.paymentMethods[1]!, accountId: 'acc-ves-pm', enabled: true },
      { ...veCommerce.paymentMethods[2]!, enabled: false },
    ];
    const drafts = createPaymentMethodDraftsFromConfig(customMethods);
    expect(drafts).toHaveLength(2);
    expect(drafts[0]).toMatchObject({
      key: 'USD_CASH',
      enabled: true,
      accountId: 'acc-usd-1',
      tenderTaxBps: 300,
      tenderTaxLabel: 'IGTF 3%',
    });
    expect(drafts[1]).toMatchObject({
      key: 'PAGO_MOVIL',
      enabled: false,
      accountId: 'acc-ves-pm',
      requiresReference: true,
    });

    const binationalProfile: ActiveMarketProfile = {
      tenantId: 'ten-binational',
      editionPreset: 'retail-pos',
      activeModules: ['core', 'iam', 'customers', 'catalog', 'pos', 'wms', 'services'],
      vocabulary: {
        partySingular: 'Cliente',
        partyPlural: 'Clientes',
        orderSingular: 'Ticket',
        branchSingular: 'Tienda',
        spaceSingular: 'Caja',
        caseSingular: 'Reclamo',
      },
      regionPack: 've',
      branchCommerceOverrides: {
        'org-miami': {
          regionPack: 'us',
          currency: {
            baseCurrency: 'USD',
            operatingCurrencies: ['USD'],
            rateSource: 'manual',
            enforceAccountCurrencyMatch: false,
          },
          commerce: {
            tipping: {
              enabled: true,
              presetsBps: [1500, 1800, 2000],
              allowCustom: true,
              basis: 'pre_tax_subtotal',
            },
          },
        },
      },
      activeOrgId: 'org-miami',
    };

    function Probe() {
      const commerce = useEffectiveCommerce();
      const [locale] = useLocale();
      const strings = getPosStrings(locale);
      return createElement(
        'div',
        null,
        `${commerce.regionPack}|${commerce.isDualCurrency}|${locale}|${strings.tender.tipSectionTitle}|${commerce.commerce.tipping.enabled}`,
      );
    }

    const miamiHtml = renderToStaticMarkup(
      createElement(MarketProfileProvider, { profile: binationalProfile, children: createElement(Probe) }),
    );
    expect(miamiHtml).toContain('us|false|en|Tip|true');

    const caracasHtml = renderToStaticMarkup(
      createElement(MarketProfileProvider, {
        profile: { ...binationalProfile, activeOrgId: 'org-caracas' },
        children: createElement(Probe),
      }),
    );
    expect(caracasHtml).toContain('ve|true|es|Propina|false');
  });

  it('exposes /app-store in buildNavItems for retail-pos preset', () => {
    const items = buildNavItems({
      editionPreset: 'retail-pos',
      activeModules: ['core', 'iam', 'customers', 'catalog', 'pos', 'wms', 'services'],
      vocabulary: {
        partySingular: 'Cliente',
        partyPlural: 'Clientes',
        orderSingular: 'Ticket de Venta',
        branchSingular: 'Tienda',
        spaceSingular: 'Caja',
        caseSingular: 'Reclamo',
      },
    });
    const appStore = items.find((i) => i.href === '/app-store');
    expect(appStore).toBeDefined();
    expect(appStore?.allowedPresets).toBeUndefined();
    expect(appStore?.label).toBe('App Store & Región');
  });
});
