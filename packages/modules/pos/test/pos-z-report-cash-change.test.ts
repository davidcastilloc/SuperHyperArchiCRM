import { env } from 'cloudflare:test';
import { catCurrenciesAndRates, catProducts, comPayments, finAccounts } from '@shac/db-d1';
import { eq } from 'drizzle-orm';
import { beforeAll, describe, expect, it } from 'vitest';
import migration0001Sql from '../../../db-d1/migrations/0001_phase1_iam_core.sql?raw';
import migration0002Sql from '../../../db-d1/migrations/0002_phase2_universal_trunk.sql?raw';
import migration0003Sql from '../../../db-d1/migrations/0003_phase3_pos_wms_regional.sql?raw';
import {
  posSalesCheckoutCommand,
  posShiftsCloseCommand,
  posShiftsOpenCommand,
} from '../src/index.js';
import {
  applySqlScript,
  makePosCtx,
  seedPosFixtures,
  seedTenantsAndOrgs,
} from './test-helpers.js';

function sumMethodsByCurrency(
  salesByMethodMinor: Record<string, number>,
  currency: string,
): number {
  let total = 0;
  for (const [key, val] of Object.entries(salesByMethodMinor)) {
    if (key.startsWith(`${currency}:`)) total += val;
  }
  return total;
}

describe('POS Z-Report Cash Change & Method Breakdown Invariant', () => {
  const nowSec = Math.floor(Date.now() / 1000);

  beforeAll(async () => {
    await applySqlScript(env.DB, migration0001Sql);
    await applySqlScript(env.DB, migration0002Sql);
    await applySqlScript(env.DB, migration0003Sql);
    await seedTenantsAndOrgs(env.DB);
    await seedPosFixtures(env.DB, nowSec);

    const ctx = makePosCtx(env.DB, env.BRANCH_DO);
    await ctx.db.batch([
      ctx.db.insert(finAccounts).values([
        {
          id: 'acc_usd_card',
          tenantId: 'ten_a',
          orgId: 'org_a',
          code: 'BANK_USD_CARD',
          name: 'POS Tarjeta USD',
          accountKind: 'bank_account',
          currency: 'USD',
          openingBalanceMinor: 0,
          currentBalanceMinor: 0,
          isDefault: false,
          isActive: true,
          createdAt: nowSec,
          updatedAt: nowSec,
        },
        {
          id: 'acc_eur_cash',
          tenantId: 'ten_a',
          orgId: 'org_a',
          code: 'CAJA_EUR_1',
          name: 'Caja Efectivo EUR',
          accountKind: 'cash_drawer',
          currency: 'EUR',
          openingBalanceMinor: 0,
          currentBalanceMinor: 0,
          isDefault: false,
          isActive: true,
          createdAt: nowSec,
          updatedAt: nowSec,
        },
        {
          id: 'acc_eur_card',
          tenantId: 'ten_a',
          orgId: 'org_a',
          code: 'BANK_EUR_CARD',
          name: 'POS Tarjeta EUR',
          accountKind: 'bank_account',
          currency: 'EUR',
          openingBalanceMinor: 0,
          currentBalanceMinor: 0,
          isDefault: false,
          isActive: true,
          createdAt: nowSec,
          updatedAt: nowSec,
        },
      ]),
      ctx.db.insert(catCurrenciesAndRates).values({
        id: 'fx_usd_eur_z',
        tenantId: 'ten_a',
        orgId: 'org_a',
        fromCurrency: 'USD',
        toCurrency: 'EUR',
        rateMicros: 920_000,
        source: 'MANUAL',
        effectiveAt: nowSec - 60,
        isActive: true,
        createdAt: nowSec,
        updatedAt: nowSec,
      }),
      ctx.db.insert(catProducts).values([
        {
          id: 'prod_2295',
          tenantId: 'ten_a',
          orgId: 'org_a',
          itemKind: 'physical',
          sku: 'SKU-2295',
          name: 'Combo Prueba 22.95',
          trackingMode: 'NONE',
          basePriceMinor: 2295,
          costPriceMinor: 1000,
          standardPriceMinor: 2295,
          primaryCurrency: 'USD',
          taxClass: 'EXEMPT',
          taxRateBps: 0,
          createdAt: nowSec,
          updatedAt: nowSec,
        },
        {
          id: 'prod_125',
          tenantId: 'ten_a',
          orgId: 'org_a',
          itemKind: 'physical',
          sku: 'SKU-125',
          name: 'Item Exacto 1.25',
          trackingMode: 'NONE',
          basePriceMinor: 125,
          costPriceMinor: 50,
          standardPriceMinor: 125,
          primaryCurrency: 'USD',
          taxClass: 'EXEMPT',
          taxRateBps: 0,
          createdAt: nowSec,
          updatedAt: nowSec,
        },
      ]),
    ]);
  });

  it('excludes cash change given from salesByMethodMinor so paymentBreakdown matches net sales', async () => {
    const ctx = makePosCtx(env.DB, env.BRANCH_DO);
    const shift = await posShiftsOpenCommand.handler(
      ctx,
      posShiftsOpenCommand.inputSchema.parse({
        clientMutationId: 'z-cash-open-1',
        registerId: 'CAJA-Z1',
        cashierUserId: 'usr_cashier_1',
        cashierName: 'Lead Cashier',
        initialBalancesMinor: { USD: 5000, EUR: 0 },
      }),
    );

    const sale1 = await posSalesCheckoutCommand.handler(
      ctx,
      posSalesCheckoutCommand.inputSchema.parse({
        clientMutationId: 'z-cash-sale-1',
        shiftId: shift.shiftId,
        registerId: 'CAJA-Z1',
        orderCurrency: 'USD',
        items: [{ productId: 'prod_2295', qty: 1, trackInventory: false }],
        payments: [
          {
            financialAccountId: 'acc_usd_cash',
            currency: 'USD',
            methodCode: 'CASH',
            amountMinor: 10_000,
          },
        ],
      }),
    );
    expect(sale1.grandTotalMinor).toBe(2295);
    expect(sale1.changeGivenMinor).toBe(7705);

    const pay1Rows = await ctx.db
      .select({ amountMinor: comPayments.amountMinor })
      .from(comPayments)
      .where(eq(comPayments.orderId, sale1.orderId));
    expect(pay1Rows[0]?.amountMinor).toBe(2295);

    await posSalesCheckoutCommand.handler(
      ctx,
      posSalesCheckoutCommand.inputSchema.parse({
        clientMutationId: 'z-cash-sale-2',
        shiftId: shift.shiftId,
        registerId: 'CAJA-Z1',
        orderCurrency: 'USD',
        items: [{ productId: 'prod_125', qty: 1, trackInventory: false }],
        payments: [
          {
            financialAccountId: 'acc_usd_cash',
            currency: 'USD',
            methodCode: 'CASH',
            amountMinor: 125,
          },
        ],
      }),
    );

    const closed = await posShiftsCloseCommand.handler(
      ctx,
      posShiftsCloseCommand.inputSchema.parse({
        clientMutationId: 'z-cash-close-1',
        shiftId: shift.shiftId,
        registerId: 'CAJA-Z1',
        actualCountedBalancesMinor: { USD: 7420, EUR: 0 },
        confirmVariance: false,
      }),
    );

    expect(closed.salesByCurrencyMinor['USD']).toBe(2420);
    expect(closed.expectedBalancesMinor['USD']).toBe(7420);
    expect(closed.salesByMethodMinor['USD:CASH']).toBe(2420);
    expect(sumMethodsByCurrency(closed.salesByMethodMinor, 'USD')).toBe(
      closed.salesByCurrencyMinor['USD'],
    );
  });

  it('maintains sum(paymentBreakdown[currency]) === salesMinor across mixed USD/EUR CASH+CARD payments', async () => {
    const ctx = makePosCtx(env.DB, env.BRANCH_DO);
    const shift = await posShiftsOpenCommand.handler(
      ctx,
      posShiftsOpenCommand.inputSchema.parse({
        clientMutationId: 'z-mix-open-1',
        registerId: 'CAJA-Z2',
        cashierUserId: 'usr_cashier_1',
        cashierName: 'Lead Cashier',
        initialBalancesMinor: { USD: 5000, EUR: 1000 },
      }),
    );

    await posSalesCheckoutCommand.handler(
      ctx,
      posSalesCheckoutCommand.inputSchema.parse({
        clientMutationId: 'z-mix-sale-1',
        shiftId: shift.shiftId,
        registerId: 'CAJA-Z2',
        orderCurrency: 'USD',
        items: [{ productId: 'prod_2295', qty: 1, trackInventory: false }],
        payments: [
          {
            financialAccountId: 'acc_usd_card',
            currency: 'USD',
            methodCode: 'CARD',
            amountMinor: 1000,
          },
          {
            financialAccountId: 'acc_usd_cash',
            currency: 'USD',
            methodCode: 'CASH',
            amountMinor: 2000,
          },
        ],
      }),
    );

    await posSalesCheckoutCommand.handler(
      ctx,
      posSalesCheckoutCommand.inputSchema.parse({
        clientMutationId: 'z-mix-sale-2',
        shiftId: shift.shiftId,
        registerId: 'CAJA-Z2',
        orderCurrency: 'USD',
        items: [{ productId: 'prod_harina', qty: 1, trackInventory: false }],
        payments: [
          {
            financialAccountId: 'acc_eur_card',
            currency: 'EUR',
            methodCode: 'CARD',
            amountMinor: 1067,
            exchangeRateMicros: 920_000,
          },
        ],
      }),
    );

    const closed = await posShiftsCloseCommand.handler(
      ctx,
      posShiftsCloseCommand.inputSchema.parse({
        clientMutationId: 'z-mix-close-1',
        shiftId: shift.shiftId,
        registerId: 'CAJA-Z2',
        actualCountedBalancesMinor: { USD: 7295, EUR: 2067 },
        confirmVariance: true,
        observations: 'Cierre mixto QA',
      }),
    );

    expect(closed.salesByMethodMinor['USD:CARD']).toBe(1000);
    expect(closed.salesByMethodMinor['USD:CASH']).toBe(1295);
    expect(closed.salesByMethodMinor['EUR:CARD']).toBe(1067);
    expect(sumMethodsByCurrency(closed.salesByMethodMinor, 'USD')).toBe(
      closed.salesByCurrencyMinor['USD'],
    );
    expect(sumMethodsByCurrency(closed.salesByMethodMinor, 'EUR')).toBe(
      closed.salesByCurrencyMinor['EUR'],
    );
  });
});
