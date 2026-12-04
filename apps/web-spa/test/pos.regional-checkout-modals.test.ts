import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { getDefaultRegionalCommerceConfig } from '@shac/kernel';
import { describe, expect, it, vi } from 'vitest';
import { SOP_CHEAT_SHEETS } from '../src/lib/demoScenarios';
import { MarketProfileProvider, type ActiveMarketProfile } from '../src/lib/marketProfile';
import {
  buildCompletedReceiptSnapshot,
  buildDefaultPosCustomer,
  buildPosCheckoutPayload,
  resolveCheckoutCustomerOverride,
} from '../src/lib/posCheckoutHelpers';
import { computeDynamicTaxBreakdownMinor, createPaymentMethodDraftsFromConfig } from '../src/lib/posTaxAndTender';
import { PosCashClosingForm, PosCashClosingModal } from '../src/views/PosCashClosingModal';
import { parseCustomerSearchQuery } from '../src/views/PosConfirmCustomerBox';
import { ANONYMOUS_POS_CUSTOMER, buildQuickCustomerPayload, PosConfirmReceiptModal } from '../src/views/PosConfirmReceiptModal';
import { PosReceiptPanel } from '../src/views/PosReceiptPanel';
import { PosTenderModal } from '../src/views/PosTenderModal';

const noop = () => {};
const mockRpc = {
  api: {
    customers: {
      parties: {
        $get: async () => ({ ok: true, json: async () => ({ items: [] }) }),
        $post: async () => ({ ok: true, json: async () => ({}) }),
      },
    },
  },
} as never;

const usProfile: ActiveMarketProfile = {
  tenantId: 'ten-us', editionPreset: 'retail-pos', activeModules: ['core', 'iam', 'customers', 'catalog', 'pos', 'wms'],
  vocabulary: { partySingular: 'Customer', partyPlural: 'Customers', orderSingular: 'Sales Ticket', branchSingular: 'Store', spaceSingular: 'Register', caseSingular: 'Claim' },
  regionPack: 'us',
  currency: { baseCurrency: 'USD', operatingCurrencies: ['USD'], rateSource: 'manual', enforceAccountCurrencyMatch: false },
  commerce: {
    ...getDefaultRegionalCommerceConfig('us'),
    tipping: { enabled: true, presetsBps: [1500, 1800, 2000], allowCustom: true, basis: 'pre_tax_subtotal' },
  },
};

const veProfile: ActiveMarketProfile = {
  tenantId: 'ten-ve', editionPreset: 'retail-pos', activeModules: ['core', 'iam', 'customers', 'catalog', 'pos', 'wms'],
  vocabulary: { partySingular: 'Cliente', partyPlural: 'Clientes', orderSingular: 'Ticket', branchSingular: 'Tienda', spaceSingular: 'Caja', caseSingular: 'Reclamo' },
  regionPack: 've',
  currency: { baseCurrency: 'USD', operatingCurrencies: ['USD', 'VES'], rateSource: 'bcv', enforceAccountCurrencyMatch: true },
  commerce: {
    ...getDefaultRegionalCommerceConfig('ve'),
    paymentMethods: getDefaultRegionalCommerceConfig('ve').paymentMethods.map((m) =>
      m.key === 'USD_CASH' || m.key === 'ZELLE' ? { ...m, tenderTaxBps: 300, tenderTaxLabel: 'IGTF 3%' } : m,
    ),
  },
};

describe('Task 6: Adaptive 2-Step Checkout Modals (Tips, IGTF 3%, Walk-in/EIN, Tax-Exempt & SOP)', () => {
  it('renders US Step 1 PosTenderModal with pre-tax 18% tip ($4.66 -> $32.37) and emits tipMinor + currency-matched account in payload', () => {
    const usMethods = createPaymentMethodDraftsFromConfig(usProfile.commerce!.paymentMethods).map((m) =>
      m.key === 'CARD_EMV' ? { ...m, enabled: true, amountInput: '32.37', accountId: 'acc_us_card' } : { ...m, enabled: false, amountInput: '0.00' },
    );
    const html = renderToStaticMarkup(
      createElement(MarketProfileProvider, {
        profile: usProfile,
        children: createElement(PosTenderModal, {
          open: true, onClose: noop, totalUsdMinor: 2771, subtotalExclTaxMinor: 2590, taxTotalMinor: 181,
          tipMinor: 466, tipBps: 1800, customTipInput: '', onSelectTipBps: noop, onChangeCustomTip: noop,
          rateMicros: 1_000_000, usdInput: '32.37', vesInput: '0.00', onUsdChange: noop, onVesChange: noop,
          onFillRestante: noop, onConfirmCheckout: noop, onConfirmPaymentStep: noop, submitting: false, methods: usMethods, onChangeMethods: noop,
        }),
      }),
    );

    expect(html).toContain('Step 1 of 2');
    expect(html).toContain('Subtotal $25.90');
    expect(html).toContain('Tax $1.81');
    expect(html).toContain('18% ($4.66)');
    expect(html).toContain('$32.37');
    expect(html).toContain('Remaining');
    expect(html).toContain('Express Checkout (Walk-in Customer)');
    expect(html).not.toMatch(/VES|Pago Móvil|SENIAT|Contribuyente/i);

    const payload = buildPosCheckoutPayload({
      shiftId: 'sh_us_1', orderCurrency: 'USD',
      cart: [{ productId: 'p1', sku: 'USB-C', name: 'USB-C Braided Cable 2m', unitPriceMinor: 1295, qty: 2, taxRateBps: 700 }],
      usdMinor: 3237, vesMinor: 0, rateMicros: 1_000_000, usdAccountId: 'acc_usd_cash', vesAccountId: 'acc_ves_pm',
      usdMethod: 'USD_CASH', tipMinor: 466, methodDrafts: usMethods,
    });
    expect(payload.tipMinor).toBe(466);
    expect(payload.payments).toHaveLength(1);
    expect(payload.payments[0]).toMatchObject({ financialAccountId: 'acc_us_card', currency: 'USD', methodCode: 'CARD_EMV', amountMinor: 3237 });

    // Empty methods fallback still renders cleanly without crashing
    const emptyHtml = renderToStaticMarkup(
      createElement(MarketProfileProvider, {
        profile: usProfile,
        children: createElement(PosTenderModal, {
          open: true, onClose: noop, totalUsdMinor: 1000, rateMicros: 1_000_000,
          usdInput: '0.00', vesInput: '0.00', onUsdChange: noop, onVesChange: noop,
          onFillRestante: noop, onConfirmCheckout: noop, submitting: false, methods: [], onChangeMethods: noop,
        }),
      }),
    );
    expect(emptyHtml).toContain('Step 1 of 2');
  });

  it('renders VE IGTF 3% surcharge pill on USD_CASH, forwards tenderSurchargeMinor, and includes Tax/Tip/IGTF lines on 80mm receipt snapshot', () => {
    const veMethods = createPaymentMethodDraftsFromConfig(veProfile.commerce!.paymentMethods).map((m) =>
      m.key === 'USD_CASH' ? { ...m, enabled: true, amountInput: '10.00' } : m,
    );
    const html = renderToStaticMarkup(
      createElement(MarketProfileProvider, {
        profile: veProfile,
        children: createElement(PosTenderModal, {
          open: true, onClose: noop, totalUsdMinor: 1000, subtotalExclTaxMinor: 1000, taxTotalMinor: 0,
          rateMicros: 54_750_000, usdInput: '10.00', vesInput: '0.00', onUsdChange: noop, onVesChange: noop,
          onFillRestante: noop, onConfirmCheckout: noop, submitting: false, methods: veMethods, onChangeMethods: noop,
        }),
      }),
    );
    expect(html).toContain('IGTF 3%');
    expect(html).toContain('USD 0.30');
    expect(html).toContain('Cobro Express (Contribuyente Anónimo)');

    const payload = buildPosCheckoutPayload({
      shiftId: 'sh_ve_1', orderCurrency: 'USD',
      cart: [{ productId: 'p1', sku: 'CAF-500', name: 'Café Gourmet', unitPriceMinor: 1000, qty: 1, taxRateBps: 0 }],
      usdMinor: 1030, vesMinor: 0, rateMicros: 54_750_000, usdAccountId: 'acc_usd_cash', vesAccountId: 'acc_ves_pm',
      secondaryCurrencyAccountId: 'acc_ves_pm', usdMethod: 'USD_CASH', tenderSurchargeMinor: 30,
      tenderSurchargeLabel: 'IGTF 3%', isTaxExempt: true, taxExemptCertificateRef: 'EXEMPT-99', methodDrafts: veMethods,
    });
    expect(payload.tenderSurchargeMinor).toBe(30);
    expect(payload.tenderSurchargeLabel).toBe('IGTF 3%');
    expect(payload.isTaxExempt).toBe(true);
    expect(payload.taxExemptCertificateRef).toBe('EXEMPT-99');
    expect(payload.payments[0]?.financialAccountId).toBe('acc_usd_cash');

    const snapshot = buildCompletedReceiptSnapshot({
      orderNumber: 'ORD-0042', cashierName: 'Alex Morgan', customerLabel: 'Walk-in Customer',
      cart: [{ productId: 'p1', sku: 'USB-C', name: 'USB-C Braided Cable 2m', unitPriceMinor: 1295, qty: 2, taxRateBps: 700 }],
      grandTotalMinor: 3267, taxTotalMinor: 181, tipMinor: 466, tenderSurchargeMinor: 30, tenderSurchargeLabel: 'IGTF 3%', taxLineLabel: 'Sales Tax',
    });
    expect(snapshot.grandTotalMinor).toBe(3267);
    expect(snapshot.lines.map((l) => [l.title, l.lineTotalMinor])).toEqual([
      ['USB-C Braided Cable 2m', 2590], ['Sales Tax', 181], ['Propina / Tip', 466], ['IGTF 3%', 30],
    ]);
  });

  it('invalidates paymentProcessed & empty payments in Step 2, disables Confirm & Print, and uses semantic warning tokens on PosReceiptPanel', () => {
    const dynBreakdown = computeDynamicTaxBreakdownMinor([{ unitPriceMinor: 1295, qty: 2, taxRateBps: 700 }], usProfile.commerce!.taxRates, 0, true);
    const html = renderToStaticMarkup(
      createElement(MarketProfileProvider, {
        profile: usProfile,
        children: createElement(PosConfirmReceiptModal, {
          open: true, onClose: noop, rpc: mockRpc,
          cart: [{ productId: 'p1', sku: 'USB-C', name: 'USB-C Braided Cable 2m', unitPriceMinor: 1295, qty: 2, taxRateBps: 700 }],
          taxBreakdown: dynBreakdown.seniatCompat, dynamicTaxBreakdown: dynBreakdown, rateMicros: 1_000_000,
          methods: createPaymentMethodDraftsFromConfig(usProfile.commerce!.paymentMethods),
          selectedCustomer: { ...ANONYMOUS_POS_CUSTOMER, taxIdType: 'EIN', taxIdNumber: 'WALK-IN', displayName: 'WALK-IN CUSTOMER' },
          onSelectCustomer: noop, onConfirmAndPrint: noop, submitting: false, tipMinor: 466, isTaxExempt: true,
          taxExemptCertRef: 'FL-88-9021', onToggleTaxExempt: noop, onChangeTaxExemptCert: noop,
          paymentProcessed: false, hasActivePayments: true, onReturnToStep1: noop,
        }),
      }),
    );
    expect(html).toContain('Tax-Exempt Resale / Organization Certificate');
    expect(html).toContain('FL-88-9021');
    expect(html).toContain('Tip');
    expect(html).toContain('$4.66');
    expect(html).toContain('Back to Step 1 (Updated Total)');
    expect(html).toMatch(/disabled=""[^>]*>.*Confirm &amp; Print Receipt/s);

    const zeroPaymentHtml = renderToStaticMarkup(
      createElement(MarketProfileProvider, {
        profile: usProfile,
        children: createElement(PosConfirmReceiptModal, {
          open: true, onClose: noop, rpc: mockRpc,
          cart: [{ productId: 'p1', sku: 'FREE', name: 'Promo Item', unitPriceMinor: 0, qty: 1, taxRateBps: 0 }],
          taxBreakdown: dynBreakdown.seniatCompat, dynamicTaxBreakdown: dynBreakdown, rateMicros: 1_000_000,
          methods: [], selectedCustomer: buildDefaultPosCustomer(usProfile.commerce!.localization),
          onSelectCustomer: noop, onConfirmAndPrint: noop, submitting: false,
          paymentProcessed: true, hasActivePayments: false, onReturnToStep1: noop,
        }),
      }),
    );
    expect(zeroPaymentHtml).toMatch(/disabled=""[^>]*>.*Confirm &amp; Print Receipt/s);

    const receiptHtml = renderToStaticMarkup(
      createElement(MarketProfileProvider, {
        profile: usProfile,
        children: createElement(PosReceiptPanel, {
          cart: [{ productId: 'p1', sku: 'USB-C', name: 'USB-C Braided Cable 2m', unitPriceMinor: 1295, qty: 2, taxRateBps: 700 }],
          cartTotalMinor: 2771, cartTotalVesMinor: 0, usdInput: '0.00', vesInput: '0.00', onUsdChange: noop, onVesChange: noop,
          onUpdateQty: noop, onClearCart: noop, onFillRestante: noop, onSubmit: noop, submitting: false, isTaxExempt: false, onToggleTaxExempt: noop,
        }),
      }),
    );
    expect(receiptHtml).toContain('bg-status-warning-bg');
    expect(receiptHtml).toContain('text-status-warning-text');
    expect(receiptHtml).not.toMatch(/amber-50|amber-300|amber-800/);
  });

  it('builds region-synced default customers, Express Checkout overrides, safe search prefix parsing, and SOP_CHEAT_SHEETS', () => {
    const usDefault = buildDefaultPosCustomer(usProfile.commerce!.localization);
    expect(usDefault).toEqual({ taxIdType: 'EIN', taxIdNumber: 'WALK-IN', displayName: 'WALK-IN CUSTOMER' });
    const veDefault = buildDefaultPosCustomer(veProfile.commerce!.localization);
    expect(veDefault).toEqual({ taxIdType: 'V', taxIdNumber: '00000000-0', displayName: 'CONTRIBUYENTE ANÓNIMO' });

    const expressResolved = resolveCheckoutCustomerOverride({
      basePartyId: 'pty_stale_123',
      baseCustomerSnapshot: { taxId: 'V-999', displayName: 'Stale Person' },
      override: { partyId: null, customerSnapshot: { taxId: 'WALK-IN', displayName: 'WALK-IN CUSTOMER' } },
    });
    expect(expressResolved.partyId).toBeUndefined();
    expect(expressResolved.customerSnapshot).toEqual({ taxId: 'WALK-IN', displayName: 'WALK-IN CUSTOMER' });

    expect(parseCustomerSearchQuery('John Doe', ['EIN', 'PASSPORT'])).toEqual({ parsedType: 'EIN', parsedNum: 'John Doe' });
    expect(parseCustomerSearchQuery('Elena Smith', ['V', 'E', 'J', 'G'])).toEqual({ parsedType: 'V', parsedNum: 'Elena Smith' });
    expect(parseCustomerSearchQuery('EIN-12-3456789', ['EIN'])).toEqual({ parsedType: 'EIN', parsedNum: '12-3456789' });
    expect(parseCustomerSearchQuery('V-18452910', ['V', 'E', 'J', 'G'])).toEqual({ parsedType: 'V', parsedNum: '18452910' });

    expect(buildQuickCustomerPayload({ taxIdType: 'EIN', taxIdNumber: '12-3456789', firstName: 'Acme', lastName: 'Corp' })).toMatchObject({
      partyKind: 'company', taxIdType: 'EIN', taxIdNumber: 'EIN-12-3456789', nationality: 'OTHER',
    });
    expect(buildQuickCustomerPayload({ taxIdType: 'VAT', taxIdNumber: 'DE123456', firstName: 'Euro', lastName: 'GmbH' })).toMatchObject({
      partyKind: 'company', taxIdType: 'RIF', taxIdNumber: 'VAT-DE123456', nationality: 'OTHER',
    });

    const sopPos = SOP_CHEAT_SHEETS.find((s) => s.id === 'sop-pos');
    expect(sopPos?.shortcuts.map((s) => s.keys)).toEqual(expect.arrayContaining(['F2', 'F8', 'F9', 'F10']));
    const sopRegional = SOP_CHEAT_SHEETS.find((s) => s.id === 'sop-regional');
    expect(sopRegional).toBeDefined();
    const regionalText = `${sopRegional?.title} ${sopRegional?.shortcuts.map((s) => `${s.keys} ${s.action}`).join(' ')} ${sopRegional?.checklist.join(' ')}`;
    expect(regionalText).toMatch(/VE.*US.*Global/i);
    expect(regionalText).toContain('IGTF 3%');
    expect(regionalText).toContain('Tax-Exempt');
  });

  it('submits dynamic currency keys in PosCashClosingModal (CO COP/USD and US USD-only without VES) and uses semantic status tokens', () => {
    const coProfile: ActiveMarketProfile = {
      tenantId: 'ten-co', editionPreset: 'retail-pos', activeModules: ['core', 'iam', 'customers', 'catalog', 'pos', 'wms'],
      vocabulary: { partySingular: 'Cliente', partyPlural: 'Clientes', orderSingular: 'Ticket', branchSingular: 'Sucursal', spaceSingular: 'Caja', caseSingular: 'Reclamo' },
      regionPack: 'co',
      currency: { baseCurrency: 'COP', operatingCurrencies: ['COP', 'USD'], rateSource: 'central_bank', enforceAccountCurrencyMatch: true },
      commerce: getDefaultRegionalCommerceConfig('co'),
    };
    const coCloseSpy = vi.fn<(counted: Record<string, number>) => void>();
    const coFormEl = PosCashClosingForm({
      activeBase: 'COP', activeSec: 'USD', activeDual: true, baseCounted: '150.00', secCounted: '4.00',
      onChangeBase: noop, onChangeSec: noop, onClose: noop, onConfirmClose: coCloseSpy, submitting: false,
      locale: 'es', fmtAmt: (m, c) => `${c} ${m}`, confirmCloseLabel: 'Cerrar',
    });
    coFormEl.props.onSubmit({ preventDefault: noop } as never);
    expect(coCloseSpy).toHaveBeenCalledWith({ COP: 15000, USD: 400 });
    expect(coCloseSpy.mock.calls[0]?.[0]).not.toHaveProperty('VES');

    const usCloseSpy = vi.fn<(counted: Record<string, number>) => void>();
    const usFormEl = PosCashClosingForm({
      activeBase: 'USD', activeSec: null, activeDual: false, baseCounted: '150.00', secCounted: '0.00',
      onChangeBase: noop, onChangeSec: noop, onClose: noop, onConfirmClose: usCloseSpy, submitting: false,
      locale: 'en', fmtAmt: (m, c) => `${c} ${m}`, confirmCloseLabel: 'Close',
    });
    usFormEl.props.onSubmit({ preventDefault: noop } as never);
    expect(usFormEl).toBeDefined();
    expect(usCloseSpy).toHaveBeenCalledWith({ USD: 15000 });
    expect(usCloseSpy.mock.calls[0]?.[0]).not.toHaveProperty('VES');

    const coReportHtml = renderToStaticMarkup(
      createElement(MarketProfileProvider, {
        profile: coProfile,
        children: createElement(PosCashClosingModal, {
          open: true, onClose: noop, registerId: 'CAJA-BOG-1', cashierName: 'Camila',
          onConfirmClose: coCloseSpy, submitting: false,
          lastClosedReport: { expectedBalancesMinor: { COP: 15000, USD: 400 }, actualCountedBalancesMinor: { COP: 15000, USD: 350 }, discrepancyBalancesMinor: { COP: 0, USD: -50 }, plainTextReport: 'Z-CO' },
        }),
      }),
    );
    expect(coReportHtml).toContain('text-status-success-text');
    expect(coReportHtml).toContain('text-status-warning-text');
    expect(coReportHtml).not.toMatch(/text-emerald-600|text-amber-600|VES/);
  });
});
