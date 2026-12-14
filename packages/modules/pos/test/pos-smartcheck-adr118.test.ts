import { env } from 'cloudflare:test';
import { catCurrenciesAndRates, catProducts, wrapD1WithCounter } from '@shac/db-d1';
import { beforeAll, describe, expect, it } from 'vitest';
import migration0001Sql from '../../../db-d1/migrations/0001_phase1_iam_core.sql?raw';
import migration0002Sql from '../../../db-d1/migrations/0002_phase2_universal_trunk.sql?raw';
import migration0003Sql from '../../../db-d1/migrations/0003_phase3_pos_wms_regional.sql?raw';
import { posKioskSmartCheckCommand } from '../src/index.js';
import {
  applySqlScript,
  makePosCtx,
  seedAmoxBranchLots,
  seedPosFixtures,
  seedTenantsAndOrgs,
} from './test-helpers.js';

describe('ADR-118 P2 SmartCheck availability & inverse currency conversion', () => {
  const nowSec = Math.floor(Date.now() / 1000);

  beforeAll(async () => {
    await applySqlScript(env.DB, migration0001Sql);
    await applySqlScript(env.DB, migration0002Sql);
    await applySqlScript(env.DB, migration0003Sql);
    await seedTenantsAndOrgs(env.DB);
    await seedPosFixtures(env.DB, nowSec);
    await seedAmoxBranchLots(env.BRANCH_DO);
  });

  it('returns IN_STOCK/availableQty for stocked product, OUT_OF_STOCK for zero stock, and resolves inverse FX rate in <= 2 D1 queries', async () => {
    const counted = wrapD1WithCounter(env.DB);
    const ctx = makePosCtx(counted.db, env.BRANCH_DO);

    const stocked = await posKioskSmartCheckCommand.handler(
      ctx,
      posKioskSmartCheckCommand.inputSchema.parse({ code: 'AMOX-500', asOfSec: nowSec }),
    );
    expect(counted.getQueryCount()).toBeLessThanOrEqual(2);
    expect(stocked.availableQty).toBeGreaterThan(0);
    expect(stocked.availability).toBe('IN_STOCK');

    await ctx.db.insert(catProducts).values({
      id: 'prod_zero_adr118',
      tenantId: 'ten_a',
      orgId: 'org_a',
      sku: 'ZERO-118',
      name: 'Sin Stock Test',
      itemKind: 'physical',
      trackingMode: 'NONE',
      basePriceMinor: 1000,
      costPriceMinor: 500,
      standardPriceMinor: 1000,
      primaryCurrency: 'USD',
      taxClass: 'EXEMPT',
      taxRateBps: 0,
      isActive: true,
      createdAt: nowSec,
      updatedAt: nowSec,
    });
    await ctx.db.insert(catCurrenciesAndRates).values({
      id: 'rate_eur_usd_inv',
      tenantId: 'ten_a',
      orgId: 'org_a',
      fromCurrency: 'EUR',
      toCurrency: 'USD',
      rateMicros: 1_086_957,
      source: 'MANUAL',
      effectiveAt: nowSec - 60,
      isActive: true,
      createdAt: nowSec,
      updatedAt: nowSec,
    });

    counted.resetQueryCount();
    const zeroInv = await posKioskSmartCheckCommand.handler(
      ctx,
      posKioskSmartCheckCommand.inputSchema.parse({
        code: 'ZERO-118',
        secondaryCurrency: 'EUR',
        asOfSec: nowSec,
      }),
    );
    expect(counted.getQueryCount()).toBeLessThanOrEqual(2);
    expect(zeroInv.availableQty).toBe(0);
    expect(zeroInv.availability).toBe('OUT_OF_STOCK');
    expect(zeroInv.secondaryCurrency).toBe('EUR');
    expect(zeroInv.rateMicros).toBeGreaterThan(900_000);
    expect(zeroInv.secondaryUnitPriceInclTaxMinor).toBeGreaterThan(900);
  });
});
