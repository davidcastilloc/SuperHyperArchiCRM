import { env } from 'cloudflare:test';
import { iamUsers, posCashClosings } from '@shac/db-d1';
import { AppError, getDefaultRegionalCommerceConfig, sha256Hex } from '@shac/kernel';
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

describe('@shac/mod-pos blind cash count, supervisor PIN & rich Z-report', () => {
  const nowSec = Math.floor(Date.now() / 1000);

  beforeAll(async () => {
    await applySqlScript(env.DB, migration0001Sql);
    await applySqlScript(env.DB, migration0002Sql);
    await applySqlScript(env.DB, migration0003Sql);
    await seedTenantsAndOrgs(env.DB);
    await seedPosFixtures(env.DB, nowSec);

    const baseCtx = makePosCtx(env.DB, env.BRANCH_DO);
    const supervisorPinHash = await sha256Hex('1234');
    await baseCtx.db.insert(iamUsers).values({
      id: 'usr_supervisor_audit',
      tenantId: 'ten_a',
      defaultOrgId: 'org_a',
      realm: 'staff',
      email: 'supervisor@example.com',
      emailHash: await sha256Hex('supervisor@example.com'),
      fullName: 'Elena Supervisora',
      floorPinHash: supervisorPinHash,
      preferencesJson: JSON.stringify({ perms: ['pos.shifts.audit'] }),
      isActive: true,
      isVerified: true,
      createdAt: nowSec,
      updatedAt: nowSec,
    });
  });

  function makeUsBalancedCtx() {
    const base = makePosCtx(env.DB, env.BRANCH_DO);
    return {
      ...base,
      profile: {
        ...base.profile,
        regionPack: 'us' as const,
        currency: {
          baseCurrency: 'USD',
          operatingCurrencies: ['USD'],
          rateSource: 'manual' as const,
          enforceAccountCurrencyMatch: false,
        },
        commerce: getDefaultRegionalCommerceConfig('us'),
      },
    };
  }

  function makeVeStrictCtx() {
    const base = makePosCtx(env.DB, env.BRANCH_DO);
    const veCommerce = getDefaultRegionalCommerceConfig('ve');
    return {
      ...base,
      profile: {
        ...base.profile,
        regionPack: 've' as const,
        currency: {
          baseCurrency: 'USD',
          operatingCurrencies: ['USD', 'VES'],
          rateSource: 'bcv' as const,
          enforceAccountCurrencyMatch: true,
        },
        commerce: {
          ...veCommerce,
          cashClosing: {
            blindMode: true,
            enableRecountGate: true,
            varianceToleranceMinor: 0,
            requireReasonOnVariance: true,
            requireSupervisorPinOnVariance: true,
          },
        },
      },
    };
  }

  it('closes balanced US shift cleanly with auditStatus === balanced', async () => {
    const ctx = makeUsBalancedCtx();
    const opened = await posShiftsOpenCommand.handler(
      ctx,
      posShiftsOpenCommand.inputSchema.parse({
        clientMutationId: 'blind-us-open-1',
        registerId: 'REG-US-BLIND',
        cashierName: 'John Cashier',
        initialBalancesMinor: { USD: 5000 },
      }),
    );

    const closed = await posShiftsCloseCommand.handler(
      ctx,
      posShiftsCloseCommand.inputSchema.parse({
        clientMutationId: 'blind-us-close-1',
        shiftId: opened.shiftId,
        actualCountedBalancesMinor: { USD: 5000 },
        confirmVariance: false,
        denominationCounts: { USD: { '2000': 2, '1000': 1 } },
      }),
    );

    expect(closed.status).toBe('CLOSED');
    expect(closed.auditStatus).toBe('balanced');
    expect(closed.plainTextReport).toContain('FONDO');
    expect(closed.plainTextReport).toContain('ESPERADO');
    expect(closed.plainTextReport).toContain('DENOMINACIONES');
  });

  it('runs VE short count gate: 409 blind -> 401 invalid PIN -> 200 approved_variance persisted in D1', async () => {
    const ctx = makeVeStrictCtx();
    const opened = await posShiftsOpenCommand.handler(
      ctx,
      posShiftsOpenCommand.inputSchema.parse({
        clientMutationId: 'blind-ve-open-1',
        registerId: 'REG-VE-BLIND',
        cashierName: 'Maria Cajera',
        initialBalancesMinor: { USD: 10_000, VES: 0 },
      }),
    );

    await posSalesCheckoutCommand.handler(
      ctx,
      posSalesCheckoutCommand.inputSchema.parse({
        clientMutationId: 'blind-ve-sale-1',
        shiftId: opened.shiftId,
        orderCurrency: 'USD',
        items: [{ productId: 'prod_amox', qty: 1, trackInventory: false }],
        payments: [
          {
            financialAccountId: 'acc_usd_cash',
            currency: 'USD',
            methodCode: 'USD_CASH',
            amountMinor: 2500,
          },
        ],
      }),
    );

    // Expected USD = 10_000 + 2_500 = 12_500. Count short: 12_000.
    let caught409: AppError | null = null;
    try {
      await posShiftsCloseCommand.handler(
        ctx,
        posShiftsCloseCommand.inputSchema.parse({
          clientMutationId: 'blind-ve-close-1',
          shiftId: opened.shiftId,
          actualCountedBalancesMinor: { USD: 12_000, VES: 0 },
          confirmVariance: false,
        }),
      );
    } catch (err) {
      caught409 = err as AppError;
    }

    expect(caught409).toBeInstanceOf(AppError);
    expect(caught409?.status).toBe(409);
    expect(caught409?.code).toBe('VARIANCE_CONFIRMATION_REQUIRED');
    expect(caught409?.details).toEqual({
      exceededCurrencies: ['USD'],
      requiresReason: true,
      requiresSupervisorPin: true,
    });
    const serializedErr = JSON.stringify(caught409);
    expect(serializedErr).not.toContain('expectedBalancesMinor');
    expect(serializedErr).not.toContain('discrepancyBalancesMinor');
    expect(serializedErr).not.toContain('12500');

    const stub = env.BRANCH_DO.get(env.BRANCH_DO.idFromName('ten_a:org_a'));
    const openShifts = await stub.listPosShifts('REG-VE-BLIND');
    expect(openShifts[0]?.status).toBe('OPEN');

    // Invalid supervisor PIN -> 401 INVALID_SUPERVISOR_PIN
    await expect(
      posShiftsCloseCommand.handler(
        ctx,
        posShiftsCloseCommand.inputSchema.parse({
          clientMutationId: 'blind-ve-close-1',
          shiftId: opened.shiftId,
          actualCountedBalancesMinor: { USD: 12_000, VES: 0 },
          confirmVariance: true,
          observations: 'Faltante de $5 en caja',
          supervisorPin: '9999',
          recountAttempts: 1,
        }),
      ),
    ).rejects.toMatchObject({
      code: 'INVALID_SUPERVISOR_PIN',
      status: 401,
    });

    // Valid supervisor PIN '1234' + reason + denominations + recountAttempts -> 200
    const denominations = { USD: { '10000': 1, '2000': 1 }, VES: { '5000': 0 } };
    const closed = await posShiftsCloseCommand.handler(
      ctx,
      posShiftsCloseCommand.inputSchema.parse({
        clientMutationId: 'blind-ve-close-1',
        shiftId: opened.shiftId,
        actualCountedBalancesMinor: { USD: 12_000, VES: 0 },
        confirmVariance: true,
        observations: 'Faltante de $5 en caja',
        supervisorPin: '1234',
        denominationCounts: denominations,
        recountAttempts: 1,
      }),
    );

    expect(closed.status).toBe('CLOSED');
    expect(closed.auditStatus).toBe('approved_variance');
    expect(closed.auditedByUserId).toBe('usr_supervisor_audit');
    expect(closed.auditedByName).toBe('Elena Supervisora');
    expect(closed.denominationCounts).toEqual(denominations);
    expect(closed.plainTextReport).toContain('DENOMINACIONES');
    expect(closed.plainTextReport).toContain('AUTORIZADO POR: Elena Supervisora');

    const [row] = await ctx.db
      .select()
      .from(posCashClosings)
      .where(eq(posCashClosings.shiftId, opened.shiftId));

    expect(row).toBeDefined();
    expect(row?.auditStatus).toBe('approved_variance');
    expect(row?.auditedByUserId).toBe('usr_supervisor_audit');
    expect(row?.observations).toBe('Faltante de $5 en caja');
    expect(row?.plainTextReport).toContain('DENOMINACIONES');
    expect(row?.plainTextReport).toContain('Elena Supervisora');

    const rowCustom = JSON.parse(row?.customFields ?? '{}') as Record<string, unknown>;
    expect(rowCustom.denominationCounts).toEqual(denominations);
    expect(rowCustom.recountAttempts).toBe(1);
    expect(rowCustom.auditedByName).toBe('Elena Supervisora');
  });

  it('supports enableRecountGate=false direct 401 PIN challenge and 6-digit SESSION_KV delegation PINs', async () => {
    const baseCtx = makePosCtx(env.DB, env.BRANCH_DO);
    const kvStore = new Map<string, string>();
    const activeHash = await sha256Hex('654321');
    const expiredHash = await sha256Hex('111222');
    kvStore.set(`delegation:${expiredHash}`, JSON.stringify({
      userId: 'usr_cashier_1', tenantId: 'ten_a', orgId: 'org_a', orgPath: '/org_a',
      perms: ['pos.shifts.audit'], delegatedById: 'usr_supervisor_audit', expiresAt: nowSec - 60,
    }));
    kvStore.set(`delegation:${activeHash}`, JSON.stringify({
      userId: 'usr_cashier_1', tenantId: 'ten_a', orgId: 'org_a', orgPath: '/org_a',
      perms: ['pos.shifts.audit'], delegatedById: 'usr_supervisor_audit', expiresAt: nowSec + 3600,
    }));
    const ctx = {
      ...baseCtx,
      sessionKv: { get: async (k: string) => kvStore.get(k) ?? null } as unknown as NonNullable<typeof baseCtx.sessionKv>,
      profile: {
        ...baseCtx.profile,
        commerce: {
          ...(baseCtx.profile.commerce ?? getDefaultRegionalCommerceConfig('ve')),
          cashClosing: { blindMode: true, enableRecountGate: false, varianceToleranceMinor: 0, requireReasonOnVariance: false, requireSupervisorPinOnVariance: true },
        },
      },
    };
    const opened = await posShiftsOpenCommand.handler(ctx, posShiftsOpenCommand.inputSchema.parse({
      clientMutationId: 'blind-deleg-open', registerId: 'REG-DELEG-6', cashierName: 'Cajero Delegado', initialBalancesMinor: { USD: 5_000, VES: 0 },
    }));
    await expect(posShiftsCloseCommand.handler(ctx, posShiftsCloseCommand.inputSchema.parse({
      clientMutationId: 'blind-deleg-try1', shiftId: opened.shiftId, actualCountedBalancesMinor: { USD: 4_500, VES: 0 }, confirmVariance: false,
    }))).rejects.toMatchObject({ code: 'SUPERVISOR_PIN_REQUIRED', status: 401, details: { exceededCurrencies: ['USD'], requiresReason: false, requiresSupervisorPin: true } });

    await expect(posShiftsCloseCommand.handler(ctx, posShiftsCloseCommand.inputSchema.parse({
      clientMutationId: 'blind-deleg-exp', shiftId: opened.shiftId, actualCountedBalancesMinor: { USD: 4_500, VES: 0 }, confirmVariance: true, supervisorPin: '111222',
    }))).rejects.toMatchObject({ code: 'INVALID_SUPERVISOR_PIN', status: 401 });

    const closed = await posShiftsCloseCommand.handler(ctx, posShiftsCloseCommand.inputSchema.parse({
      clientMutationId: 'blind-deleg-ok', shiftId: opened.shiftId, actualCountedBalancesMinor: { USD: 4_500, VES: 0 }, confirmVariance: true, supervisorPin: '654321',
    }));
    expect(closed.auditStatus).toBe('approved_variance');
    expect(closed.auditedByUserId).toBe('usr_supervisor_audit');
    expect(closed.auditedByName).toBe('Elena Supervisora');
  });
});
