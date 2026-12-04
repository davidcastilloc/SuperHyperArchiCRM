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
import { PosCashClosingModal } from '../src/views/PosCashClosingModal';
import { PosQuickProductModal } from '../src/views/PosLineQtyAndQuickProductModals';
import { PosReceiptPanel } from '../src/views/PosReceiptPanel';
import { PosTipSelectorStrip, PosToolbar } from '../src/views/PosTipAndHeaderStrip';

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
      tenantId: 'ten-binational', editionPreset: 'retail-pos', activeModules: ['core', 'iam', 'customers', 'catalog', 'pos', 'wms', 'services'],
      vocabulary: { partySingular: 'Cliente', partyPlural: 'Clientes', orderSingular: 'Ticket', branchSingular: 'Tienda', spaceSingular: 'Caja', caseSingular: 'Reclamo' },
      regionPack: 've',
      branchCommerceOverrides: {
        'org-miami': {
          regionPack: 'us',
          currency: { baseCurrency: 'USD', operatingCurrencies: ['USD'], rateSource: 'manual', enforceAccountCurrencyMatch: false },
          commerce: { tipping: { enabled: true, presetsBps: [1500, 1800, 2000], allowCustom: true, basis: 'pre_tax_subtotal' } },
        },
      },
      activeOrgId: 'org-miami',
    };

    function Probe() {
      const commerce = useEffectiveCommerce();
      const [locale] = useLocale();
      const strings = getPosStrings(locale);
      return createElement('div', null, `${commerce.regionPack}|${commerce.isDualCurrency}|${locale}|${strings.tender.tipSectionTitle}|${commerce.commerce.tipping.enabled}`);
    }

    const miamiHtml = renderToStaticMarkup(createElement(MarketProfileProvider, { profile: binationalProfile, children: createElement(Probe) }));
    expect(miamiHtml).toContain('us|false|en|Tip|true');
    const caracasHtml = renderToStaticMarkup(createElement(MarketProfileProvider, { profile: { ...binationalProfile, activeOrgId: 'org-caracas' }, children: createElement(Probe) }));
    expect(caracasHtml).toContain('ve|true|es|Propina|false');
  });

  it('exposes /app-store in buildNavItems for retail-pos preset', () => {
    const items = buildNavItems({
      editionPreset: 'retail-pos', activeModules: ['core', 'iam', 'customers', 'catalog', 'pos', 'wms', 'services'],
      vocabulary: { partySingular: 'Cliente', partyPlural: 'Clientes', orderSingular: 'Ticket de Venta', branchSingular: 'Tienda', spaceSingular: 'Caja', caseSingular: 'Reclamo' },
    });
    const appStore = items.find((i) => i.href === '/app-store');
    expect(appStore).toBeDefined();
    expect(appStore?.allowedPresets).toBeUndefined();
    expect(appStore?.label).toBe('App Store & Región');
  });

  it('renders US single-currency PosToolbar, PosReceiptPanel, PosQuickProductModal, and PosCashClosingModal with ZERO VE/BCV/SENIAT leakage', () => {
    const usProfile: ActiveMarketProfile = {
      tenantId: 'ten-us', editionPreset: 'retail-pos', activeModules: ['core', 'iam', 'customers', 'catalog', 'pos', 'wms'],
      vocabulary: { partySingular: 'Customer', partyPlural: 'Customers', orderSingular: 'Sales Ticket', branchSingular: 'Store', spaceSingular: 'Register', caseSingular: 'Claim' },
      regionPack: 'us',
      currency: { baseCurrency: 'USD', operatingCurrencies: ['USD'], rateSource: 'manual', enforceAccountCurrencyMatch: false },
      commerce: getDefaultRegionalCommerceConfig('us'),
    };
    const noop = () => {};
    const mockRpc = { api: { catalog: { products: { $post: async () => ({ ok: true, json: async () => ({}) }) } } } };

    const toolbarHtml = renderToStaticMarkup(createElement(MarketProfileProvider, {
      profile: usProfile,
      children: createElement(PosToolbar, {
        orderLabel: 'Sales Ticket', shiftId: 'sh_us_1', registerId: 'REG-MIA-01', onChangeRegisterId: noop,
        openingUsdInput: '50.00', onChangeOpeningUsd: noop, openingVesInput: '0.00', onChangeOpeningVes: noop,
        onOpenShift: noop, openShiftPending: false, onOpenClosing: noop, closeShiftPending: false,
        baseCurrency: 'USD', secondaryCurrency: null, isDualCurrency: false, rateInput: '1.00', onChangeRateInput: noop,
        rateUnlocked: false, onToggleRateLock: noop, heldCount: 1, onOpenHeld: noop, onOpenPin: noop,
        onOpenReturn: noop, queueCount: 0, onSyncQueue: noop, syncPending: false,
      }),
    }));
    expect(toolbarHtml).toContain('POS · Sales Ticket');
    expect(toolbarHtml).toContain('REG-MIA-01');
    expect(toolbarHtml).not.toMatch(/BCV|VES|Bs\.|SENIAT|Pago Móvil/i);

    const receiptHtml = renderToStaticMarkup(createElement(MarketProfileProvider, {
      profile: usProfile,
      children: createElement(PosReceiptPanel, {
        cart: [{ productId: 'p1', sku: 'SKU-1042', name: 'USB-C Braided Cable 2m', unitPriceMinor: 1295, qty: 2, taxRateBps: 700 }],
        cartTotalMinor: 2771, cartTotalVesMinor: 0, usdInput: '0.00', vesInput: '0.00', onUsdChange: noop, onVesChange: noop,
        onUpdateQty: noop, onClearCart: noop, onFillRestante: noop, onSubmit: noop, submitting: false, isTaxExempt: false, onToggleTaxExempt: noop,
      }),
    }));
    expect(receiptHtml).toContain('Tax-Exempt: OFF');
    expect(receiptHtml).toContain('Sales Tax (7.00%)');
    expect(receiptHtml).toContain('$25.90');
    expect(receiptHtml).toContain('$1.81');
    expect(receiptHtml).toContain('$27.71');
    expect(receiptHtml).not.toMatch(/BCV|VES|Bs\.|SENIAT|Pago Móvil/i);

    const quickHtml = renderToStaticMarkup(createElement(MarketProfileProvider, {
      profile: usProfile,
      children: createElement(PosQuickProductModal, { open: true, initialCode: '88012345', rpc: mockRpc as never, onClose: noop, onProductCreated: noop }),
    }));
    expect(quickHtml).toContain('Sale Price ($ USD)');
    expect(quickHtml).toContain('Sales Tax (7.00%)');
    expect(quickHtml).not.toMatch(/BCV|VES|Bs\.|SENIAT|Pago Móvil/i);

    const zHtml = renderToStaticMarkup(createElement(MarketProfileProvider, {
      profile: usProfile,
      children: createElement(PosCashClosingModal, {
        open: true, onClose: noop, registerId: 'REG-MIA-01', cashierName: 'Alex Morgan', onConfirmClose: noop, submitting: false,
        lastClosedReport: { expectedBalancesMinor: { USD: 15000 }, actualCountedBalancesMinor: { USD: 15000 }, discrepancyBalancesMinor: { USD: 0 }, plainTextReport: 'Z-Report REG-MIA-01 USD 150.00' },
      }),
    }));
    expect(zHtml).toContain('Z-Report');
    expect(zHtml).toContain('USD');
    expect(zHtml).toContain('$150.00');
    expect(zHtml).not.toMatch(/BCV|VES|Bs\.|SENIAT|Pago Móvil/i);
  });

  it('renders PosTipSelectorStrip in US mode with $25.90 pre-tax subtotal and 18% selected showing 18% ($4.66)', () => {
    const noop = () => {};
    const tipHtml = renderToStaticMarkup(createElement(PosTipSelectorStrip, {
      tipping: { enabled: true, presetsBps: [1500, 1800, 2000], allowCustom: true, basis: 'pre_tax_subtotal' },
      subtotalExclTaxMinor: 2590, baseCurrency: 'USD', selectedTipBps: 1800, customTipInput: '',
      onSelectTipBps: noop, onChangeCustomTip: noop, strings: getPosStrings('en').tender,
    }));
    expect(tipHtml).toContain('No Tip');
    expect(tipHtml).toContain('15% ($3.89)');
    expect(tipHtml).toContain('18% ($4.66)');
    expect(tipHtml).toContain('20% ($5.18)');
    expect(tipHtml).toContain('Custom');
  });

  it('preserves VE dual-currency USD + VES and 16%/8%/0% breakdown on PosReceiptPanel and PosCashClosingModal', () => {
    const noop = () => {};
    const veProfile: ActiveMarketProfile = {
      tenantId: 'ten-ve', editionPreset: 'retail-pos', activeModules: ['core', 'iam', 'customers', 'catalog', 'pos', 'wms'],
      vocabulary: { partySingular: 'Cliente', partyPlural: 'Clientes', orderSingular: 'Ticket', branchSingular: 'Tienda', spaceSingular: 'Caja', caseSingular: 'Reclamo' },
      regionPack: 've',
      currency: { baseCurrency: 'USD', operatingCurrencies: ['USD', 'VES'], rateSource: 'bcv', enforceAccountCurrencyMatch: true },
      commerce: getDefaultRegionalCommerceConfig('ve'),
    };
    const veReceiptHtml = renderToStaticMarkup(createElement(MarketProfileProvider, {
      profile: veProfile,
      children: createElement(PosReceiptPanel, {
        cart: [
          { productId: 'p1', sku: 'CAF-500', name: 'Café Gourmet', unitPriceMinor: 1500, qty: 2, taxRateBps: 1600 },
          { productId: 'p2', sku: 'QSO-1K', name: 'Queso Blanco', unitPriceMinor: 500, qty: 1, taxRateBps: 800 },
          { productId: 'p3', sku: 'HAR-1K', name: 'Harina Maíz', unitPriceMinor: 300, qty: 1, taxRateBps: 0 },
        ],
        cartTotalMinor: 4320, cartTotalVesMinor: 236520, rateMicros: 54_750_000, usdInput: '0.00', vesInput: '0.00',
        onUsdChange: noop, onVesChange: noop, onUpdateQty: noop, onClearCart: noop, onFillRestante: noop, onSubmit: noop, submitting: false,
      }),
    }));
    expect(veReceiptHtml).toContain('Subtotal General (16%)');
    expect(veReceiptHtml).toContain('IVA General (16%)');
    expect(veReceiptHtml).toContain('Subtotal Reducido (8%)');
    expect(veReceiptHtml).toContain('Subtotal Exento (0%)');
    expect(veReceiptHtml).toContain('Total IVA SENIAT');
    expect(veReceiptHtml).toContain('VES');

    const veZHtml = renderToStaticMarkup(createElement(MarketProfileProvider, {
      profile: veProfile,
      children: createElement(PosCashClosingModal, {
        open: true, onClose: noop, registerId: 'CAJA-01', cashierName: 'María', onConfirmClose: noop, submitting: false,
        lastClosedReport: { expectedBalancesMinor: { USD: 5000, VES: 150000 }, actualCountedBalancesMinor: { USD: 5000, VES: 150000 }, discrepancyBalancesMinor: { USD: 0, VES: 0 }, plainTextReport: 'Reporte Z CAJA-01' },
      }),
    }));
    expect(veZHtml).toContain('Reporte Z');
    expect(veZHtml).toContain('USD');
    expect(veZHtml).toContain('VES');
  });
});
