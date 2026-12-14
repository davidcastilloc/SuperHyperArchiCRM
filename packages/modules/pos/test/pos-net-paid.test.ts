import { env } from 'cloudflare:test';
import { comOrders } from '@shac/db-d1';
import { eq } from 'drizzle-orm';
import { beforeAll, describe, expect, it } from 'vitest';
import migration0001Sql from '../../../db-d1/migrations/0001_phase1_iam_core.sql?raw';
import migration0002Sql from '../../../db-d1/migrations/0002_phase2_universal_trunk.sql?raw';
import migration0003Sql from '../../../db-d1/migrations/0003_phase3_pos_wms_regional.sql?raw';
import { posOrdersListCommand } from '../src/commands/pos-orders-list.js';
import { posSalesCheckoutCommand } from '../src/commands/pos-checkout.js';
import { posShiftsOpenCommand } from '../src/commands/pos-shifts.js';
import {
  applySqlScript,
  makePosCtx,
  seedAmoxBranchLots,
  seedPosFixtures,
  seedTenantsAndOrgs,
} from './test-helpers.js';

describe('POS Net Paid Calculation (Wave A3)', () => {
  const nowSec = Math.floor(Date.now() / 1000);

  beforeAll(async () => {
    await applySqlScript(env.DB, migration0001Sql);
    await applySqlScript(env.DB, migration0002Sql);
    await applySqlScript(env.DB, migration0003Sql);
    await seedTenantsAndOrgs(env.DB);
    await seedPosFixtures(env.DB, nowSec);
    await seedAmoxBranchLots(env.BRANCH_DO);
  });

  it('stores net paid (grandTotal) instead of gross tendered cash when change is returned', async () => {
    const ctx = makePosCtx(env.DB, env.BRANCH_DO);
    const shift = await posShiftsOpenCommand.handler(
      ctx,
      posShiftsOpenCommand.inputSchema.parse({
        clientMutationId: 'pos-open-netpaid-1',
        registerId: 'REG-NP',
        cashierUserId: 'usr_cashier_1',
        cashierName: 'Lead Cashier',
        initialBalancesMinor: { USD: 5000, VES: 0 },
      }),
    );

    const checkout = await posSalesCheckoutCommand.handler(
      ctx,
      posSalesCheckoutCommand.inputSchema.parse({
        clientMutationId: 'mut_net_paid_1',
        shiftId: shift.shiftId,
        registerId: 'REG-NP',
        orderCurrency: 'USD',
        items: [{ productId: 'prod_amox', qty: 1 }],
        payments: [
          {
            financialAccountId: 'acc_usd_cash',
            currency: 'USD',
            methodCode: 'USD_CASH',
            amountMinor: 10_000,
          },
        ],
      }),
    );

    expect(checkout.grandTotalMinor).toBe(2500);
    expect(checkout.changeGivenMinor).toBe(7500);
    expect(checkout.paidTotalMinor).toBe(2500);

    const [row] = await ctx.db
      .select({ paidTotalMinor: comOrders.paidTotalMinor, changeGivenMinor: comOrders.changeGivenMinor })
      .from(comOrders)
      .where(eq(comOrders.id, checkout.orderId));
    expect(row?.paidTotalMinor).toBe(2500);
    expect(row?.changeGivenMinor).toBe(7500);

    // Simulate legacy historical order with gross tendered stored in paid_total_minor + change_given_minor
    await ctx.db
      .update(comOrders)
      .set({ paidTotalMinor: 10_000, changeGivenMinor: 7500 })
      .where(eq(comOrders.id, checkout.orderId));

    const listed = await posOrdersListCommand.handler(
      ctx,
      posOrdersListCommand.inputSchema.parse({ limit: 10 }),
    );
    const matched = listed.items.find((o) => o.id === checkout.orderId);
    expect(matched?.paidTotalMinor).toBe(2500);
  });
});
