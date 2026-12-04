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
      { unitPriceMinor: 500, qty: 1, taxRateBps: 800 }, // $5.00 base + $0.40 IVA (8%)
      { unitPriceMinor: 300, qty: 1, taxRateBps: 0 }, // $3.00 exempt (0%)
    ]);
    expect(breakdown.generalBaseMinor).toBe(2000);
    expect(breakdown.generalTaxMinor).toBe(320);
    expect(breakdown.reducedBaseMinor).toBe(500);
    expect(breakdown.reducedTaxMinor).toBe(40);
    expect(breakdown.exemptBaseMinor).toBe(300);
    expect(breakdown.subtotalExclTaxMinor).toBe(2800);
    expect(breakdown.totalTaxMinor).toBe(360);
    expect(breakdown.grandTotalMinor).toBe(3160);
  });

  it('applies line and cart coupon discounts before computing SENIAT tax buckets', () => {
    const breakdown = computeSeniatTaxBreakdownMinor(
      [
        { unitPriceMinor: 1000, qty: 1, discountBps: 1000, taxRateBps: 1600 }, // $10 - 10% = $9.00
        { unitPriceMinor: 1000, qty: 1, taxRateBps: 0 }, // $10.00 exempt
      ],
      1000, // extra 10% coupon off
    );
    expect(breakdown.generalBaseMinor).toBe(810); // $8.10
    expect(breakdown.generalTaxMinor).toBe(130); // round(810 * 0.16) = 130
    expect(breakdown.exemptBaseMinor).toBe(900); // $9.00
    expect(breakdown.grandTotalMinor).toBe(810 + 130 + 900);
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

  it('renders PosLineQtyModal with VirtualKeypad and quick quantity chips and builds quick-product payload with SENIAT taxClass', async () => {
    const { createElement } = await import('react');
    const { renderToStaticMarkup } = await import('react-dom/server');
    const {
      buildQuickProductPayload,
      PosLineQtyModal,
      PosQuickProductModal,
    } = await import('../src/views/PosLineQtyAndQuickProductModals.js');

    const qtyHtml = renderToStaticMarkup(
      createElement(PosLineQtyModal, {
        open: true,
        lineName: 'Café Gourmet 500g',
        initialQty: 12,
        onClose: () => {},
        onConfirmQty: () => {},
      }),
    );
    expect(qtyHtml).toContain('Modificar Cantidad');
    expect(qtyHtml).toContain('Café Gourmet 500g');
    expect(qtyHtml).toContain('x24 Caja');

    const payload = buildQuickProductPayload({
      sku: '7591234990012',
      name: 'Queso Blanco Duro 1kg',
      baseUom: 'KG',
      priceUsdMajor: '6.50',
      taxRateBps: 800,
      isFixedPrice: true,
    });
    expect(payload.sku).toBe('7591234990012');
    expect(payload.gtin).toBe('7591234990012');
    expect(payload.basePriceMinor).toBe(650);
    expect(payload.taxClass).toBe('REDUCED');
    expect(payload.taxRateBps).toBe(800);

    const mockRpc = {
      api: {
        catalog: {
          products: {
            $post: async () => ({ ok: true, json: async () => ({}) }),
          },
        },
      },
    };
    const quickHtml = renderToStaticMarkup(
      createElement(PosQuickProductModal, {
        open: true,
        initialCode: '7591234990012',
        rateMicros: 54_750_000,
        rpc: mockRpc as never,
        onClose: () => {},
        onProductCreated: () => {},
      }),
    );
    expect(quickHtml).toContain('Registrar Producto No Existente');
    expect(quickHtml).toContain('7591234990012');
    expect(quickHtml).toContain('General 16%');
    expect(quickHtml).toContain('Reducido 8%');
    expect(quickHtml).toContain('Exento 0%');
  });

  it('renders Step 1 PosTenderModal with per-method Restante buttons and Step 2 PosConfirmReceiptModal with Cedula/RIF lookup', async () => {
    const { createElement } = await import('react');
    const { renderToStaticMarkup } = await import('react-dom/server');
    const { PosTenderModal } = await import('../src/views/PosTenderModal.js');
    const {
      ANONYMOUS_POS_CUSTOMER,
      buildQuickCustomerPayload,
      PosConfirmReceiptModal,
    } = await import('../src/views/PosConfirmReceiptModal.js');

    const methods = createDefaultPaymentMethods();
    const tenderHtml = renderToStaticMarkup(
      createElement(PosTenderModal, {
        open: true,
        onClose: () => {},
        totalUsdMinor: 2580,
        rateMicros: 54_750_000,
        usdInput: '10.00',
        vesInput: '865.05',
        onUsdChange: () => {},
        onVesChange: () => {},
        onFillRestante: () => {},
        onConfirmCheckout: () => {},
        submitting: false,
        methods,
        onChangeMethods: () => {},
        onConfirmPaymentStep: () => {},
      }),
    );
    expect(tenderHtml).toContain('Paso 1 de 2');
    expect(tenderHtml).toContain('Pago Móvil (Bs)');
    expect(tenderHtml).toContain('Tarjeta / Punto (Bs)');
    expect(tenderHtml).toContain('BioPago BDV (Bs)');
    expect(tenderHtml).toContain('Restante');
    expect(tenderHtml).toContain('Confirmar Pago → Paso 2: Recibo y Cliente');
    expect(tenderHtml).toContain('Cobro Express (Contribuyente Anónimo)');

    expect(ANONYMOUS_POS_CUSTOMER.taxIdNumber).toBe('00000000-0');
    const partyPayload = buildQuickCustomerPayload({
      taxIdType: 'V',
      taxIdNumber: '18452910',
      firstName: 'María',
      lastName: 'Castillo',
      phone: '0414-5551234',
    });
    expect(partyPayload.displayName).toBe('María Castillo');
    expect(partyPayload.taxIdType).toBe('CEDULA');
    expect(partyPayload.taxIdNumber).toBe('V-18452910');

    const breakdown = computeSeniatTaxBreakdownMinor([
      { unitPriceMinor: 1500, qty: 1, taxRateBps: 1600 },
      { unitPriceMinor: 500, qty: 1, taxRateBps: 800 },
      { unitPriceMinor: 300, qty: 1, taxRateBps: 0 },
    ]);
    const confirmHtml = renderToStaticMarkup(
      createElement(PosConfirmReceiptModal, {
        open: true,
        onClose: () => {},
        rpc: { api: { customers: { parties: { $get: async () => ({ ok: true, json: async () => ({ items: [] }) }), $post: async () => ({ ok: true, json: async () => ({}) }) } } } } as never,
        cart: [{ productId: 'p1', sku: 'CAF-500', name: 'Café Gourmet', unitPriceMinor: 1500, qty: 1, taxRateBps: 1600 }],
        taxBreakdown: breakdown,
        rateMicros: 54_750_000,
        methods,
        selectedCustomer: ANONYMOUS_POS_CUSTOMER,
        onSelectCustomer: () => {},
        onConfirmAndPrint: () => {},
        submitting: false,
      }),
    );
    expect(confirmHtml).toContain('Paso 2 de 2');
    expect(confirmHtml).toContain('Contribuyente Anónimo');
    expect(confirmHtml).toContain('Buscar por Cédula o RIF');
    expect(confirmHtml).toContain('Confirmar e Imprimir Recibo');
  });

  it('builds multi-method checkout payload with customerSnapshot and renders clean GeorginaPOS 2-step PosReceiptPanel', async () => {
    const { createElement } = await import('react');
    const { renderToStaticMarkup } = await import('react-dom/server');
    const { buildPosCheckoutPayload } = await import('../src/lib/usePosShiftAndCheckout.js');
    const { PosReceiptPanel } = await import('../src/views/PosReceiptPanel.js');

    const methods = createDefaultPaymentMethods().map((m) => {
      if (m.key === 'USD_CASH') return { ...m, enabled: true, amountInput: '10.00' };
      if (m.key === 'PAGO_MOVIL') return { ...m, enabled: true, amountInput: '865.05', reference: '8492' };
      return m;
    });

    const payload = buildPosCheckoutPayload({
      shiftId: 'sh_14',
      orderCurrency: 'USD',
      cart: [
        { productId: 'p1', sku: 'CAF-500', name: 'Café Gourmet', unitPriceMinor: 1500, qty: 1, taxRateBps: 1600 },
        { productId: 'p2', sku: 'HAR-PAN', name: 'Harina PAN', unitPriceMinor: 300, qty: 1, taxRateBps: 0 },
      ],
      usdMinor: 1000,
      vesMinor: 86505,
      rateMicros: 54_750_000,
      usdAccountId: 'acc_usd_cash',
      vesAccountId: 'acc_ves_pm',
      usdMethod: 'USD_CASH',
      partyId: 'pty_1',
      customerSnapshot: { taxId: 'V-18452910', displayName: 'María Castillo' },
      methodDrafts: methods,
    });

    expect(payload.partyId).toBe('pty_1');
    expect(payload.items[0]?.taxRateBps).toBe(1600);
    expect(payload.payments).toHaveLength(2);
    expect(payload.payments[0]).toMatchObject({
      financialAccountId: 'acc_usd_cash',
      currency: 'USD',
      methodCode: 'USD_CASH',
      amountMinor: 1000,
    });
    expect(payload.payments[1]).toMatchObject({
      financialAccountId: 'acc_ves_pm',
      currency: 'VES',
      methodCode: 'PAGO_MOVIL',
      amountMinor: 86505,
      referenceNumber: '8492',
    });

    const pendingHtml = renderToStaticMarkup(
      createElement(PosReceiptPanel, {
        cart: [
          { productId: 'p1', sku: 'CAF-500', name: 'Café Gourmet', unitPriceMinor: 1500, qty: 2, taxRateBps: 1600 },
          { productId: 'p2', sku: 'QSO-1K', name: 'Queso Blanco', unitPriceMinor: 500, qty: 1, taxRateBps: 800 },
          { productId: 'p3', sku: 'HAR-1K', name: 'Harina Maíz', unitPriceMinor: 300, qty: 1, taxRateBps: 0 },
        ],
        cartTotalMinor: 4320,
        cartTotalVesMinor: 236520,
        rateMicros: 54_750_000,
        usdInput: '0.00',
        vesInput: '0.00',
        onUsdChange: () => {},
        onVesChange: () => {},
        onUpdateQty: () => {},
        onOpenLineQty: () => {},
        onClearCart: () => {},
        onFillRestante: () => {},
        onSubmit: () => {},
        submitting: false,
        paymentProcessed: false,
        onOpenTender: () => {},
        onOpenConfirmReceipt: () => {},
        onPrintLastReceipt: () => {},
        hasLastReceipt: true,
      }),
    );

    expect(pendingHtml).toContain('Pendiente de Pago');
    expect(pendingHtml).toContain('Subtotal General (16%)');
    expect(pendingHtml).toContain('IVA General (16%)');
    expect(pendingHtml).toContain('Subtotal Reducido (8%)');
    expect(pendingHtml).toContain('Subtotal Exento (0%)');
    expect(pendingHtml).toContain('Total IVA SENIAT');
    expect(pendingHtml).toContain('1. Registrar Pago');
    expect(pendingHtml).toContain('2. Imprimir Recibo');
    expect(pendingHtml).toContain('Último Recibo');
  });

  it('forwards trackInventory=false for quick-created untracked SKUs and renders checkoutError alert inside PosConfirmReceiptModal', async () => {
    const { createElement } = await import('react');
    const { renderToStaticMarkup } = await import('react-dom/server');
    const { buildPosCheckoutPayload } = await import('../src/lib/usePosShiftAndCheckout.js');
    const { ANONYMOUS_POS_CUSTOMER, PosConfirmReceiptModal } = await import('../src/views/PosConfirmReceiptModal.js');

    const payload = buildPosCheckoutPayload({
      shiftId: 'sh_qa',
      orderCurrency: 'USD',
      cart: [
        {
          productId: 'p_quick',
          sku: '7591234990012',
          name: 'Queso Artesanal Escaneado 1kg',
          unitPriceMinor: 650,
          qty: 7,
          taxRateBps: 800,
          trackInventory: false,
        },
      ],
      usdMinor: 4914,
      vesMinor: 0,
      rateMicros: 54_750_000,
      usdAccountId: 'acc_usd_cash',
      vesAccountId: 'acc_ves_pm',
      usdMethod: 'USD_CASH',
    });

    expect(payload.items[0]?.trackInventory).toBe(false);

    const breakdown = computeSeniatTaxBreakdownMinor([
      { unitPriceMinor: 650, qty: 7, taxRateBps: 800 },
    ]);
    const htmlWithErr = renderToStaticMarkup(
      createElement(PosConfirmReceiptModal, {
        open: true,
        onClose: () => {},
        rpc: { api: { customers: { parties: { $get: async () => ({ ok: true, json: async () => ({ items: [] }) }), $post: async () => ({ ok: true, json: async () => ({}) }) } } } } as never,
        cart: [{ productId: 'p_quick', sku: '7591234990012', name: 'Queso Artesanal', unitPriceMinor: 650, qty: 7, taxRateBps: 800, trackInventory: false }],
        taxBreakdown: breakdown,
        rateMicros: 54_750_000,
        methods: createDefaultPaymentMethods(),
        selectedCustomer: ANONYMOUS_POS_CUSTOMER,
        onSelectCustomer: () => {},
        onConfirmAndPrint: () => {},
        submitting: false,
        checkoutError: 'Error simulado de caja',
      }),
    );
    expect(htmlWithErr).toContain('role="alert"');
    expect(htmlWithErr).toContain('Error simulado de caja');
  });
});
