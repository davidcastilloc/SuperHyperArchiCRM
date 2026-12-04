import { env } from 'cloudflare:test';
import { AppError, getDefaultRegionalCommerceConfig } from '@shac/kernel';
import { beforeAll, describe, expect, it } from 'vitest';
import migration0001Sql from '../../../db-d1/migrations/0001_phase1_iam_core.sql?raw';
import migration0002Sql from '../../../db-d1/migrations/0002_phase2_universal_trunk.sql?raw';
import migration0003Sql from '../../../db-d1/migrations/0003_phase3_pos_wms_regional.sql?raw';
import { posSalesCheckoutCommand, posShiftsOpenCommand } from '../src/index.js';
import {
  applySqlScript,
  makePosCtx,
  seedPosFixtures,
  seedTenantsAndOrgs,
} from './test-helpers.js';

describe('@shac/mod-pos server-side regional commerce policy guard', () => {
  const nowSec = Math.floor(Date.now() / 1000);
  let shiftId = '';

  function makeVePolicyCtx() {
    const base = makePosCtx(env.DB, env.BRANCH_DO);
    const veCommerce = getDefaultRegionalCommerceConfig('ve');
    return {
      ...base,
      profile: {
        ...base.profile,
        commerce: {
          ...veCommerce,
          paymentMethods: veCommerce.paymentMethods.map((m) =>
            m.key === 'USD_CASH'
              ? { ...m, tenderTaxBps: 300, tenderTaxLabel: 'IGTF 3%' }
              : m,
          ),
        },
      },
    };
  }

  beforeAll(async () => {
    await applySqlScript(env.DB, migration0001Sql);
    await applySqlScript(env.DB, migration0002Sql);
    await applySqlScript(env.DB, migration0003Sql);
    await seedTenantsAndOrgs(env.DB);
    await seedPosFixtures(env.DB, nowSec);
    const shift = await posShiftsOpenCommand.handler(
      makeVePolicyCtx(),
      posShiftsOpenCommand.inputSchema.parse({
        clientMutationId: 've-policy-shift-open',
        registerId: 'REG-VE-POLICY',
        cashierName: 'Cajero Policy',
        initialBalancesMinor: { USD: 5000, VES: 0 },
      }),
    );
    shiftId = shift.shiftId;
  });

  it('rejects isTaxExempt (403), tipMinor > 0 (400), and missing IGTF surcharge (400) under VE policy while accepting exact 3% IGTF', async () => {
    const ctx = makeVePolicyCtx();

    await expect(
      posSalesCheckoutCommand.handler(
        ctx,
        posSalesCheckoutCommand.inputSchema.parse({
          clientMutationId: 've-policy-exempt-reject',
          shiftId,
          orderCurrency: 'USD',
          items: [{ productId: 'prod_harina', qty: 1, unitPriceMinor: 750, taxRateBps: 1600, trackInventory: false }],
          isTaxExempt: true,
          payments: [{ financialAccountId: 'acc_usd_cash', currency: 'USD', methodCode: 'USD_CASH', amountMinor: 750 }],
        }),
      ),
    ).rejects.toMatchObject({ status: 403, code: 'FORBIDDEN_TAX_EXEMPT' } satisfies Partial<AppError>);

    await expect(
      posSalesCheckoutCommand.handler(
        ctx,
        posSalesCheckoutCommand.inputSchema.parse({
          clientMutationId: 've-policy-tip-reject',
          shiftId,
          orderCurrency: 'USD',
          items: [{ productId: 'prod_harina', qty: 1, unitPriceMinor: 750, taxRateBps: 1600, trackInventory: false }],
          tipMinor: 100,
          payments: [{ financialAccountId: 'acc_usd_cash', currency: 'USD', methodCode: 'USD_CASH', amountMinor: 970 }],
        }),
      ),
    ).rejects.toMatchObject({ status: 400, code: 'TIPPING_DISABLED' } satisfies Partial<AppError>);

    await expect(
      posSalesCheckoutCommand.handler(
        ctx,
        posSalesCheckoutCommand.inputSchema.parse({
          clientMutationId: 've-policy-igtf-zero-reject',
          shiftId,
          orderCurrency: 'USD',
          items: [{ productId: 'prod_harina', qty: 1, unitPriceMinor: 750, taxRateBps: 1600, trackInventory: false }],
          tenderSurchargeMinor: 0,
          payments: [{ financialAccountId: 'acc_usd_cash', currency: 'USD', methodCode: 'USD_CASH', amountMinor: 870 }],
        }),
      ),
    ).rejects.toMatchObject({ status: 400 } satisfies Partial<AppError>);

    // $7.50 + 16% ($1.20) = $8.70 net; 3% IGTF = $0.26; gross payment = $8.96 (896 minor)
    const sale = await posSalesCheckoutCommand.handler(
      ctx,
      posSalesCheckoutCommand.inputSchema.parse({
        clientMutationId: 've-policy-igtf-exact-ok',
        shiftId,
        orderCurrency: 'USD',
        items: [{ productId: 'prod_harina', qty: 1, unitPriceMinor: 750, taxRateBps: 1600, trackInventory: false }],
        tenderSurchargeMinor: 26,
        tenderSurchargeLabel: 'IGTF 3%',
        payments: [{ financialAccountId: 'acc_usd_cash', currency: 'USD', methodCode: 'USD_CASH', amountMinor: 896 }],
      }),
    );
    expect(sale.grandTotalMinor).toBe(896);
    expect(sale.tenderSurchargeMinor).toBe(26);
    expect(sale.changeGivenMinor).toBe(0);
  });
});
