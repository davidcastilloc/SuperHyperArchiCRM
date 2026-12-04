import { env } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import type { ClosePosShiftResult } from '../src/index.js';

interface ErrorBody {
  ok: false;
  error: {
    code: string;
    status: number;
    message: string;
    details?: Record<string, unknown>;
  };
}

async function postClose<T>(
  stub: DurableObjectStub,
  body: Record<string, unknown>,
): Promise<{ status: number; rawText: string; data: T }> {
  const res = await stub.fetch('https://do.internal/pos-close', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const rawText = await res.text();
  return { status: res.status, rawText, data: JSON.parse(rawText) as T };
}

describe('@shac/actor-branch blind variance gate', () => {
  const baseMs = 1_760_200_000_000;

  it('closes balanced shift in 1 trip even with strict blind variance flags', async () => {
    const stub = env.BRANCH_DO.getByName('branch-blind-balanced');
    await stub.openPosShift({
      clientMutationId: 'open-blind-ok',
      shiftId: 'SHIFT-BLIND-OK',
      registerId: 'REG-BLIND-1',
      cashierUserId: 'usr_cashier',
      cashierName: 'Cashier Balanced',
      initialBalancesMinor: { USD: 10_000 },
      openedAt: baseMs,
    });

    const res = await postClose<ClosePosShiftResult>(stub, {
      clientMutationId: 'close-blind-ok',
      shiftId: 'SHIFT-BLIND-OK',
      actualCountedBalancesMinor: { USD: 10_000 },
      confirmVariance: false,
      varianceToleranceMinor: 0,
      checkedCurrencies: ['USD'],
      requireReasonOnVariance: true,
      requireSupervisorPinOnVariance: true,
      hasSupervisorApproval: false,
      closedAt: baseMs + 30_000,
    });

    expect(res.status).toBe(200);
    expect(res.data.status).toBe('CLOSED');
    expect(res.data.discrepancyBalancesMinor).toEqual({ USD: 0 });
  });

  it('enforces blind 409 without leaking expected/discrepancy, then 400 reason, 401 supervisor PIN, and 200 approved close', async () => {
    const stub = env.BRANCH_DO.getByName('branch-blind-short');
    await stub.openPosShift({
      clientMutationId: 'open-blind-short',
      shiftId: 'SHIFT-BLIND-SHORT',
      registerId: 'REG-BLIND-2',
      cashierUserId: 'usr_cashier',
      cashierName: 'Cashier Short',
      initialBalancesMinor: { USD: 10_000 },
      openedAt: baseMs,
    });

    // 1. Short count with confirmVariance: false -> 409 VARIANCE_CONFIRMATION_REQUIRED (no leak!)
    const firstTry = await postClose<ErrorBody>(stub, {
      clientMutationId: 'close-blind-short-1',
      shiftId: 'SHIFT-BLIND-SHORT',
      actualCountedBalancesMinor: { USD: 9000 },
      confirmVariance: false,
      varianceToleranceMinor: 0,
      checkedCurrencies: ['USD'],
      requireReasonOnVariance: true,
      requireSupervisorPinOnVariance: true,
      hasSupervisorApproval: false,
    });

    expect(firstTry.status).toBe(409);
    expect(firstTry.data.error.code).toBe('VARIANCE_CONFIRMATION_REQUIRED');
    expect(firstTry.data.error.details?.exceededCurrencies).toEqual(['USD']);
    expect(firstTry.rawText).not.toContain('expectedBalancesMinor');
    expect(firstTry.rawText).not.toContain('discrepancyBalancesMinor');
    expect(firstTry.rawText).not.toContain('10000');

    const shiftsAfter409 = await stub.listPosShifts('REG-BLIND-2');
    expect(shiftsAfter409[0]?.status).toBe('OPEN');

    // 2. Confirming without observations when requireReasonOnVariance: true -> 400 VARIANCE_REASON_REQUIRED
    const missingReason = await postClose<ErrorBody>(stub, {
      clientMutationId: 'close-blind-short-1',
      shiftId: 'SHIFT-BLIND-SHORT',
      actualCountedBalancesMinor: { USD: 9000 },
      confirmVariance: true,
      varianceToleranceMinor: 0,
      checkedCurrencies: ['USD'],
      requireReasonOnVariance: true,
      requireSupervisorPinOnVariance: true,
      hasSupervisorApproval: false,
    });
    expect(missingReason.status).toBe(400);
    expect(missingReason.data.error.code).toBe('VARIANCE_REASON_REQUIRED');

    // 3. Confirming with observations but missing hasSupervisorApproval -> 401 SUPERVISOR_PIN_REQUIRED
    const missingPin = await postClose<ErrorBody>(stub, {
      clientMutationId: 'close-blind-short-1',
      shiftId: 'SHIFT-BLIND-SHORT',
      actualCountedBalancesMinor: { USD: 9000 },
      observations: 'Billete faltante $10',
      confirmVariance: true,
      varianceToleranceMinor: 0,
      checkedCurrencies: ['USD'],
      requireReasonOnVariance: true,
      requireSupervisorPinOnVariance: true,
      hasSupervisorApproval: false,
    });
    expect(missingPin.status).toBe(401);
    expect(missingPin.data.error.code).toBe('SUPERVISOR_PIN_REQUIRED');

    const shiftsAfter401 = await stub.listPosShifts('REG-BLIND-2');
    expect(shiftsAfter401[0]?.status).toBe('OPEN');

    // 4. Confirming with observations + supervisor approval -> 200 CLOSED
    const approvedClose = await postClose<ClosePosShiftResult>(stub, {
      clientMutationId: 'close-blind-short-1',
      shiftId: 'SHIFT-BLIND-SHORT',
      actualCountedBalancesMinor: { USD: 9000 },
      observations: 'Billete faltante $10',
      confirmVariance: true,
      varianceToleranceMinor: 0,
      checkedCurrencies: ['USD'],
      requireReasonOnVariance: true,
      requireSupervisorPinOnVariance: true,
      hasSupervisorApproval: true,
      closedAt: baseMs + 45_000,
    });
    expect(approvedClose.status).toBe(200);
    expect(approvedClose.data.status).toBe('CLOSED');
    expect(approvedClose.data.discrepancyBalancesMinor).toEqual({ USD: -1000 });
  });
});
