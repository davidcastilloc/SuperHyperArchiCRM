import { env } from 'cloudflare:test';
import { comOrders } from '@shac/db-d1';
import { eq } from 'drizzle-orm';
import { beforeAll, describe, expect, it } from 'vitest';
import migration0001Sql from '../../../db-d1/migrations/0001_phase1_iam_core.sql?raw';
import migration0002Sql from '../../../db-d1/migrations/0002_phase2_universal_trunk.sql?raw';
import migration0003Sql from '../../../db-d1/migrations/0003_phase3_pos_wms_regional.sql?raw';
import { preparePaymentsAndSettleTender } from '../src/commands/pos-checkout-payments.js';
import { prepareCheckoutLines, type CheckoutProductRow } from '../src/commands/pos-checkout-pricing.js';
import { posSalesCheckoutInputSchema } from '../src/commands/pos-schemas.js';
import { posSalesCheckoutCommand, posShiftsCloseCommand, posShiftsOpenCommand } from '../src/index.js';
import type { ScopedAccountRow } from '../src/lib/pos-helpers.js';
import {
  applySqlScript,
  makePosCtx,
  seedAmoxBranchLots,
  seedPosFixtures,
  seedTenantsAndOrgs,
} from './test-helpers.js';

describe('@shac/mod-pos regional checkout (tip, surcharge, tax-exempt)', () => {
  const nowSec = Math.floor(Date.now() / 1000);
  let shiftId = '';

  beforeAll(async () => {
    await applySqlScript(env.DB, migration0001Sql);
    await applySqlScript(env.DB, migration0002Sql);
    await applySqlScript(env.DB, migration0003Sql);
    await seedTenantsAndOrgs(env.DB);
    await seedPosFixtures(env.DB, nowSec);
    await seedAmoxBranchLots(env.BRANCH_DO);
    const stub = env.BRANCH_DO.get(env.BRANCH_DO.idFromName('ten_a:org_a'));
    await stub.receiveLot({
      clientMutationId: 'seed-harina-lot',
      lotId: 'LOT-HARINA-1',
      lotCode: 'LOT-HARINA-1',
      productId: 'prod_harina',
      qty: 20,
      unitCostMinor: 600,
      expiryEpochMs: Date.now() + 90 * 86_400_000,
      receivedAt: Date.now(),
    });
    const ctx = makePosCtx(env.DB, env.BRANCH_DO);
    const shift = await posShiftsOpenCommand.handler(
      ctx,
      posShiftsOpenCommand.inputSchema.parse({
        clientMutationId: 'reg-chk-shift-open',
        registerId: 'REG-REGIONAL',
        cashierName: 'Cajero Regional',
        initialBalancesMinor: { USD: 10_000 },
      }),
    );
    shiftId = shift.shiftId;
  });

  it('parses tipMinor, tenderSurchargeMinor, isTaxExempt and rejects negative tipMinor', () => {
    const parsed = posSalesCheckoutInputSchema.parse({
      clientMutationId: 'schema-regional-1',
      shiftId: 'shift_1',
      items: [{ productId: 'prod_harina', qty: 1 }],
      payments: [
        {
          financialAccountId: 'acc_usd_cash',
          currency: 'USD',
          methodCode: 'USD_CASH',
          amountMinor: 1395,
        },
      ],
      tipMinor: 200,
      tenderSurchargeMinor: 35,
      tenderSurchargeLabel: 'IGTF 3%',
      isTaxExempt: true,
      taxExemptCertificateRef: 'EXEMPT-501C3-42',
    });
    expect(parsed.tipMinor).toBe(200);
    expect(parsed.tenderSurchargeMinor).toBe(35);
    expect(parsed.tenderSurchargeLabel).toBe('IGTF 3%');
    expect(parsed.isTaxExempt).toBe(true);
    expect(parsed.taxExemptCertificateRef).toBe('EXEMPT-501C3-42');

    const defaulted = posSalesCheckoutInputSchema.parse({
      clientMutationId: 'schema-regional-2',
      shiftId: 'shift_1',
      items: [{ productId: 'prod_harina', qty: 1 }],
      payments: [
        {
          financialAccountId: 'acc_usd_cash',
          currency: 'USD',
          methodCode: 'USD_CASH',
          amountMinor: 1160,
        },
      ],
    });
    expect(defaulted.tipMinor).toBe(0);
    expect(defaulted.tenderSurchargeMinor).toBe(0);
    expect(defaulted.isTaxExempt).toBe(false);

    expect(() =>
      posSalesCheckoutInputSchema.parse({
        clientMutationId: 'schema-regional-neg',
        shiftId: 'shift_1',
        items: [{ productId: 'prod_harina', qty: 1 }],
        payments: [
          {
            financialAccountId: 'acc_usd_cash',
            currency: 'USD',
            methodCode: 'USD_CASH',
            amountMinor: 1160,
          },
        ],
        tipMinor: -10,
      }),
    ).toThrow();
  });

  it('zeroes line taxes when isTaxExempt is true while preserving normal tax rates when false', () => {
    const product: CheckoutProductRow = {
      id: 'prod_harina',
      tenantId: 'ten_a',
      sku: 'HARINA-1KG',
      name: 'Harina Maiz 1kg',
      itemKind: 'physical',
      salesUom: 'UND',
      basePriceMinor: 1000,
      costPriceMinor: 600,
      primaryCurrency: 'USD',
      taxClass: 'GENERAL',
      taxRateBps: 1600,
    };
    const productMap = new Map([[product.id, product]]);
    const variantMap = new Map();
    const items = [{ productId: 'prod_harina', qty: 2, manualDiscountBps: 0 }];

    const taxed = prepareCheckoutLines({
      items,
      productMap,
      variantMap,
      rateRows: [],
      orderCurrency: 'USD',
      allowBelowCost: false,
      isTaxExempt: false,
    });
    expect(taxed.taxGeneralMinor).toBe(320);
    expect(taxed.lines[0]?.taxMinor).toBe(320);
    expect(taxed.lines[0]?.taxRateBps).toBe(1600);

    const exempt = prepareCheckoutLines({
      items,
      productMap,
      variantMap,
      rateRows: [],
      orderCurrency: 'USD',
      allowBelowCost: false,
      isTaxExempt: true,
    });
    expect(exempt.taxGeneralMinor).toBe(0);
    expect(exempt.taxReducedMinor).toBe(0);
    expect(exempt.subtotalExemptMinor).toBe(2000);
    expect(exempt.lines[0]?.taxMinor).toBe(0);
    expect(exempt.lines[0]?.taxRateBps).toBe(0);
    expect(exempt.lines[0]?.lineTotalMinor).toBe(2000);
  });

  it('settles subtotal + tax + tipMinor + tenderSurchargeMinor with zero changeDueMinor and without taxing tip or surcharge', async () => {
    const account: ScopedAccountRow = {
      id: 'acc_usd_cash',
      tenantId: 'ten_a',
      orgId: 'org_a',
      orgTreePath: '/org_a',
      code: 'CAJA_USD_1',
      name: 'Caja Efectivo USD',
      accountKind: 'cash_drawer',
      currency: 'USD',
      currentBalanceMinor: 10_000,
      isActive: true,
    };
    const accountMap = new Map([[account.id, account]]);
    const grandTotalWithExtras = 1000 + 160 + 200 + 35;
    const settled = preparePaymentsAndSettleTender({
      payments: [
        {
          financialAccountId: 'acc_usd_cash',
          currency: 'USD',
          methodCode: 'USD_CASH',
          amountMinor: grandTotalWithExtras,
        },
      ],
      accountMap,
      rateRows: [],
      orderCurrency: 'USD',
      grandTotalMinor: grandTotalWithExtras,
    });
    expect(settled.tender.isSettled).toBe(true);
    expect(settled.tender.changeDueMinor).toBe(0);

    const ctx = makePosCtx(env.DB, env.BRANCH_DO);
    const sale = await posSalesCheckoutCommand.handler(
      ctx,
      posSalesCheckoutCommand.inputSchema.parse({
        clientMutationId: 'regional-tip-igtf-1',
        shiftId,
        orderCurrency: 'USD',
        items: [{ productId: 'prod_harina', qty: 1 }],
        tipMinor: 200,
        tenderSurchargeMinor: 35,
        tenderSurchargeLabel: 'IGTF 3%',
        payments: [
          {
            financialAccountId: 'acc_usd_cash',
            currency: 'USD',
            methodCode: 'USD_CASH',
            amountMinor: 1395,
          },
        ],
      }),
    );

    expect(sale.taxTotalMinor).toBe(160);
    expect(sale.grandTotalMinor).toBe(1395);
    expect(sale.paidTotalMinor).toBe(1395);
    expect(sale.changeGivenMinor).toBe(0);

    const [orderRow] = await ctx.db
      .select({ customFields: comOrders.customFields })
      .from(comOrders)
      .where(eq(comOrders.id, sale.orderId));
    const custom = JSON.parse(orderRow?.customFields ?? '{}') as Record<string, unknown>;
    expect(custom).toMatchObject({
      tipMinor: 200,
      tenderSurchargeMinor: 35,
      tenderSurchargeLabel: 'IGTF 3%',
      isTaxExempt: false,
    });

    const exemptSale = await posSalesCheckoutCommand.handler(
      ctx,
      posSalesCheckoutCommand.inputSchema.parse({
        clientMutationId: 'regional-tax-exempt-1',
        shiftId,
        orderCurrency: 'USD',
        items: [{ productId: 'prod_harina', qty: 1 }],
        isTaxExempt: true,
        taxExemptCertificateRef: 'EXEMPT-501C3-99',
        payments: [
          {
            financialAccountId: 'acc_usd_cash',
            currency: 'USD',
            methodCode: 'USD_CASH',
            amountMinor: 1000,
          },
        ],
      }),
    );
    expect(exemptSale.taxTotalMinor).toBe(0);
    expect(exemptSale.grandTotalMinor).toBe(1000);
    expect(exemptSale.changeGivenMinor).toBe(0);
    expect(exemptSale.lines[0]?.taxMinor).toBe(0);

    const [exemptRow] = await ctx.db
      .select({ customFields: comOrders.customFields })
      .from(comOrders)
      .where(eq(comOrders.id, exemptSale.orderId));
    expect(JSON.parse(exemptRow?.customFields ?? '{}')).toMatchObject({
      tipMinor: 0,
      tenderSurchargeMinor: 0,
      isTaxExempt: true,
      taxExemptCertificateRef: 'EXEMPT-501C3-99',
    });
  });

  it('omits zero-balance VES from US single-currency Z-Report plainTextReport', async () => {
    const baseCtx = makePosCtx(env.DB, env.BRANCH_DO, {
      orgId: 'org_a_other',
      orgPath: '/org_a_other',
    });
    const usCtx = {
      ...baseCtx,
      profile: {
        ...baseCtx.profile,
        regionPack: 'us' as const,
        currency: {
          baseCurrency: 'USD',
          operatingCurrencies: ['USD'],
          rateSource: 'manual' as const,
          enforceAccountCurrencyMatch: true,
        },
      },
    };
    const opened = await posShiftsOpenCommand.handler(
      usCtx,
      posShiftsOpenCommand.inputSchema.parse({
        clientMutationId: 'us-zreport-open-1',
        orgId: 'org_a_other',
        registerId: 'REG-US-1',
        cashierName: 'Alice US',
        initialBalancesMinor: { USD: 5000, VES: 0 },
      }),
    );
    const closed = await posShiftsCloseCommand.handler(
      usCtx,
      posShiftsCloseCommand.inputSchema.parse({
        clientMutationId: 'us-zreport-close-1',
        orgId: 'org_a_other',
        shiftId: opened.shiftId,
        actualCountedBalancesMinor: { USD: 5000, VES: 0 },
      }),
    );
    expect(closed.plainTextReport).toContain('MONEDA: USD');
    expect(closed.plainTextReport).toContain('50.00');
    expect(closed.plainTextReport).not.toContain('VES');
  });
});
