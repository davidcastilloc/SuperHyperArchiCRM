import { env } from 'cloudflare:test';
import type { BalancesResult } from '@shac/actor-branch';
import { catProducts } from '@shac/db-d1';
import { beforeAll, describe, expect, it } from 'vitest';
import migration0001Sql from '../../../db-d1/migrations/0001_phase1_iam_core.sql?raw';
import migration0002Sql from '../../../db-d1/migrations/0002_phase2_universal_trunk.sql?raw';
import migration0003Sql from '../../../db-d1/migrations/0003_phase3_pos_wms_regional.sql?raw';
import { posSalesCheckoutCommand, posShiftsOpenCommand } from '../src/index.js';
import { applySqlScript, makePosCtx, seedPosFixtures, seedTenantsAndOrgs } from './test-helpers.js';

describe('POS -> BranchInventoryDO WMS Stock Deduction', () => {
  const nowSec = Math.floor(Date.now() / 1000);

  beforeAll(async () => {
    await applySqlScript(env.DB, migration0001Sql);
    await applySqlScript(env.DB, migration0002Sql);
    await applySqlScript(env.DB, migration0003Sql);
    await seedTenantsAndOrgs(env.DB);
    await seedPosFixtures(env.DB, nowSec);
    const ctx = makePosCtx(env.DB, env.BRANCH_DO);
    await ctx.db.insert(catProducts).values({
      id: 'prod_arroz_1k',
      tenantId: 'ten_a',
      orgId: 'org_a',
      itemKind: 'physical',
      sku: 'SKU-ARROZ-1K',
      name: 'Arroz Blanco 1kg',
      trackingMode: 'LOT_EXPIRY',
      basePriceMinor: 125,
      costPriceMinor: 80,
      standardPriceMinor: 125,
      primaryCurrency: 'USD',
      taxClass: 'EXEMPT',
      taxRateBps: 0,
      createdAt: nowSec,
      updatedAt: nowSec,
    });
  });

  it('deducts exact qty from BranchInventoryDO (5 -> 3) when selling 2 units in POS', async () => {
    const stub = env.BRANCH_DO.get(env.BRANCH_DO.idFromName('ten_a:org_a'));
    await stub.receiveLot({
      clientMutationId: 'wms-seed-arroz-5',
      lotId: 'LOT-ARROZ-5',
      lotCode: 'LOT-ARROZ-5',
      productId: 'prod_arroz_1k',
      qty: 5,
      unitCostMinor: 80,
      receivedAt: Date.now(),
    });

    const before: BalancesResult = await stub.getBalances('prod_arroz_1k');
    expect(before.totalAvailableQty).toBe(5);

    const ctx = makePosCtx(env.DB, env.BRANCH_DO);
    const shift = await posShiftsOpenCommand.handler(
      ctx,
      posShiftsOpenCommand.inputSchema.parse({
        clientMutationId: 'wms-deduct-open-1',
        registerId: 'REG-WMS',
        cashierUserId: 'usr_cashier_1',
        cashierName: 'Lead Cashier',
        initialBalancesMinor: { USD: 5000, VES: 0 },
      }),
    );

    const sale = await posSalesCheckoutCommand.handler(
      ctx,
      posSalesCheckoutCommand.inputSchema.parse({
        clientMutationId: 'wms-deduct-sale-1',
        shiftId: shift.shiftId,
        registerId: 'REG-WMS',
        orderCurrency: 'USD',
        items: [{ productId: 'prod_arroz_1k', qty: 2, trackInventory: true }],
        payments: [
          {
            financialAccountId: 'acc_usd_cash',
            currency: 'USD',
            methodCode: 'CASH',
            amountMinor: 250,
          },
        ],
      }),
    );

    expect(sale.lines[0]?.lotId).toBe('LOT-ARROZ-5');
    const after: BalancesResult = await stub.getBalances('prod_arroz_1k');
    expect(after.totalAvailableQty).toBe(3);
  });
});
